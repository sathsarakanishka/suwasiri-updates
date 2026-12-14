const { app, BrowserWindow, safeStorage, shell } = require("electron");
const path = require("node:path");
const { Store } = require("./store");
const { MongoSync } = require("./mongo-sync");
const { Mailer } = require("./mailer");
const { UpdateManager } = require("./updater");
const { createServer } = require("./server");

let serverInstance;
let mongo;
let mailer;
let updateManager;
let storeInstance;
let syncTimer;
let shutdownStarted = false;
const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) app.quit();
else app.on("second-instance", () => BrowserWindow.getAllWindows()[0]?.focus());

async function createWindow() {
  await app.whenReady();
  app.setAppUserModelId("lk.suwasiri.ayurveda");
  const store = new Store(app.getPath("userData"), safeStorage);
  storeInstance = store;
  await store.init();
  mongo = new MongoSync(app.getPath("userData"), safeStorage);
  await mongo.init();
  await mongo.sync(store);
  await store.createDailyBackup();
  mailer = new Mailer(app.getPath("userData"), safeStorage);
  await mailer.init();
  updateManager = new UpdateManager(app.getPath("userData"), app.isPackaged);
  await updateManager.init();
  serverInstance = await createServer({ store, mongo, mailer, updater: updateManager });
  syncTimer = setInterval(() => mongo.maintain(store).catch((error) => console.error("MongoDB sync failed:", error.message)), 30_000);
  const window = new BrowserWindow({
    width: 1440, height: 940, minWidth: 1080, minHeight: 700,
    backgroundColor: "#f6f8f2", title: "Suwasiri Ayurveda Center",
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  window.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith("https://")) shell.openExternal(url); return { action: "deny" }; });
  await window.loadURL(serverInstance.url);
  if (app.isPackaged && updateManager.status().configured) setTimeout(() => updateManager.check(), 12_000);
}

if (hasSingleInstanceLock) app.whenReady().then(createWindow).catch((error) => { console.error(error); app.quit(); });
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("before-quit", (event) => {
  if (shutdownStarted) return;
  event.preventDefault(); shutdownStarted = true; clearInterval(syncTimer);
  (async () => {
    if (storeInstance) await storeInstance.createDailyBackup(true);
    if (serverInstance) await serverInstance.close();
    if (mongo) await mongo.close();
  })().catch((error) => console.error("Shutdown cleanup failed:", error.message)).finally(() => app.quit());
});
app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow().catch(console.error); });
