const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const seedServices = require("./services");

const COLLECTIONS = ["users", "patients", "doctors", "appointments", "services", "medicines", "medicineBatches", "prescriptions", "treatmentPlans", "visits", "invoices", "stockMovements", "auditLog"];
const ENCRYPTED_PREFIX = "SUWASIRI-ENC1\n";
const emptyData = () => Object.fromEntries(COLLECTIONS.map((name) => [name, []]));

class Store {
  constructor(userDataPath, safeStorage) {
    this.userDataPath = userDataPath;
    this.file = path.join(userDataPath, "suwasiri-data.sdb");
    this.backupDir = path.join(userDataPath, "backups");
    this.deviceFile = path.join(userDataPath, "device-id");
    this.safeStorage = safeStorage;
    this.data = emptyData();
    this.queue = Promise.resolve();
  }

  async init() {
    if (process.platform === "win32" && !this.safeStorage?.isEncryptionAvailable()) throw new Error("Windows secure storage is unavailable, so the local patient database cannot be opened safely.");
    await fs.mkdir(this.userDataPath, { recursive: true });
    await fs.mkdir(this.backupDir, { recursive: true });
    try { this.deviceId = (await fs.readFile(this.deviceFile, "utf8")).trim(); }
    catch (error) { if (error.code !== "ENOENT") throw error; this.deviceId = randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase(); await fs.writeFile(this.deviceFile, this.deviceId, "utf8"); }
    try {
      const raw = await fs.readFile(this.file, "utf8");
      const loaded = this.decodeBackup(raw);
      if (loaded.version !== 1 || !loaded.data || typeof loaded.data !== "object") throw new Error("Unsupported data file");
      this.data = emptyData();
      let migrated = false;
      for (const name of COLLECTIONS) {
        this.data[name] = Array.isArray(loaded.data[name]) ? loaded.data[name] : [];
        if (!Array.isArray(loaded.data[name])) migrated = true;
      }
      const medicineIdsWithBatches = new Set(this.data.medicineBatches.map((batch) => batch.medicineId));
      for (const medicine of this.data.medicines) {
        if (Number(medicine.onHand) > 0 && !medicineIdsWithBatches.has(medicine.id)) {
          const now = new Date().toISOString();
          this.data.medicineBatches.push({ id: randomUUID(), medicineId: medicine.id, batchNo: "Opening balance", expiryDate: "", expiryUnknown: true, supplier: "Legacy stock", unitCost: Number(medicine.costPrice) || 0, receivedQuantity: Number(medicine.onHand), remaining: Number(medicine.onHand), receivedAt: now, createdAt: now, updatedAt: now });
          medicineIdsWithBatches.add(medicine.id);
          migrated = true;
        }
      }
      if ((!raw.startsWith(ENCRYPTED_PREFIX) && this.safeStorage?.isEncryptionAvailable()) || migrated) await this.persist(this.data);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      this.data.services = seedServices;
      const seededAt = new Date().toISOString();
      this.data.doctors = [
        { id: "doc-ramani-mangala", name: "Dr. Ramani Mangala", registrationNo: "11485", consultationFee: 0, phone: "", active: true, createdAt: seededAt, updatedAt: seededAt },
        { id: "doc-ap-amarathunga", name: "Dr. A. P. Amarathunga", registrationNo: "10790", consultationFee: 0, phone: "076 667 7779", active: true, createdAt: seededAt, updatedAt: seededAt }
      ];
      await this.persist(this.data);
    }
  }

  snapshot() { return structuredClone(this.data); }
  get(name, includeDeleted = false) {
    const rows = this.data[name] || [];
    return structuredClone(includeDeleted ? rows : rows.filter((row) => !row.deletedAt));
  }

  async transaction(callback) {
    const run = this.queue.then(async () => {
      const draft = structuredClone(this.data);
      const result = await callback(draft);
      await this.persist(draft);
      this.data = draft;
      await this.createDailyBackup();
      return structuredClone(result);
    });
    this.queue = run.catch(() => {});
    return run;
  }

  async persist(data) {
    const temp = `${this.file}.${randomUUID()}.tmp`;
    await fs.writeFile(temp, this.encodeData(data), "utf8");
    await fs.rename(temp, this.file);
  }

  async createDailyBackup(force = false) {
    if (!this.data.users.some((user) => user.role === "admin" && user.active && !user.deletedAt)) return;
    const day = new Date().toISOString().slice(0, 10);
    const target = path.join(this.backupDir, `suwasiri-${day}.sdb`);
    if (!force) { try { await fs.access(target); return; } catch {} }
    await fs.writeFile(target, this.encodeData(this.data), "utf8");
    const files = (await fs.readdir(this.backupDir)).filter((file) => file.endsWith(".sdb")).sort().reverse();
    await Promise.all(files.slice(30).map((file) => fs.unlink(path.join(this.backupDir, file)).catch(() => {})));
  }

  encodeData(data) {
    const text = JSON.stringify({ version: 1, savedAt: new Date().toISOString(), data }, null, 2);
    if (this.safeStorage?.isEncryptionAvailable()) return ENCRYPTED_PREFIX + this.safeStorage.encryptString(text).toString("base64");
    return text;
  }

  decodeBackup(raw) {
    const text = raw.startsWith(ENCRYPTED_PREFIX)
      ? this.safeStorage.decryptString(Buffer.from(raw.slice(ENCRYPTED_PREFIX.length).trim(), "base64"))
      : raw;
    return JSON.parse(text);
  }

  async createPreRestoreBackup() {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const target = path.join(this.backupDir, `suwasiri-pre-restore-${stamp}.sdb`);
    await fs.writeFile(target, this.encodeData(this.data), "utf8");
  }

  async restore(payload) {
    if (!payload || payload.version !== 1 || !payload.data || typeof payload.data !== "object") throw new Error("This is not a Suwasiri backup file.");
    const next = emptyData();
    const optionalCollections = new Set(["medicineBatches", "prescriptions", "treatmentPlans"]);
    for (const name of COLLECTIONS) {
      if (!Array.isArray(payload.data[name]) && !optionalCollections.has(name)) throw new Error(`Backup is missing the ${name} data.`);
      next[name] = Array.isArray(payload.data[name]) ? payload.data[name] : [];
    }
    const batchMedicineIds = new Set(next.medicineBatches.map((batch) => batch.medicineId));
    for (const medicine of next.medicines) {
      if (Number(medicine.onHand) > 0 && !batchMedicineIds.has(medicine.id)) {
        const now = new Date().toISOString();
        next.medicineBatches.push({ id: randomUUID(), medicineId: medicine.id, batchNo: "Opening balance", expiryDate: "", expiryUnknown: true, supplier: "Restored legacy stock", unitCost: Number(medicine.costPrice) || 0, receivedQuantity: Number(medicine.onHand), remaining: Number(medicine.onHand), receivedAt: now, createdAt: now, updatedAt: now });
        batchMedicineIds.add(medicine.id);
      }
    }
    if (!next.users.some((user) => user.role === "admin" && user.active && !user.deletedAt)) throw new Error("The backup must contain an active administrator account.");
    await this.transaction((draft) => { for (const name of COLLECTIONS) draft[name] = next[name]; return true; });
    await this.createDailyBackup(true);
  }
}

module.exports = { Store, COLLECTIONS };
