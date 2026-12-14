const fs = require("node:fs/promises");
const path = require("node:path");
const nodemailer = require("nodemailer");

class Mailer {
  constructor(userDataPath, safeStorage) {
    this.file = path.join(userDataPath, "email-settings.json");
    this.safeStorage = safeStorage;
    this.config = { host: "", port: 587, secure: false, username: "", password: "", fromEmail: "", fromName: "Suwasiri Ayurveda Center" };
    this.lastError = "";
  }

  async init() {
    try {
      const saved = JSON.parse(await fs.readFile(this.file, "utf8"));
      const decrypt = (value) => value ? this.safeStorage.decryptString(Buffer.from(value, "base64")) : "";
      this.config = { ...this.config, ...saved, password: decrypt(saved.password) };
    } catch (error) { if (error.code !== "ENOENT") console.error("Could not read email settings:", error.message); }
  }

  status() {
    const { password, ...safe } = this.config;
    return { ...safe, configured: Boolean(safe.host && safe.fromEmail), hasPassword: Boolean(password), lastError: this.lastError };
  }

  async save(input) {
    const host = String(input.host || "").trim();
    const port = Math.round(Number(input.port) || 0);
    const username = String(input.username || "").trim();
    const fromEmail = String(input.fromEmail || "").trim();
    const fromName = String(input.fromName || "Suwasiri Ayurveda Center").trim();
    const secure = input.secure === true;
    const password = String(input.password || "") || this.config.password;
    if (!host || !/^[a-z0-9.-]{1,253}$/i.test(host)) throw new Error("Enter a valid SMTP server host.");
    if (port < 1 || port > 65535) throw new Error("Enter a valid SMTP port.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromEmail)) throw new Error("Enter a valid sender email address.");
    if (username && !password) throw new Error("Enter the SMTP password for this account.");
    if (!this.safeStorage.isEncryptionAvailable()) throw new Error("Secure credential storage is unavailable on this Windows account.");
    this.config = { host, port, secure, username, password, fromEmail, fromName: fromName || "Suwasiri Ayurveda Center" };
    await fs.writeFile(this.file, JSON.stringify({ ...this.config, password: password ? this.safeStorage.encryptString(password).toString("base64") : "" }, null, 2), "utf8");
    this.lastError = "";
  }

  transport() {
    if (!this.config.host || !this.config.fromEmail) throw new Error("Configure SMTP under Data & backups before sending email.");
    return nodemailer.createTransport({
      host: this.config.host,
      port: this.config.port,
      secure: this.config.secure,
      auth: this.config.username ? { user: this.config.username, pass: this.config.password } : undefined,
      connectionTimeout: 15000,
      greetingTimeout: 10000,
      socketTimeout: 20000
    });
  }

  async verify() {
    const transport = this.transport();
    try { await transport.verify(); this.lastError = ""; return true; }
    catch (error) { this.lastError = error.message.slice(0, 240); throw new Error(`SMTP connection check failed: ${this.lastError}`); }
    finally { transport.close(); }
  }

  async send({ to, subject, text, html, attachments = [] }) {
    const transport = this.transport();
    try {
      const result = await transport.sendMail({
        from: { name: this.config.fromName, address: this.config.fromEmail },
        to,
        subject,
        text,
        html,
        attachments
      });
      this.lastError = "";
      return { messageId: result.messageId };
    } catch (error) {
      this.lastError = error.message.slice(0, 240);
      throw new Error(`Email delivery failed: ${this.lastError}`);
    } finally { transport.close(); }
  }
}

module.exports = { Mailer };
