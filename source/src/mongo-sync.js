const fs = require("node:fs/promises");
const path = require("node:path");
const { MongoClient } = require("mongodb");
const { COLLECTIONS } = require("./store");

class MongoSync {
  constructor(userDataPath, safeStorage) {
    this.configPath = path.join(userDataPath, "database-settings.json");
    this.safeStorage = safeStorage;
    this.config = { localUri: "mongodb://127.0.0.1:27017/suwasiri", cloudUri: "" };
    this.clients = { local: null, cloud: null };
    this.states = { local: "Checking local MongoDB…", cloud: "Not configured" };
    this.running = false;
  }

  async init() {
    try {
      const saved = JSON.parse(await fs.readFile(this.configPath, "utf8"));
      const decrypt = (value) => value ? this.safeStorage.decryptString(Buffer.from(value, "base64")) : "";
      this.config.localUri = decrypt(saved.localUri) || this.config.localUri;
      this.config.cloudUri = decrypt(saved.cloudUri);
    } catch (error) { if (error.code !== "ENOENT") console.error("Could not read MongoDB settings:", error.message); }
    await this.reconnect();
  }

  async save(config) {
    if (typeof config.localUri !== "string" || typeof config.cloudUri !== "string") throw new Error("Provide both MongoDB addresses, leaving cloud blank if unused.");
    const localUri = config.localUri.trim();
    const providedCloudUri = config.cloudUri.trim();
    const cloudUri = config.clearCloud === true ? "" : providedCloudUri || this.config.cloudUri;
    for (const value of [localUri, cloudUri]) if (value && !/^mongodb(?:\+srv)?:\/\//i.test(value)) throw new Error("MongoDB addresses must begin with mongodb:// or mongodb+srv://.");
    if (!this.safeStorage.isEncryptionAvailable()) throw new Error("Secure credential storage is unavailable on this Windows account.");
    const encrypt = (value) => value ? this.safeStorage.encryptString(value).toString("base64") : "";
    this.config = { localUri: localUri || "mongodb://127.0.0.1:27017/suwasiri", cloudUri };
    await fs.writeFile(this.configPath, JSON.stringify({ localUri: encrypt(this.config.localUri), cloudUri: encrypt(cloudUri) }, null, 2), "utf8");
    await this.reconnect();
  }

  async close() {
    for (const name of ["local", "cloud"]) {
      if (this.clients[name]) await this.clients[name].close().catch(() => {});
      this.clients[name] = null;
    }
  }

  async reconnect() {
    await this.close();
    for (const [name, uri] of [["local", this.config.localUri], ["cloud", this.config.cloudUri]]) {
      if (!uri) { this.states[name] = "Not configured"; continue; }
      const client = new MongoClient(uri, { serverSelectionTimeoutMS: 1800, connectTimeoutMS: 1800, maxPoolSize: 3, retryWrites: true });
      try {
        await client.connect();
        await client.db("suwasiri").command({ ping: 1 });
        this.clients[name] = client;
        this.states[name] = name === "local" ? "Connected · local MongoDB" : "Connected · MongoDB cloud";
      } catch (error) {
        this.states[name] = name === "local" ? "Unavailable · local file database active" : "Offline · changes will sync later";
        await client.close().catch(() => {});
      }
    }
  }

  status() { return { localMongo: this.states.local, cloudMongo: this.states.cloud, mode: "Local-first · automatic MongoDB sync", syncedAt: this.syncedAt || null }; }

  async maintain(store) {
    let reconnect = false;
    for (const name of ["local", "cloud"]) {
      const uri = name === "local" ? this.config.localUri : this.config.cloudUri;
      if (!uri) continue;
      const current = this.clients[name];
      if (current) {
        try { await current.db("suwasiri").command({ ping: 1 }); }
        catch { await current.close().catch(() => {}); this.clients[name] = null; reconnect = true; }
      } else reconnect = true;
    }
    if (reconnect) {
      for (const [name, uri] of [["local", this.config.localUri], ["cloud", this.config.cloudUri]]) {
        if (!uri || this.clients[name]) continue;
        const client = new MongoClient(uri, { serverSelectionTimeoutMS: 1800, connectTimeoutMS: 1800, maxPoolSize: 3, retryWrites: true });
        try { await client.connect(); await client.db("suwasiri").command({ ping: 1 }); this.clients[name] = client; this.states[name] = name === "local" ? "Connected · local MongoDB" : "Connected · MongoDB cloud"; }
        catch { this.states[name] = name === "local" ? "Unavailable · local file database active" : "Offline · changes will sync later"; await client.close().catch(() => {}); }
      }
    }
    await this.sync(store);
  }

  async resetFromLocal(store) {
    const snapshot = store.snapshot();
    for (const [name, client] of Object.entries(this.clients)) {
      if (!client) continue;
      const db = client.db("suwasiri");
      for (const collection of COLLECTIONS) {
        await db.collection(collection).deleteMany({});
        const operations = snapshot[collection].map((row) => ({ insertOne: { document: row } }));
        if (operations.length) await db.collection(collection).bulkWrite(operations, { ordered: false });
      }
      this.states[name] = name === "local" ? "Connected · local MongoDB" : "Connected · MongoDB cloud";
    }
    this.syncedAt = new Date().toISOString();
  }

  async sync(store) {
    if (this.running) return;
    this.running = true;
    try {
      const connected = Object.entries(this.clients).filter(([, client]) => client);
      if (!connected.length) return;
      const merged = store.snapshot();
      for (const [name, client] of connected) {
        for (const collection of COLLECTIONS) {
          let rows = [];
          try { rows = await client.db("suwasiri").collection(collection).find({}).toArray(); }
          catch (error) { this.states[name] = `Sync paused · ${error.message.slice(0, 80)}`; continue; }
          for (const row of rows) {
            row.id = row.id || String(row._id || "");
            delete row._id;
            if (!row.id) continue;
            const current = merged[collection].find((entry) => entry.id === row.id);
            if (!current) merged[collection].push(row);
            else if (new Date(row.updatedAt || row.createdAt || 0) > new Date(current.updatedAt || current.createdAt || 0)) Object.assign(current, row);
          }
        }
      }
      await store.transaction((draft) => { for (const name of COLLECTIONS) draft[name] = merged[name]; return true; });
      for (const [name, client] of connected) {
        try {
          const db = client.db("suwasiri");
          for (const collection of COLLECTIONS) {
            const operations = merged[collection].map((row) => ({ updateOne: { filter: { id: row.id }, update: { $set: row }, upsert: true } }));
            if (operations.length) await db.collection(collection).bulkWrite(operations, { ordered: false });
          }
          this.states[name] = name === "local" ? "Connected · local MongoDB" : "Connected · MongoDB cloud";
        } catch (error) { this.states[name] = `Sync paused · ${error.message.slice(0, 80)}`; }
      }
      this.syncedAt = new Date().toISOString();
    } finally { this.running = false; }
  }

  redactedSettings() { return { localUri: this.config.localUri, cloudConfigured: Boolean(this.config.cloudUri), ...this.status() }; }
}

module.exports = { MongoSync };
