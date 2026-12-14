const fs = require("node:fs/promises");
const path = require("node:path");
const { autoUpdater } = require("electron-updater");

class UpdateManager {
  constructor(userDataPath, packaged) {
    this.settingsPath = path.join(userDataPath, "updates.json");
    this.packaged = packaged;
    this.defaultFeedUrl = "https://github.com/sathsarakanishka/suwasiri-updates";
    this.feedUrl = "";
    this.state = { phase: packaged ? "unconfigured" : "development", percent: 0, version: "", message: "" };

    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.logger = { info: (...args) => console.info("Updater:", ...args), warn: (...args) => console.warn("Updater:", ...args), error: (...args) => console.error("Updater:", ...args), debug: () => {} };
    autoUpdater.on("checking-for-update", () => { this.state = { ...this.state, phase: "checking", percent: 0, message: "Checking the update feed…" }; });
    autoUpdater.on("update-available", (info) => { this.state = { ...this.state, phase: "available", version: info.version || "", percent: 0, message: `Version ${info.version || "new"} is available.` }; });
    autoUpdater.on("update-not-available", (info) => { this.state = { ...this.state, phase: "up-to-date", version: info.version || "", percent: 0, message: "This computer already has the latest version." }; });
    autoUpdater.on("download-progress", (progress) => { this.state = { ...this.state, phase: "downloading", percent: Math.max(0, Math.min(100, Math.round(progress.percent || 0))), message: `Downloading update · ${Math.max(0, Math.min(100, Math.round(progress.percent || 0)))}%` }; });
    autoUpdater.on("update-downloaded", (info) => { this.state = { ...this.state, phase: "downloaded", version: info.version || this.state.version, percent: 100, message: `Version ${info.version || "update"} is ready to install. Restart the app to apply it.` }; });
    autoUpdater.on("error", (error) => { this.state = { ...this.state, phase: "error", percent: 0, message: String(error?.message || "Update failed.").slice(0, 500) }; });
  }

  async init() {
    let hasSavedSettings = false;
    try {
      const saved = JSON.parse(await fs.readFile(this.settingsPath, "utf8"));
      this.feedUrl = this.normalizeFeedUrl(saved.feedUrl ?? "");
      hasSavedSettings = true;
    } catch (error) {
      if (error.code !== "ENOENT") console.warn("Could not load update settings:", error.message);
    }
    if (!hasSavedSettings && this.packaged) this.feedUrl = this.normalizeFeedUrl(this.defaultFeedUrl);
    if (this.feedUrl) this.configureFeed();
    if (this.packaged && this.feedUrl) this.state = { ...this.state, phase: "ready", message: "Update feed configured." };
    return this.status();
  }

  normalizeFeedUrl(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    let url;
    try { url = new URL(raw); } catch { throw new Error("Enter a valid HTTPS update feed URL."); }
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("Update feeds must use a plain HTTPS URL without a username, password, query or fragment.");
    if (url.hostname.toLowerCase() === "github.com") {
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts.length === 2) {
        const owner = parts[0]; const repo = parts[1].replace(/\.git$/i, "");
        if (/^[A-Za-z0-9_.-]+$/.test(owner) && /^[A-Za-z0-9_.-]+$/.test(repo)) return `https://github.com/${owner}/${repo}`;
      }
    }
    return url.href.endsWith("/") ? url.href : `${url.href}/`;
  }

  configureFeed() {
    const url = new URL(this.feedUrl);
    const parts = url.pathname.split("/").filter(Boolean);
    if (url.hostname.toLowerCase() === "github.com" && parts.length === 2) {
      autoUpdater.setFeedURL({ provider: "github", owner: parts[0], repo: parts[1] });
      return;
    }
    autoUpdater.setFeedURL({ provider: "generic", url: this.feedUrl });
  }

  async save(input = {}) {
    const feedUrl = this.normalizeFeedUrl(input.feedUrl);
    await fs.mkdir(path.dirname(this.settingsPath), { recursive: true });
    await fs.writeFile(this.settingsPath, JSON.stringify({ feedUrl }, null, 2), "utf8");
    this.feedUrl = feedUrl;
    if (feedUrl) this.configureFeed();
    this.state = {
      ...this.state,
      phase: this.packaged ? (feedUrl ? "ready" : "unconfigured") : "development",
      percent: 0,
      message: this.packaged ? (feedUrl ? "Update feed saved. Check for updates when ready." : "No update feed is configured.") : "Updates are available only in the installed desktop app."
    };
    return this.status();
  }

  status() {
    return { ...this.state, configured: Boolean(this.feedUrl), feedUrl: this.feedUrl, packaged: this.packaged };
  }

  check() {
    if (!this.packaged) { this.state = { ...this.state, phase: "development", message: "Updates are available only in the installed desktop app." }; return this.status(); }
    if (!this.feedUrl) { this.state = { ...this.state, phase: "unconfigured", message: "Set an HTTPS update feed URL first." }; return this.status(); }
    if (["checking", "downloading"].includes(this.state.phase)) return this.status();
    this.state = { ...this.state, phase: "checking", percent: 0, message: "Checking the update feed…" };
    autoUpdater.checkForUpdates().catch((error) => {
      this.state = { ...this.state, phase: "error", percent: 0, message: String(error?.message || "Update check failed.").slice(0, 500) };
    });
    return this.status();
  }

  download() {
    if (this.state.phase !== "available") throw new Error("Check for an available update before downloading it.");
    this.state = { ...this.state, phase: "downloading", percent: 0, message: "Starting update download…" };
    autoUpdater.downloadUpdate().catch((error) => {
      this.state = { ...this.state, phase: "error", percent: 0, message: String(error?.message || "Update download failed.").slice(0, 500) };
    });
    return this.status();
  }

  install() {
    if (this.state.phase !== "downloaded") throw new Error("Download the update before installing it.");
    this.state = { ...this.state, phase: "installing", message: "Restarting to install the update…" };
    setTimeout(() => autoUpdater.quitAndInstall(false, true), 500);
    return this.status();
  }
}

module.exports = { UpdateManager };
