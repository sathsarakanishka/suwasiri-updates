const { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Store } = require("./store");
const { MongoSync } = require("./mongo-sync");
const { Mailer } = require("./mailer");
const { WhatsAppDelivery } = require("./whatsapp");
const { UpdateManager } = require("./updater");
const { createServer } = require("./server");

let serverInstance;
let mongo;
let mailer;
let whatsapp;
let updateManager;
let storeInstance;
let syncTimer;
let shutdownStarted = false;
const savedInvoicePdfs = new Set();
const hasSingleInstanceLock = app.requestSingleInstanceLock();

function assertLocalAppFrame(event) {
  try {
    if (!serverInstance?.url || new URL(event.senderFrame.url).origin !== new URL(serverInstance.url).origin) throw new Error();
  } catch { throw new Error("This action is only available in the Suwasiri desktop app."); }
}

ipcMain.handle("save-invoice-pdf", async (event, input = {}) => {
  assertLocalAppFrame(event);
  const bytes = input.bytes instanceof ArrayBuffer ? Buffer.from(input.bytes) : Buffer.from(input.bytes || []);
  if (!bytes.length || bytes.length > 20_000_000) throw new Error("The invoice PDF is empty or too large to save.");
  let fileName = path.basename(String(input.fileName || "invoice.pdf")).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  if (!fileName.toLowerCase().endsWith(".pdf")) fileName += ".pdf";
  const window = BrowserWindow.fromWebContents(event.sender);
  if (!window) throw new Error("The Suwasiri window is no longer available.");
  const result = await dialog.showSaveDialog(window, {
    title: "Save invoice PDF",
    defaultPath: path.join(app.getPath("downloads"), fileName),
    buttonLabel: "Save PDF",
    filters: [{ name: "PDF document", extensions: ["pdf"] }]
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  await fs.writeFile(result.filePath, bytes);
  savedInvoicePdfs.add(path.resolve(result.filePath));
  return { canceled: false, filePath: result.filePath };
});

ipcMain.handle("reveal-invoice-pdf", async (event, filePath) => {
  assertLocalAppFrame(event);
  const resolved = path.resolve(String(filePath || ""));
  if (!savedInvoicePdfs.has(resolved)) throw new Error("Save the invoice PDF from this app before revealing it.");
  await fs.access(resolved);
  shell.showItemInFolder(resolved);
  return { revealed: true };
});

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
  whatsapp = new WhatsAppDelivery(app.getPath("userData"), safeStorage);
  await whatsapp.init();
  updateManager = new UpdateManager(app.getPath("userData"), app.isPackaged);
  await updateManager.init();
  serverInstance = await createServer({ store, mongo, mailer, whatsapp, updater: updateManager });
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
