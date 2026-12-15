const fs = require("node:fs/promises");
const path = require("node:path");

class WhatsAppDelivery {
  constructor(userDataPath, safeStorage) {
    this.file = path.join(userDataPath, "whatsapp-settings.json");
    this.safeStorage = safeStorage;
    this.config = { phoneNumberId: "", accessToken: "", apiVersion: "v27.0", templateName: "suwasiri_bill_receipt", language: "en_US" };
    this.lastError = "";
    this.businessPhone = "";
  }

  async init() {
    try {
      const saved = JSON.parse(await fs.readFile(this.file, "utf8"));
      const accessToken = saved.accessToken ? this.safeStorage.decryptString(Buffer.from(saved.accessToken, "base64")) : "";
      this.config = { ...this.config, ...saved, accessToken };
    } catch (error) { if (error.code !== "ENOENT") console.error("Could not read WhatsApp settings:", error.message); }
  }

  status() {
    return {
      phoneNumberId: this.config.phoneNumberId,
      apiVersion: this.config.apiVersion,
      templateName: this.config.templateName,
      language: this.config.language,
      configured: Boolean(this.config.phoneNumberId && this.config.accessToken && this.config.templateName && this.config.language),
      hasToken: Boolean(this.config.accessToken),
      businessPhone: this.businessPhone,
      lastError: this.lastError
    };
  }

  async save(input) {
    const phoneNumberId = String(input.phoneNumberId || "").trim();
    const apiVersion = String(input.apiVersion || "v27.0").trim();
    const templateName = String(input.templateName || "").trim().toLowerCase();
    const language = String(input.language || "en_US").trim();
    const accessToken = String(input.accessToken || "") || this.config.accessToken;
    if (!/^\d{5,30}$/.test(phoneNumberId)) throw new Error("Enter the numeric WhatsApp Phone Number ID from Meta Business settings.");
    if (!/^v\d+\.0$/.test(apiVersion)) throw new Error("API version must look like v27.0.");
    if (!/^[a-z0-9_]{2,128}$/.test(templateName)) throw new Error("Template name must use lowercase letters, numbers and underscores.");
    if (!/^[a-z]{2,3}_[A-Z]{2}$/.test(language)) throw new Error("Language code must look like en_US.");
    if (!accessToken) throw new Error("Enter a WhatsApp Cloud API access token.");
    if (!this.safeStorage?.isEncryptionAvailable()) throw new Error("Secure credential storage is unavailable on this Windows account.");
    this.config = { phoneNumberId, apiVersion, templateName, language, accessToken };
    const encrypted = this.safeStorage.encryptString(accessToken).toString("base64");
    await fs.writeFile(this.file, JSON.stringify({ ...this.config, accessToken: encrypted }, null, 2), "utf8");
    this.lastError = "";
  }

  async request(pathname, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await fetch(`https://graph.facebook.com/${this.config.apiVersion}/${pathname}`, {
        ...options,
        headers: { Authorization: `Bearer ${this.config.accessToken}`, ...(options.headers || {}) },
        signal: controller.signal
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const code = Number(payload?.error?.code || 0);
        let message = String(payload?.error?.message || `Meta returned HTTP ${response.status}.`).replace(/[\r\n\t]/g, " ").slice(0, 240);
        if (code === 133010) message = "Meta says the clinic’s WhatsApp sender number is not registered for Cloud API (error 133010). Open Data & backups → WhatsApp bill delivery and register the sender with its six-digit registration PIN. Check that the saved Phone Number ID belongs to the clinic’s sending number.";
        else if (code === 133005) message = "Meta rejected the six-digit WhatsApp sender registration PIN (error 133005). Check the PIN set for this business number.";
        else if (code === 133015) message = "Meta asked to wait before registering this WhatsApp number (error 133015). Wait a few minutes before retrying.";
        else if (code === 133016) message = "Meta blocked another WhatsApp number registration attempt because there were too many recent attempts (error 133016). Stop retrying and follow the wait time shown in Meta.";
        else if (code === 200) message = `${message} Check that the saved access token has the required WhatsApp permissions.`;
        else if (code) message = `${message} (Meta error ${code})`;
        this.lastError = message.slice(0, 500);
        throw new Error(message);
      }
      return payload;
    } catch (error) {
      if (error.name === "AbortError") throw new Error("WhatsApp request timed out. Check the internet connection and try again.");
      if (error instanceof TypeError) throw new Error("WhatsApp could not connect to Meta. Check the internet connection and firewall.");
      throw error;
    } finally { clearTimeout(timer); }
  }

  async verify() {
    if (!this.config.phoneNumberId || !this.config.accessToken) throw new Error("Set the WhatsApp Phone Number ID and access token first.");
    try {
      const result = await this.request(`${encodeURIComponent(this.config.phoneNumberId)}?fields=id,display_phone_number,verified_name`);
      this.businessPhone = String(result.display_phone_number || result.verified_name || "");
      this.lastError = "";
      return true;
    } catch (error) {
      this.lastError = error.message.slice(0, 240);
      throw new Error(`WhatsApp connection check failed: ${this.lastError}`);
    }
  }

  async register(pin) {
    if (!this.config.phoneNumberId || !this.config.accessToken) throw new Error("Save the WhatsApp Phone Number ID and access token first.");
    const registrationPin = String(pin || "").trim();
    if (!/^\d{6}$/.test(registrationPin)) throw new Error("Enter a six-digit WhatsApp sender registration PIN.");
    try {
      const result = await this.request(`${encodeURIComponent(this.config.phoneNumberId)}/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", pin: registrationPin })
      });
      if (result.success !== true) throw new Error("Meta did not confirm registration of the WhatsApp sender number.");
      this.lastError = "";
      await this.verify();
      return true;
    } catch (error) {
      this.lastError = String(error.message || error).slice(0, 500);
      throw error;
    }
  }

  async sendBill({ to, pdf, filename, patientName, invoiceNo, total }) {
    if (!this.status().configured) throw new Error("Configure WhatsApp Cloud API under Data & backups before sending bills.");
    const recipient = String(to || "").replace(/\D/g, "");
    if (!/^[1-9]\d{7,14}$/.test(recipient)) throw new Error("The patient phone number must include its country code, for example 94712345678.");
    if (!Buffer.isBuffer(pdf) || !pdf.length || pdf.length > 20_000_000) throw new Error("Invoice PDF is empty or exceeds 20 MB.");
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    form.append("type", "application/pdf");
    form.append("file", new Blob([pdf], { type: "application/pdf" }), filename);
    const uploaded = await this.request(`${encodeURIComponent(this.config.phoneNumberId)}/media`, { method: "POST", body: form });
    if (!uploaded.id) throw new Error("Meta did not return an uploaded document ID.");

    const body = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: recipient,
      type: "template",
      template: {
        name: this.config.templateName,
        language: { code: this.config.language },
        components: [
          { type: "header", parameters: [{ type: "document", document: { id: uploaded.id, filename } }] },
          { type: "body", parameters: [
            { type: "text", text: String(patientName).slice(0, 200) },
            { type: "text", text: String(invoiceNo).slice(0, 100) },
            { type: "text", text: `Rs ${new Intl.NumberFormat("en-LK", { maximumFractionDigits: 2 }).format(Number(total) || 0)}` }
          ] }
        ]
      }
    };
    const sent = await this.request(`${encodeURIComponent(this.config.phoneNumberId)}/messages`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const messageId = sent.messages?.[0]?.id;
    if (!messageId) throw new Error("Meta accepted the request without returning a WhatsApp message ID.");
    this.lastError = "";
    return { messageId, mediaId: uploaded.id };
  }
}

module.exports = { WhatsAppDelivery };
