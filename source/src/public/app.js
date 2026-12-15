const root = document.getElementById("app");
const modalRoot = document.getElementById("modalRoot");
const toastRoot = document.getElementById("toast");
const printRoot = document.getElementById("printArea");
const state = { token: sessionStorage.getItem("suwasiri-token"), user: null, clinic: null, database: {}, communications: {}, data: {}, view: "overview", search: "", report: null, appointmentDate: new Date().toISOString().slice(0, 10) };

const esc = (value = "") => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const money = (amount = 0) => `Rs ${new Intl.NumberFormat("en-LK", { maximumFractionDigits: 2 }).format(Number(amount) || 0)}`;
const isoDate = (date = new Date()) => new Date(date).toLocaleDateString("en-LK", { year: "numeric", month: "short", day: "2-digit" });
const isoDateTime = (date = new Date()) => new Date(date).toLocaleString("en-LK", { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });
const localDateTimeInput = (date = new Date(Date.now() + 30 * 60 * 1000)) => { const d = new Date(date.getTime() - date.getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
const active = (collection) => (state.data[collection] || []).filter((row) => !row.deletedAt && row.active !== false);
const byId = (collection, id) => (state.data[collection] || []).find((row) => row.id === id);
const isFull = () => ["admin", "doctor"].includes(state.user?.role);
const titleCase = (value = "") => value.replace(/[-_]/g, " ").replace(/\b\w/g, (x) => x.toUpperCase());
function medicineAvailable(medicine) {
  const batches = (state.data.medicineBatches || []).filter((batch) => batch.medicineId === medicine.id && !batch.deletedAt);
  if (!batches.length) return Number(medicine.onHand) || 0;
  const today = new Date().toISOString().slice(0, 10);
  return batches.filter((batch) => Number(batch.remaining) > 0 && !batch.expiryUnknown && (!batch.expiryDate || batch.expiryDate >= today)).reduce((sum, batch) => sum + Number(batch.remaining), 0);
}
function batchState(batch) {
  if (batch.expiryUnknown) return ["Expiry not recorded", "amber"];
  if (!batch.expiryDate) return ["No expiry", "gray"];
  const today = new Date(); const date = new Date(`${batch.expiryDate}T00:00:00`); const days = Math.ceil((date - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 86_400_000);
  if (days < 0) return ["Expired", "red"];
  if (days <= 90) return [`Expires in ${days}d`, "amber"];
  return ["In date", ""];
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(path, { ...options, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) });
  if (response.status === 401 && !["/api/login", "/api/setup"].includes(path)) {
    state.token = null; sessionStorage.removeItem("suwasiri-token"); state.user = null; showAuth();
  }
  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json") ? await response.json() : response;
  if (!response.ok) { const error = new Error(payload?.error || `Request failed (${response.status}).`); error.status = response.status; throw error; }
  return payload;
}

function toast(message, error = false) {
  toastRoot.textContent = message; toastRoot.className = `toast show${error ? " error" : ""}`;
  clearTimeout(toastRoot._timer); toastRoot._timer = setTimeout(() => { toastRoot.className = "toast"; }, 3200);
}

function brandMark() {
  return `<div class="brand-mark"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21V10"/><path d="M12 13C5 13 4 8 4 5c5 0 8 2 8 7"/><path d="M12 15c0-6 3-9 8-9 0 5-2 9-8 9"/><path d="M7 20c1.4-2 2.8-3 5-3s3.6 1 5 3"/></svg></div>`;
}

async function boot() {
  try {
    const meta = await api("/api/meta"); state.clinic = meta.clinic; state.database = meta.database;
    if (!state.token) { meta.requiresSetup ? showSetup() : showLogin(); return; }
    await loadData(); renderApp();
  } catch (error) { if (error.status === 401) { showLogin(); return; } root.innerHTML = `<div class="login-page"><section class="login-hero"><div class="brand">${brandMark()}<div class="brand-title">SUWASIRI<span>AYURWEDIK TREATMENT CENTER</span></div></div><div class="hero-copy"><div class="eyebrow">Clinic management system</div><h1>Rooted in care.<br>Ready for today.</h1><p>A calmer way to run your patient records, treatments, pharmacy and billing.</p></div></section><section class="login-side"><div class="login-card"><h2>Can’t open the center</h2><p>${esc(error.message)} Close and reopen the app. If the problem continues, contact your system administrator.</p></div></section></div>`; }
}

async function loadData() {
  const result = await api("/api/bootstrap"); state.user = result.user; state.data = result.data; state.database = result.database; state.communications = result.communications || {};
}

function showAuth(isSetup = false) {
  isSetup ? showSetup() : showLogin();
}

function showLogin() {
  root.innerHTML = `<div class="login-page"><section class="login-hero"><div class="brand">${brandMark()}<div class="brand-title">SUWASIRI<span>AYURWEDIK TREATMENT CENTER</span></div></div><div class="hero-copy"><div class="eyebrow">Ayurvedic treatment center · Sri Lanka</div><h1>Rooted in care.<br>Ready for today.</h1><p>One quiet place for every part of your clinic: your patients, their treatments, your pharmacy, and the people who care for them.</p><div class="hero-treatments"><span>Head &amp; body massage</span><span>Steam therapy</span><span>Traditional treatments</span><span>Patient-first care</span></div></div><div class="hero-foot">${esc(state.clinic?.subtitle || "AYURWEDIK TREATMENT CENTER")}<br>${esc((state.clinic?.phones || []).join(" · "))}</div></section><section class="login-side"><form id="loginForm" class="login-card"><h2>Welcome back</h2><p>Sign in to your center workspace.</p><div class="field"><label for="username">Username</label><input id="username" name="username" autocomplete="username" required autofocus></div><div class="field"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required></div><div class="form-error" id="authError"></div><button class="primary" type="submit">Sign in</button><p style="font-size:10px;margin-top:20px">Private clinic system · Your data stays on this computer and syncs when MongoDB is available.</p></form></section></div>`;
}

function showSetup() {
  root.innerHTML = `<div class="login-page"><section class="login-hero"><div class="brand">${brandMark()}<div class="brand-title">SUWASIRI<span>AYURWEDIK TREATMENT CENTER</span></div></div><div class="hero-copy"><div class="eyebrow">Your clinic workspace</div><h1>A healthy start<br>for your center.</h1><p>Create the administrator account for Suwasiri. This account can add staff and control the whole clinic workspace.</p><div class="hero-treatments"><span>Patients</span><span>Treatments</span><span>Pharmacy</span><span>Billing</span></div></div><div class="hero-foot">First-time setup · Takes about a minute</div></section><section class="login-side"><form id="setupForm" class="login-card"><h2>Set up your center</h2><p>Create your secure administrator sign-in.</p><div class="field"><label for="name">Administrator name</label><input id="name" name="name" required autofocus></div><div class="field"><label for="username">Username</label><input id="username" name="username" autocomplete="username" required minlength="3" pattern="[A-Za-z0-9._-]{3,40}"><small>3–40 letters, numbers, dots, dashes or underscores.</small></div><div class="field"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="new-password" required minlength="10"><small>Use at least 10 characters.</small></div><div class="form-error" id="authError"></div><button class="primary" type="submit">Create administrator</button></form></section></div>`;
}

const NAV = [
  { id: "overview", text: "Overview", icon: "⌂", roles: ["admin", "doctor", "receptionist", "pharmacist"] },
  { id: "patients", text: "Patients", icon: "♙", roles: ["admin", "doctor", "receptionist", "pharmacist"] },
  { id: "appointments", text: "Appointments", icon: "▦", roles: ["admin", "doctor", "receptionist"] },
  { id: "billing", text: "New bill", icon: "＋", roles: ["admin", "doctor", "receptionist"] },
  { id: "invoices", text: "Bills & payments", icon: "▤", roles: ["admin", "doctor", "receptionist"] },
  { id: "pharmacy", text: "Pharmacy & stock", icon: "✳", roles: ["admin", "doctor", "pharmacist"] },
  { id: "visits", text: "Clinical notes", icon: "⌑", roles: ["admin", "doctor"] },
  { id: "plans", text: "Treatment courses", icon: "◷", roles: ["admin", "doctor", "receptionist"] },
  { id: "prescriptions", text: "Prescriptions", icon: "Rx", roles: ["admin", "doctor", "pharmacist"] },
  { id: "catalog", text: "Treatments & doctors", icon: "❋", roles: ["admin", "doctor"] },
  { id: "users", text: "Staff accounts", icon: "♧", roles: ["admin", "doctor"] },
  { id: "audit", text: "Audit log", icon: "◷", roles: ["admin", "doctor"] },
  { id: "reports", text: "Reports", icon: "▥", roles: ["admin", "doctor", "receptionist"] },
  { id: "settings", text: "Data & backups", icon: "⚙", roles: ["admin", "doctor"] }
];
const VIEW_TITLES = { overview: ["Good day", "Your center at a glance."], patients: ["Patients", "Patient profiles and registration."], appointments: ["Appointments", "Keep today’s care moving smoothly."], billing: ["New bill", "Add treatments, doctor fees and medicines."], invoices: ["Bills & payments", "Review invoices, payments and balances."], pharmacy: ["Pharmacy & stock", "Medicine catalogue and inventory control."], visits: ["Clinical notes", "Patient visits and clinical assessments."], plans: ["Treatment courses", "Plan a series of care sessions and track progress."], prescriptions: ["Prescriptions", "Doctor orders and pharmacy dispensing."], catalog: ["Treatments & doctors", "Set your services and consultation fees."], users: ["Staff accounts", "Manage secure sign-in and role access."], audit: ["Audit log", "Review staff actions and important record changes."], reports: ["Reports", "Track invoiced revenue and outstanding balances."], settings: ["Data & backups", "Local records, MongoDB connections and backups."] };

function renderApp() {
  if (!state.user) return;
  document.body.dataset.role = state.user.role;
  const allowed = NAV.filter((item) => item.roles.includes(state.user.role));
  if (!allowed.some((item) => item.id === state.view)) state.view = "overview";
  const fullName = esc(state.user.name);
  root.innerHTML = `<div class="app-shell"><aside class="sidebar"><div class="brand">${brandMark()}<div class="brand-title">SUWASIRI<span>AYURWEDIK TREATMENT CENTER</span></div></div><div class="clinic-mini">${esc((state.clinic?.phones || []).join(" · "))}<br>Natural healing for a healthier tomorrow</div><div class="nav-label">Clinic workspace</div><nav class="nav-list">${allowed.map((item) => `<button class="nav-item ${state.view === item.id ? "active" : ""}" data-view="${item.id}"><span class="nav-icon">${item.icon}</span>${item.text}</button>`).join("")}</nav><div class="sidebar-bottom"><div class="user-chip"><div class="avatar">${esc(state.user.name.slice(0, 1).toUpperCase())}</div><div style="min-width:0"><div class="user-name">${fullName}</div><div class="user-role">${esc(state.user.role)}</div></div></div><button class="logout" data-action="logout">Sign out</button><div style="font-size:9px;color:#aabb9f;padding:8px 4px 0">Created by Sathsara Kanishka</div></div></aside><main class="main"><header class="topbar"><div class="crumb">Suwasiri <span style="color:#a8b2a5">/</span> ${esc(VIEW_TITLES[state.view][0])}</div><div class="topbar-right"><div class="sync-pill"><span class="status-dot ${state.database?.localMongo?.includes("Unavailable") ? "offline" : ""}"></span><span>${esc(databaseLabel())}</span></div><div class="today">${isoDate()}</div></div></header><div id="viewContent">${renderView()}</div></main></div>`;
  root.innerHTML = `<div class="app-shell"><aside class="sidebar"><div class="brand">${brandMark()}<div class="brand-title">SUWASIRI<span>AYURWEDIK TREATMENT CENTER</span></div></div><div class="clinic-mini">${esc((state.clinic?.phones || []).join(" · "))}<br>Natural healing for a healthier tomorrow</div><div class="nav-label">Clinic workspace</div><nav class="nav-list">${allowed.map((item) => `<button class="nav-item ${state.view === item.id ? "active" : ""}" data-view="${item.id}"><span class="nav-icon">${item.icon}</span>${item.text}</button>`).join("")}</nav><div class="sidebar-bottom"><div class="user-chip"><div class="avatar">${esc(state.user.name.slice(0, 1).toUpperCase())}</div><div style="min-width:0"><div class="user-name">${fullName}</div><div class="user-role">${esc(state.user.role)}</div></div></div><button class="logout" data-action="logout">Sign out</button><div style="font-size:9px;color:#aabb9f;padding:8px 4px 0">Created by Sathsara Kanishka</div></div></aside><main class="main"><header class="topbar"><div class="crumb">Suwasiri <span style="color:#a8b2a5">/</span> ${esc(VIEW_TITLES[state.view][0])}</div><div class="topbar-right"><div class="sync-pill"><span class="status-dot ${state.database?.localMongo?.includes("Unavailable") ? "offline" : ""}"></span><span>${esc(databaseLabel())}</span></div><div class="today">${isoDate()}</div></div></header><div id="viewContent">${renderView()}</div></main></div>`;
  if (state.view === "billing") lineSum();
}

function databaseLabel() {
  const local = state.database?.localMongo || "Local file database active";
  const cloud = state.database?.cloudMongo || "Not configured";
  if (cloud.includes("Connected")) return "MongoDB cloud synced";
  if (local.includes("Connected")) return "Local MongoDB · offline ready";
  return "Local data · offline ready";
}

function heading(action = "") {
  const [title, subtitle] = VIEW_TITLES[state.view];
  const niceName = state.view === "overview" ? `${title}, ${state.user.name.split(" ")[0]}.` : title;
  return `<div class="page-heading"><div><h1>${esc(niceName)}</h1><p>${esc(subtitle)}</p></div><div class="heading-actions">${action}</div></div>`;
}

function stat(label, value, icon, note = "") { return `<div class="stat-card"><div class="stat-label"><span>${esc(label)}</span><span class="stat-icon">${icon}</span></div><div class="stat-value">${value}</div><div class="stat-note">${esc(note)}</div></div>`; }
function badge(text, flavor = "") { return `<span class="badge ${flavor}">${esc(text)}</span>`; }

function renderView() {
  switch (state.view) {
    case "overview": return renderOverview();
    case "patients": return renderPatients();
    case "appointments": return renderAppointments();
    case "billing": return renderBilling();
    case "invoices": return renderInvoices();
    case "pharmacy": return renderPharmacy();
    case "visits": return renderVisits();
    case "plans": return renderPlans();
    case "prescriptions": return renderPrescriptions();
    case "catalog": return renderCatalog();
    case "users": return renderUsers();
    case "audit": return renderAudit();
    case "reports": return renderReports();
    case "settings": return renderSettings();
    default: return "";
  }
}

function renderOverview() {
  const patients = active("patients"); const invoices = (state.data.invoices || []).filter((row) => row.status !== "void");
  const today = new Date().toISOString().slice(0, 10);
  const todayBills = invoices.filter((row) => row.createdAt?.slice(0, 10) === today);
  const dailyPayments = invoices.flatMap((row) => (row.payments || []).filter((payment) => payment.at?.slice(0, 10) === today)).reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  const dailyRefunds = invoices.flatMap((row) => (row.refunds || []).filter((refund) => refund.at?.slice(0, 10) === today)).reduce((sum, refund) => sum + Number(refund.amount || 0), 0);
  const collected = dailyPayments - dailyRefunds;
  const upcoming = active("appointments").filter((row) => row.status === "scheduled" && row.dateTime >= new Date().toISOString()).sort((a, b) => a.dateTime.localeCompare(b.dateTime)).slice(0, 5);
  const queueCount = active("appointments").filter((row) => row.dateTime.slice(0, 10) === today && ["checked-in", "in-treatment"].includes(row.status)).length;
  const recent = invoices.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5);
  const lowStock = active("medicines").filter((row) => medicineAvailable(row) <= Number(row.reorderLevel));
  const quick = `<button class="primary" data-view="billing">＋ &nbsp;Create a bill</button>${state.user.role !== "pharmacist" ? `<button class="secondary" data-action="new-patient">Register patient</button>` : ""}`;
  return `${heading(quick)}<div class="stat-grid">${stat("Patients", patients.length, "♙", "Active patient profiles")}${stat("Bills today", todayBills.length, "▤", `${money(collected)} net cash received`)}${stat("Patients in queue", queueCount, "▦", "Checked in or in treatment")}${stat("Low usable stock", lowStock.length, "✳", lowStock.length ? "Review medicine lots" : "Stock levels look good")}</div><div class="dashboard-grid"><section class="panel"><div class="panel-head"><h3>Upcoming appointments</h3><button class="secondary" data-view="appointments">View appointments</button></div>${upcoming.length ? `<div class="simple-list">${upcoming.map((row) => `<div class="simple-row"><div class="row-main"><div class="row-title">${esc(byId("patients", row.patientId)?.name || "Patient")}</div><div class="row-sub">${esc(byId("doctors", row.doctorId)?.name || "Doctor")} · ${isoDateTime(row.dateTime)}</div></div>${badge("Scheduled")}</div>`).join("")}</div>` : `<div class="empty"><strong>No upcoming appointments</strong>New bookings will appear here.</div>`}</section><section class="panel"><div class="panel-head"><h3>Recent bills</h3><button class="secondary" data-view="invoices">Open bills</button></div>${recent.length ? `<div class="simple-list">${recent.map((row) => `<div class="simple-row"><div class="row-main"><div class="row-title">${esc(row.patientName)} <span style="color:#8c9889;font-weight:400">· ${esc(row.invoiceNo)}</span></div><div class="row-sub">${isoDateTime(row.createdAt)}</div></div><div class="row-value">${money(row.total)}</div></div>`).join("")}</div>` : `<div class="empty"><strong>Nothing billed yet</strong>Your first invoice will show here.</div>`}</section></div><div class="panel" style="margin-top:15px"><div class="panel-head"><h3>Low usable stock</h3>${state.user.role !== "receptionist" ? `<button class="secondary" data-view="pharmacy">Open pharmacy</button>` : ""}</div>${lowStock.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Medicine</th><th>Usable</th><th>Reorder at</th><th>Status</th></tr></thead><tbody>${lowStock.slice(0, 6).map((row) => { const usable = medicineAvailable(row); return `<tr><td><strong>${esc(row.name)}</strong></td><td>${usable} ${esc(row.unit)}</td><td>${row.reorderLevel}</td><td>${badge(usable <= 0 ? "Out of stock" : "Reorder", "amber")}</td></tr>`; }).join("")}</tbody></table></div>` : `<div class="empty">Stock levels are above reorder quantities.</div>`}</div>`;
}

function searchToolbar(placeholder = "Search records...") { return `<div class="table-tools"><div class="search"><input type="search" data-search placeholder="${esc(placeholder)}" value="${esc(state.search)}"></div><div style="font-size:10px;color:#8a9587">${filteredCount()} records</div></div>`; }
function filteredCount() { return document.querySelectorAll("[data-record-row]").length || 0; }
function matchesSearch(values) { return !state.search || values.join(" ").toLowerCase().includes(state.search.toLowerCase()); }
function table(headers, rows, emptyTitle = "No records yet", emptyNote = "Add a record to get started.") { return `<div class="table-card">${searchToolbar()}<div class="table-wrap"><table class="data-table"><thead><tr>${headers.map((item) => `<th>${item}</th>`).join("")}</tr></thead><tbody>${rows || `<tr><td colspan="${headers.length}"><div class="empty"><strong>${esc(emptyTitle)}</strong>${esc(emptyNote)}</div></td></tr>`}</tbody></table></div></div>`; }

function renderPatients() {
  const action = state.user.role !== "pharmacist" ? `<button class="primary" data-action="new-patient">＋ &nbsp;Register patient</button>` : "";
  const rows = active("patients").filter((p) => matchesSearch([p.patientNo, p.name, p.phone, p.email, p.allergies, p.medicalConditions])).map((p) => `<tr data-record-row><td><strong>${esc(p.patientNo)}</strong></td><td><strong>${esc(p.name)}</strong></td><td>${esc(p.phone || "—")}<div class="row-sub">${p.phoneVerified ? badge("Verified") : p.phone ? badge("Not verified", "amber") : ""}</div></td><td>${esc(p.email || "—")}<div class="row-sub">${p.emailVerified ? badge("Verified") : p.email ? badge("Not verified", "amber") : ""}</div></td><td>${[p.allergies ? `Allergies: ${p.allergies}` : "", p.medicalConditions ? `Conditions: ${p.medicalConditions}` : "", p.currentMedications ? `Current medicines: ${p.currentMedications}` : ""].filter(Boolean).map((item) => `<div class="row-sub" style="color:#9a4d36">${esc(item)}</div>`).join("") || "—"}</td><td>${badge(p.consentStatus || "unknown", p.consentStatus === "declined" ? "red" : p.consentStatus === "signed" ? "" : "amber")}</td><td>${badge(p.residency === "foreign" ? "Foreign" : "Local", p.residency === "foreign" ? "amber" : "")}</td><td>${isoDate(p.createdAt)}</td><td><div class="table-actions"><button class="icon-btn" data-action="patient-chart" data-id="${p.id}">Chart</button>${state.user.role !== "pharmacist" ? `<button class="icon-btn" data-action="edit-patient" data-id="${p.id}">Edit</button>${p.email ? `<button class="icon-btn" data-action="verify-patient-email" data-id="${p.id}">${p.emailVerified ? "Reverify" : "Verify email"}</button>` : ""}${p.phone && !p.phoneVerified ? `<button class="icon-btn" data-action="verify-patient-phone" data-id="${p.id}">Verify phone</button>` : ""}<button class="icon-btn red" data-action="archive" data-collection="patients" data-id="${p.id}">Archive</button>` : ""}</div></td></tr>`).join("");
  return `${heading(action)}${table(["Patient no.", "Patient", "Phone", "Email & status", "Medical alerts", "Consent", "Rate", "Registered", ""], rows, "No patients registered", "Register the first patient profile.")}`;
}

function viewPatientChart(id) {
  const patient = byId("patients", id); if (!patient) return;
  const visits = (state.data.visits || []).filter((row) => row.patientId === id && !row.deletedAt).sort((a, b) => b.visitDate.localeCompare(a.visitDate));
  const prescriptions = (state.data.prescriptions || []).filter((row) => row.patientId === id && !row.deletedAt).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const appointments = (state.data.appointments || []).filter((row) => row.patientId === id && !row.deletedAt).sort((a, b) => b.dateTime.localeCompare(a.dateTime)).slice(0, 10);
  const invoices = (state.data.invoices || []).filter((row) => row.patientId === id && row.status !== "void").sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 10);
  const clinicalRows = visits.map((visit) => `<tr><td>${isoDateTime(visit.visitDate)}</td><td>${esc(byId("doctors", visit.doctorId)?.name || "Doctor")}</td><td>${esc(visit.chiefComplaint || "—")}</td><td>${esc(visit.diagnosis || "—")}</td><td>${[visit.bloodPressure && `BP ${visit.bloodPressure}`, visit.pulse && `Pulse ${visit.pulse}`, visit.temperatureC && `${visit.temperatureC}°C`, visit.weightKg && `${visit.weightKg} kg`].filter(Boolean).map(esc).join(" · ") || "—"}</td></tr>`).join("");
  const prescriptionRows = prescriptions.map((rx) => `<tr><td>${esc(rx.prescriptionNo || "Prescription")}</td><td>${isoDateTime(rx.createdAt)}</td><td>${(rx.items || []).map((item) => esc(item.medicineName)).join(", ")}</td><td>${badge(rx.status, rx.status === "dispensed" ? "" : "amber")}</td></tr>`).join("");
  const appointmentRows = appointments.map((appointment) => `<tr><td>${isoDateTime(appointment.dateTime)}</td><td>${esc(byId("doctors", appointment.doctorId)?.name || "Doctor")}</td><td>${badge(appointment.status, appointment.status === "completed" ? "" : "amber")}</td></tr>`).join("");
  const invoiceRows = invoices.map((invoice) => `<tr><td><button class="icon-btn" data-action="view-invoice" data-id="${invoice.id}">${esc(invoice.invoiceNo)}</button></td><td>${isoDateTime(invoice.createdAt)}</td><td>${money(invoice.total)}</td><td>${money(invoice.balance)}</td></tr>`).join("");
  const buttons = `${["admin", "doctor", "receptionist"].includes(state.user.role) ? `<button class="secondary" data-action="new-appointment" data-patient-id="${id}">Book appointment</button>` : ""}${isFull() ? `<button class="secondary" data-action="new-visit" data-patient-id="${id}">Record visit</button><button class="primary" data-action="new-prescription" data-patient-id="${id}">Write prescription</button>` : ""}`;
  showModal(`Patient chart · ${patient.name}`, `<div class="info-box"><strong>${esc(patient.patientNo)}</strong> · ${esc(patient.phone || "No phone")} · ${patient.dateOfBirth ? `DOB ${isoDate(patient.dateOfBirth)}` : "DOB not recorded"}<br>Emergency contact: ${esc(patient.emergencyContact || "Not recorded")}<br>Allergies: <strong style="color:#9a4d36">${esc(patient.allergies || "Not recorded")}</strong><br>Conditions: ${esc(patient.medicalConditions || "Not recorded")}<br>Current medicines: ${esc(patient.currentMedications || "Not recorded")}<br>Consent: ${esc(patient.consentStatus || "Not recorded")}</div>${state.data.visits ? `<h3 class="section-title">Clinical visits</h3><div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Doctor</th><th>Complaint</th><th>Assessment</th><th>Vitals</th></tr></thead><tbody>${clinicalRows || `<tr><td colspan="5">No clinical visits recorded.</td></tr>`}</tbody></table></div>` : ""}${state.data.prescriptions ? `<h3 class="section-title">Prescriptions</h3><div class="table-wrap"><table class="data-table"><thead><tr><th>Number</th><th>Date</th><th>Medicines</th><th>Status</th></tr></thead><tbody>${prescriptionRows || `<tr><td colspan="4">No prescriptions recorded.</td></tr>`}</tbody></table></div>` : ""}${state.data.appointments ? `<h3 class="section-title">Recent appointments</h3><div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Doctor</th><th>Status</th></tr></thead><tbody>${appointmentRows || `<tr><td colspan="3">No appointments recorded.</td></tr>`}</tbody></table></div>` : ""}${state.data.invoices ? `<h3 class="section-title">Recent bills</h3><div class="table-wrap"><table class="data-table"><thead><tr><th>Invoice</th><th>Date</th><th>Total</th><th>Balance</th></tr></thead><tbody>${invoiceRows || `<tr><td colspan="4">No bills recorded.</td></tr>`}</tbody></table></div>` : ""}<div class="modal-foot"><button class="secondary" data-action="close-modal">Close chart</button>${buttons}</div>`, true);
}

function renderAppointments() {
  const action = `<button class="primary" data-action="new-appointment">＋ &nbsp;Book appointment</button>`;
  const today = new Date().toISOString().slice(0, 10);
  const appointments = active("appointments").filter((a) => (!state.appointmentDate || a.dateTime.slice(0, 10) === state.appointmentDate) && matchesSearch([byId("patients", a.patientId)?.name, byId("doctors", a.doctorId)?.name, a.status, a.notes])).sort((a, b) => b.dateTime.localeCompare(a.dateTime));
  const queue = active("appointments").filter((a) => a.dateTime.slice(0, 10) === today && ["checked-in", "in-treatment"].includes(a.status)).sort((a, b) => (a.checkedInAt || a.dateTime).localeCompare(b.checkedInAt || b.dateTime));
  const queueRows = queue.map((a) => `<div class="simple-row"><div class="row-main"><div class="row-title">${esc(byId("patients", a.patientId)?.name || "Archived patient")} <span class="row-sub">· ${esc(byId("doctors", a.doctorId)?.name || "Doctor")} · ${isoDateTime(a.dateTime)}</span></div><div class="row-sub">${esc((a.serviceIds || []).map((id) => byId("services", id)?.name).filter(Boolean).join(", ") || "Visit")}${a.treatmentPlanId ? ` · Session ${a.sessionNumber || 1}` : ""}</div></div><div>${badge(a.status, a.status === "in-treatment" ? "" : "amber")}${a.status === "checked-in" ? ` <button class="icon-btn" data-action="appointment-status" data-status="in-treatment" data-id="${a.id}">Start treatment</button>` : ` <button class="icon-btn" data-action="appointment-status" data-status="completed" data-id="${a.id}">Complete</button>`}</div></div>`).join("");
  const rows = appointments.map((a) => {
    const patient = byId("patients", a.patientId); const next = a.status === "scheduled" ? ["checked-in", "Check in"] : a.status === "checked-in" ? ["in-treatment", "Start"] : a.status === "in-treatment" ? ["completed", "Complete"] : null;
    const reminder = patient?.emailVerified && !["completed", "cancelled", "no-show"].includes(a.status) ? `<button class="icon-btn" data-action="appointment-reminder" data-id="${a.id}">Email reminder</button>` : "";
    return `<tr data-record-row><td><strong>${isoDateTime(a.dateTime)}</strong></td><td>${esc(patient?.name || "Archived patient")}<div class="row-sub">${esc(patient?.patientNo || "")}</div></td><td>${esc(byId("doctors", a.doctorId)?.name || "Doctor")}</td><td>${esc((a.serviceIds || []).map((id) => byId("services", id)?.name).filter(Boolean).join(", ") || "—")}${a.treatmentPlanId ? `<div class="row-sub">Session ${a.sessionNumber || 1}</div>` : ""}</td><td>${badge(a.status, a.status === "cancelled" || a.status === "no-show" ? "gray" : a.status === "completed" || a.status === "in-treatment" ? "" : "amber")}</td><td><div class="table-actions">${next ? `<button class="icon-btn" data-action="appointment-status" data-status="${next[0]}" data-id="${a.id}">${next[1]}</button>` : ""}${a.status === "completed" && isFull() ? `<button class="icon-btn" data-action="new-visit" data-patient-id="${a.patientId}" data-appointment-id="${a.id}">Clinical note</button>` : ""}${reminder}<button class="icon-btn" data-action="edit-appointment" data-id="${a.id}">Edit</button><button class="icon-btn red" data-action="archive" data-collection="appointments" data-id="${a.id}">Archive</button></div></td></tr>`;
  }).join("");
  return `${heading(action)}<section class="panel" style="margin-bottom:15px"><div class="panel-head"><h3>Check-in &amp; treatment queue · today</h3><span class="badge ${queue.length ? "amber" : ""}">${queue.length} waiting / in treatment</span></div>${queueRows ? `<div class="simple-list">${queueRows}</div>` : `<div class="empty">No patients are currently checked in.</div>`}</section><div class="panel" style="margin-bottom:15px;display:flex;align-items:flex-end;gap:10px"><div class="field" style="margin:0;max-width:240px"><label>Appointments for</label><input type="date" id="appointmentDateFilter" value="${esc(state.appointmentDate || "")}"></div><button class="secondary" data-action="all-appointment-dates">Show all dates</button></div>${table(["Date & time", "Patient", "Doctor", "Treatment / course", "Status", ""], rows, "No appointments for this date", "Choose another date or book a patient’s next visit.")}`;
}

function renderBilling() {
  const patients = active("patients"); const doctors = active("doctors"); const services = active("services"); const medicines = active("medicines");
  if (!patients.length) return `${heading()}<div class="panel"><div class="empty"><strong>Register a patient first</strong>Create a patient profile before starting a bill.<br><br><button class="primary" data-action="new-patient">Register patient</button></div></div>`;
  return `${heading()}<form id="billForm"><div class="split"><div class="panel"><div class="panel-head"><h3>Patient &amp; doctor</h3><span style="font-size:10px;color:#81907e">Invoice details</span></div><div class="field"><label>Patient *</label><select name="patientId" id="billPatient" required>${patients.map((row) => `<option value="${row.id}">${esc(row.patientNo)} · ${esc(row.name)} (${row.residency === "foreign" ? "Foreign" : "Local"})</option>`).join("")}</select></div><div class="field"><label>Doctor *</label><select name="doctorId" required>${doctors.map((row) => `<option value="${row.id}">${esc(row.name)} · ${money(row.consultationFee)} fee</option>`).join("")}</select></div><div class="field"><label>Doctor fee</label><div id="doctorFeePreview" class="info-box">${money(doctors[0]?.consultationFee || 0)} <span style="color:#82907c">· captured from doctor’s current fee</span></div></div>${isFull() ? `<div class="field"><label>Discount (LKR)</label><input name="discountAmount" type="number" min="0" step="0.01" value="0"><small>Only admin/doctor may apply a discount. It cannot exceed the bill subtotal.</small></div>` : ""}<div class="field"><label>Initial payment</label><div class="inline-fields"><input name="paidAmount" type="number" min="0" step="0.01" value="0" placeholder="Amount"><select name="paymentMethod" aria-label="Payment method"><option value="cash">Cash</option><option value="card">Card</option><option value="bank transfer">Bank transfer</option></select></div></div><div class="field"><label>Chief complaint</label><input name="chiefComplaint" placeholder="Optional clinical note"></div><div class="form-grid"><div class="field"><label>Assessment / diagnosis</label><textarea name="diagnosis" placeholder="Optional"></textarea></div><div class="field"><label>Treatment plan / notes</label><textarea name="treatmentPlan" placeholder="Optional"></textarea></div></div></div><div class="panel"><div class="panel-head"><h3>Bill summary</h3><span id="patientRateBadge">Local patient rate</span></div><div class="section-title">Consultation &amp; treatments</div><div id="treatmentLines">${services.map((row) => `<div class="service-line"><div class="line-name"><input type="checkbox" id="servicepick-${row.id}" data-select-service="${row.id}"><label for="servicepick-${row.id}">${esc(row.name)} <span style="color:#8a9687">· ${row.durationMinutes} min</span></label></div><input class="qty" type="number" min="1" max="99" value="1" data-qty-service="${row.id}" disabled><div class="line-price" data-price-service="${row.id}">${money(row.localPrice)}</div></div>`).join("") || `<div class="empty">No active treatments. Add one under Treatments &amp; doctors.</div>`}</div><div class="section-title" style="margin-top:19px">Medicines</div><div id="medicineLines">${medicines.map((row) => `<div class="medicine-line"><div class="line-name"><label>${esc(row.name)} <span style="color:#8a9687">· ${medicineAvailable(row)} usable ${esc(row.unit)}</span></label></div><input class="qty" type="number" min="0" max="${medicineAvailable(row)}" step="1" value="0" data-qty-medicine="${row.id}"><div class="line-price">${money(row.sellingPrice)}</div></div>`).join("") || `<div class="empty">No active medicines in catalogue.</div>`}</div><div class="bill-summary"><div class="bill-total-line"><span>Doctor fee</span><strong id="summaryDoctor">${money(doctors[0]?.consultationFee || 0)}</strong></div><div class="bill-total-line"><span>Treatments</span><strong id="summaryTreatments">${money(0)}</strong></div><div class="bill-total-line"><span>Medicines</span><strong id="summaryMedicines">${money(0)}</strong></div><div class="bill-total-line"><span>Discount</span><strong id="summaryDiscount">${money(0)}</strong></div><div class="bill-total-line total"><span>Total</span><span id="summaryTotal">${money(doctors[0]?.consultationFee || 0)}</span></div><div class="bill-total-line"><span>Initial payment</span><strong id="summaryPaid">${money(0)}</strong></div></div><div class="form-error" id="billError"></div><button class="primary" type="submit" style="width:100%;margin-top:14px">Create bill &amp; update stock</button></div></div></form>`;
}

function renderInvoices() {
  const rows = (state.data.invoices || []).filter((a) => matchesSearch([a.invoiceNo, a.patientName, a.patientNo, a.status])).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((a) => {
    const patient = byId("patients", a.patientId); const canEmail = Boolean(patient?.email && patient.emailVerified && a.status !== "void");
    const canWhatsApp = Boolean(patient?.phone && patient.phoneVerified && patient.whatsappOptIn && a.status !== "void");
    const whatsappButton = canWhatsApp ? `<button class="icon-btn" data-action="whatsapp-invoice" data-id="${a.id}">Send WhatsApp PDF</button>` : `<button class="icon-btn" disabled title="A verified phone number and patient permission are required">${!patient?.phone ? "WhatsApp unavailable" : !patient.phoneVerified ? "Verify phone first" : "Record WhatsApp permission"}</button>`;
    return `<tr data-record-row><td><strong>${esc(a.invoiceNo)}</strong><div class="row-sub">${isoDateTime(a.createdAt)}</div></td><td>${esc(a.patientName)}<div class="row-sub">${esc(a.patientNo)} · ${a.patientResidency === "foreign" ? "Foreign" : "Local"}${patient?.emailVerified ? " · Email verified" : ""}</div></td><td>${esc(a.doctorName)}</td><td><strong>${money(a.total)}</strong>${a.discount ? `<div class="row-sub">Discount ${money(a.discount)}</div>` : ""}</td><td>${money(a.paid)}</td><td>${a.balance > 0 ? `<strong style="color:#9b6521">${money(a.balance)}</strong>` : money(0)}</td><td>${badge(a.status, a.status === "paid" ? "" : a.status === "void" ? "gray" : "amber")}</td><td><div class="table-actions"><button class="icon-btn" data-action="view-invoice" data-id="${a.id}">View / print</button>${canEmail ? `<button class="icon-btn" data-action="email-bill" data-id="${a.id}">Email bill</button>` : `<button class="icon-btn" disabled title="Email is optional; add and verify an address to email a bill">${patient?.email ? "Verify email first" : "Email optional"}</button>`}${whatsappButton}${a.balance > 0 && a.status !== "void" ? `<button class="icon-btn" data-action="add-payment" data-id="${a.id}">Payment</button>` : ""}${isFull() && a.paid > 0 && a.status !== "void" ? `<button class="icon-btn" data-action="refund-invoice" data-id="${a.id}">Refund</button>` : ""}${isFull() && a.paid <= 0 && a.status !== "void" ? `<button class="icon-btn red" data-action="void-invoice" data-id="${a.id}">Void</button>` : ""}</div></td></tr>`;
  }).join("");
  return `${heading(`<button class="primary" data-view="billing">＋ &nbsp;New bill</button>`)}${table(["Invoice", "Patient", "Doctor", "Total", "Paid", "Balance", "Status", ""], rows, "No invoices yet", "Completed bills will appear here.")}`;
}

function renderPharmacy() {
  const add = `<button class="primary" data-action="new-medicine">＋ &nbsp;Add medicine</button>`;
  const low = active("medicines").filter((m) => medicineAvailable(m) <= Number(m.reorderLevel));
  const lots = (state.data.medicineBatches || []).filter((batch) => !batch.deletedAt && Number(batch.remaining) > 0).sort((a, b) => (a.expiryDate || "9999").localeCompare(b.expiryDate || "9999"));
  const expiredUnits = lots.filter((batch) => batchState(batch)[0] === "Expired").reduce((sum, batch) => sum + Number(batch.remaining), 0);
  const unknownExpiryUnits = lots.filter((batch) => batch.expiryUnknown).reduce((sum, batch) => sum + Number(batch.remaining), 0);
  const expiringLots = lots.filter((batch) => batchState(batch)[0].startsWith("Expires in "));
  const rows = active("medicines").filter((m) => matchesSearch([m.name, m.sku, m.category])).map((m) => { const usable = medicineAvailable(m); const expired = lots.filter((batch) => batch.medicineId === m.id && batchState(batch)[0] === "Expired").reduce((sum, batch) => sum + Number(batch.remaining), 0); const unknown = lots.filter((batch) => batch.medicineId === m.id && batch.expiryUnknown).reduce((sum, batch) => sum + Number(batch.remaining), 0); return `<tr data-record-row><td><strong>${esc(m.name)}</strong><div class="row-sub">${esc(m.sku || "No code")} · ${esc(m.category || "General")}</div></td><td>${esc(m.unit)}</td><td><strong>${m.onHand}</strong><div class="row-sub">${usable} usable${expired ? ` · ${expired} expired` : ""}${unknown ? ` · ${unknown} expiry unverified` : ""}</div></td><td>${m.reorderLevel}</td><td>${money(m.sellingPrice)}</td><td>${usable <= Number(m.reorderLevel) ? badge(usable <= 0 ? "Out of stock" : "Low usable stock", "amber") : badge("In stock")}</td><td><div class="table-actions"><button class="icon-btn" data-action="stock-in" data-id="${m.id}">Receive lot</button><button class="icon-btn" data-action="stock-out" data-id="${m.id}">Issue</button><button class="icon-btn red" data-action="stock-writeoff" data-id="${m.id}">Write-off</button><button class="icon-btn" data-action="edit-medicine" data-id="${m.id}">Edit</button><button class="icon-btn red" data-action="archive" data-collection="medicines" data-id="${m.id}">Archive</button></div></td></tr>`; }).join("");
  const recent = (state.data.stockMovements || []).slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 8);
  const lotRows = lots.map((batch) => { const med = byId("medicines", batch.medicineId); const [label, flavor] = batchState(batch); return `<tr><td>${esc(med?.name || "Archived medicine")}</td><td>${esc(batch.batchNo)}</td><td>${esc(batch.supplier || "—")}</td><td>${batch.remaining} ${esc(med?.unit || "units")}</td><td>${batch.expiryDate ? isoDate(batch.expiryDate) : "—"}</td><td>${badge(label, flavor)}</td></tr>`; }).join("");
  return `${heading(add)}<div class="stat-grid">${stat("Active medicines", active("medicines").length, "✳", "In the pharmacy catalogue")}${stat("Low usable stock", low.length, "⚑", "Below reorder level")}${stat("Expiring within 90 days", expiringLots.length, "◷", "Review these lots")}${stat("Expired units", expiredUnits, "!", "Do not dispense these lots")}</div>${unknownExpiryUnits ? `<div class="info-box" style="margin-bottom:14px"><strong>Expiry dates need review:</strong> ${unknownExpiryUnits} units from older stock have no recorded expiry. They cannot be billed or dispensed until you write off the unverified opening balance and receive the verified batches with their actual expiry dates.</div>` : ""}${table(["Medicine", "Unit", "Stock on hand", "Reorder at", "Selling price", "Stock status", ""], rows, "No medicines added", "Add an item to manage inventory.")}<div class="panel" style="margin-top:15px"><div class="panel-head"><h3>Batch and expiry register</h3><span style="font-size:10px;color:#859081">Oldest expiry is used first</span></div>${lotRows ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Medicine</th><th>Batch</th><th>Supplier</th><th>Remaining</th><th>Expiry date</th><th>Status</th></tr></thead><tbody>${lotRows}</tbody></table></div>` : `<div class="empty">Receive stock with a batch and expiry date to track lots.</div>`}</div><div class="panel" style="margin-top:15px"><div class="panel-head"><h3>Recent stock movements</h3><span style="font-size:10px;color:#859081">${recent.length} recent records</span></div>${recent.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Medicine</th><th>Movement</th><th>Quantity</th><th>Reason</th><th>By</th><th>Date</th></tr></thead><tbody>${recent.map((m) => `<tr><td><strong>${esc(m.medicineName)}</strong></td><td>${badge(m.writeOff ? "Write-off" : m.direction === "in" ? "Received" : "Issued", m.writeOff || m.direction === "out" ? "amber" : "")}</td><td>${m.direction === "in" ? "+" : "−"}${m.quantity}</td><td>${esc(m.reason)}</td><td>${esc(m.userName || "System")}</td><td>${isoDateTime(m.createdAt)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">Stock adjustments will be listed here.</div>`}</div>`;
}

function renderVisits() {
  const action = `<button class="primary" data-action="new-visit">＋ &nbsp;Record visit</button>`;
  const rows = (state.data.visits || []).filter((v) => matchesSearch([byId("patients", v.patientId)?.name, byId("doctors", v.doctorId)?.name, v.diagnosis, v.chiefComplaint])).sort((a, b) => b.visitDate.localeCompare(a.visitDate)).map((v) => { const patient = byId("patients", v.patientId); const alerts = [patient?.allergies && patient.allergies.toLowerCase() !== "none known" ? `Allergies: ${patient.allergies}` : "", patient?.medicalConditions ? `Conditions: ${patient.medicalConditions}` : ""].filter(Boolean); return `<tr data-record-row><td><strong>${isoDateTime(v.visitDate)}</strong></td><td>${esc(patient?.name || "Archived patient")}${alerts.map((a) => `<div class="row-sub" style="color:#9a4d36">${esc(a)}</div>`).join("")}</td><td>${esc(byId("doctors", v.doctorId)?.name || "Doctor")}</td><td>${esc(v.chiefComplaint || "—")}</td><td>${[v.bloodPressure ? `BP ${v.bloodPressure}` : "", v.pulse ? `Pulse ${v.pulse}` : "", v.temperatureC ? `${v.temperatureC}°C` : "", v.weightKg ? `${v.weightKg} kg` : ""].filter(Boolean).map(esc).join(" · ") || "—"}</td><td>${esc(v.diagnosis || "—")}</td><td>${v.invoiceId ? `<button class="icon-btn" data-action="view-invoice" data-id="${v.invoiceId}">Invoice</button>` : "—"}</td><td><div class="table-actions"><button class="icon-btn" data-action="edit-visit" data-id="${v.id}">Edit</button><button class="icon-btn red" data-action="archive" data-collection="visits" data-id="${v.id}">Archive</button></div></td></tr>`; }).join("");
  return `${heading(action)}${table(["Visit", "Patient / alerts", "Doctor", "Complaint", "Vitals", "Assessment", "Bill", ""], rows, "No clinical notes yet", "Record patient assessment and treatment plans here.")}`;
}

function renderPlans() {
  const action = isFull() ? `<button class="primary" data-action="new-plan">＋ &nbsp;Create treatment course</button>` : "";
  const rows = (state.data.treatmentPlans || []).filter((p) => !p.deletedAt && matchesSearch([byId("patients", p.patientId)?.name, byId("doctors", p.doctorId)?.name, p.status, p.notes])).map((p) => {
    const sessions = active("appointments").filter((a) => a.treatmentPlanId === p.id && !["cancelled", "no-show"].includes(a.status));
    const completed = sessions.filter((a) => a.status === "completed").length; const patient = byId("patients", p.patientId); const status = p.status === "active" && completed >= Number(p.goalSessions) ? "completed" : p.status;
    const canBook = status === "active" && sessions.length < Number(p.goalSessions);
    return `<tr data-record-row><td><strong>${esc(patient?.patientNo || "")}</strong><div class="row-sub">${esc(patient?.name || "Archived patient")}</div></td><td>${esc(byId("doctors", p.doctorId)?.name || "Doctor")}</td><td>${esc((p.serviceIds || []).map((id) => byId("services", id)?.name).filter(Boolean).join(", "))}</td><td><strong>${completed}/${p.goalSessions}</strong><div class="row-sub">${sessions.length} scheduled or completed · ${esc(p.frequency || "Frequency not set")}</div></td><td>${isoDate(p.startDate || p.createdAt)}</td><td>${badge(status, status === "active" ? "" : "gray")}</td><td><div class="table-actions">${canBook ? `<button class="icon-btn" data-action="new-appointment" data-plan-id="${p.id}">Book session ${sessions.length + 1}</button>` : ""}${isFull() ? `<button class="icon-btn" data-action="edit-plan" data-id="${p.id}">Edit</button>` : ""}</div></td></tr>`;
  }).join("");
  return `${heading(action)}<div class="info-box" style="margin-bottom:14px">A course groups appointments into a planned treatment series. Completed appointments count toward progress. Course records are care plans, not a substitute for the clinician’s signed treatment notes.</div>${table(["Patient", "Doctor", "Treatments", "Sessions", "Started", "Status", ""], rows, "No treatment courses", "Doctors can create courses and reception can book the sessions.")}`;
}

function renderPrescriptions() {
  const action = isFull() ? `<button class="primary" data-action="new-prescription">＋ &nbsp;Write prescription</button>` : "";
  const canDispense = ["admin", "doctor", "pharmacist"].includes(state.user.role);
  const rows = (state.data.prescriptions || []).filter((p) => !p.deletedAt && matchesSearch([p.prescriptionNo, byId("patients", p.patientId)?.name, p.status, p.items?.map((i) => i.medicineName).join(" ")])).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((p) => { const remaining = (p.items || []).reduce((sum, item) => sum + Math.max(0, Number(item.quantity) - Number(item.dispensedQuantity || 0)), 0); const needsDispense = ["issued", "part-dispensed"].includes(p.status); return `<tr data-record-row><td><strong>${esc(p.prescriptionNo || "Prescription")}</strong><div class="row-sub">${isoDateTime(p.createdAt)}</div></td><td>${esc(byId("patients", p.patientId)?.name || "Archived patient")}<div class="row-sub">${esc(byId("patients", p.patientId)?.patientNo || "")}</div></td><td>${esc(byId("doctors", p.doctorId)?.name || "Doctor")}</td><td>${(p.items || []).map((i) => `<div>${esc(i.medicineName)} · ${esc(i.dose)} · ${esc(i.frequency)} · ${Number(i.dispensedQuantity || 0)}/${i.quantity} dispensed</div>`).join("")}</td><td>${badge(p.status, p.status === "dispensed" ? "" : p.status === "cancelled" ? "gray" : "amber")}</td><td><div class="table-actions"><button class="icon-btn" data-action="view-prescription" data-id="${p.id}">Details</button>${p.status === "issued" && isFull() ? `<button class="icon-btn" data-action="edit-prescription" data-id="${p.id}">Edit</button>` : ""}${needsDispense && canDispense ? `<button class="icon-btn" data-action="dispense-prescription" data-id="${p.id}">Dispense (${remaining} left)</button>` : ""}${p.dispenseInvoiceId && ["admin", "doctor", "receptionist"].includes(state.user.role) ? `<button class="icon-btn" data-action="view-invoice" data-id="${p.dispenseInvoiceId}">Latest medicine bill</button>` : ""}</div></td></tr>`; }).join("");
  return `${heading(action)}<div class="info-box" style="margin-bottom:14px">The pharmacy action checks unexpired batch stock, deducts it once and creates a medicine-only invoice. Dispensed prescriptions are locked for editing.</div>${table(["Prescription", "Patient", "Prescriber", "Medicine instructions", "Status", ""], rows, "No prescriptions yet", "Doctors can write a prescription from this page.")}`;
}

function renderCatalog() {
  const doctors = active("doctors").filter((d) => matchesSearch([d.name, d.registrationNo, d.phone])).map((d) => `<tr data-record-row><td><strong>${esc(d.name)}</strong></td><td>${esc(d.registrationNo || "—")}</td><td>${esc(d.phone || "—")}</td><td>${money(d.consultationFee)}</td><td><div class="table-actions"><button class="icon-btn" data-action="edit-doctor" data-id="${d.id}">Edit</button><button class="icon-btn red" data-action="archive" data-collection="doctors" data-id="${d.id}">Archive</button></div></td></tr>`).join("");
  const services = active("services").filter((s) => matchesSearch([s.name])).map((s) => `<tr data-record-row><td><strong>${esc(s.name)}</strong></td><td>${s.durationMinutes} min</td><td>${money(s.localPrice)}</td><td>${money(s.localPrice * s.foreignMultiplier)}</td><td>${s.foreignMultiplier}×</td><td><div class="table-actions"><button class="icon-btn" data-action="edit-service" data-id="${s.id}">Edit</button><button class="icon-btn red" data-action="archive" data-collection="services" data-id="${s.id}">Archive</button></div></td></tr>`).join("");
  return `${heading(`<button class="secondary" data-action="new-doctor">＋ Add doctor</button><button class="primary" data-action="new-service">＋ Add treatment</button>`)}<section class="panel" style="margin-bottom:15px"><div class="panel-head"><h3>Doctors &amp; consultation fees</h3></div>${table(["Doctor", "Registration no.", "Phone", "Consultation fee", ""], doctors, "No doctors in the list", "Add a doctor to use in appointments and billing.")}</section><section class="panel"><div class="panel-head"><h3>Treatment price list</h3><span style="font-size:10px;color:#7c887a">Foreign rate is calculated from the multiplier</span></div>${table(["Treatment", "Duration", "Local rate", "Foreign rate", "Multiplier", ""], services, "No treatments", "Add treatments and set their rate.")}</section>`;
}

function renderUsers() {
  const rows = (state.data.users || []).filter((u) => !u.deletedAt && matchesSearch([u.name, u.username, u.role])).map((u) => `<tr data-record-row><td><strong>${esc(u.name)}</strong></td><td>${esc(u.username)}</td><td>${badge(u.role, u.role === "admin" ? "" : "gray")}</td><td>${u.active ? badge("Active") : badge("Inactive", "gray")}</td><td>${isoDate(u.createdAt)}</td><td><div class="table-actions"><button class="icon-btn" data-action="edit-user" data-id="${u.id}">Edit / reset password</button>${u.id !== state.user.id ? `<button class="icon-btn red" data-action="archive" data-collection="users" data-id="${u.id}">Deactivate</button>` : ""}</div></td></tr>`).join("");
  return `${heading(`<button class="primary" data-action="new-user">＋ &nbsp;Add staff account</button>`)}<div class="info-box" style="margin-bottom:14px"><strong>Access at a glance.</strong> Admins and doctors can manage all clinic sections. Receptionists manage patient registration, appointments and billing. Pharmacists manage medicines and stock. Each account should belong to one staff member.</div>${table(["Staff member", "Username", "Role", "Status", "Added", ""], rows, "No staff accounts", "Add accounts for reception and pharmacy staff.")}`;
}

function renderAudit() {
  const rows = (state.data.auditLog || []).slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 1000).filter((row) => matchesSearch([row.actor, row.action, row.entity, row.detail])).map((row) => `<tr data-record-row><td>${isoDateTime(row.createdAt)}</td><td><strong>${esc(row.actor || "System")}</strong></td><td>${esc(row.action)}</td><td>${esc(row.entity)}</td><td>${esc(row.detail || row.entityId || "—")}</td></tr>`).join("");
  return `${heading()}<div class="info-box" style="margin-bottom:14px">The audit log records significant creates, edits, payments, refunds, stock changes, prescription dispensing, and email actions. Recent events are retained locally.</div>${table(["Date & time", "Staff member", "Action", "Record type", "Details"], rows, "No audit events", "Actions will appear here as staff use the system.")}`;
}

function renderReports() {
  const from = state.report?.from || new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10);
  const to = state.report?.to || new Date().toISOString().slice(0, 10);
  const invoices = state.report?.invoices || (state.data.invoices || []).filter((row) => row.status !== "void" && row.createdAt.slice(0, 10) >= from && row.createdAt.slice(0, 10) <= to);
  const totals = state.report?.totals || { count: invoices.length, gross: invoices.reduce((sum, row) => sum + Number(row.subtotal ?? row.total), 0), discounts: invoices.reduce((sum, row) => sum + Number(row.discount || 0), 0), collected: invoices.reduce((sum, row) => sum + Number(row.paid), 0), refunded: 0, netCash: invoices.reduce((sum, row) => sum + Number(row.paid), 0), outstanding: invoices.reduce((sum, row) => sum + Number(row.balance), 0) };
  const rows = invoices.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((row) => `<tr><td><strong>${esc(row.invoiceNo)}</strong></td><td>${isoDate(row.createdAt)}</td><td>${esc(row.patientName)}</td><td>${esc(row.doctorName)}</td><td>${money(row.total)}</td><td>${money(row.paid)}</td><td>${money(row.balance)}</td></tr>`).join("");
  const groupedPanel = (title, items) => `<section class="panel"><div class="panel-head"><h3>${title}</h3></div>${items?.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Category</th><th class="right">Amount</th></tr></thead><tbody>${items.map((item) => `<tr><td>${esc(item.name)}</td><td class="right">${money(item.amount)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">Run a report to see a breakdown.</div>`}</section>`;
  return `${heading(`<button class="secondary" data-action="export-report">Export CSV</button>`)}<form id="reportForm" class="panel" style="display:flex;align-items:flex-end;gap:12px;margin-bottom:15px"><div class="field" style="margin:0"><label>From</label><input name="from" type="date" value="${from}" required></div><div class="field" style="margin:0"><label>To</label><input name="to" type="date" value="${to}" required></div><button class="primary">Run report</button></form><div class="stat-grid">${stat("Invoices", totals.count, "▤", "Issued in selected dates")}${stat("Gross invoiced", money(totals.gross), "Rs", `${money(totals.discounts)} discounts`) }${stat("Payments received", money(totals.collected), "✓", "Payment date is in range")}${stat("Outstanding", money(totals.outstanding), "◷", `${money(totals.refunded)} refunded in range`)}</div><div class="info-box" style="margin-bottom:14px"><strong>Net cash received for this period: ${money(totals.netCash)}.</strong> This subtracts refunds recorded in the selected dates from payments received in those dates.</div><div class="dashboard-grid" style="margin-bottom:15px">${groupedPanel("Payments by method", state.report?.paymentsByMethod)}${groupedPanel("Payments received by staff", state.report?.paymentsByStaff)}</div><div class="dashboard-grid" style="margin-bottom:15px">${groupedPanel("Treatment revenue", state.report?.treatmentRevenue)}${groupedPanel("Medicine revenue", state.report?.medicineRevenue)}</div>${table(["Invoice", "Date", "Patient", "Doctor", "Total", "Paid", "Balance"], rows, "No invoices in this date range", "Change the date range and run again.")}`;
}

function renderSettings() {
  const base = `${heading()}<div class="panel"><div class="panel-head"><h3>Local data &amp; MongoDB</h3><span class="badge">Offline ready</span></div><div id="settingsContent"><div class="empty">Loading data settings…</div></div></div><div class="panel" style="margin-top:15px"><div class="panel-head"><h3>Backup &amp; restore</h3></div><div class="setting-row"><div class="setting-copy"><strong>Download a full backup</strong><span>Save patient, visit, billing, medicine and staff records to a JSON backup file. It contains private clinic and staff data; store it securely.</span></div><div class="setting-control"><button class="primary" data-action="download-backup">Download backup</button></div></div><div class="setting-row"><div class="setting-copy"><strong>Automatic daily backups</strong><span>The app encrypts daily backups for this Windows account and keeps the latest 30 days in its local backup folder.</span></div><div class="setting-control"><span class="badge">Enabled</span></div></div><div class="setting-row"><div class="setting-copy"><strong>Restore a backup</strong><span>Restore a downloaded JSON backup, or an encrypted daily .sdb backup from this Windows account. Restore replaces this computer and configured MongoDB mirrors.</span></div><div class="setting-control"><input id="restoreFile" type="file" accept="application/json,.json,.sdb" hidden><button class="secondary" data-action="choose-restore">Choose backup file</button></div></div><div class="info-box" style="margin-top:13px"><strong>Backup storage.</strong> Local patient data, database settings and automatic backups are encrypted using Windows secure storage. Downloaded JSON backups are portable and unencrypted. Keep an extra copy on a separate drive.</div></div>`;
  setTimeout(loadSettings, 0);
  return base;
}

async function loadSettings() {
  const mount = document.getElementById("settingsContent"); if (!mount) return;
  try {
    const settings = await api("/api/settings/storage"); state.database = settings;
    mount.innerHTML = `<div class="setting-row"><div class="setting-copy"><strong>Local MongoDB address</strong><span>Optional local MongoDB server for an on-device replica. If it is unavailable, the app continues using its encrypted-user local file database.</span></div><div class="setting-control"><input id="localMongoUri" value="${esc(settings.localUri || "mongodb://127.0.0.1:27017/suwasiri")}" autocomplete="off"></div></div><div class="setting-row"><div class="setting-copy"><strong>MongoDB cloud connection string</strong><span>Optional MongoDB Atlas or another MongoDB connection string. Add it to sync this center’s records online. Records also stay available locally when offline.</span></div><div class="setting-control"><input id="cloudMongoUri" type="password" value="" placeholder="${settings.cloudConfigured ? "Configured · enter a new value to replace" : "mongodb+srv://…"}" autocomplete="new-password"></div></div><div class="setting-row"><div class="setting-copy"><strong>Local database</strong><span>Primary database file stored only on this Windows computer. Writes are saved immediately and daily backups are created.</span></div><div class="setting-control"><span class="badge">Local and ready</span></div></div><div class="setting-row"><div class="setting-copy"><strong>Local MongoDB</strong><span>State: ${esc(settings.localMongo)}</span></div><div class="setting-control"><span class="badge ${settings.localMongo.includes("Connected") ? "" : "amber"}">${settings.localMongo.includes("Connected") ? "Connected" : "Offline fallback"}</span></div></div><div class="setting-row"><div class="setting-copy"><strong>MongoDB cloud sync</strong><span>State: ${esc(settings.cloudMongo)}</span></div><div class="setting-control"><span class="badge ${settings.cloudMongo.includes("Connected") ? "" : "amber"}">${settings.cloudMongo.includes("Connected") ? "Connected" : settings.cloudConfigured ? "Waiting for connection" : "Not configured"}</span>${settings.syncedAt ? `<small style="display:block;color:#7c8879;margin-top:7px">Last sync: ${isoDateTime(settings.syncedAt)}</small>` : ""}</div></div><div class="setting-row"><div class="setting-copy"><strong>Apply database settings</strong><span>Changes are checked now, then sync runs every 30 seconds.</span></div><div class="setting-control"><button class="primary" data-action="save-storage">Save &amp; connect</button></div></div>`;
    if (settings.cloudConfigured) mount.querySelector('[data-action="save-storage"]')?.insertAdjacentHTML("afterend", ` <button class="secondary" data-action="remove-cloud">Disconnect cloud</button>`);
    let mailPanel = document.getElementById("emailSettingsPanel");
    if (!mailPanel) { mailPanel = document.createElement("section"); mailPanel.id = "emailSettingsPanel"; mailPanel.className = "panel"; mailPanel.style.marginTop = "15px"; mount.closest(".panel").after(mailPanel); }
    mailPanel.innerHTML = `<div class="panel-head"><h3>Email delivery &amp; verification</h3><span class="badge">SMTP</span></div><div id="emailSettingsContent"><div class="empty">Loading email settings…</div></div>`;
    await loadEmailSettings();
    let whatsappPanel = document.getElementById("whatsappSettingsPanel");
    if (!whatsappPanel) { whatsappPanel = document.createElement("section"); whatsappPanel.id = "whatsappSettingsPanel"; whatsappPanel.className = "panel"; whatsappPanel.style.marginTop = "15px"; mailPanel.after(whatsappPanel); }
    whatsappPanel.innerHTML = `<div class="panel-head"><h3>WhatsApp bill delivery</h3><span class="badge">Cloud API</span></div><div id="whatsappSettingsContent"><div class="empty">Loading WhatsApp settings…</div></div>`;
    await loadWhatsAppSettings();
    await loadUpdateSettings();
  } catch (error) { mount.innerHTML = `<div class="info-box">${esc(error.message)}</div>`; }
}

async function loadEmailSettings() {
  const mount = document.getElementById("emailSettingsContent"); if (!mount) return;
  try {
    const settings = await api("/api/settings/email");
    mount.innerHTML = `<div class="info-box" style="margin-bottom:14px">Patient email and phone are optional. Verified email is required only for emailing bills. Email uses a six-digit code; phone verification prepares a WhatsApp code for staff to send, so no SMS account is needed. Registration is never blocked by verification. SMTP settings are encrypted with Windows secure storage. Example: Gmail uses smtp.gmail.com with an app password; many business mailboxes use their provider’s SMTP host.</div><div class="form-grid">${field("host", "SMTP server host", settings.host || "", "text", { required: true, placeholder: "smtp.example.com" })}${field("port", "SMTP port", settings.port || 587, "number", { min: 1, required: true })}${field("username", "SMTP username", settings.username || "", "text", { placeholder: "Email account or SMTP user" })}${field("password", "SMTP password / app password", "", "password", { placeholder: settings.hasPassword ? "Saved · leave blank to keep current" : "SMTP password" })}${field("fromEmail", "Sender email address", settings.fromEmail || "", "email", { required: true, placeholder: "clinic@example.com" })}${field("fromName", "Sender name", settings.fromName || "Suwasiri Ayurveda Center")}</div><div class="field"><label class="check-row"><input id="smtpSecure" type="checkbox" ${settings.secure ? "checked" : ""}> Use implicit TLS (usually port 465; leave off for STARTTLS on port 587)</label></div><div class="inline-fields"><button class="primary" type="button" data-action="save-email">Save &amp; test SMTP</button><span>${settings.configured ? badge(settings.lastError ? "Check failed" : "Configured", settings.lastError ? "amber" : "") : badge("Not configured", "gray")}</span></div>${settings.lastError ? `<div class="form-error show" style="margin-top:12px">${esc(settings.lastError)}</div>` : ""}`;
  } catch (error) { mount.innerHTML = `<div class="info-box">${esc(error.message)}</div>`; }
}

async function loadWhatsAppSettings() {
  const mount = document.getElementById("whatsappSettingsContent"); if (!mount) return;
  try {
    const settings = await api("/api/settings/whatsapp");
    const stateBadge = settings.configured ? badge(settings.lastError ? "Connection failed" : "Configured", settings.lastError ? "amber" : "") : badge("Not configured", "gray");
    mount.innerHTML = `<div class="info-box" style="margin-bottom:14px">Sending a bill uploads its PDF and sends the document with a WhatsApp Business Cloud API template in one click. Configure Meta’s Phone Number ID and a permanent access token. The token is encrypted for this Windows account. The template must be approved, use a document header and have exactly three body placeholders in this order: patient name, invoice number, total. Patients must have a verified phone number. WhatsApp may charge per message.</div><div class="form-grid">${field("phoneNumberId", "Meta Phone Number ID", settings.phoneNumberId || "", "text", { required: true, placeholder: "Numeric ID from WhatsApp API setup" })}${field("apiVersion", "Graph API version", settings.apiVersion || "v27.0", "text", { required: true, placeholder: "v27.0" })}${field("templateName", "Approved bill template name", settings.templateName || "suwasiri_bill_receipt", "text", { required: true, placeholder: "suwasiri_bill_receipt" })}${field("language", "Template language code", settings.language || "en_US", "text", { required: true, placeholder: "en_US" })}${field("accessToken", "WhatsApp access token", "", "password", { required: !settings.hasToken, placeholder: settings.hasToken ? "Saved · leave blank to keep current" : "Permanent system-user token", wide: true })}</div><div class="inline-fields"><button class="primary" type="button" data-action="save-whatsapp">Save &amp; test WhatsApp</button><span>${stateBadge}${settings.businessPhone ? ` · ${esc(settings.businessPhone)}` : ""}</span></div>${settings.lastError ? `<div class="form-error show" style="margin-top:12px">${esc(settings.lastError)}</div>` : ""}<div class="info-box" style="margin-top:14px"><strong>Register the clinic’s sender number</strong><br>If sending a bill returns error 133010, Meta has not registered the business sender for Cloud API. Enter the six-digit registration PIN below and register it here. If a PIN was already set for this number, use that PIN; otherwise choose one. Store it securely for your clinic. This app sends the PIN to Meta but does not save it. The saved access token must include <code>whatsapp_business_management</code>. Do not use a patient’s phone verification code here.</div><div class="form-grid" style="margin-top:12px"><div class="field"><label for="whatsappRegistrationPin">Sender registration PIN · 6 digits</label><input id="whatsappRegistrationPin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="Six-digit Meta PIN"></div><div class="field" style="align-self:end"><button class="secondary" type="button" data-action="register-whatsapp-sender">Register sender with Meta</button></div></div><div class="row-sub" style="margin-top:12px">Create an approved Utility template in WhatsApp Manager with a document header and body: “Hello {{1}}, your bill {{2}} from SUWASIRI is ready. Total: {{3}}. The invoice PDF is attached.” Suggested sample values: Patient, SW-2026-00001, Rs 5,000.</div>`;
  } catch (error) { mount.innerHTML = `<div class="info-box">${esc(error.message)}</div>`; }
}

async function loadUpdateSettings() {
  const mailPanel = document.getElementById("emailSettingsPanel"); if (!mailPanel) return;
  let panel = document.getElementById("updateSettingsPanel");
  if (!panel) { panel = document.createElement("section"); panel.id = "updateSettingsPanel"; panel.className = "panel"; panel.style.marginTop = "15px"; mailPanel.after(panel); }
  const oldInput = panel.querySelector("#updateFeedUrl");
  const keepTypedValue = document.activeElement === oldInput;
  const typedValue = oldInput?.value;
  try {
    const settings = await api("/api/settings/updates");
    const busy = ["checking", "downloading", "installing"].includes(settings.phase);
    const statusLabel = settings.phase === "checking" ? "Checking" : settings.phase === "downloading" ? "Downloading" : settings.phase === "downloaded" ? "Ready to install" : settings.phase === "available" ? "Update available" : settings.phase === "up-to-date" ? "Up to date" : settings.phase === "error" ? "Update error" : settings.phase === "development" ? "Development build" : settings.phase === "unconfigured" ? "Not configured" : "Ready";
    const flavor = ["error", "unconfigured", "development"].includes(settings.phase) ? "amber" : "";
    const action = settings.phase === "available"
      ? `<button class="primary" type="button" data-action="download-update">Download update</button>`
      : settings.phase === "downloaded"
        ? `<button class="primary" type="button" data-action="install-update">Restart &amp; install</button>`
        : `<button class="secondary" type="button" data-action="check-updates" ${!settings.packaged || !settings.configured || busy ? "disabled" : ""}>${busy ? "Working…" : "Check for updates"}</button>`;
    panel.innerHTML = `<div class="panel-head"><h3>Software updates</h3>${badge(statusLabel, flavor)}</div><div class="info-box" style="margin-bottom:14px">The public GitHub repository URL is ready by default. The app checks its published GitHub Releases; you can also use another HTTPS folder containing latest.yml, the installer and blockmap. Updates preserve staff records in the app’s user-data folder.</div><div class="setting-row"><div class="setting-copy"><strong>Update source</strong><span>Use a public GitHub repository URL or an HTTPS folder with update files.</span></div><div class="setting-control"><input id="updateFeedUrl" type="url" value="${esc(settings.feedUrl || "")}" placeholder="https://github.com/sathsarakanishka/suwasiri-updates" autocomplete="off"></div></div><div class="inline-fields"><button class="secondary" type="button" data-action="save-update-feed">Save feed</button>${action}<span id="updateStatus">${esc(settings.message || "Configure an HTTPS feed to enable updates.")}${settings.percent > 0 && settings.phase === "downloading" ? ` · ${settings.percent}%` : ""}</span></div>${settings.phase === "downloading" ? `<progress max="100" value="${settings.percent || 0}" style="width:100%;margin-top:12px"></progress>` : ""}`;
    if (keepTypedValue && panel.querySelector("#updateFeedUrl")) panel.querySelector("#updateFeedUrl").value = typedValue;
    if (["checking", "downloading"].includes(settings.phase)) setTimeout(() => { if (state.view === "settings") loadUpdateSettings(); }, 2000);
  } catch (error) { panel.innerHTML = `<div class="panel-head"><h3>Software updates</h3></div><div class="info-box">${esc(error.message)}</div>`; }
}

function showModal(title, content, wide = false) {
  modalRoot.innerHTML = `<div class="modal-backdrop" data-close-modal><section class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true"><div class="modal-head"><h2>${esc(title)}</h2><button class="modal-close" type="button" data-action="close-modal" aria-label="Close">×</button></div><div class="modal-body">${content}</div></section></div>`;
}
function closeModal() { modalRoot.innerHTML = ""; }
function field(name, label, value = "", type = "text", opts = {}) {
  const required = opts.required ? "required" : ""; const placeholder = opts.placeholder ? `placeholder="${esc(opts.placeholder)}"` : "";
  const min = opts.min !== undefined ? `min="${opts.min}"` : ""; const step = opts.step ? `step="${opts.step}"` : ""; const wide = opts.wide ? "span-2" : "";
  return `<div class="field ${wide}"><label>${esc(label)}${opts.required ? " *" : ""}</label>${opts.select ? `<select name="${name}" ${required}>${opts.select.map(([v, label]) => `<option value="${esc(v)}" ${String(value) === String(v) ? "selected" : ""}>${esc(label)}</option>`).join("")}</select>` : opts.textarea ? `<textarea name="${name}" ${placeholder}>${esc(value)}</textarea>` : `<input name="${name}" type="${type}" value="${esc(value)}" ${required} ${placeholder} ${min} ${step}>`}</div>`;
}
function checkField(name, label, checked = false) { return `<div class="field span-2"><label class="check-row"><input name="${name}" type="checkbox" ${checked ? "checked" : ""}> ${esc(label)}</label></div>`; }
function modalForm(form, itemId, contents, wide = false, extraAttributes = "") {
  return `<form data-form="${form}" data-id="${itemId || ""}" ${extraAttributes}><div class="form-grid">${contents}</div><div class="form-error" id="modalError"></div><div class="modal-foot"><button type="button" class="secondary" data-action="close-modal">Cancel</button><button class="primary" type="submit">Save changes</button></div></form>`;
}

function openPatient(id = "", returnInvoiceId = "") {
  const row = id ? byId("patients", id) : {};
  const content = [field("name", "Full name", row.name || "", "text", { required: true, wide: true }), field("phone", "Phone", row.phone || "", "tel", { placeholder: "Mobile number, e.g. 0712345678" }), field("email", "Email (optional)", row.email || "", "email"), field("gender", "Gender", row.gender || "", "text", { select: [["", "Not specified"], ["female", "Female"], ["male", "Male"], ["other", "Other"]] }), field("dateOfBirth", "Date of birth", row.dateOfBirth || "", "date"), field("residency", "Treatment rate", row.residency || "local", "text", { select: [["local", "Local resident"], ["foreign", "Foreign visitor · double rate"]] }), field("address", "Address", row.address || "", "text", { wide: true }), field("emergencyContact", "Emergency contact", row.emergencyContact || "", "tel"), field("allergies", "Allergies (enter ‘None known’ if confirmed)", row.allergies || "", "text", { wide: true }), field("medicalConditions", "Important medical conditions", row.medicalConditions || "", "text", { wide: true }), field("currentMedications", "Current medicines / supplements", row.currentMedications || "", "text", { wide: true }), field("consentStatus", "Treatment consent", row.consentStatus || "unknown", "text", { select: [["unknown", "Not recorded"], ["signed", "Consent obtained"], ["declined", "Declined"]] }), field("notes", "Administrative notes", row.notes || "", "text", { wide: true })].join("");
  const returnAttribute = returnInvoiceId ? `data-return-invoice="${esc(returnInvoiceId)}"` : "";
  showModal(id ? "Edit patient" : "Register patient", `<div class="info-box" style="margin-bottom:12px;font-size:11px">Email and phone are optional. Registration is never blocked by verification. Email uses a code; phone verification prepares a WhatsApp message for staff to send. Only record WhatsApp permission when the patient agrees.</div>${modalForm("patients", id, content + checkField("whatsappOptIn", "Patient agrees to receive invoices and treatment messages by WhatsApp", row.whatsappOptIn === true), false, returnAttribute)}`);
}

function openAppointment(id = "", planId = "", patientId = "") {
  const row = id ? byId("appointments", id) : {};
  const plan = row.treatmentPlanId ? byId("treatmentPlans", row.treatmentPlanId) : planId ? byId("treatmentPlans", planId) : null;
  const patientOpts = active("patients").map((p) => [p.id, `${p.patientNo} · ${p.name}`]); const doctorOpts = active("doctors").map((d) => [d.id, d.name]);
  const serviceOpts = active("services").map((s) => [s.id, `${s.name} · ${s.durationMinutes} min`]);
  const planOpts = active("treatmentPlans").filter((item) => item.status === "active" || item.id === row.treatmentPlanId).map((item) => [item.id, `${byId("patients", item.patientId)?.name || "Patient"} · ${item.goalSessions} sessions · ${item.status}`]);
  const selectedPlan = plan || (planOpts.length ? null : null);
  const selectedPatient = row.patientId || selectedPlan?.patientId || patientId || patientOpts[0]?.[0] || "";
  const selectedDoctor = row.doctorId || selectedPlan?.doctorId || doctorOpts[0]?.[0] || "";
  const chosenServices = row.serviceIds || selectedPlan?.serviceIds || [];
  const content = `${field("patientId", "Patient", selectedPatient, "text", { select: patientOpts, required: true })}${field("doctorId", "Doctor", selectedDoctor, "text", { select: doctorOpts, required: true })}${field("treatmentPlanId", "Treatment course (optional)", row.treatmentPlanId || selectedPlan?.id || "", "text", { select: [["", "Individual appointment"], ...planOpts], wide: true })}${field("dateTime", "Appointment date & time", row.dateTime ? localDateTimeInput(new Date(row.dateTime)) : localDateTimeInput(), "datetime-local", { required: true })}${field("status", "Status", row.status || "scheduled", "text", { select: [["scheduled", "Scheduled"], ["checked-in", "Checked in"], ["in-treatment", "In treatment"], ["completed", "Completed"], ["cancelled", "Cancelled"], ["no-show", "No show"]] })}<div class="field span-2"><label>Treatments</label><select name="serviceIds" multiple size="4">${serviceOpts.map(([id, label]) => `<option value="${id}" ${chosenServices.includes(id) ? "selected" : ""}>${esc(label)}</option>`).join("")}</select><small>For a course appointment, select its assigned treatments. Hold Ctrl to choose more than one.</small></div>${field("notes", "Notes", row.notes || "", "text", { wide: true })}`;
  showModal(id ? "Edit appointment" : "Book appointment", modalForm("appointments", id, content));
}

function openVisit(id = "", patientId = "", appointmentId = "") {
  const row = id ? byId("visits", id) : {}; const patients = active("patients").map((p) => [p.id, `${p.patientNo} · ${p.name}`]); const doctors = active("doctors").map((d) => [d.id, d.name]);
  const selectedPatient = byId("patients", row.patientId || patientId || patients[0]?.[0]);
  const appointments = (state.data.appointments || []).filter((a) => !a.deletedAt && a.patientId === selectedPatient?.id).map((a) => [a.id, `${isoDateTime(a.dateTime)} · ${a.status}`]);
  const safety = selectedPatient ? `<div class="field span-2"><div class="info-box"><strong>Patient safety check:</strong> Allergies: ${esc(selectedPatient.allergies || "Not recorded")} · Conditions: ${esc(selectedPatient.medicalConditions || "Not recorded")} · Current medicines: ${esc(selectedPatient.currentMedications || "Not recorded")} · Consent: ${esc(selectedPatient.consentStatus || "Not recorded")}</div></div>` : "";
  const content = `${field("patientId", "Patient", row.patientId || patientId || patients[0]?.[0] || "", "text", { select: patients, required: true })}${field("doctorId", "Doctor", row.doctorId || byId("appointments", appointmentId)?.doctorId || doctors[0]?.[0] || "", "text", { select: doctors, required: true })}${field("appointmentId", "Linked appointment (optional)", row.appointmentId || appointmentId || "", "text", { select: [["", "No linked appointment"], ...appointments], wide: true })}${field("visitDate", "Visit date & time", row.visitDate ? localDateTimeInput(new Date(row.visitDate)) : localDateTimeInput(), "datetime-local", { required: true })}${field("chiefComplaint", "Chief complaint", row.chiefComplaint || "", "text")}${safety}<div class="field span-2"><label>Vitals</label><div class="form-grid">${field("bloodPressure", "Blood pressure", row.bloodPressure || "", "text", { placeholder: "e.g. 120/80 mmHg" })}${field("pulse", "Pulse / min", row.pulse || "", "number", { min: 1, max: 300 })}${field("temperatureC", "Temperature °C", row.temperatureC || "", "number", { min: 20, max: 50, step: "0.1" })}${field("weightKg", "Weight kg", row.weightKg || "", "number", { min: 0.1, max: 500, step: "0.1" })}</div></div>${field("diagnosis", "Assessment / diagnosis", row.diagnosis || "", "text", { wide: true })}${field("treatmentPlan", "Treatment plan", row.treatmentPlan || "", "text", { wide: true })}${field("notes", "Clinical notes", row.notes || "", "text", { wide: true })}`;
  showModal(id ? "Edit clinical note" : "Record patient visit", modalForm("visits", id, content));
}

function openPlan(id = "") {
  const row = id ? byId("treatmentPlans", id) : {};
  const patients = active("patients").map((p) => [p.id, `${p.patientNo} · ${p.name}`]); const doctors = active("doctors").map((d) => [d.id, d.name]); const services = active("services").map((s) => [s.id, `${s.name} · ${s.durationMinutes} min`]);
  const content = `${field("patientId", "Patient", row.patientId || patients[0]?.[0] || "", "text", { select: patients, required: true })}${field("doctorId", "Responsible doctor", row.doctorId || doctors[0]?.[0] || "", "text", { select: doctors, required: true })}${field("goalSessions", "Planned sessions", row.goalSessions || 5, "number", { min: 1, required: true })}${field("frequency", "Suggested frequency", row.frequency || "", "text", { placeholder: "e.g. twice weekly" })}${field("startDate", "Start date", row.startDate || new Date().toISOString().slice(0, 10), "date", { required: true })}${id ? field("status", "Status", row.status || "active", "text", { select: [["active", "Active"], ["completed", "Completed"], ["cancelled", "Cancelled"]] }) : ""}<div class="field span-2"><label>Treatments in this course *</label><select name="serviceIds" multiple size="5" required>${services.map(([serviceId, label]) => `<option value="${serviceId}" ${(row.serviceIds || []).includes(serviceId) ? "selected" : ""}>${esc(label)}</option>`).join("")}</select><small>Hold Ctrl to select the treatments used for each session.</small></div>${field("notes", "Clinical course notes", row.notes || "", "text", { wide: true })}`;
  showModal(id ? "Edit treatment course" : "Create treatment course", modalForm("treatmentPlans", id, content, true), true);
}

function openPrescription(id = "", patientId = "") {
  const row = id ? byId("prescriptions", id) : {};
  const patients = active("patients").map((p) => [p.id, `${p.patientNo} · ${p.name}`]); const doctors = active("doctors").map((d) => [d.id, d.name]); const medicines = active("medicines").map((m) => [m.id, `${m.name} · ${m.unit} · ${money(m.sellingPrice)}`]);
  const selectedPatientId = row.patientId || patientId || patients[0]?.[0] || "";
  const visits = (state.data.visits || []).filter((v) => !v.deletedAt && (!selectedPatientId || v.patientId === selectedPatientId)).map((v) => [v.id, `${isoDateTime(v.visitDate)} · ${v.chiefComplaint || "Visit"}`]);
  const patient = byId("patients", selectedPatientId);
  const itemCount = Math.max(6, row.items?.length || 0);
  const rows = Array.from({ length: itemCount }, (_, index) => {
    const item = row.items?.[index] || {};
    return `<div class="prescription-line" data-prescription-item><div class="field"><label>Medicine</label><select name="medicineId"><option value="">Choose medicine</option>${medicines.map(([medicineId, label]) => `<option value="${medicineId}" ${item.medicineId === medicineId ? "selected" : ""}>${esc(label)}</option>`).join("")}</select></div><div class="field"><label>Dose</label><input name="dose" value="${esc(item.dose || "")}" placeholder="e.g. 1 tablet"></div><div class="field"><label>Route</label><input name="route" value="${esc(item.route || "oral")}" placeholder="oral"></div><div class="field"><label>Frequency</label><input name="frequency" value="${esc(item.frequency || "")}" placeholder="e.g. twice daily"></div><div class="field"><label>Days</label><input name="durationDays" type="number" min="0" max="365" value="${item.durationDays || ""}"></div><div class="field"><label>Qty to dispense</label><input name="quantity" type="number" min="1" max="1000" value="${item.quantity || ""}"></div><div class="field span-2"><label>Instructions</label><input name="instructions" value="${esc(item.instructions || "")}" placeholder="e.g. after meals"></div></div>`;
  }).join("");
  const safety = patient ? `<div class="field span-2"><div class="info-box"><strong>Review before prescribing:</strong> Allergies: ${esc(patient.allergies || "Not recorded")} · Current medicines: ${esc(patient.currentMedications || "Not recorded")} · Conditions: ${esc(patient.medicalConditions || "Not recorded")}</div></div>` : "";
  const content = `${field("patientId", "Patient", selectedPatientId, "text", { select: patients, required: true })}${field("doctorId", "Prescribing doctor", row.doctorId || doctors[0]?.[0] || "", "text", { select: doctors, required: true })}${field("visitId", "Linked clinical visit (optional)", row.visitId || "", "text", { select: [["", "No linked visit"], ...visits], wide: true })}${safety}<div class="field span-2"><label>Medicines</label><small>Select each medicine row you need. Each selected medicine requires dose, frequency and quantity.</small></div><div class="field span-2">${rows}</div>${field("notes", "Additional notes", row.notes || "", "text", { wide: true })}`;
  showModal(id ? "Edit prescription" : "Write prescription", modalForm("prescriptions", id, content, true), true);
}

function openDispensePrescription(id) {
  const prescription = byId("prescriptions", id); if (!prescription) return;
  const rows = (prescription.items || []).map((item, index) => {
    const remaining = Math.max(0, Number(item.quantity) - Number(item.dispensedQuantity || 0)); const medicine = byId("medicines", item.medicineId); const available = medicine ? medicineAvailable(medicine) : 0; const suggested = Math.min(remaining, available);
    return `<div class="prescription-line" data-dispense-item data-index="${index}"><div><strong>${esc(item.medicineName)}</strong><div class="row-sub">${esc(item.dose)} · ${esc(item.route || "oral")} · ${esc(item.frequency)}${item.durationDays ? ` · ${item.durationDays} days` : ""}</div><div class="row-sub">${remaining} remaining on prescription · ${available} usable in stock</div></div><div class="field"><label>Dispense quantity</label><input name="quantity" type="number" min="0" max="${Math.min(remaining, available)}" value="${suggested}" required></div></div>`;
  }).join("");
  showModal(`Dispense · ${prescription.prescriptionNo}`, `<div class="info-box">${esc(byId("patients", prescription.patientId)?.name || "Patient")} · Select quantities for this dispense. Unavailable quantities can be dispensed later when stock is received.</div><form data-form="dispense-prescription" data-id="${id}">${rows}<div class="form-error" id="modalError"></div><div class="modal-foot"><button type="button" class="secondary" data-action="close-modal">Cancel</button><button class="primary" type="submit">Bill &amp; dispense selected quantities</button></div></form>`, true);
}

function viewPrescription(id) {
  const row = byId("prescriptions", id); if (!row) return;
  const needsDispense = ["issued", "part-dispensed"].includes(row.status);
  showModal(`Prescription · ${row.prescriptionNo || ""}`, `<div class="info-box">${esc(byId("patients", row.patientId)?.name || "Patient")} · ${esc(byId("doctors", row.doctorId)?.name || "Doctor")} · ${isoDateTime(row.createdAt)} · ${badge(row.status, row.status === "dispensed" ? "" : "amber")}</div><div class="table-wrap" style="margin-top:14px"><table class="data-table"><thead><tr><th>Medicine</th><th>Dose / route</th><th>Frequency / duration</th><th>Qty</th><th>Instructions</th></tr></thead><tbody>${(row.items || []).map((item) => `<tr><td>${esc(item.medicineName)}</td><td>${esc(item.dose)} · ${esc(item.route || "oral")}</td><td>${esc(item.frequency)}${item.durationDays ? ` · ${item.durationDays} days` : ""}</td><td>${Number(item.dispensedQuantity || 0)}/${item.quantity} ${esc(item.unit || "")}</td><td>${esc(item.instructions || "—")}</td></tr>`).join("")}</tbody></table></div>${row.notes ? `<div class="info-box" style="margin-top:14px">${esc(row.notes)}</div>` : ""}${row.dispensedAt ? `<p class="row-sub">Last dispensed ${isoDateTime(row.dispensedAt)} by ${esc(row.dispensedBy || "staff")}</p>` : ""}<div class="modal-foot"><button class="secondary" data-action="close-modal">Close</button>${row.status === "issued" && isFull() ? `<button class="secondary" data-action="edit-prescription" data-id="${row.id}">Edit</button>` : ""}${needsDispense && ["admin", "doctor", "pharmacist"].includes(state.user.role) ? `<button class="primary" data-action="dispense-prescription" data-id="${row.id}">Bill &amp; dispense</button>` : ""}</div>`, true);
}

function openDoctor(id = "") {
  const row = id ? byId("doctors", id) : {};
  const content = [field("name", "Doctor name", row.name || "", "text", { required: true }), field("registrationNo", "Medical council registration", row.registrationNo || ""), field("phone", "Phone", row.phone || "", "tel"), field("consultationFee", "Consultation fee (LKR)", row.consultationFee ?? 0, "number", { min: 0, step: "0.01", required: true }), `<div class="field"><label class="check-row"><input name="active" type="checkbox" ${row.active === false ? "" : "checked"}> Active for bookings</label></div>`].join("");
  showModal(id ? "Edit doctor" : "Add doctor", modalForm("doctors", id, content));
}

function openService(id = "") {
  const row = id ? byId("services", id) : {};
  const content = [field("name", "Treatment name", row.name || "", "text", { required: true, wide: true }), field("durationMinutes", "Duration (minutes)", row.durationMinutes || 30, "number", { min: 1, required: true }), field("localPrice", "Local price (LKR)", row.localPrice ?? "", "number", { min: 0, step: "0.01", required: true }), field("foreignMultiplier", "Foreign rate multiplier", row.foreignMultiplier || 2, "number", { min: 1, step: "0.1", required: true }), `<div class="field"><label class="check-row"><input name="active" type="checkbox" ${row.active === false ? "" : "checked"}> Available for billing</label></div>`].join("");
  showModal(id ? "Edit treatment" : "Add treatment", modalForm("services", id, content));
}

function openMedicine(id = "") {
  const row = id ? byId("medicines", id) : {};
  const content = [field("name", "Medicine name", row.name || "", "text", { required: true }), field("sku", "Medicine code", row.sku || ""), field("category", "Category", row.category || ""), field("unit", "Unit", row.unit || "pack", "text", { required: true }), field("sellingPrice", "Selling price (LKR)", row.sellingPrice ?? "", "number", { min: 0, step: "0.01", required: true }), field("costPrice", "Cost price (LKR)", row.costPrice ?? 0, "number", { min: 0, step: "0.01" }), field("reorderLevel", "Reorder at", row.reorderLevel ?? 5, "number", { min: 0 }), field("notes", "Notes", row.notes || "", "text", { wide: true }), `<div class="field"><label class="check-row"><input name="active" type="checkbox" ${row.active === false ? "" : "checked"}> Available for dispensing</label></div>`].join("");
  showModal(id ? "Edit medicine" : "Add medicine", modalForm("medicines", id, content));
}

function openUser(id = "") {
  const row = id ? (state.data.users || []).find((u) => u.id === id) : {};
  const content = [field("name", "Staff name", row.name || "", "text", { required: true }), field("username", "Username", row.username || "", "text", { required: true }), field("role", "Role", row.role || "receptionist", "text", { select: [["admin", "Administrator · full access"], ["doctor", "Doctor · full access"], ["receptionist", "Reception · patients & billing"], ["pharmacist", "Pharmacy · stock & medicines"]] }), field("password", id ? "New password (leave blank to keep current)" : "Temporary password", "", "password", { required: !id, wide: true }), `${id ? `<div class="field"><label class="check-row"><input name="active" type="checkbox" ${row.active === false ? "" : "checked"}> Account active</label></div>` : ""}`].join("");
  showModal(id ? "Edit staff account" : "Add staff account", modalForm("users", id, content));
}

function openStock(id, direction, writeOff = false) {
  const row = byId("medicines", id); if (!row) return;
  const sign = writeOff ? "Write off stock" : direction === "in" ? "Receive stock lot" : "Issue stock";
  const content = `${field("quantity", "Quantity", "1", "number", { min: 1, required: true })}${direction === "in" ? `${field("batchNo", "Batch / lot number", "", "text", { required: true })}${field("expiryDate", "Expiry date (leave blank if none)", "", "date")}${field("supplier", "Supplier", "", "text")}${field("unitCost", "Unit cost (LKR)", "0", "number", { min: 0, step: "0.01" })}` : ""}${field("reason", "Reason", direction === "in" ? "Stock received" : writeOff ? "Expired, damaged or unverified opening stock" : "Manual stock issue", "text", { required: true, wide: true })}<div class="field span-2"><div class="info-box">${esc(row.name)} · ${row.onHand} ${esc(row.unit)} on hand · ${medicineAvailable(row)} unexpired and usable</div></div>`;
  showModal(sign, `<form data-form="stock" data-id="${id}" data-direction="${direction}" data-writeoff="${writeOff}"><div class="form-grid">${content}</div><div class="form-error" id="modalError"></div><div class="modal-foot"><button type="button" class="secondary" data-action="close-modal">Cancel</button><button class="primary" type="submit">Save stock movement</button></div></form>`, true);
}

function openPayment(id) {
  const row = byId("invoices", id); if (!row) return;
  const content = `${field("amount", `Amount due ${money(row.balance)}`, row.balance, "number", { min: "0.01", step: "0.01", required: true })}${field("method", "Payment method", "cash", "text", { select: [["cash", "Cash"], ["card", "Card"], ["bank transfer", "Bank transfer"]] })}<div class="field span-2"><div class="info-box">${esc(row.invoiceNo)} · ${esc(row.patientName)} · Remaining ${money(row.balance)}</div></div>`;
  showModal("Receive payment", `<form data-form="payment" data-id="${id}"><div class="form-grid">${content}</div><div class="form-error" id="modalError"></div><div class="modal-foot"><button type="button" class="secondary" data-action="close-modal">Cancel</button><button class="primary" type="submit">Record payment</button></div></form>`);
}

function openRefund(id) {
  const row = byId("invoices", id); if (!row || !isFull()) return;
  const content = `${field("amount", `Refund up to ${money(row.paid)}`, row.paid, "number", { min: "0.01", max: row.paid, step: "0.01", required: true })}${field("method", "Refund method", "cash", "text", { select: [["cash", "Cash"], ["card", "Card"], ["bank transfer", "Bank transfer"]] })}${field("reason", "Reason", "", "text", { wide: true })}<div class="field span-2"><div class="info-box">${esc(row.invoiceNo)} · ${esc(row.patientName)} · Net payments received ${money(row.paid)}</div></div>`;
  showModal("Record refund", `<form data-form="refund" data-id="${id}"><div class="form-grid">${content}</div><div class="form-error" id="modalError"></div><div class="modal-foot"><button type="button" class="secondary" data-action="close-modal">Cancel</button><button class="primary" type="submit">Record refund</button></div></form>`);
}

function lineSum() {
  const patientId = document.getElementById("billPatient")?.value; const patient = byId("patients", patientId); const foreign = patient?.residency === "foreign";
  const doctor = document.querySelector("#billForm [name=doctorId]")?.value; const doctorFee = Number(byId("doctors", doctor)?.consultationFee || 0);
  let treatments = 0; let meds = 0;
  document.querySelectorAll("[data-select-service]").forEach((check) => {
    const service = byId("services", check.dataset.selectService); const qty = document.querySelector(`[data-qty-service="${check.dataset.selectService}"]`); const amount = service ? Number(service.localPrice) * (foreign ? Number(service.foreignMultiplier || 2) : 1) : 0;
    const priceNode = document.querySelector(`[data-price-service="${check.dataset.selectService}"]`); if (priceNode) priceNode.textContent = money(amount);
    if (check.checked) treatments += amount * Math.max(1, Number(qty?.value) || 1);
  });
  document.querySelectorAll("[data-qty-medicine]").forEach((input) => { const row = byId("medicines", input.dataset.qtyMedicine); meds += Number(row?.sellingPrice || 0) * Math.max(0, Number(input.value) || 0); });
  const subtotal = doctorFee + treatments + meds; const discountInput = Number(document.querySelector("#billForm [name=discountAmount]")?.value) || 0; const discount = isFull() ? Math.min(subtotal, Math.max(0, discountInput)) : 0; const total = subtotal - discount; const paid = Math.min(total, Number(document.querySelector("#billForm [name=paidAmount]")?.value) || 0);
  const text = (id, val) => { const node = document.getElementById(id); if (node) node.textContent = money(val); };
  text("summaryDoctor", doctorFee); text("summaryTreatments", treatments); text("summaryMedicines", meds); text("summaryDiscount", discount); text("summaryTotal", total); text("summaryPaid", paid);
  const rate = document.getElementById("patientRateBadge"); if (rate) rate.innerHTML = foreign ? `<span class="badge amber">Foreign rate · 2×</span>` : `<span class="badge">Local patient rate</span>`;
  const doctorNode = document.getElementById("doctorFeePreview"); if (doctorNode) doctorNode.innerHTML = `${money(doctorFee)} <span style="color:#82907c">· captured from doctor’s current fee</span>`;
}

function invoicePrint(invoice) {
  const items = [{ name: "Doctor consultation", quantity: 1, unitPrice: invoice.doctorFee, lineTotal: invoice.doctorFee }, ...invoice.services, ...invoice.medicines];
  printRoot.innerHTML = `<article class="invoice-paper"><div class="invoice-head"><div class="invoice-brand">${esc(state.clinic?.name || "SUWASIRI")}<small>${esc(state.clinic?.subtitle || "AYURWEDIK TREATMENT CENTER")}</small></div><div class="invoice-meta"><strong>${esc(invoice.invoiceNo)}</strong><br>${isoDateTime(invoice.createdAt)}<br>${esc(invoice.status.toUpperCase())}</div></div><div class="invoice-parties"><div><strong>Bill to</strong><br>${esc(invoice.patientName)}<br>${esc(invoice.patientNo)}<br>${invoice.patientResidency === "foreign" ? "Foreign visitor" : "Local resident"}</div><div><strong>Doctor</strong><br>${esc(invoice.doctorName)}<br>Registration no. ${esc(invoice.doctorRegistrationNo || "—")}<br>${esc((state.clinic?.phones || []).join(" · "))}</div></div><table class="invoice-table"><thead><tr><th>Description</th><th>Qty</th><th class="right">Unit price</th><th class="right">Amount</th></tr></thead><tbody>${items.filter((row) => row.lineTotal > 0).map((row) => { const directions = [row.dose, row.route, row.frequency, row.durationDays ? `${row.durationDays} days` : ""].filter(Boolean).join(" · "); return `<tr><td>${esc(row.name)}${row.durationMinutes ? `<br><small>${row.durationMinutes} minutes</small>` : ""}${directions ? `<br><small>${esc(directions)}</small>` : ""}</td><td>${row.quantity}</td><td class="right">${money(row.unitPrice)}</td><td class="right">${money(row.lineTotal)}</td></tr>`; }).join("")}</tbody></table><div class="invoice-totals"><div><span>Subtotal</span><span>${money(invoice.subtotal ?? invoice.total)}</span></div><div><span>Discount</span><span>${money(invoice.discount || 0)}</span></div><div><span>Total</span><strong>${money(invoice.total)}</strong></div><div><span>Paid</span><span>${money(invoice.paid)}</span></div><div class="grand"><span>Balance</span><span>${money(invoice.balance)}</span></div></div>${invoice.chiefComplaint || invoice.diagnosis || invoice.treatmentPlan ? `<div class="print-notes">${invoice.chiefComplaint ? `<strong>Complaint:</strong> ${esc(invoice.chiefComplaint)}<br>` : ""}${invoice.diagnosis ? `<strong>Assessment:</strong> ${esc(invoice.diagnosis)}<br>` : ""}${invoice.treatmentPlan ? `<strong>Treatment plan:</strong> ${esc(invoice.treatmentPlan)}` : ""}</div>` : ""}<div class="invoice-footer">Thank you for choosing ${esc(state.clinic?.name || "Suwasiri")} · ${esc(state.clinic?.tagline || "Natural healing for a healthier tomorrow")}</div></article>`;
  closeModal(); window.print();
}

async function downloadInvoicePdf(id) {
  const response = await api(`/api/invoices/${encodeURIComponent(id)}/pdf`);
  if (!response.headers.get("content-type")?.toLowerCase().includes("application/pdf")) throw new Error("The invoice service did not return a PDF. Please try again or print the invoice.");
  const blob = await response.blob();
  if (!blob.size) throw new Error("The invoice PDF is empty. Please try again.");
  const invoice = byId("invoices", id);
  const fileName = `${invoice?.invoiceNo || "invoice"}.pdf`;
  if (window.suwasiriDesktop?.saveInvoicePdf) {
    const result = await window.suwasiriDesktop.saveInvoicePdf(fileName, await blob.arrayBuffer());
    return result.canceled ? null : { fileName, filePath: result.filePath };
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a"); link.href = url; link.download = fileName; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { fileName, filePath: "" };
}

function showEmailVerification(id, email, phone = "") {
  showModal("Verify patient email", `<div class="info-box" style="margin-bottom:12px">Registration is complete. This optional check lets the clinic email bills to this address.</div><p style="font-size:12px;color:#647263;line-height:1.6">Enter the six-digit code sent to <strong>${esc(email)}</strong>. The patient can read it to you or type it here. It expires in 10 minutes.</p><form data-form="verify-email" data-id="${esc(id)}"><div class="field"><label>Six-digit code</label><input name="code" data-auto-verify inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required autofocus></div><div class="form-error" id="modalError"></div><div class="modal-foot"><button type="button" class="secondary" data-action="close-modal">Verify later</button>${phone ? `<button type="button" class="secondary" data-action="verify-patient-phone" data-id="${esc(id)}">Use WhatsApp instead</button>` : ""}<button type="button" class="secondary" data-action="resend-patient-email" data-id="${esc(id)}">Resend code</button><button class="primary" type="submit">Verify email</button></div></form>`);
}

function showPhoneVerification(id, phone, whatsappUrl) {
  showModal("Verify patient phone", `<div class="info-box" style="margin-bottom:12px">Registration is complete. WhatsApp opened with a one-time code for <strong>${esc(phone)}</strong>. Press Send in WhatsApp, then ask the patient to tell you the code.</div><p style="font-size:12px;color:#647263;line-height:1.6">Enter the six-digit code after the patient receives it. The code expires in 10 minutes. Phone verification is optional.</p><form data-form="verify-phone" data-id="${esc(id)}"><div class="field"><label>Six-digit code</label><input name="code" data-auto-verify inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required autofocus></div><div class="form-error" id="modalError"></div><div class="modal-foot"><button type="button" class="secondary" data-action="close-modal">Verify later</button><button type="button" class="secondary" data-action="resend-patient-phone" data-id="${esc(id)}">Send a new code</button><button type="button" class="secondary" data-action="open-verification-whatsapp" data-url="${esc(whatsappUrl)}">Open WhatsApp again</button><button class="primary" type="submit">Verify phone</button></div></form>`);
}

async function startPhoneVerification(id) {
  const result = await api(`/api/patients/${encodeURIComponent(id)}/phone-verification`, { method: "POST" });
  window.open(result.whatsappUrl, "_blank", "noopener,noreferrer");
  showPhoneVerification(id, result.phone, result.whatsappUrl);
  return result;
}

function viewInvoice(id) {
  const inv = byId("invoices", id); if (!inv) return;
  const patient = byId("patients", inv.patientId); const canEmail = Boolean(patient?.email && patient.emailVerified && inv.status !== "void");
  const canWhatsApp = Boolean(patient?.phone && patient.phoneVerified && patient.whatsappOptIn && inv.status !== "void");
  const rows = [{ name: "Doctor consultation", quantity: 1, unitPrice: inv.doctorFee, lineTotal: inv.doctorFee }, ...inv.services, ...inv.medicines].filter((row) => row.lineTotal > 0);
  const emails = (inv.emailDeliveries || []).map((item) => `<div class="bill-total-line"><span>Email sent to ${esc(item.recipient)} · ${isoDateTime(item.sentAt)} · ${esc(item.sentBy)}</span><strong>${badge("Sent")}</strong></div>`).join("");
  const whatsappDeliveries = (inv.whatsappDeliveries || []).map((item) => `<div class="bill-total-line"><span>WhatsApp accepted bill for ${esc(item.recipient)} · ${isoDateTime(item.sentAt)} · ${esc(item.sentBy)}</span><strong>${badge("Accepted")}</strong></div>`).join("");
  const refunds = (inv.refunds || []).map((item) => `<div class="bill-total-line"><span>Refund · ${isoDateTime(item.at)} · ${esc(item.method)} · ${esc(item.refundedBy)}${item.reason ? ` · ${esc(item.reason)}` : ""}</span><strong>−${money(item.amount)}</strong></div>`).join("");
  const waSetup = state.communications?.whatsapp?.configured ? "WhatsApp Cloud API is configured. The invoice PDF will upload and attach automatically when you send it." : "WhatsApp delivery needs Meta Cloud API settings under Data & backups.";
  const waButton = canWhatsApp ? `<button class="primary" data-action="whatsapp-invoice" data-id="${inv.id}">Send WhatsApp PDF</button>` : !patient?.phone ? `<button class="secondary" disabled title="Add a patient phone number to enable WhatsApp">WhatsApp unavailable</button>` : !patient.phoneVerified ? `<button class="secondary" disabled title="Verify the patient’s phone number before sending an invoice">Verify phone first</button>` : `<button class="secondary" data-action="edit-patient-whatsapp" data-id="${patient.id}" data-invoice-id="${inv.id}" title="Open the patient profile and record permission if they agreed">Record WhatsApp permission</button>`;
  showModal(`Invoice · ${inv.invoiceNo}`, `<div class="invoice-head" style="border-bottom:1px solid var(--line);padding-bottom:13px"><div class="row-title">${esc(inv.patientName)} <span style="font-weight:400;color:#889485">· ${esc(inv.patientNo)}</span><div class="row-sub">${esc(inv.doctorName)} · ${isoDateTime(inv.createdAt)}</div><div class="row-sub">${patient?.email ? `${esc(patient.email)} · ${patient.emailVerified ? "verified" : "not verified"}` : "No patient email saved"}</div><div class="row-sub">${patient?.phone ? `${esc(patient.phone)} · ${patient.phoneVerified ? "phone verified" : "phone not verified"} · ${patient.whatsappOptIn ? "WhatsApp consent recorded" : "WhatsApp consent not recorded"}` : "No patient phone saved"}</div></div>${badge(inv.status, inv.status === "paid" ? "" : "amber")}</div><div class="table-wrap" style="margin-top:12px"><table class="data-table"><thead><tr><th>Description</th><th>Qty</th><th>Unit</th><th>Total</th></tr></thead><tbody>${rows.map((row) => { const directions = [row.dose, row.frequency, row.durationDays ? `${row.durationDays} days` : ""].filter(Boolean).join(" · "); return `<tr><td>${esc(row.name)}${directions ? `<div class="row-sub">${esc(directions)}</div>` : ""}</td><td>${row.quantity}</td><td>${money(row.unitPrice)}</td><td>${money(row.lineTotal)}</td></tr>`; }).join("")}</tbody></table></div><div class="bill-summary"><div class="bill-total-line"><span>Subtotal</span><strong>${money(inv.subtotal ?? inv.total)}</strong></div><div class="bill-total-line"><span>Discount</span><strong>${money(inv.discount || 0)}</strong></div><div class="bill-total-line total"><span>Total</span><span>${money(inv.total)}</span></div><div class="bill-total-line"><span>Paid</span><strong>${money(inv.paid)}</strong></div><div class="bill-total-line"><span>Balance</span><strong>${money(inv.balance)}</strong></div>${(inv.payments || []).map((p) => `<div class="bill-total-line"><span>${isoDateTime(p.at)} · ${esc(p.method)} · ${esc(p.receivedBy)}</span><strong>${money(p.amount)}</strong></div>`).join("")}${refunds}${emails}${whatsappDeliveries}</div>${inv.status !== "void" ? `<div class="info-box" style="margin-top:12px">${esc(waSetup)}</div>` : ""}<div class="modal-foot"><button class="secondary" data-action="close-modal">Close</button>${inv.balance > 0 && inv.status !== "void" ? `<button class="secondary" data-action="add-payment" data-id="${inv.id}">Receive payment</button>` : ""}${isFull() && inv.paid > 0 && inv.status !== "void" ? `<button class="secondary" data-action="refund-invoice" data-id="${inv.id}">Refund</button>` : ""}${canEmail ? `<button class="secondary" data-action="email-bill" data-id="${inv.id}">Email bill</button>` : ""}${inv.status !== "void" ? `<button class="secondary" data-action="download-invoice" data-id="${inv.id}">Download PDF</button>${waButton}` : ""}<button class="primary" data-action="print-invoice" data-id="${inv.id}">Print invoice</button></div>` , true);
}

function fieldValue(form, name) { return form.elements.namedItem(name)?.value ?? ""; }
function formPayload(form, collection) {
  const payload = {};
  for (const element of [...form.elements]) {
    const name = element.name; if (!name || element.disabled) continue;
    if (["serviceIds"].includes(name) && element.multiple) { payload[name] = [...element.selectedOptions].map((option) => option.value); continue; }
    if (element.type === "checkbox") { payload[name] = element.checked; continue; }
    if (element.type !== "submit" && element.type !== "button" && element.type !== "file") payload[name] = element.value;
  }
  for (const amount of ["consultationFee", "localPrice", "sellingPrice", "costPrice", "durationMinutes", "foreignMultiplier", "onHand", "reorderLevel", "goalSessions", "pulse", "temperatureC", "weightKg"]) if (payload[amount] !== undefined && payload[amount] !== "") payload[amount] = Number(payload[amount]);
  if (collection === "appointments" && !Array.isArray(payload.serviceIds)) payload.serviceIds = [];
  for (const dateField of ["dateTime", "visitDate"]) if (payload[dateField]) payload[dateField] = new Date(payload[dateField]).toISOString();
  return payload;
}

function updateView() { const node = document.getElementById("viewContent"); if (node) node.innerHTML = renderView(); }

async function formSubmit(event) {
  const form = event.target.closest("form"); if (!form) return;
  event.preventDefault();
  const errorNode = form.querySelector(".form-error"); if (errorNode) errorNode.classList.remove("show");
  try {
    if (form.id === "loginForm") {
      const result = await api("/api/login", { method: "POST", body: { username: fieldValue(form, "username"), password: fieldValue(form, "password") } });
      state.token = result.token; sessionStorage.setItem("suwasiri-token", result.token); await loadData(); renderApp(); return;
    }
    if (form.id === "setupForm") {
      const result = await api("/api/setup", { method: "POST", body: { name: fieldValue(form, "name"), username: fieldValue(form, "username"), password: fieldValue(form, "password") } });
      state.token = result.token; sessionStorage.setItem("suwasiri-token", result.token); await loadData(); renderApp(); return;
    }
    if (form.id === "billForm") {
      const services = [...form.querySelectorAll("[data-select-service]:checked")].map((check) => ({ id: check.dataset.selectService, quantity: Number(form.querySelector(`[data-qty-service="${check.dataset.selectService}"]`).value) }));
      const medicines = [...form.querySelectorAll("[data-qty-medicine]")].map((input) => ({ id: input.dataset.qtyMedicine, quantity: Number(input.value) })).filter((line) => line.quantity > 0);
      const result = await api("/api/billing", { method: "POST", body: { patientId: fieldValue(form, "patientId"), doctorId: fieldValue(form, "doctorId"), services, medicines, discountAmount: fieldValue(form, "discountAmount"), paidAmount: fieldValue(form, "paidAmount"), paymentMethod: fieldValue(form, "paymentMethod"), chiefComplaint: fieldValue(form, "chiefComplaint"), diagnosis: fieldValue(form, "diagnosis"), treatmentPlan: fieldValue(form, "treatmentPlan"), notes: fieldValue(form, "notes") } });
      await loadData(); state.view = "invoices"; renderApp(); viewInvoice(result.invoice.id); toast(`Bill ${result.invoice.invoiceNo} created. Medicine stock was updated.`); return;
    }
    if (form.id === "reportForm") {
      const from = fieldValue(form, "from"); const to = fieldValue(form, "to"); if (from > to) throw new Error("The start date must be before the end date.");
      state.report = await api(`/api/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`); state.report.from = from; state.report.to = to; updateView(); return;
    }
    const formType = form.dataset.form;
    if (formType === "dispense-prescription") {
      const quantities = [...form.querySelectorAll("[data-dispense-item]")].map((line) => ({ index: Number(line.dataset.index), quantity: Number(line.querySelector('[name="quantity"]')?.value || 0) }));
      const result = await api(`/api/prescriptions/${encodeURIComponent(form.dataset.id)}/dispense`, { method: "POST", body: { quantities } });
      await loadData(); closeModal(); updateView(); toast(`Dispense recorded. Medicine bill ${result.invoice.invoiceNo} created.`); return;
    }
    if (formType === "verify-email") {
      const result = await api(`/api/patients/${encodeURIComponent(form.dataset.id)}/email-verification/confirm`, { method: "POST", body: { code: fieldValue(form, "code") } });
      await loadData(); closeModal(); updateView(); toast(`${result.patient.name} email verified.`); return;
    }
    if (formType === "verify-phone") {
      const result = await api(`/api/patients/${encodeURIComponent(form.dataset.id)}/phone-verification/confirm`, { method: "POST", body: { code: fieldValue(form, "code") } });
      await loadData(); closeModal(); updateView(); toast(`${result.patient.name} phone verified.`); return;
    }
    if (formType === "payment") {
      const result = await api("/api/invoices/payment", { method: "POST", body: { invoiceId: form.dataset.id, amount: fieldValue(form, "amount"), method: fieldValue(form, "method") } });
      await loadData(); closeModal(); updateView(); viewInvoice(result.invoice.id); toast("Payment recorded."); return;
    }
    if (formType === "refund") {
      const result = await api("/api/invoices/refund", { method: "POST", body: { invoiceId: form.dataset.id, amount: fieldValue(form, "amount"), method: fieldValue(form, "method"), reason: fieldValue(form, "reason") } });
      await loadData(); closeModal(); updateView(); viewInvoice(result.invoice.id); toast("Refund recorded. The invoice balance was updated."); return;
    }
    if (formType === "stock") {
      const result = await api("/api/stock/movement", { method: "POST", body: { medicineId: form.dataset.id, direction: form.dataset.direction, quantity: fieldValue(form, "quantity"), reason: fieldValue(form, "reason"), writeOff: form.dataset.writeoff === "true", batchNo: fieldValue(form, "batchNo"), expiryDate: fieldValue(form, "expiryDate"), supplier: fieldValue(form, "supplier"), unitCost: fieldValue(form, "unitCost") } });
      await loadData(); closeModal(); updateView(); toast(`Stock ${result.movement.direction === "in" ? "received" : "issued"}.`); return;
    }
    let payload = formPayload(form, formType); const id = form.dataset.id; const returnInvoiceId = form.dataset.returnInvoice || "";
    if (formType === "prescriptions") {
      payload.items = [...form.querySelectorAll("[data-prescription-item]")].map((line) => ({ medicineId: line.querySelector('[name="medicineId"]')?.value || "", dose: line.querySelector('[name="dose"]')?.value || "", route: line.querySelector('[name="route"]')?.value || "", frequency: line.querySelector('[name="frequency"]')?.value || "", durationDays: Number(line.querySelector('[name="durationDays"]')?.value || 0), quantity: Number(line.querySelector('[name="quantity"]')?.value || 0), instructions: line.querySelector('[name="instructions"]')?.value || "" })).filter((item) => item.medicineId);
    }
    const oldPatientEmail = formType === "patients" && id ? String(byId("patients", id)?.email || "").trim().toLowerCase() : "";
    const oldPatientPhone = formType === "patients" && id ? String(byId("patients", id)?.phone || "").trim() : "";
    const saved = await api(`/api/data/${formType}${id ? `/${encodeURIComponent(id)}` : ""}`, { method: id ? "PUT" : "POST", body: payload });
    await loadData(); closeModal(); updateView();
    if (formType === "patients" && returnInvoiceId) {
      viewInvoice(returnInvoiceId);
      toast(saved.row.whatsappOptIn ? "Patient permission saved. Send the invoice PDF from this bill." : "Patient updated. WhatsApp permission was not recorded.", !saved.row.whatsappOptIn);
      return;
    }
    const patientNeedsVerification = formType === "patients" && payload.email && (!id || payload.email.trim().toLowerCase() !== oldPatientEmail);
    if (patientNeedsVerification) {
      try {
        const sent = await api(`/api/patients/${encodeURIComponent(saved.row.id)}/email-verification`, { method: "POST" });
        showEmailVerification(saved.row.id, sent.email, saved.row.phone); toast("Patient saved. Email code sent.");
      } catch (error) {
        if (saved.row.phone) {
          try { await startPhoneVerification(saved.row.id); toast("Email could not be sent. A WhatsApp verification message is ready."); return; }
          catch (phoneError) { error = new Error(`${error.message} WhatsApp option: ${phoneError.message}`); }
        }
        showModal("Patient saved", `<div class="info-box">Registration is complete. Verification is optional and can be done later.</div><p class="row-sub" style="margin-top:10px">${esc(error.message)}</p><div class="modal-foot"><button class="secondary" data-action="close-modal">Close</button>${saved.row.phone ? `<button class="secondary" data-action="verify-patient-phone" data-id="${esc(saved.row.id)}">Verify by WhatsApp</button>` : ""}<button class="primary" data-action="verify-patient-email" data-id="${esc(saved.row.id)}">Retry email</button></div>`);
      }
    } else if (formType === "patients" && payload.phone && (!id || payload.phone.trim() !== oldPatientPhone) && !saved.row.phoneVerified) {
      try { await startPhoneVerification(saved.row.id); toast("Patient saved. Send the WhatsApp code to verify the phone."); }
      catch (error) { showModal("Patient saved", `<div class="info-box">Registration is complete. Phone verification is optional.</div><p class="row-sub" style="margin-top:10px">${esc(error.message)}</p><div class="modal-foot"><button class="secondary" data-action="close-modal">Later</button><button class="primary" data-action="verify-patient-phone" data-id="${esc(saved.row.id)}">Try WhatsApp verification</button></div>`); }
    } else toast(id ? "Changes saved." : "Patient registered.");
  } catch (error) { if (form.dataset.form?.startsWith("verify-")) form.dataset.autoVerifySubmitted = ""; const target = form.querySelector(".form-error") || document.getElementById("authError"); if (target) { target.textContent = error.message; target.classList.add("show"); } else toast(error.message, true); }
}

async function clickAction(event) {
  if (event.target.matches("[data-close-modal]")) { closeModal(); return; }
  const button = event.target.closest("[data-action], [data-view]"); if (!button) return;
  if (button.dataset.view) { state.view = button.dataset.view; state.search = ""; state.report = null; renderApp(); return; }
  const action = button.dataset.action; const id = button.dataset.id;
  try {
    if (action === "close-modal" || event.target.matches("[data-close-modal]")) return closeModal();
    if (action === "logout") { await api("/api/logout", { method: "POST" }).catch(() => {}); state.token = null; sessionStorage.removeItem("suwasiri-token"); state.user = null; showLogin(); return; }
    if (action === "new-patient") return openPatient();
    if (action === "edit-patient") return openPatient(id);
    if (action === "edit-patient-whatsapp") return openPatient(id, button.dataset.invoiceId || "");
    if (action === "patient-chart") return viewPatientChart(id);
    if (action === "verify-patient-email") {
      const result = await api(`/api/patients/${encodeURIComponent(id)}/email-verification`, { method: "POST" });
      showEmailVerification(id, result.email, byId("patients", id)?.phone || ""); return;
    }
    if (action === "resend-patient-email") {
      const result = await api(`/api/patients/${encodeURIComponent(id)}/email-verification`, { method: "POST" });
      showEmailVerification(id, result.email, byId("patients", id)?.phone || ""); toast("A new verification code was sent."); return;
    }
    if (action === "verify-patient-phone") {
      await startPhoneVerification(id); toast("WhatsApp opened. Send the code, then enter it here."); return;
    }
    if (action === "resend-patient-phone") {
      await startPhoneVerification(id); toast("A new WhatsApp code is ready. Send it to the patient."); return;
    }
    if (action === "open-verification-whatsapp") {
      const url = button.dataset.url || "";
      if (!url.startsWith("https://wa.me/")) throw new Error("The WhatsApp verification link is invalid.");
      window.open(url, "_blank", "noopener,noreferrer"); return;
    }
    if (action === "new-appointment") return openAppointment("", button.dataset.planId || "", button.dataset.patientId || "");
    if (action === "edit-appointment") return openAppointment(id);
    if (action === "appointment-status") {
      const appointment = byId("appointments", id); await api(`/api/appointments/${encodeURIComponent(id)}/status`, { method: "POST", body: { status: button.dataset.status } }); await loadData(); updateView(); toast(`${byId("patients", appointment?.patientId)?.name || "Patient"} status updated.`); return;
    }
    if (action === "appointment-reminder") {
      const appointment = byId("appointments", id); const patient = appointment && byId("patients", appointment.patientId);
      if (!confirm(`Send an appointment reminder to ${patient?.email || "the patient"}?`)) return;
      await api(`/api/appointments/${encodeURIComponent(id)}/reminder`, { method: "POST", body: {} }); await loadData(); updateView(); toast("Appointment reminder sent."); return;
    }
    if (action === "new-visit") return openVisit("", button.dataset.patientId || "", button.dataset.appointmentId || "");
    if (action === "edit-visit") return openVisit(id);
    if (action === "new-plan") return openPlan();
    if (action === "edit-plan") return openPlan(id);
    if (action === "new-prescription") return openPrescription("", button.dataset.patientId || "");
    if (action === "edit-prescription") return openPrescription(id);
    if (action === "view-prescription") return viewPrescription(id);
    if (action === "dispense-prescription") {
      return openDispensePrescription(id);
    }
    if (action === "new-doctor") return openDoctor();
    if (action === "edit-doctor") return openDoctor(id);
    if (action === "new-service") return openService();
    if (action === "edit-service") return openService(id);
    if (action === "new-medicine") return openMedicine();
    if (action === "edit-medicine") return openMedicine(id);
    if (action === "new-user") return openUser();
    if (action === "edit-user") return openUser(id);
    if (action === "stock-in") return openStock(id, "in");
    if (action === "stock-out") return openStock(id, "out");
    if (action === "stock-writeoff") return openStock(id, "out", true);
    if (action === "view-invoice") return viewInvoice(id);
    if (action === "print-invoice") return invoicePrint(byId("invoices", id));
    if (action === "download-invoice") { const saved = await downloadInvoicePdf(id); if (saved) toast(`Invoice PDF saved as ${saved.fileName}.`); else toast("PDF save cancelled."); return; }
    if (action === "whatsapp-invoice") {
      const invoice = byId("invoices", id); const patient = invoice && byId("patients", invoice.patientId);
      if (!invoice || !patient?.phoneVerified) throw new Error("Verify the patient’s phone number before sending their invoice.");
      if (!patient.whatsappOptIn) throw new Error("Record the patient’s permission to receive invoices by WhatsApp first.");
      const wasInModal = modalRoot.contains(button); const oldLabel = button.textContent;
      button.disabled = true; button.textContent = "Uploading PDF & sending…";
      try {
        await api(`/api/invoices/${encodeURIComponent(id)}/whatsapp`, { method: "POST", body: {} });
        await loadData(); updateView(); if (wasInModal) viewInvoice(id); toast(`WhatsApp accepted the invoice PDF for ${patient.phone}.`); return;
      } catch (error) { button.disabled = false; button.textContent = oldLabel; throw error; }
    }
    if (action === "email-bill") {
      const invoice = byId("invoices", id); const patient = invoice && byId("patients", invoice.patientId);
      if (!invoice || !patient?.emailVerified) throw new Error("Verify the patient’s email before sending the bill.");
      if (!confirm(`Email invoice ${invoice.invoiceNo} with a PDF copy to ${patient.email}?`)) return;
      const wasInModal = modalRoot.contains(button);
      await api(`/api/invoices/${encodeURIComponent(id)}/email`, { method: "POST" }); await loadData(); updateView(); if (wasInModal) viewInvoice(id); toast(`Bill emailed to ${patient.email}.`); return;
    }
    if (action === "add-payment") return openPayment(id);
    if (action === "refund-invoice") return openRefund(id);
    if (action === "void-invoice") {
      if (!confirm("Void this invoice? It will remain in the audit trail and dispensed medicines will be returned to stock.")) return;
      await api("/api/invoices/void", { method: "POST", body: { invoiceId: id } }); await loadData(); updateView(); toast("Invoice voided and stock restored."); return;
    }
    if (action === "archive") {
      const type = button.dataset.collection; if (!confirm(`Archive this ${type.slice(0, -1)}? Historical invoice lines and audit records stay in the system.`)) return;
      await api(`/api/data/${type}/${encodeURIComponent(id)}`, { method: "DELETE" }); await loadData(); updateView(); toast("Record archived."); return;
    }
    if (action === "download-backup") { const response = await api("/api/backup"); const blob = await response.blob(); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `suwasiri-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click(); URL.revokeObjectURL(a.href); toast("Backup downloaded."); return; }
    if (action === "choose-restore") { document.getElementById("restoreFile")?.click(); return; }
    if (action === "save-storage") {
      const localUri = document.getElementById("localMongoUri")?.value || ""; const cloudMongoUri = document.getElementById("cloudMongoUri")?.value || "";
      const settings = await api("/api/settings/storage", { method: "PUT", body: { localUri, cloudUri: cloudMongoUri } }); state.database = settings; await loadSettings(); renderApp(); toast("MongoDB connections checked and settings saved."); return;
    }
    if (action === "save-email") {
      const body = { host: document.querySelector('[name="host"]')?.value || "", port: document.querySelector('[name="port"]')?.value || "587", username: document.querySelector('[name="username"]')?.value || "", password: document.querySelector('[name="password"]')?.value || "", fromEmail: document.querySelector('[name="fromEmail"]')?.value || "", fromName: document.querySelector('[name="fromName"]')?.value || "", secure: Boolean(document.getElementById("smtpSecure")?.checked) };
      await api("/api/settings/email", { method: "PUT", body }); await loadEmailSettings(); toast("SMTP connection verified and saved."); return;
    }
    if (action === "save-whatsapp") {
      const body = { phoneNumberId: document.querySelector('[name="phoneNumberId"]')?.value || "", apiVersion: document.querySelector('[name="apiVersion"]')?.value || "v27.0", templateName: document.querySelector('[name="templateName"]')?.value || "", language: document.querySelector('[name="language"]')?.value || "en_US", accessToken: document.querySelector('[name="accessToken"]')?.value || "" };
      await api("/api/settings/whatsapp", { method: "PUT", body }); await loadData(); await loadWhatsAppSettings(); toast("WhatsApp Cloud API connection verified and saved."); return;
    }
    if (action === "register-whatsapp-sender") {
      const pin = document.getElementById("whatsappRegistrationPin")?.value || "";
      if (!/^\d{6}$/.test(pin.trim())) throw new Error("Enter the six-digit registration PIN for the clinic’s WhatsApp sender number.");
      button.disabled = true; button.textContent = "Registering sender…";
      try { await api("/api/settings/whatsapp/register", { method: "POST", body: { pin: pin.trim() } }); }
      catch (error) { button.disabled = false; button.textContent = "Register sender with Meta"; throw error; }
      await loadData(); await loadWhatsAppSettings(); toast("Meta registered the clinic’s sender number. Try sending the invoice again."); return;
    }
    if (action === "save-update-feed") {
      const feedUrl = document.getElementById("updateFeedUrl")?.value || "";
      await api("/api/settings/updates", { method: "PUT", body: { feedUrl } }); await loadUpdateSettings(); toast("Update feed saved."); return;
    }
    if (action === "check-updates") {
      await api("/api/settings/updates/check", { method: "POST", body: {} }); await loadUpdateSettings(); return;
    }
    if (action === "download-update") {
      await api("/api/settings/updates/download", { method: "POST", body: {} }); await loadUpdateSettings(); toast("Update download started."); return;
    }
    if (action === "install-update") {
      if (!confirm("The app will restart and install the downloaded update. Your saved records will remain available. Continue?")) return;
      await api("/api/settings/updates/install", { method: "POST", body: {} }); return;
    }
    if (action === "remove-cloud") {
      if (!confirm("Disconnect the cloud MongoDB mirror? Local records will continue working and stay on this computer.")) return;
      const localUri = document.getElementById("localMongoUri")?.value || "";
      const settings = await api("/api/settings/storage", { method: "PUT", body: { localUri, cloudUri: "", clearCloud: true } }); state.database = settings; renderApp(); toast("Cloud MongoDB disconnected. Local records remain available."); return;
    }
    if (action === "export-report") return exportReport();
    if (action === "all-appointment-dates") { state.appointmentDate = ""; updateView(); return; }
  } catch (error) { toast(error.message, true); }
}

async function restoreBackup(file) {
  if (!file) return;
  if (!confirm("Restoring replaces the records on this computer. Continue?")) return;
  try {
    const backupText = await file.text(); await api("/api/backup/restore", { method: "POST", body: { backupText } });
    state.token = null; sessionStorage.removeItem("suwasiri-token"); state.user = null; showLogin(); toast("Backup restored. Sign in using a staff account from the backup.");
  } catch (error) { toast(error.message, true); }
}

function exportReport() {
  const rows = state.report?.invoices || (state.data.invoices || []).filter((row) => row.status !== "void");
  const csv = [["Invoice", "Date", "Patient", "Patient number", "Doctor", "Treatment", "Medicine", "Subtotal LKR", "Discount LKR", "Total LKR", "Net paid LKR", "Balance LKR", "Refunds LKR", "Status"], ...rows.map((row) => [row.invoiceNo, row.createdAt, row.patientName, row.patientNo, row.doctorName, row.services.map((s) => `${s.name} x${s.quantity}`).join("; "), row.medicines.map((m) => `${m.name} x${m.quantity}`).join("; "), row.subtotal ?? row.total, row.discount || 0, row.total, row.paid, row.balance, (row.refunds || []).reduce((sum, refund) => sum + Number(refund.amount), 0), row.status])].map((line) => line.map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const link = document.createElement("a"); link.href = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" })); link.download = `suwasiri-report-${new Date().toISOString().slice(0, 10)}.csv`; link.click(); URL.revokeObjectURL(link.href);
}

root.addEventListener("submit", formSubmit);
modalRoot.addEventListener("submit", formSubmit);
document.addEventListener("click", clickAction);
document.addEventListener("change", (event) => {
  if (event.target.matches("[data-select-service]")) { const qty = document.querySelector(`[data-qty-service="${event.target.dataset.selectService}"]`); if (qty) qty.disabled = !event.target.checked; lineSum(); }
  if (event.target.matches("[data-qty-service], [data-qty-medicine], #billPatient, #billForm [name=doctorId], #billForm [name=paidAmount], #billForm [name=discountAmount]")) lineSum();
  if (event.target.id === "appointmentDateFilter") { state.appointmentDate = event.target.value; updateView(); }
  if (event.target.id === "restoreFile") restoreBackup(event.target.files?.[0]);
});
document.addEventListener("input", (event) => {
  if (event.target.matches("[data-search]")) { state.search = event.target.value; const position = event.target.selectionStart; updateView(); const next = document.querySelector("[data-search]"); next?.focus(); next?.setSelectionRange(position, position); }
  if (event.target.matches("[data-qty-service], [data-qty-medicine], #billPatient, #billForm [name=doctorId], #billForm [name=paidAmount], #billForm [name=discountAmount]")) lineSum();
  if (event.target.matches("[data-auto-verify]") && event.target.value.length === 6) {
    const form = event.target.form;
    if (form && form.dataset.autoVerifySubmitted !== "true" && form.reportValidity()) { form.dataset.autoVerifySubmitted = "true"; form.requestSubmit(); }
  }
});
document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeModal(); });
setInterval(async () => {
  if (!state.token || !state.user || modalRoot.querySelector(".modal") || document.activeElement?.closest("form") || document.activeElement?.matches("input, select, textarea, [contenteditable=true]")) return;
  try { const view = state.view; const search = state.search; await loadData(); state.view = view; state.search = search; renderApp(); } catch {}
}, 45_000);
boot();
