const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } = require("node:crypto");
const PDFDocument = require("pdfkit");
const { hashPassword, verifyPassword } = require("./security");
const { COLLECTIONS } = require("./store");

const STATIC = path.join(__dirname, "public");
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".ico": "image/x-icon" };
const ROLES = ["admin", "doctor", "receptionist", "pharmacist"];
const staffFull = (role) => ["admin", "doctor"].includes(role);
const READ = {
  users: ["admin", "doctor"], patients: ROLES, doctors: ROLES, appointments: ["admin", "doctor", "receptionist"],
  services: ROLES, medicines: ROLES, medicineBatches: ROLES, prescriptions: ["admin", "doctor", "pharmacist"], treatmentPlans: ROLES, visits: ["admin", "doctor"],
  invoices: ["admin", "doctor", "receptionist"], stockMovements: ["admin", "doctor", "pharmacist"], auditLog: ["admin", "doctor"]
};
const WRITE = {
  users: ["admin", "doctor"], patients: ["admin", "doctor", "receptionist"], doctors: ["admin", "doctor"],
  appointments: ["admin", "doctor", "receptionist"], services: ["admin", "doctor"], medicines: ["admin", "doctor", "pharmacist"],
  prescriptions: ["admin", "doctor"], treatmentPlans: ["admin", "doctor"], visits: ["admin", "doctor"], invoices: ["admin", "doctor", "receptionist"]
};
const FIELDS = {
  users: ["name", "username", "role", "active"], patients: ["name", "phone", "email", "gender", "dateOfBirth", "residency", "address", "emergencyContact", "allergies", "medicalConditions", "currentMedications", "consentStatus", "whatsappOptIn", "notes", "active"],
  doctors: ["name", "registrationNo", "phone", "consultationFee", "active"], appointments: ["patientId", "doctorId", "serviceIds", "treatmentPlanId", "dateTime", "status", "notes"],
  services: ["name", "durationMinutes", "localPrice", "foreignMultiplier", "active"], medicines: ["name", "sku", "category", "unit", "sellingPrice", "costPrice", "reorderLevel", "active", "notes"],
  prescriptions: ["patientId", "doctorId", "visitId", "items", "notes"],
  treatmentPlans: ["patientId", "doctorId", "serviceIds", "goalSessions", "frequency", "startDate", "status", "notes"],
  visits: ["patientId", "doctorId", "appointmentId", "visitDate", "chiefComplaint", "bloodPressure", "pulse", "temperatureC", "weightKg", "diagnosis", "treatmentPlan", "notes"],
  invoices: [], stockMovements: [], auditLog: []
};
const userSessions = new Map();
const loginFailures = new Map();

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(body), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(body);
}

async function bodyJson(req, limit = 2_000_000) {
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw Object.assign(new Error("Request is too large."), { status: 413 }); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Object.assign(new Error("Request must contain valid JSON."), { status: 400 }); }
}

function publicUser(user) {
  const { passwordHash, ...safe } = user;
  return safe;
}

function price(value, label) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000_000) throw new Error(`${label} must be a valid positive amount.`);
  return Math.round(amount * 100) / 100;
}

function normalizeVerificationPhone(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = `94${digits.slice(1)}`;
  else if (digits.length === 9) digits = `94${digits}`;
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : "";
}

function validateVitals(record) {
  record.bloodPressure = String(record.bloodPressure || "").trim().slice(0, 20);
  for (const [field, label, min, max] of [["pulse", "Pulse", 0, 300], ["temperatureC", "Temperature", 20, 50], ["weightKg", "Weight", 0, 500]]) {
    if (record[field] === "" || record[field] == null) { record[field] = ""; continue; }
    const value = Number(record[field]);
    if (!Number.isFinite(value) || value <= min || value > max) throw new Error(`${label} is outside the supported range.`);
    record[field] = value;
  }
}

function normalizePatientSafety(record) {
  for (const field of ["allergies", "medicalConditions", "currentMedications", "emergencyContact", "notes"]) record[field] = String(record[field] || "").trim().slice(0, 2000);
  record.consentStatus = String(record.consentStatus || "unknown");
  if (!["unknown", "signed", "declined"].includes(record.consentStatus)) throw new Error("Choose a valid consent status.");
}

const html = (value = "") => String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
const lkr = (value = 0) => `Rs ${new Intl.NumberFormat("en-LK", { maximumFractionDigits: 2 }).format(Number(value) || 0)}`;
const pdfText = (value = "") => String(value).replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");

function batchExpired(batch, date = new Date()) {
  return Boolean(batch.expiryDate && batch.expiryDate < date.toISOString().slice(0, 10));
}

function availableMedicineStock(data, medicineId, date = new Date()) {
  const batches = (data.medicineBatches || []).filter((batch) => batch.medicineId === medicineId && !batch.deletedAt);
  if (!batches.length) return Number((data.medicines || []).find((item) => item.id === medicineId)?.onHand) || 0;
  return batches.filter((batch) => Number(batch.remaining) > 0 && !batch.expiryUnknown && !batchExpired(batch, date)).reduce((sum, batch) => sum + Number(batch.remaining), 0);
}

function allocateMedicineBatches(data, medicineId, quantity, options = {}) {
  const allBatches = (data.medicineBatches || []).filter((batch) => batch.medicineId === medicineId && !batch.deletedAt);
  const medicine = (data.medicines || []).find((item) => item.id === medicineId);
  if (!allBatches.length && Number(medicine?.onHand) > 0) {
    const now = new Date().toISOString();
    data.medicineBatches.push({ id: randomUUID(), medicineId, batchNo: "Legacy stock", expiryDate: "", supplier: "Imported stock", unitCost: Number(medicine.costPrice) || 0, receivedQuantity: Number(medicine.onHand), remaining: Number(medicine.onHand), receivedAt: now, createdAt: now, updatedAt: now });
  }
  const rows = (data.medicineBatches || []).filter((batch) => batch.medicineId === medicineId && !batch.deletedAt && Number(batch.remaining) > 0 && (options.allowExpired || (!batch.expiryUnknown && !batchExpired(batch))));
  rows.sort((a, b) => {
    const aExpiry = a.expiryDate || "9999-12-31"; const bExpiry = b.expiryDate || "9999-12-31";
    return aExpiry.localeCompare(bExpiry) || String(a.receivedAt || a.createdAt).localeCompare(String(b.receivedAt || b.createdAt));
  });
  const available = rows.reduce((sum, batch) => sum + Number(batch.remaining), 0);
  if (available < quantity) {
    throw new Error(`${medicine?.name || "Medicine"}: ${available} usable units remain${availableMedicineStock(data, medicineId) !== Number(medicine?.onHand) ? " after excluding expired stock" : ""}.`);
  }
  let left = quantity; const allocations = []; const now = new Date().toISOString();
  for (const batch of rows) {
    if (!left) break;
    const used = Math.min(left, Number(batch.remaining));
    batch.remaining -= used; batch.updatedAt = now; left -= used;
    allocations.push({ batchId: batch.id, batchNo: batch.batchNo, quantity: used });
  }
  return allocations;
}

function invoiceLines(invoice) {
  return [{ name: "Doctor consultation", quantity: 1, unitPrice: invoice.doctorFee, lineTotal: invoice.doctorFee }, ...(invoice.services || []), ...(invoice.medicines || [])];
}

function invoiceEmail(invoice, patient, clinic) {
  const refunded = (invoice.refunds || []).reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const lineRows = invoiceLines(invoice).filter((line) => line.lineTotal > 0).map((line) => { const directions = [line.dose, line.route, line.frequency, line.durationDays ? `${line.durationDays} days` : ""].filter(Boolean).join(" · "); return `<tr><td style="padding:10px;border-bottom:1px solid #e7ece3">${html(line.name)}${line.durationMinutes ? `<br><small>${line.durationMinutes} minutes</small>` : ""}${directions ? `<br><small>${html(directions)}</small>` : ""}</td><td style="padding:10px;border-bottom:1px solid #e7ece3;text-align:center">${line.quantity}</td><td style="padding:10px;border-bottom:1px solid #e7ece3;text-align:right">${lkr(line.unitPrice)}</td><td style="padding:10px;border-bottom:1px solid #e7ece3;text-align:right">${lkr(line.lineTotal)}</td></tr>`; }).join("");
  const textLines = invoiceLines(invoice).filter((line) => line.lineTotal > 0).map((line) => `${line.name} | ${line.quantity} × ${lkr(line.unitPrice)} | ${lkr(line.lineTotal)}`).join("\n");
  const text = `${clinic.name} - ${clinic.subtitle}\nInvoice ${invoice.invoiceNo}\nDate: ${new Date(invoice.createdAt).toLocaleString("en-LK")}\nPatient: ${patient.name} (${patient.patientNo})\nDoctor: ${invoice.doctorName} (${invoice.doctorRegistrationNo || "No. not listed"})\n\n${textLines}\n\nSubtotal: ${lkr(invoice.subtotal ?? invoice.total)}\nDiscount: ${lkr(invoice.discount || 0)}\nTotal: ${lkr(invoice.total)}\nPaid: ${lkr(invoice.paid)}\nRefunded: ${lkr(refunded)}\nBalance: ${lkr(invoice.balance)}\n\n${clinic.tagline}`;
  const body = `<div style="background:#f6f8f2;padding:28px;font-family:Arial,sans-serif;color:#1b2b20"><div style="max-width:700px;margin:auto;background:white;border:1px solid #e6ebe1;border-radius:12px;overflow:hidden"><div style="background:#173c23;color:white;padding:24px 28px"><div style="font-size:22px;font-weight:bold;letter-spacing:.08em">${html(clinic.name)}</div><div style="font-size:11px;letter-spacing:.13em;margin-top:5px">${html(clinic.subtitle)}</div></div><div style="padding:24px 28px"><p>Dear ${html(patient.name)},</p><p>Please find your bill details below. A PDF copy is attached for your records.</p><div style="font-size:13px;line-height:1.8"><strong>${html(invoice.invoiceNo)}</strong><br>${html(new Date(invoice.createdAt).toLocaleString("en-LK"))}<br>Doctor: ${html(invoice.doctorName)}${invoice.doctorRegistrationNo ? ` · Registration ${html(invoice.doctorRegistrationNo)}` : ""}</div><table style="width:100%;border-collapse:collapse;margin-top:20px;font-size:12px"><thead><tr style="background:#f1f5ec"><th style="padding:10px;text-align:left">Description</th><th style="padding:10px">Qty</th><th style="padding:10px;text-align:right">Unit price</th><th style="padding:10px;text-align:right">Amount</th></tr></thead><tbody>${lineRows}</tbody></table><table style="width:270px;margin:18px 0 0 auto;font-size:13px"><tr><td style="padding:5px">Subtotal</td><td style="padding:5px;text-align:right">${lkr(invoice.subtotal ?? invoice.total)}</td></tr><tr><td style="padding:5px">Discount</td><td style="padding:5px;text-align:right">${lkr(invoice.discount || 0)}</td></tr><tr><td style="padding:5px">Total</td><td style="padding:5px;text-align:right"><strong>${lkr(invoice.total)}</strong></td></tr><tr><td style="padding:5px">Paid</td><td style="padding:5px;text-align:right">${lkr(invoice.paid)}</td></tr><tr><td style="padding:8px 5px;border-top:1px solid #dce3d9"><strong>Balance</strong></td><td style="padding:8px 5px;border-top:1px solid #dce3d9;text-align:right"><strong>${lkr(invoice.balance)}</strong></td></tr></table><p style="margin-top:25px;font-size:12px;color:#71806f">${html(clinic.tagline)}<br>${html((clinic.phones || []).join(" · "))}</p></div></div></div>`;
  return { text, html: body };
}

function invoicePdf(invoice, patient, clinic) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 48, info: { Title: `Invoice ${invoice.invoiceNo}`, Author: clinic.name } });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.fillColor("#173c23").fontSize(19).font("Helvetica-Bold").text(pdfText(clinic.name));
    doc.fillColor("#536451").fontSize(9).font("Helvetica").text(pdfText(clinic.subtitle)).text(pdfText(clinic.phones.join("  |  ")));
    doc.moveDown(1.2).strokeColor("#173c23").lineWidth(1).moveTo(48, doc.y).lineTo(547, doc.y).stroke();
    doc.moveDown(.8).fillColor("#1b2b20").fontSize(14).font("Helvetica-Bold").text(`INVOICE  ${invoice.invoiceNo}`);
    doc.moveDown(.35).fontSize(10).font("Helvetica").text(pdfText(`Date: ${new Date(invoice.createdAt).toLocaleString("en-LK")}`));
    doc.text(pdfText(`Patient: ${patient.name}  (${patient.patientNo})`));
    doc.text(pdfText(`Doctor: ${invoice.doctorName}${invoice.doctorRegistrationNo ? `  |  Registration ${invoice.doctorRegistrationNo}` : ""}`));
    doc.moveDown(1).font("Helvetica-Bold").fillColor("#173c23").text("BILL DETAILS");
    doc.moveDown(.45).fillColor("#1b2b20").font("Helvetica");
    for (const line of invoiceLines(invoice).filter((item) => item.lineTotal > 0)) {
      const directions = [line.dose, line.route, line.frequency, line.durationDays ? `${line.durationDays} days` : ""].filter(Boolean).join(" · ");
      const row = pdfText(`${line.name}${line.durationMinutes ? ` (${line.durationMinutes} min)` : ""}${directions ? ` (${directions})` : ""} - Qty ${line.quantity} x ${lkr(line.unitPrice)} = ${lkr(line.lineTotal)}`);
      const height = doc.heightOfString(row, { width: 490, fontSize: 10 });
      if (doc.y + height + 12 > 735) doc.addPage();
      doc.fontSize(10).text(row, { width: 490 });
      doc.moveDown(.35);
    }
    doc.moveDown(.5).strokeColor("#dce3d9").moveTo(330, doc.y).lineTo(547, doc.y).stroke();
    doc.moveDown(.5).fontSize(10).text(`Subtotal: ${lkr(invoice.subtotal ?? invoice.total)}`, { align: "right" });
    doc.text(`Discount: ${lkr(invoice.discount || 0)}`, { align: "right" });
    doc.font("Helvetica-Bold").text(`Total: ${lkr(invoice.total)}`, { align: "right" });
    doc.text(`Paid: ${lkr(invoice.paid)}`, { align: "right" });
    doc.font("Helvetica-Bold").text(`Balance: ${lkr(invoice.balance)}`, { align: "right" });
    doc.moveDown(2).font("Helvetica").fillColor("#657462").fontSize(9).text(clinic.tagline, { align: "center" });
    doc.end();
  });
}

function requireRole(user, collection, write = false) {
  const allowed = (write ? WRITE[collection] : READ[collection]) || [];
  if (!allowed.includes(user.role)) throw Object.assign(new Error("Your account does not have access to this action."), { status: 403 });
}

function assertAppointmentAvailable(appointments, appointment, services, excludeId = "") {
  if (!["scheduled", "checked-in", "in-treatment"].includes(appointment.status)) return;
  const start = new Date(appointment.dateTime).getTime();
  if (!Number.isFinite(start)) throw new Error("Choose a valid appointment date and time.");
  const duration = (appointment.serviceIds || []).reduce((sum, id) => sum + (Number(services.find((item) => item.id === id)?.durationMinutes) || 0), 0) || 30;
  const end = start + duration * 60_000;
  for (const other of appointments) {
    if (other.id === excludeId || other.doctorId !== appointment.doctorId || !["scheduled", "checked-in", "in-treatment"].includes(other.status) || other.deletedAt) continue;
    const otherStart = new Date(other.dateTime).getTime();
    const otherDuration = (other.serviceIds || []).reduce((sum, id) => sum + (Number(services.find((item) => item.id === id)?.durationMinutes) || 0), 0) || 30;
    if (start < otherStart + otherDuration * 60_000 && otherStart < end) throw new Error("This doctor already has an appointment during that time.");
  }
}

function normalizePrescriptionItems(data, input) {
  if (!Array.isArray(input) || !input.length || input.length > 20) throw new Error("Add at least one medicine and no more than 20 prescription items.");
  return input.map((line) => {
    const medicine = data.medicines.find((row) => row.id === String(line.medicineId || "") && row.active && !row.deletedAt);
    const dose = String(line.dose || "").trim(); const frequency = String(line.frequency || "").trim();
    const quantity = Math.floor(Number(line.quantity) || 0); const durationDays = Math.floor(Number(line.durationDays) || 0);
    if (!medicine || !dose || !frequency || quantity < 1 || quantity > 1000) throw new Error("Each prescription item needs an active medicine, dose, frequency and valid quantity.");
    return { medicineId: medicine.id, medicineName: medicine.name, unit: medicine.unit, dose: dose.slice(0, 120), route: String(line.route || "oral").trim().slice(0, 60), frequency: frequency.slice(0, 120), durationDays: Math.max(0, Math.min(365, durationDays)), quantity, instructions: String(line.instructions || "").trim().slice(0, 500) };
  });
}

function createServer({ store, mongo, mailer, whatsapp, updater }) {
  const clinic = { name: "SUWASIRI", subtitle: "AYURWEDIK TREATMENT CENTER", tagline: "Natural healing for a healthier tomorrow", phones: ["071 054 4521", "076 667 7779"], currency: "LKR" };
  const emailVerificationCodes = new Map();
  const emailVerificationLimits = new Map();
  const phoneVerificationCodes = new Map();
  const phoneVerificationLimits = new Map();

  async function audit(draft, user, action, entity, entityId, detail = "") {
    draft.auditLog.push({ id: randomUUID(), actorId: user?.id || "system", actor: user?.name || "System", action, entity, entityId, detail: String(detail).slice(0, 400), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    if (draft.auditLog.length > 5000) draft.auditLog = draft.auditLog.slice(-5000);
  }

  function sessionUser(req) {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    const session = token && userSessions.get(token);
    if (!session || session.expires < Date.now()) { if (token) userSessions.delete(token); return null; }
    return store.get("users").find((u) => u.id === session.userId && u.active) || null;
  }

  async function createRecord(user, collection, input) {
    requireRole(user, collection, true);
    const now = new Date().toISOString();
    const record = { id: randomUUID(), createdAt: now, updatedAt: now };
    for (const field of FIELDS[collection] || []) if (input[field] !== undefined) record[field] = input[field];
    if (collection === "users") {
      record.name = String(input.name || "").trim(); record.username = String(input.username || "").trim().toLowerCase(); record.role = String(input.role || "");
      if (!record.name || !/^[a-z0-9._-]{3,40}$/.test(record.username) || !ROLES.includes(record.role)) throw new Error("Enter a name, a username (3–40 letters or numbers), and a valid role.");
      if (String(input.password || "").length < 10) throw new Error("Set a password with at least 10 characters.");
      record.passwordHash = hashPassword(input.password); record.active = input.active !== false;
    } else if (collection === "patients") {
      record.name = String(input.name || "").trim(); record.phone = String(input.phone || "").trim(); record.phoneVerified = false; record.phoneVerifiedAt = null; record.email = String(input.email || "").trim().toLowerCase(); record.emailVerified = false; record.emailVerifiedAt = null; record.residency = input.residency === "foreign" ? "foreign" : "local"; record.consentStatus = ["signed", "declined"].includes(input.consentStatus) ? input.consentStatus : "unknown"; record.whatsappOptIn = input.whatsappOptIn === true; record.whatsappOptInAt = record.whatsappOptIn ? now : null;
      if (!record.name) throw new Error("Patient name is required.");
      if (record.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(record.email)) throw new Error("Enter a valid email address or leave the field blank.");
      normalizePatientSafety(record);
      record.active = input.active !== false;
    } else if (collection === "doctors") {
      record.name = String(input.name || "").trim(); record.registrationNo = String(input.registrationNo || "").trim(); record.phone = String(input.phone || "").trim(); record.consultationFee = price(input.consultationFee || 0, "Doctor fee"); record.active = input.active !== false;
      if (!record.name) throw new Error("Doctor name is required.");
    } else if (collection === "services") {
      record.name = String(input.name || "").trim(); record.durationMinutes = Math.max(0, Math.round(Number(input.durationMinutes) || 0)); record.localPrice = price(input.localPrice, "Local treatment price"); record.foreignMultiplier = Math.max(1, Number(input.foreignMultiplier) || 2); record.active = input.active !== false;
      if (!record.name || record.durationMinutes < 1) throw new Error("Treatment name and duration are required.");
    } else if (collection === "medicines") {
      record.name = String(input.name || "").trim(); record.sku = String(input.sku || "").trim(); record.category = String(input.category || "").trim(); record.unit = String(input.unit || "unit").trim(); record.sellingPrice = price(input.sellingPrice, "Selling price"); record.costPrice = price(input.costPrice || 0, "Cost price"); record.onHand = 0; record.reorderLevel = Math.max(0, Number(input.reorderLevel) || 0); record.notes = String(input.notes || ""); record.active = input.active !== false;
      if (!record.name || !record.unit) throw new Error("Medicine name and unit are required.");
    } else if (collection === "appointments") {
      record.patientId = String(input.patientId || ""); record.doctorId = String(input.doctorId || ""); record.serviceIds = Array.isArray(input.serviceIds) ? input.serviceIds : []; record.treatmentPlanId = String(input.treatmentPlanId || ""); record.dateTime = String(input.dateTime || ""); record.status = ["scheduled", "checked-in", "in-treatment", "completed", "cancelled", "no-show"].includes(input.status) ? input.status : "scheduled"; record.notes = String(input.notes || "");
      if (!store.get("patients").some((p) => p.id === record.patientId) || !store.get("doctors").some((d) => d.id === record.doctorId) || !record.dateTime || record.serviceIds.some((id) => !store.get("services").some((item) => item.id === id && item.active))) throw new Error("Choose a patient, doctor, available treatment and appointment time.");
      if (record.treatmentPlanId) {
        const plan = store.get("treatmentPlans").find((row) => row.id === record.treatmentPlanId && row.status === "active");
        if (!plan || plan.patientId !== record.patientId || plan.doctorId !== record.doctorId || record.serviceIds.some((serviceId) => !plan.serviceIds.includes(serviceId))) throw new Error("Choose a matching active treatment plan and use its assigned treatments.");
        const sessions = store.get("appointments").filter((row) => row.treatmentPlanId === plan.id && !["cancelled", "no-show"].includes(row.status) && !row.deletedAt);
        if (sessions.length >= plan.goalSessions) throw new Error("This treatment course already has all planned sessions scheduled.");
        record.sessionNumber = sessions.length + 1;
      }
    } else if (collection === "treatmentPlans") {
      record.patientId = String(input.patientId || ""); record.doctorId = String(input.doctorId || ""); record.serviceIds = Array.isArray(input.serviceIds) ? input.serviceIds.filter(Boolean) : []; record.goalSessions = Math.floor(Number(input.goalSessions) || 0); record.frequency = String(input.frequency || "").trim(); record.startDate = String(input.startDate || new Date().toISOString().slice(0, 10)); record.status = "active"; record.notes = String(input.notes || "");
      if (!store.get("patients").some((row) => row.id === record.patientId) || !store.get("doctors").some((row) => row.id === record.doctorId && row.active) || !record.serviceIds.length || record.serviceIds.some((id) => !store.get("services").some((row) => row.id === id && row.active)) || record.goalSessions < 1 || record.goalSessions > 100) throw new Error("Choose an active patient, doctor, at least one treatment and a goal of 1–100 sessions.");
    } else if (collection === "prescriptions") {
      record.patientId = String(input.patientId || ""); record.doctorId = String(input.doctorId || ""); record.visitId = String(input.visitId || ""); record.items = normalizePrescriptionItems(store.data, input.items); record.notes = String(input.notes || ""); record.status = "issued"; record.prescribedBy = user.name;
      if (!store.get("patients").some((row) => row.id === record.patientId) || !store.get("doctors").some((row) => row.id === record.doctorId && row.active)) throw new Error("Choose an active patient and doctor for this prescription.");
      if (record.visitId && !store.get("visits").some((row) => row.id === record.visitId && row.patientId === record.patientId && row.doctorId === record.doctorId)) throw new Error("Choose a clinical visit for the same patient and doctor.");
    } else if (collection === "visits") {
      record.patientId = String(input.patientId || ""); record.doctorId = String(input.doctorId || ""); record.appointmentId = String(input.appointmentId || ""); record.visitDate = String(input.visitDate || now); record.chiefComplaint = String(input.chiefComplaint || ""); record.diagnosis = String(input.diagnosis || ""); record.treatmentPlan = String(input.treatmentPlan || ""); record.notes = String(input.notes || "");
      if (!store.get("patients").some((p) => p.id === record.patientId) || !store.get("doctors").some((d) => d.id === record.doctorId)) throw new Error("Choose a registered patient and doctor.");
      if (record.appointmentId && !store.get("appointments").some((row) => row.id === record.appointmentId && row.patientId === record.patientId && row.doctorId === record.doctorId)) throw new Error("Choose an appointment for the same patient and doctor.");
      validateVitals(record);
    }
    await store.transaction(async (draft) => {
      if (collection === "users" && draft.users.some((row) => row.username === record.username && !row.deletedAt)) throw new Error("That username is already in use.");
      if (collection === "patients") record.patientNo = `PAT-${new Date().getFullYear()}-${String(draft.patients.length + 1).padStart(5, "0")}-${store.deviceId}`;
      if (collection === "prescriptions") record.prescriptionNo = `RX-${new Date().getFullYear()}-${String(draft.prescriptions.length + 1).padStart(5, "0")}-${store.deviceId}`;
      if (collection === "appointments") {
        assertAppointmentAvailable(draft.appointments, record, draft.services);
        record.statusEvents = [{ status: record.status, at: now, by: user.name }];
      }
      draft[collection].push(record); await audit(draft, user, "created", collection, record.id, record.name || record.patientNo || "");
      if (collection === "patients" && record.whatsappOptIn) await audit(draft, user, "WhatsApp consent recorded", "patient", record.id, record.phone || "");
    });
    return record;
  }

  async function updateRecord(user, collection, id, input) {
    requireRole(user, collection, true);
    const allowedFields = FIELDS[collection] || [];
    if (["invoices", "stockMovements", "auditLog"].includes(collection)) throw Object.assign(new Error("This record is locked after creation."), { status: 405 });
    let updated;
    await store.transaction(async (draft) => {
      const record = draft[collection].find((row) => row.id === id && !row.deletedAt);
      if (!record) throw Object.assign(new Error("Record not found."), { status: 404 });
      if (collection === "prescriptions" && record.status !== "issued") throw Object.assign(new Error("A dispensed or cancelled prescription is locked."), { status: 405 });
      const oldPatientEmail = collection === "patients" ? String(record.email || "").trim().toLowerCase() : "";
      const oldPatientPhone = collection === "patients" ? String(record.phone || "").trim() : "";
      const oldWhatsappOptIn = collection === "patients" && record.whatsappOptIn === true;
      const oldAppointmentStatus = collection === "appointments" ? record.status : "";
      const oldTreatmentPlanId = collection === "appointments" ? record.treatmentPlanId || "" : "";
      for (const field of allowedFields) if (input[field] !== undefined) record[field] = input[field];
      if (collection === "users") {
        record.username = String(record.username || "").trim().toLowerCase();
        if (!ROLES.includes(record.role)) throw new Error("Choose a valid account role.");
        if (draft.users.some((row) => row.id !== id && row.username === record.username && !row.deletedAt)) throw new Error("That username is already in use.");
        if (input.password) { if (String(input.password).length < 10) throw new Error("Set a password with at least 10 characters."); record.passwordHash = hashPassword(input.password); }
        if (id === user.id && record.active === false) throw new Error("You cannot deactivate your own account.");
        if (draft.users.find((row) => row.id === id)?.role === "admin" && draft.users.find((row) => row.id === id)?.active && (record.role !== "admin" || record.active === false) && draft.users.filter((row) => row.role === "admin" && row.active && !row.deletedAt).length <= 1) throw new Error("Keep at least one active administrator account.");
      }
      if (collection === "patients" && !String(record.name || "").trim()) throw new Error("Patient name is required.");
      if (collection === "patients") {
        record.phone = String(record.phone || "").trim();
        record.whatsappOptIn = record.whatsappOptIn === true;
        if (record.whatsappOptIn !== oldWhatsappOptIn) record.whatsappOptInAt = record.whatsappOptIn ? new Date().toISOString() : null;
        if (record.phone !== oldPatientPhone) { record.phoneVerified = false; record.phoneVerifiedAt = null; phoneVerificationCodes.delete(id); phoneVerificationLimits.delete(id); }
        record.email = String(record.email || "").trim().toLowerCase();
        if (record.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(record.email)) throw new Error("Enter a valid email address or leave the field blank.");
        if (record.email !== oldPatientEmail) { record.emailVerified = false; record.emailVerifiedAt = null; emailVerificationCodes.delete(id); emailVerificationLimits.delete(id); }
        normalizePatientSafety(record);
      }
      if (collection === "doctors") record.consultationFee = price(record.consultationFee, "Doctor fee");
      if (collection === "services") { record.localPrice = price(record.localPrice, "Treatment price"); record.durationMinutes = Math.max(1, Number(record.durationMinutes) || 1); record.foreignMultiplier = Math.max(1, Number(record.foreignMultiplier) || 2); }
      if (collection === "medicines") { record.sellingPrice = price(record.sellingPrice, "Selling price"); record.costPrice = price(record.costPrice, "Cost price"); record.reorderLevel = Math.max(0, Number(record.reorderLevel) || 0); }
      if (collection === "patients" && !["local", "foreign"].includes(record.residency)) throw new Error("Choose local or foreign patient pricing.");
      if (collection === "appointments") {
        if (!draft.patients.some((row) => row.id === record.patientId && !row.deletedAt) || !draft.doctors.some((row) => row.id === record.doctorId && !row.deletedAt) || !record.dateTime || (record.serviceIds || []).some((serviceId) => !draft.services.some((item) => item.id === serviceId && item.active))) throw new Error("Choose an active patient, doctor, treatment and appointment time.");
        record.treatmentPlanId = String(record.treatmentPlanId || "");
        if (record.treatmentPlanId) {
          const plan = draft.treatmentPlans.find((row) => row.id === record.treatmentPlanId && !row.deletedAt);
          if (plan && plan.status !== "active" && record.treatmentPlanId !== oldTreatmentPlanId) throw new Error("Choose an active treatment course.");
          if (!plan || plan.patientId !== record.patientId || plan.doctorId !== record.doctorId || (record.serviceIds || []).some((serviceId) => !plan.serviceIds.includes(serviceId))) throw new Error("Choose a matching active treatment plan and use its assigned treatments.");
          const assigned = draft.appointments.filter((row) => row.id !== id && row.treatmentPlanId === plan.id && !["cancelled", "no-show"].includes(row.status) && !row.deletedAt);
          const isNewActiveSession = record.treatmentPlanId !== oldTreatmentPlanId || ["cancelled", "no-show"].includes(oldAppointmentStatus) && !["cancelled", "no-show"].includes(record.status);
          if (plan.status === "active" && isNewActiveSession && assigned.length >= plan.goalSessions && !["cancelled", "no-show"].includes(record.status)) throw new Error("This treatment course already has all planned sessions scheduled.");
          if (record.treatmentPlanId !== oldTreatmentPlanId) record.sessionNumber = assigned.length + 1;
        }
        assertAppointmentAvailable(draft.appointments, record, draft.services, id);
      }
      if (collection === "visits" && (!draft.patients.some((row) => row.id === record.patientId && !row.deletedAt) || !draft.doctors.some((row) => row.id === record.doctorId && !row.deletedAt))) throw new Error("Choose a registered patient and doctor.");
      if (collection === "visits" && record.appointmentId && !draft.appointments.some((row) => row.id === record.appointmentId && row.patientId === record.patientId && row.doctorId === record.doctorId)) throw new Error("Choose an appointment for the same patient and doctor.");
      if (collection === "appointments" && !["scheduled", "checked-in", "in-treatment", "completed", "cancelled", "no-show"].includes(record.status)) throw new Error("Choose a valid appointment status.");
      if (collection === "appointments" && oldAppointmentStatus !== record.status) {
        record.statusEvents = record.statusEvents || [];
        record.statusEvents.push({ status: record.status, at: new Date().toISOString(), by: user.name });
      }
      if (collection === "treatmentPlans") {
        record.serviceIds = Array.isArray(record.serviceIds) ? record.serviceIds.filter(Boolean) : [];
        record.goalSessions = Math.floor(Number(record.goalSessions) || 0);
        if (!draft.patients.some((row) => row.id === record.patientId && !row.deletedAt) || !draft.doctors.some((row) => row.id === record.doctorId && row.active) || !record.serviceIds.length || record.serviceIds.some((serviceId) => !draft.services.some((row) => row.id === serviceId && row.active)) || record.goalSessions < 1 || record.goalSessions > 100) throw new Error("Choose an active patient, doctor, at least one treatment and a goal of 1–100 sessions.");
        if (!["active", "completed", "cancelled"].includes(record.status)) throw new Error("Choose a valid plan status.");
      }
      if (collection === "prescriptions") {
        if (!draft.patients.some((row) => row.id === record.patientId && !row.deletedAt) || !draft.doctors.some((row) => row.id === record.doctorId && row.active)) throw new Error("Choose an active patient and doctor for this prescription.");
        record.visitId = String(record.visitId || "");
        if (record.visitId && !draft.visits.some((row) => row.id === record.visitId && row.patientId === record.patientId && row.doctorId === record.doctorId)) throw new Error("Choose a clinical visit for the same patient and doctor.");
        record.items = normalizePrescriptionItems(draft, record.items);
      }
      if (collection === "visits") validateVitals(record);
      record.updatedAt = new Date().toISOString(); updated = structuredClone(record);
      await audit(draft, user, "updated", collection, id, record.name || record.patientNo || "");
      if (collection === "patients" && oldWhatsappOptIn !== record.whatsappOptIn) await audit(draft, user, record.whatsappOptIn ? "WhatsApp consent granted" : "WhatsApp consent withdrawn", "patient", id, record.phone || "");
    });
    return updated;
  }

  async function removeRecord(user, collection, id) {
    requireRole(user, collection, true);
    if (["invoices", "stockMovements", "auditLog"].includes(collection)) throw Object.assign(new Error("Financial and audit records cannot be deleted."), { status: 405 });
    await store.transaction(async (draft) => {
      const record = draft[collection].find((row) => row.id === id && !row.deletedAt);
      if (!record) throw Object.assign(new Error("Record not found."), { status: 404 });
      if (collection === "users" && record.role === "admin" && draft.users.filter((u) => u.role === "admin" && u.active && !u.deletedAt).length <= 1) throw new Error("Keep at least one active administrator account.");
      if (collection === "prescriptions" && record.status !== "issued") throw new Error("A dispensed prescription must stay in the medical record.");
      if (collection === "medicines" && Number(record.onHand) > 0) throw new Error("Adjust the stock to zero before archiving this medicine.");
      record.deletedAt = new Date().toISOString(); record.active = false; record.updatedAt = record.deletedAt;
      await audit(draft, user, "archived", collection, id, record.name || record.patientNo || "");
    });
    return { ok: true };
  }

  async function makeInvoice(user, input) {
    if (!WRITE.invoices.includes(user.role)) throw Object.assign(new Error("Your account cannot create bills."), { status: 403 });
    const patient = store.get("patients").find((row) => row.id === input.patientId);
    const doctor = store.get("doctors").find((row) => row.id === input.doctorId && row.active);
    if (!patient || !doctor) throw new Error("Select an active patient and doctor.");
    const selectedServices = Array.isArray(input.services) ? input.services : [];
    const selectedMedicines = Array.isArray(input.medicines) ? input.medicines : [];
    const services = selectedServices.map((line) => {
      const item = store.get("services").find((row) => row.id === line.id && row.active);
      if (!item) throw new Error("A selected treatment is no longer available.");
      const quantity = Math.min(99, Math.max(1, Number(line.quantity) || 1));
      const unitPrice = Math.round(item.localPrice * (patient.residency === "foreign" ? item.foreignMultiplier : 1) * 100) / 100;
      return { id: item.id, name: item.name, durationMinutes: item.durationMinutes, quantity, unitPrice, lineTotal: quantity * unitPrice };
    });
    const medicines = selectedMedicines.map((line) => {
      const item = store.get("medicines").find((row) => row.id === line.id && row.active);
      const quantity = Math.min(1000, Math.max(0, Number(line.quantity) || 0));
      if (!item || quantity <= 0 || quantity > availableMedicineStock(store.data, item?.id)) throw new Error("Check the selected medicine quantities and available unexpired stock.");
      return { id: item.id, name: item.name, unit: item.unit, quantity, unitPrice: item.sellingPrice, lineTotal: quantity * item.sellingPrice };
    });
    if (!services.length && !medicines.length) throw new Error("Add at least one treatment or medicine to the bill.");
    const doctorFee = price(doctor.consultationFee, "Doctor fee");
    const subtotal = doctorFee + services.reduce((sum, row) => sum + row.lineTotal, 0) + medicines.reduce((sum, row) => sum + row.lineTotal, 0);
    const discount = staffFull(user.role) ? price(input.discountAmount || 0, "Discount") : 0;
    if (discount > subtotal) throw new Error("The discount cannot be greater than the subtotal.");
    const total = subtotal - discount;
    const paid = price(input.paidAmount || 0, "Payment");
    if (paid > total) throw new Error("Initial payment cannot exceed the bill total after discount.");
    const paymentMethod = String(input.paymentMethod || "cash");
    if (paid > 0 && !["cash", "card", "bank transfer"].includes(paymentMethod)) throw new Error("Choose cash, card or bank transfer as the payment method.");
    const invoiceDate = new Date().toISOString();
    const clinical = staffFull(user.role) ? { chiefComplaint: String(input.chiefComplaint || ""), diagnosis: String(input.diagnosis || ""), treatmentPlan: String(input.treatmentPlan || ""), notes: String(input.notes || "") } : {};
    const invoice = { id: randomUUID(), invoiceNo: "", patientId: patient.id, patientName: patient.name, patientNo: patient.patientNo, patientResidency: patient.residency, doctorId: doctor.id, doctorName: doctor.name, doctorRegistrationNo: doctor.registrationNo, doctorFee, services, medicines, subtotal, discount, total, paid, balance: total - paid, payments: paid ? [{ amount: paid, method: paymentMethod, at: invoiceDate, receivedBy: user.name }] : [], refunds: [], emailDeliveries: [], status: paid >= total ? "paid" : paid > 0 ? "part-paid" : "unpaid", issuedBy: user.name, createdAt: invoiceDate, updatedAt: invoiceDate };
    await store.transaction(async (draft) => {
      for (const line of medicines) {
        const medicine = draft.medicines.find((row) => row.id === line.id && !row.deletedAt && row.active !== false);
        if (!medicine || availableMedicineStock(draft, line.id) < line.quantity) throw new Error(`Not enough unexpired stock for ${line.name}. Available: ${availableMedicineStock(draft, line.id)}.`);
      }
      const year = new Date().getFullYear();
      const invoiceCount = draft.invoices.filter((row) => row.invoiceNo?.startsWith(`SW-${year}-`)).length + 1;
      invoice.invoiceNo = `SW-${year}-${String(invoiceCount).padStart(5, "0")}-${store.deviceId}`;
      draft.invoices.push(invoice);
      if (clinical.chiefComplaint || clinical.diagnosis || clinical.treatmentPlan || clinical.notes) draft.visits.push({ id: randomUUID(), patientId: patient.id, doctorId: doctor.id, invoiceId: invoice.id, visitDate: invoiceDate, ...clinical, createdAt: invoiceDate, updatedAt: invoiceDate });
      for (const line of medicines) {
        const medicine = draft.medicines.find((row) => row.id === line.id);
        line.batchAllocations = allocateMedicineBatches(draft, line.id, line.quantity);
        medicine.onHand -= line.quantity; medicine.updatedAt = invoiceDate;
        draft.stockMovements.push({ id: randomUUID(), medicineId: line.id, medicineName: line.name, direction: "out", quantity: line.quantity, batchAllocations: line.batchAllocations, reason: `Invoice ${invoice.invoiceNo}`, userId: user.id, userName: user.name, invoiceId: invoice.id, createdAt: invoiceDate, updatedAt: invoiceDate });
      }
      await audit(draft, user, "created", "invoice", invoice.id, invoice.invoiceNo);
    });
    return invoice;
  }

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && origin !== `http://${req.headers.host}`) return json(res, 403, { error: "Cross-origin requests are blocked." });
    res.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
    res.setHeader("Referrer-Policy", "no-referrer");
    const url = new URL(req.url, `http://${req.headers.host}`);
    const route = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    try {
      if (req.method === "GET" && route.length === 0) {
        const data = await fs.readFile(path.join(STATIC, "index.html")); res.writeHead(200, { "Content-Type": MIME[".html"] }); return res.end(data);
      }
      if (req.method === "GET" && route[0] === "assets" && route.length === 2) {
        const file = path.resolve(STATIC, route[1]); if (!file.startsWith(`${STATIC}${path.sep}`)) return json(res, 404, { error: "Not found." });
        const data = await fs.readFile(file); res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" }); return res.end(data);
      }
      if (req.method === "GET" && url.pathname === "/api/meta") return json(res, 200, { clinic, requiresSetup: store.get("users").filter((u) => u.active).length === 0, database: mongo.status() });
      if (req.method === "POST" && url.pathname === "/api/setup") {
        if (store.get("users", true).some((u) => u.role === "admin" && !u.deletedAt)) return json(res, 409, { error: "Initial setup has already been completed." });
        const input = await bodyJson(req); const name = String(input.name || "").trim(); const username = String(input.username || "").trim().toLowerCase();
        if (!name || !/^[a-z0-9._-]{3,40}$/.test(username) || String(input.password || "").length < 10) throw new Error("Enter your name, a valid username and a password of at least 10 characters.");
        const user = { id: randomUUID(), name, username, role: "admin", passwordHash: hashPassword(input.password), active: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        await store.transaction(async (draft) => { draft.users.push(user); await audit(draft, user, "created", "user", user.id, "Initial administrator"); });
        const token = randomBytes(32).toString("hex"); userSessions.set(token, { userId: user.id, expires: Date.now() + 12 * 60 * 60 * 1000 });
        return json(res, 201, { token, user: publicUser(user) });
      }
      if (req.method === "POST" && url.pathname === "/api/login") {
        const input = await bodyJson(req); const username = String(input.username || "").trim().toLowerCase();
        const attempt = loginFailures.get(username) || { count: 0, until: 0 };
        if (attempt.until > Date.now()) return json(res, 429, { error: "Too many attempts. Wait a few minutes and try again." });
        const user = store.get("users").find((u) => u.username === username && u.active);
        if (!user || !verifyPassword(String(input.password || ""), user.passwordHash)) {
          attempt.count += 1; if (attempt.count >= 6) { attempt.count = 0; attempt.until = Date.now() + 5 * 60 * 1000; } loginFailures.set(username, attempt);
          return json(res, 401, { error: "Username or password is incorrect." });
        }
        loginFailures.delete(username);
        const token = randomBytes(32).toString("hex"); userSessions.set(token, { userId: user.id, expires: Date.now() + 12 * 60 * 60 * 1000 });
        return json(res, 200, { token, user: publicUser(user) });
      }
      const user = sessionUser(req);
      if (!user) return json(res, 401, { error: "Please sign in to continue." });
      if (req.method === "GET" && url.pathname === "/api/me") return json(res, 200, { user: publicUser(user) });
      if (req.method === "POST" && url.pathname === "/api/logout") {
        const token = req.headers.authorization?.replace(/^Bearer\s+/i, ""); if (token) userSessions.delete(token); return json(res, 200, { ok: true });
      }
      if (req.method === "GET" && url.pathname === "/api/bootstrap") {
        const data = {};
        for (const collection of COLLECTIONS) { if ((READ[collection] || []).includes(user.role)) data[collection] = store.get(collection).sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)); }
        return json(res, 200, { user: publicUser(user), data, database: mongo.status(), communications: { whatsapp: whatsapp.status() } });
      }
      if (req.method === "GET" && url.pathname === "/api/settings/storage") {
        if (!staffFull(user.role)) return json(res, 403, { error: "Only an administrator or doctor can view database settings." });
        return json(res, 200, mongo.redactedSettings());
      }
      if (req.method === "PUT" && url.pathname === "/api/settings/storage") {
        if (!staffFull(user.role)) return json(res, 403, { error: "Only an administrator or doctor can change database settings." });
        await mongo.save(await bodyJson(req)); await mongo.sync(store); return json(res, 200, mongo.redactedSettings());
      }
      if (req.method === "GET" && url.pathname === "/api/settings/email") {
        if (!staffFull(user.role)) return json(res, 403, { error: "Only an administrator or doctor can view email settings." });
        return json(res, 200, mailer.status());
      }
      if (req.method === "PUT" && url.pathname === "/api/settings/email") {
        if (!staffFull(user.role)) return json(res, 403, { error: "Only an administrator or doctor can configure email." });
        await mailer.save(await bodyJson(req)); await mailer.verify(); return json(res, 200, mailer.status());
      }
      if (req.method === "GET" && url.pathname === "/api/settings/whatsapp") {
        if (!staffFull(user.role)) return json(res, 403, { error: "Only an administrator or doctor can view WhatsApp settings." });
        return json(res, 200, whatsapp.status());
      }
      if (req.method === "PUT" && url.pathname === "/api/settings/whatsapp") {
        if (!staffFull(user.role)) return json(res, 403, { error: "Only an administrator or doctor can configure WhatsApp." });
        await whatsapp.save(await bodyJson(req)); await whatsapp.verify(); return json(res, 200, whatsapp.status());
      }
      if (req.method === "POST" && url.pathname === "/api/settings/whatsapp/register") {
        if (!staffFull(user.role)) return json(res, 403, { error: "Only an administrator or doctor can register the WhatsApp sender." });
        const input = await bodyJson(req);
        await whatsapp.register(input.pin);
        return json(res, 200, { registered: true, status: whatsapp.status() });
      }
      if (req.method === "GET" && url.pathname === "/api/settings/updates") {
        if (!staffFull(user.role)) return json(res, 403, { error: "Only an administrator or doctor can view update settings." });
        return json(res, 200, updater.status());
      }
      if (req.method === "PUT" && url.pathname === "/api/settings/updates") {
        if (!staffFull(user.role)) return json(res, 403, { error: "Only an administrator or doctor can change update settings." });
        return json(res, 200, await updater.save(await bodyJson(req)));
      }
      if (req.method === "POST" && url.pathname === "/api/settings/updates/check") {
        if (!staffFull(user.role)) return json(res, 403, { error: "Only an administrator or doctor can check for updates." });
        return json(res, 202, updater.check());
      }
      if (req.method === "POST" && url.pathname === "/api/settings/updates/download") {
        if (!staffFull(user.role)) return json(res, 403, { error: "Only an administrator or doctor can download updates." });
        return json(res, 202, updater.download());
      }
      if (req.method === "POST" && url.pathname === "/api/settings/updates/install") {
        if (!staffFull(user.role)) return json(res, 403, { error: "Only an administrator or doctor can install updates." });
        return json(res, 202, updater.install());
      }
      if (req.method === "POST" && route[0] === "api" && route[1] === "appointments" && route[3] === "status" && route.length === 4) {
        requireRole(user, "appointments", true);
        const input = await bodyJson(req); const nextStatus = String(input.status || ""); let appointment;
        const transitions = { scheduled: ["checked-in", "cancelled", "no-show"], "checked-in": ["in-treatment", "cancelled", "no-show"], "in-treatment": ["completed", "cancelled"] };
        await store.transaction(async (draft) => {
          appointment = draft.appointments.find((row) => row.id === route[2] && !row.deletedAt);
          if (!appointment) throw Object.assign(new Error("Appointment not found."), { status: 404 });
          if (!(transitions[appointment.status] || []).includes(nextStatus)) throw new Error(`Cannot move an appointment from ${appointment.status} to ${nextStatus}.`);
          const now = new Date().toISOString(); appointment.status = nextStatus; appointment.updatedAt = now; appointment.statusEvents = appointment.statusEvents || []; appointment.statusEvents.push({ status: nextStatus, at: now, by: user.name });
          if (nextStatus === "checked-in") appointment.checkedInAt = now;
          if (nextStatus === "in-treatment") appointment.startedAt = now;
          if (nextStatus === "completed") appointment.completedAt = now;
          await audit(draft, user, "appointment status", "appointment", appointment.id, nextStatus);
        });
        return json(res, 200, { appointment });
      }
      if (req.method === "POST" && route[0] === "api" && route[1] === "appointments" && route[3] === "reminder" && route.length === 4) {
        requireRole(user, "appointments", true);
        const appointment = store.get("appointments").find((row) => row.id === route[2]);
        if (!appointment || ["completed", "cancelled", "no-show"].includes(appointment.status)) throw Object.assign(new Error("An active upcoming appointment was not found."), { status: 404 });
        const patient = store.get("patients").find((row) => row.id === appointment.patientId && !row.deletedAt);
        const doctor = store.get("doctors").find((row) => row.id === appointment.doctorId);
        if (!patient?.email || !patient.emailVerified) throw new Error("Add and verify the patient’s email before sending a reminder.");
        const time = new Date(appointment.dateTime).toLocaleString("en-LK", { dateStyle: "full", timeStyle: "short" });
        const message = { to: patient.email, subject: `Appointment reminder from ${clinic.name}`, text: `Hello ${patient.name}, this is a reminder of your appointment with ${doctor?.name || "your doctor"} on ${time}. Please contact the clinic if you need to change it. ${clinic.phones.join(" · ")}`, html: `<div style="font-family:Arial,sans-serif;color:#1b2b20"><h2>${html(clinic.name)} appointment reminder</h2><p>Hello ${html(patient.name)},</p><p>This is a reminder of your appointment with <strong>${html(doctor?.name || "your doctor")}</strong> on <strong>${html(time)}</strong>.</p><p>Please contact the clinic if you need to change it: ${html(clinic.phones.join(" · "))}</p></div>` };
        const sent = await mailer.send(message); const sentAt = new Date().toISOString();
        await store.transaction(async (draft) => {
          const current = draft.appointments.find((row) => row.id === appointment.id); current.reminders = current.reminders || []; current.reminders.push({ recipient: patient.email, sentAt, sentBy: user.name, messageId: sent.messageId }); current.updatedAt = sentAt;
          await audit(draft, user, "appointment reminder", "appointment", appointment.id, patient.email);
        });
        return json(res, 200, { sent: true, email: patient.email });
      }
      if (req.method === "POST" && route[0] === "api" && route[1] === "patients" && route[3] === "phone-verification" && route.length === 4) {
        requireRole(user, "patients", true);
        const patientId = route[2]; const patient = store.get("patients").find((row) => row.id === patientId && !row.deletedAt);
        if (!patient) throw Object.assign(new Error("Patient not found."), { status: 404 });
        const phone = normalizeVerificationPhone(patient.phone);
        if (!phone) throw new Error("Enter a valid mobile number with its country code if it is outside Sri Lanka.");
        const now = Date.now(); const previous = phoneVerificationCodes.get(patientId);
        if (previous && previous.sentAt > now - 60_000) throw Object.assign(new Error("Wait one minute before preparing another WhatsApp code."), { status: 429 });
        let limit = phoneVerificationLimits.get(patientId);
        if (!limit || limit.resetAt < now) limit = { count: 0, resetAt: now + 60 * 60_000 };
        if (limit.count >= 5) throw Object.assign(new Error("This patient has reached the verification message limit. Try again later."), { status: 429 });
        const code = String(randomInt(100000, 1000000)); const salt = randomBytes(16).toString("hex");
        const message = `Suwasiri Ayurveda Center phone verification code: ${code}. It expires in 10 minutes. Please tell this code to the clinic staff member helping you.`;
        const whatsappUrl = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
        phoneVerificationLimits.set(patientId, { ...limit, count: limit.count + 1 });
        phoneVerificationCodes.set(patientId, { phone: patient.phone, salt, hash: createHash("sha256").update(`${salt}:${code}`).digest(), sentAt: now, expiresAt: now + 10 * 60_000, attempts: 0 });
        await store.transaction(async (draft) => audit(draft, user, "phone verification prepared", "patient", patientId, `WhatsApp to ${patient.phone}`));
        return json(res, 200, { prepared: true, phone: patient.phone, whatsappUrl, expiresInMinutes: 10 });
      }
      if (req.method === "POST" && route[0] === "api" && route[1] === "patients" && route[3] === "phone-verification" && route[4] === "confirm" && route.length === 5) {
        requireRole(user, "patients", true);
        const patientId = route[2]; const patient = store.get("patients").find((row) => row.id === patientId && !row.deletedAt);
        if (!patient) throw Object.assign(new Error("Patient not found."), { status: 404 });
        const pending = phoneVerificationCodes.get(patientId);
        if (!pending || pending.expiresAt < Date.now() || pending.phone !== patient.phone) { phoneVerificationCodes.delete(patientId); throw new Error("That verification code expired. Prepare a new WhatsApp code and try again."); }
        const input = await bodyJson(req); const code = String(input.code || "").trim();
        if (!/^\d{6}$/.test(code)) throw new Error("Enter the six-digit code from the patient’s WhatsApp message.");
        pending.attempts += 1;
        const actual = createHash("sha256").update(`${pending.salt}:${code}`).digest();
        if (pending.attempts > 5 || !timingSafeEqual(actual, pending.hash)) {
          if (pending.attempts >= 5) phoneVerificationCodes.delete(patientId);
          throw new Error(pending.attempts >= 5 ? "Too many incorrect codes. Prepare a new WhatsApp code." : "That code does not match. Check the message and try again.");
        }
        phoneVerificationCodes.delete(patientId); let verified;
        await store.transaction(async (draft) => {
          verified = draft.patients.find((row) => row.id === patientId && !row.deletedAt);
          if (!verified || verified.phone !== pending.phone) throw new Error("The patient phone number changed. Prepare a new WhatsApp code.");
          verified.phoneVerified = true; verified.phoneVerifiedAt = new Date().toISOString(); verified.updatedAt = verified.phoneVerifiedAt;
          await audit(draft, user, "phone verified", "patient", patientId, patient.phone);
        });
        return json(res, 200, { verified: true, patient: verified });
      }
      if (req.method === "POST" && route[0] === "api" && route[1] === "patients" && route[3] === "email-verification" && route.length === 4) {
        requireRole(user, "patients", true);
        const patientId = route[2]; const patient = store.get("patients").find((row) => row.id === patientId);
        if (!patient) throw Object.assign(new Error("Patient not found."), { status: 404 });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patient.email || "")) throw new Error("Add a valid email address to this patient profile first.");
        const now = Date.now(); const previous = emailVerificationCodes.get(patientId);
        if (previous && previous.sentAt > now - 60_000) throw Object.assign(new Error("Wait one minute before sending another verification code."), { status: 429 });
        let limit = emailVerificationLimits.get(patientId);
        if (!limit || limit.resetAt < now) { limit = { count: 0, resetAt: now + 60 * 60_000 }; emailVerificationLimits.set(patientId, limit); }
        if (limit.count >= 5) throw Object.assign(new Error("This patient has reached the verification email limit. Try again later."), { status: 429 });
        const code = String(randomInt(100000, 1000000)); const salt = randomBytes(16).toString("hex");
        await mailer.send({ to: patient.email, subject: `Verify email for ${clinic.name}`, text: `Your Suwasiri Ayurveda Center email verification code is ${code}. It expires in 10 minutes. Please share this code with the clinic staff member who is helping you.`, html: `<div style="font-family:Arial,sans-serif;color:#1b2b20"><h2>${html(clinic.name)} email check</h2><p>Hello ${html(patient.name)},</p><p>Your email verification code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:8px;color:#173c23">${code}</p><p>This code expires in 10 minutes. Please share it with the clinic staff member who is helping you.</p></div>` });
        emailVerificationLimits.set(patientId, { ...limit, count: limit.count + 1 });
        emailVerificationCodes.set(patientId, { email: patient.email, salt, hash: createHash("sha256").update(`${salt}:${code}`).digest(), sentAt: now, expiresAt: now + 10 * 60_000, attempts: 0 });
        return json(res, 200, { sent: true, email: patient.email, expiresInMinutes: 10 });
      }
      if (req.method === "POST" && route[0] === "api" && route[1] === "patients" && route[3] === "email-verification" && route[4] === "confirm" && route.length === 5) {
        requireRole(user, "patients", true);
        const patientId = route[2]; const patient = store.get("patients").find((row) => row.id === patientId);
        if (!patient) throw Object.assign(new Error("Patient not found."), { status: 404 });
        const pending = emailVerificationCodes.get(patientId);
        if (!pending || pending.expiresAt < Date.now() || pending.email !== patient.email) { emailVerificationCodes.delete(patientId); throw new Error("That verification code expired. Send a new code and try again."); }
        const input = await bodyJson(req); const code = String(input.code || "").trim();
        if (!/^\d{6}$/.test(code)) throw new Error("Enter the six-digit code from the patient’s email.");
        pending.attempts += 1;
        const actual = createHash("sha256").update(`${pending.salt}:${code}`).digest();
        if (pending.attempts > 5 || !timingSafeEqual(actual, pending.hash)) {
          if (pending.attempts >= 5) emailVerificationCodes.delete(patientId);
          throw new Error(pending.attempts >= 5 ? "Too many incorrect codes. Send a new verification code." : "That code does not match. Check the email and try again.");
        }
        emailVerificationCodes.delete(patientId); let verified;
        await store.transaction(async (draft) => {
          verified = draft.patients.find((row) => row.id === patientId && !row.deletedAt);
          if (!verified || verified.email !== pending.email) throw new Error("The patient email changed. Send a new verification code.");
          verified.emailVerified = true; verified.emailVerifiedAt = new Date().toISOString(); verified.updatedAt = verified.emailVerifiedAt;
          await audit(draft, user, "email verified", "patient", patientId, patient.email);
        });
        return json(res, 200, { verified: true, patient: verified });
      }
      if (req.method === "GET" && url.pathname === "/api/backup") {
        if (!staffFull(user.role)) return json(res, 403, { error: "Only an administrator or doctor can export a backup." });
        const payload = { version: 1, exportedAt: new Date().toISOString(), data: store.snapshot() }; const body = JSON.stringify(payload, null, 2);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="suwasiri-backup-${new Date().toISOString().slice(0, 10)}.json"`, "Content-Length": Buffer.byteLength(body), "Cache-Control": "no-store" }); return res.end(body);
      }
      if (req.method === "POST" && url.pathname === "/api/backup/restore") {
        if (!staffFull(user.role)) return json(res, 403, { error: "Only an administrator or doctor can restore a backup." });
        const input = await bodyJson(req, 30_000_000); const payload = typeof input.backupText === "string" ? store.decodeBackup(input.backupText) : input;
        await store.createPreRestoreBackup(); await store.restore(payload); await mongo.resetFromLocal(store); userSessions.clear(); return json(res, 200, { ok: true, restored: true });
      }
      if (req.method === "POST" && url.pathname === "/api/billing") return json(res, 201, { invoice: await makeInvoice(user, await bodyJson(req)) });
      if (req.method === "GET" && route[0] === "api" && route[1] === "invoices" && route[3] === "pdf" && route.length === 4) {
        requireRole(user, "invoices");
        const invoice = store.get("invoices").find((row) => row.id === route[2]);
        if (!invoice || invoice.status === "void") throw Object.assign(new Error("An active invoice was not found."), { status: 404 });
        const patient = store.get("patients").find((row) => row.id === invoice.patientId) || { name: invoice.patientName, patientNo: invoice.patientNo };
        const pdf = await invoicePdf(invoice, patient, clinic);
        const filename = `${String(invoice.invoiceNo || "invoice").replace(/[^a-z0-9._-]/gi, "_")}.pdf`;
        res.writeHead(200, { "Content-Type": "application/pdf", "Content-Length": pdf.length, "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
        return res.end(pdf);
      }
      if (req.method === "POST" && route[0] === "api" && route[1] === "invoices" && route[3] === "whatsapp" && route.length === 4) {
        requireRole(user, "invoices", true);
        const invoiceId = route[2]; const invoice = store.get("invoices").find((row) => row.id === invoiceId);
        if (!invoice || invoice.status === "void") throw Object.assign(new Error("An active invoice was not found."), { status: 404 });
        const patient = store.get("patients").find((row) => row.id === invoice.patientId && !row.deletedAt);
        if (!patient?.phone) throw new Error("Add a WhatsApp phone number to the patient profile first.");
        if (!patient.phoneVerified) throw new Error("Verify the patient’s phone number before sending their invoice by WhatsApp.");
        if (!patient.whatsappOptIn) throw new Error("Record the patient’s permission to receive invoices by WhatsApp in their patient profile first.");
        const recipient = normalizeVerificationPhone(patient.phone);
        if (!recipient) throw new Error("The patient’s phone number must be a valid Sri Lankan or international number.");
        const filename = `${String(invoice.invoiceNo || "invoice").replace(/[^a-z0-9._-]/gi, "_")}.pdf`;
        const pdf = await invoicePdf(invoice, patient, clinic);
        const delivery = await whatsapp.sendBill({ to: recipient, pdf, filename, patientName: patient.name, invoiceNo: invoice.invoiceNo, total: invoice.total });
        const sentAt = new Date().toISOString(); const record = { id: randomUUID(), recipient: `+${recipient}`, sentAt, sentBy: user.name, messageId: delivery.messageId, deliveryState: "accepted" };
        await store.transaction(async (draft) => {
          const current = draft.invoices.find((row) => row.id === invoiceId); if (!current) throw Object.assign(new Error("Invoice not found."), { status: 404 });
          current.whatsappDeliveries = current.whatsappDeliveries || []; current.whatsappDeliveries.push(record); current.updatedAt = sentAt;
          await audit(draft, user, "WhatsApp bill accepted", "invoice", invoiceId, `${invoice.invoiceNo} to +${recipient}`);
        });
        return json(res, 200, { sent: true, delivery: record });
      }
      if (req.method === "POST" && route[0] === "api" && route[1] === "invoices" && route[3] === "email" && route.length === 4) {
        requireRole(user, "invoices", true);
        const invoiceId = route[2]; const invoice = store.get("invoices").find((row) => row.id === invoiceId);
        if (!invoice || invoice.status === "void") throw Object.assign(new Error("An active invoice was not found."), { status: 404 });
        const patient = store.get("patients").find((row) => row.id === invoice.patientId && !row.deletedAt);
        if (!patient || !patient.email || !patient.emailVerified) throw new Error("Verify the patient’s email address before sending this bill.");
        const attachment = await invoicePdf(invoice, patient, clinic); const message = invoiceEmail(invoice, patient, clinic);
        const delivery = await mailer.send({ to: patient.email, subject: `Your bill ${invoice.invoiceNo} from ${clinic.name}`, ...message, attachments: [{ filename: `${invoice.invoiceNo}.pdf`, content: attachment, contentType: "application/pdf" }] });
        const sentAt = new Date().toISOString(); const emailRecord = { id: randomUUID(), recipient: patient.email, sentAt, sentBy: user.name, messageId: delivery.messageId };
        await store.transaction(async (draft) => {
          const current = draft.invoices.find((row) => row.id === invoiceId); if (!current) throw Object.assign(new Error("Invoice not found."), { status: 404 });
          current.emailDeliveries = current.emailDeliveries || []; current.emailDeliveries.push(emailRecord); current.updatedAt = sentAt;
          await audit(draft, user, "bill emailed", "invoice", invoiceId, `${invoice.invoiceNo} to ${patient.email}`);
        });
        return json(res, 200, { sent: true, delivery: emailRecord });
      }
      if (req.method === "POST" && url.pathname === "/api/invoices/payment") {
        if (!["admin", "doctor", "receptionist"].includes(user.role)) return json(res, 403, { error: "Your account cannot receive payments." });
        const input = await bodyJson(req); const invoiceId = String(input.invoiceId || ""); const amount = price(input.amount, "Payment amount"); let result;
        await store.transaction(async (draft) => {
          const invoice = draft.invoices.find((row) => row.id === invoiceId);
          if (!invoice || invoice.status === "void") throw Object.assign(new Error("Open invoice not found."), { status: 404 });
          if (amount <= 0 || amount > invoice.balance) throw new Error("Payment must be greater than zero and no more than the remaining balance.");
          const method = String(input.method || "cash"); if (!["cash", "card", "bank transfer"].includes(method)) throw new Error("Choose cash, card or bank transfer as the payment method.");
          const payment = { amount, method, at: new Date().toISOString(), receivedBy: user.name };
          invoice.payments.push(payment); invoice.paid += amount; invoice.balance -= amount; invoice.status = invoice.balance <= 0 ? "paid" : "part-paid"; invoice.updatedAt = payment.at; result = structuredClone(invoice);
          await audit(draft, user, "payment", "invoice", invoice.id, `${payment.amount} ${payment.method}`);
        });
        return json(res, 200, { invoice: result });
      }
      if (req.method === "POST" && url.pathname === "/api/invoices/refund") {
        if (!staffFull(user.role)) return json(res, 403, { error: "Only an administrator or doctor can record a refund." });
        const input = await bodyJson(req); const amount = price(input.amount, "Refund amount"); const method = String(input.method || "cash"); let result;
        if (!["cash", "card", "bank transfer"].includes(method)) throw new Error("Choose cash, card or bank transfer as the refund method.");
        await store.transaction(async (draft) => {
          const invoice = draft.invoices.find((row) => row.id === String(input.invoiceId || "") && row.status !== "void");
          if (!invoice) throw Object.assign(new Error("Active invoice not found."), { status: 404 });
          if (amount <= 0 || amount > Number(invoice.paid)) throw new Error("Refund must be greater than zero and cannot exceed the net payment received.");
          const refund = { amount, method, at: new Date().toISOString(), refundedBy: user.name, reason: String(input.reason || "").trim().slice(0, 300) };
          invoice.refunds = invoice.refunds || []; invoice.refunds.push(refund); invoice.paid -= amount; invoice.balance = Math.max(0, invoice.total - invoice.paid); invoice.status = invoice.paid >= invoice.total ? "paid" : invoice.paid > 0 ? "part-paid" : "unpaid"; invoice.updatedAt = refund.at; result = structuredClone(invoice);
          await audit(draft, user, "refund", "invoice", invoice.id, `${amount} ${method}${refund.reason ? ` · ${refund.reason}` : ""}`);
        });
        return json(res, 200, { invoice: result });
      }
      if (req.method === "POST" && url.pathname === "/api/stock/movement") {
        if (!WRITE.medicines.includes(user.role)) return json(res, 403, { error: "Your account cannot adjust medicine stock." });
        const input = await bodyJson(req); const medicineId = String(input.medicineId || ""); const quantity = Math.max(0, Math.floor(Number(input.quantity) || 0)); const direction = input.direction === "out" ? "out" : "in"; const writeOff = Boolean(input.writeOff);
        if (quantity < 1) throw new Error("Enter a quantity greater than zero."); let movement;
        await store.transaction(async (draft) => {
          const medicine = draft.medicines.find((row) => row.id === medicineId && !row.deletedAt); if (!medicine) throw Object.assign(new Error("Medicine not found."), { status: 404 });
          let batchId = ""; let batchAllocations = [];
          if (direction === "out") {
            batchAllocations = allocateMedicineBatches(draft, medicineId, quantity, { allowExpired: writeOff });
          } else {
            const batchNo = String(input.batchNo || "").trim(); const expiryDate = String(input.expiryDate || "").trim();
            if (!batchNo) throw new Error("Enter the medicine batch or lot number.");
            const parsedExpiry = expiryDate ? new Date(`${expiryDate}T00:00:00.000Z`) : null;
            if (expiryDate && (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate) || Number.isNaN(parsedExpiry.getTime()) || parsedExpiry.toISOString().slice(0, 10) !== expiryDate)) throw new Error("Enter a valid expiry date, or leave it blank if the item does not expire.");
            batchId = randomUUID();
            const now = new Date().toISOString();
            draft.medicineBatches.push({ id: batchId, medicineId, batchNo, expiryDate, supplier: String(input.supplier || "").trim().slice(0, 160), unitCost: price(input.unitCost || 0, "Unit cost"), receivedQuantity: quantity, remaining: quantity, receivedAt: now, createdAt: now, updatedAt: now });
          }
          medicine.onHand += direction === "in" ? quantity : -quantity; medicine.updatedAt = new Date().toISOString();
          movement = { id: randomUUID(), medicineId, medicineName: medicine.name, direction, quantity, batchId, batchAllocations, writeOff, reason: String(input.reason || (direction === "in" ? "Stock received" : writeOff ? "Expired stock write-off" : "Manual stock issue")), userId: user.id, userName: user.name, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
          draft.stockMovements.push(movement); await audit(draft, user, "stock", "medicine", medicineId, `${direction} ${quantity} ${medicine.unit}`);
        });
        return json(res, 201, { movement });
      }
      if (req.method === "POST" && route[0] === "api" && route[1] === "prescriptions" && route[3] === "dispense" && route.length === 4) {
        if (!WRITE.medicines.includes(user.role)) return json(res, 403, { error: "Your account cannot dispense prescriptions." });
        const input = await bodyJson(req); const requested = new Map((Array.isArray(input.quantities) ? input.quantities : []).map((row) => [Number(row.index), Math.floor(Number(row.quantity) || 0)])); let result;
        await store.transaction(async (draft) => {
          const prescription = draft.prescriptions.find((row) => row.id === route[2] && !row.deletedAt);
          if (!prescription || !["issued", "part-dispensed"].includes(prescription.status)) throw Object.assign(new Error("An active prescription with remaining medicines was not found."), { status: 404 });
          const patient = draft.patients.find((row) => row.id === prescription.patientId && !row.deletedAt);
          const doctor = draft.doctors.find((row) => row.id === prescription.doctorId);
          if (!patient || !doctor) throw new Error("The patient or prescribing doctor is no longer available.");
          const now = new Date().toISOString(); const medicines = [];
          for (const [index, item] of prescription.items.entries()) {
            const remaining = Math.max(0, Number(item.quantity) - Number(item.dispensedQuantity || 0));
            const quantity = requested.has(index) ? requested.get(index) : remaining;
            if (!quantity) continue;
            if (quantity < 0 || quantity > remaining) throw new Error(`${item.medicineName}: requested quantity exceeds the remaining prescription quantity (${remaining}).`);
            const medicine = draft.medicines.find((row) => row.id === item.medicineId && row.active && !row.deletedAt);
            if (!medicine) throw new Error(`${item.medicineName} is no longer active in the medicine catalogue.`);
            if (availableMedicineStock(draft, medicine.id) < quantity) throw new Error(`${medicine.name}: only ${availableMedicineStock(draft, medicine.id)} unexpired units are available; ${quantity} requested.`);
            const batchAllocations = allocateMedicineBatches(draft, medicine.id, quantity);
            medicine.onHand -= quantity; medicine.updatedAt = now; item.dispensedQuantity = Number(item.dispensedQuantity || 0) + quantity;
            medicines.push({ id: medicine.id, name: medicine.name, unit: medicine.unit, quantity, unitPrice: medicine.sellingPrice, lineTotal: quantity * medicine.sellingPrice, dose: item.dose, route: item.route, frequency: item.frequency, durationDays: item.durationDays, instructions: item.instructions, prescriptionItemIndex: index, batchAllocations });
          }
          if (!medicines.length) throw new Error("Enter a positive dispense quantity for at least one medicine.");
          const total = medicines.reduce((sum, row) => sum + row.lineTotal, 0);
          const year = new Date().getFullYear(); const count = draft.invoices.filter((row) => row.invoiceNo?.startsWith(`SW-${year}-`)).length + 1;
          const invoice = { id: randomUUID(), invoiceNo: `SW-${year}-${String(count).padStart(5, "0")}-${store.deviceId}`, patientId: patient.id, patientName: patient.name, patientNo: patient.patientNo, patientResidency: patient.residency, doctorId: doctor.id, doctorName: doctor.name, doctorRegistrationNo: doctor.registrationNo, doctorFee: 0, services: [], medicines, subtotal: total, total, paid: 0, balance: total, payments: [], emailDeliveries: [], prescriptionId: prescription.id, status: "unpaid", issuedBy: user.name, createdAt: now, updatedAt: now };
          draft.invoices.push(invoice);
          for (const item of medicines) draft.stockMovements.push({ id: randomUUID(), medicineId: item.id, medicineName: item.name, direction: "out", quantity: item.quantity, batchAllocations: item.batchAllocations, reason: `Prescription ${prescription.prescriptionNo}`, invoiceId: invoice.id, userId: user.id, userName: user.name, createdAt: now, updatedAt: now });
          prescription.status = prescription.items.every((item) => Number(item.dispensedQuantity || 0) >= Number(item.quantity)) ? "dispensed" : "part-dispensed"; prescription.dispensedAt = now; prescription.dispensedBy = user.name; prescription.dispenseInvoiceIds = prescription.dispenseInvoiceIds || []; prescription.dispenseInvoiceIds.push(invoice.id); prescription.dispenseInvoiceId = invoice.id; prescription.updatedAt = now;
          await audit(draft, user, "prescription dispensed", "prescription", prescription.id, `${prescription.prescriptionNo} · ${invoice.invoiceNo}`);
          await audit(draft, user, "created", "invoice", invoice.id, `Prescription sale ${invoice.invoiceNo}`);
          result = { prescription, invoice };
        });
        return json(res, 201, result);
      }
      if (req.method === "POST" && url.pathname === "/api/invoices/void") {
        if (!staffFull(user.role)) return json(res, 403, { error: "Only an administrator or doctor can void a bill." });
        const input = await bodyJson(req); let invoice;
        await store.transaction(async (draft) => {
          invoice = draft.invoices.find((row) => row.id === input.invoiceId && row.status !== "void"); if (!invoice) throw Object.assign(new Error("Invoice not found."), { status: 404 });
          if (Number(invoice.paid) > 0) throw new Error("Refund received payments before voiding this invoice so the cash ledger stays correct.");
          for (const line of invoice.medicines) {
            const medicine = draft.medicines.find((row) => row.id === line.id); if (!medicine) continue;
            const now = new Date().toISOString(); const restored = [];
            for (const allocation of line.batchAllocations || []) {
              const batch = draft.medicineBatches.find((row) => row.id === allocation.batchId);
              if (batch) { batch.remaining += allocation.quantity; batch.updatedAt = now; restored.push({ batchId: batch.id, batchNo: batch.batchNo, quantity: allocation.quantity }); }
            }
            if (!restored.length) {
              const batchId = randomUUID(); draft.medicineBatches.push({ id: batchId, medicineId: line.id, batchNo: `VOID-${invoice.invoiceNo}`, expiryDate: "", supplier: "Invoice reversal", unitCost: Number(medicine.costPrice) || 0, receivedQuantity: line.quantity, remaining: line.quantity, receivedAt: now, createdAt: now, updatedAt: now });
              restored.push({ batchId, batchNo: `VOID-${invoice.invoiceNo}`, quantity: line.quantity });
            }
            medicine.onHand += line.quantity; medicine.updatedAt = now; draft.stockMovements.push({ id: randomUUID(), medicineId: line.id, medicineName: line.name, direction: "in", quantity: line.quantity, batchAllocations: restored, reason: `Reversal of ${invoice.invoiceNo}`, userId: user.id, userName: user.name, invoiceId: invoice.id, createdAt: now, updatedAt: now });
          }
          invoice.status = "void"; invoice.updatedAt = new Date().toISOString();
          if (invoice.prescriptionId) {
            const prescription = draft.prescriptions.find((row) => row.id === invoice.prescriptionId);
            if (prescription) {
              for (const line of invoice.medicines || []) if (Number.isInteger(line.prescriptionItemIndex) && prescription.items[line.prescriptionItemIndex]) prescription.items[line.prescriptionItemIndex].dispensedQuantity = Math.max(0, Number(prescription.items[line.prescriptionItemIndex].dispensedQuantity || 0) - Number(line.quantity || 0));
              prescription.dispenseInvoiceIds = (prescription.dispenseInvoiceIds || []).filter((invoiceId) => invoiceId !== invoice.id);
              prescription.dispenseInvoiceId = prescription.dispenseInvoiceIds.at(-1) || "";
              prescription.status = prescription.items.every((item) => Number(item.dispensedQuantity || 0) >= Number(item.quantity)) ? "dispensed" : prescription.items.some((item) => Number(item.dispensedQuantity || 0) > 0) ? "part-dispensed" : "issued";
              prescription.dispensedAt = prescription.status === "issued" ? null : invoice.updatedAt; prescription.updatedAt = invoice.updatedAt;
            }
          }
          await audit(draft, user, "voided", "invoice", invoice.id, invoice.invoiceNo);
        });
        return json(res, 200, { invoice });
      }
      if (req.method === "GET" && url.pathname === "/api/report") {
        if (!staffFull(user.role) && user.role !== "receptionist") return json(res, 403, { error: "Your account cannot view financial reports." });
        const from = url.searchParams.get("from") || "0000-01-01"; const to = url.searchParams.get("to") || "9999-12-31";
        const invoices = store.get("invoices").filter((row) => row.status !== "void" && row.createdAt.slice(0, 10) >= from && row.createdAt.slice(0, 10) <= to);
        const allInvoices = store.get("invoices").filter((row) => row.status !== "void");
        const withinRange = (stamp) => String(stamp || "").slice(0, 10) >= from && String(stamp || "").slice(0, 10) <= to;
        const payments = allInvoices.flatMap((invoice) => (invoice.payments || []).filter((payment) => withinRange(payment.at)).map((payment) => ({ ...payment, invoiceNo: invoice.invoiceNo, patientName: invoice.patientName })));
        const refunds = allInvoices.flatMap((invoice) => (invoice.refunds || []).filter((refund) => withinRange(refund.at)).map((refund) => ({ ...refund, invoiceNo: invoice.invoiceNo, patientName: invoice.patientName })));
        const grouped = (rows, key, amountKey = "amount") => Object.entries(rows.reduce((result, row) => { const name = String(row[key] || "Not recorded"); result[name] = (result[name] || 0) + Number(row[amountKey] || 0); return result; }, {})).map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount);
        const treatmentRevenue = grouped(invoices.flatMap((invoice) => invoice.services || []), "name", "lineTotal");
        const medicineRevenue = grouped(invoices.flatMap((invoice) => invoice.medicines || []), "name", "lineTotal");
        const paymentsByMethod = grouped(payments, "method"); const paymentsByStaff = grouped(payments, "receivedBy");
        const collected = payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0); const refunded = refunds.reduce((sum, refund) => sum + Number(refund.amount || 0), 0);
        return json(res, 200, { invoices, payments, refunds, paymentsByMethod, paymentsByStaff, treatmentRevenue, medicineRevenue, totals: { count: invoices.length, gross: invoices.reduce((sum, row) => sum + Number(row.subtotal ?? row.total), 0), discounts: invoices.reduce((sum, row) => sum + Number(row.discount || 0), 0), collected, refunded, netCash: collected - refunded, outstanding: invoices.reduce((sum, row) => sum + Number(row.balance || 0), 0) } });
      }
      if (route[0] === "api" && route[1] === "data" && route[2] && COLLECTIONS.includes(route[2])) {
        const collection = route[2];
        if (req.method === "GET" && route.length === 3) {
          requireRole(user, collection); return json(res, 200, { rows: store.get(collection).map((row) => collection === "users" ? publicUser(row) : row) });
        }
        if (req.method === "POST" && route.length === 3) {
          const record = await createRecord(user, collection, await bodyJson(req)); return json(res, 201, { row: collection === "users" ? publicUser(record) : record });
        }
        if (req.method === "PUT" && route.length === 4) {
          const record = await updateRecord(user, collection, route[3], await bodyJson(req)); return json(res, 200, { row: collection === "users" ? publicUser(record) : record });
        }
        if (req.method === "DELETE" && route.length === 4) return json(res, 200, await removeRecord(user, collection, route[3]));
      }
      return json(res, 404, { error: "Page or action not found." });
    } catch (error) {
      console.error(error);
      return json(res, error.status || 400, { error: error.message || "Something went wrong." });
    }
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      server.on("error", (error) => console.error("Local app server error:", error));
      resolve({ server, url: `http://127.0.0.1:${address.port}`, close: () => new Promise((done) => server.close(done)) });
    });
  });
}

module.exports = { createServer };
