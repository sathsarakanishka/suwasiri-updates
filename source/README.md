# Suwasiri Ayurveda Center

A Windows desktop system for patient registration, appointments, treatments, bills, clinical notes, medicine stock, staff access and backups. The desktop app runs a private local service on `127.0.0.1`; it does not expose a clinic server to the network.

Created by **Sathsara Kanishka**.

## Build the Windows installer

Install Node.js 20 or newer, then run these commands in this project folder:

```powershell
npm install
npm run dist
```

The installer is written to `release/Suwasiri-Ayurveda-Setup-1.4.0.exe`. Use the installer to add the app and its desktop shortcut. `npm run dist:portable` creates a portable executable instead.

## Upgrade the installed app

Version 1.2.0 added in-app updates. Earlier installs do not contain the updater, so install version 1.4.0 once using the installer above. The app keeps its clinic data in the Windows user-data folder, outside the installation folder, so applying a later release preserves that data. Existing medicine balances become opening lots with unknown expiry; those quantities are held from dispensing until the pharmacy verifies the actual lots and expiry dates.

To enable updates, an administrator or doctor opens **Data & backups → Software updates**, enters the clinic's HTTPS update-feed folder and saves it. Future releases can then be checked automatically when the app opens, or manually from this page. Staff can choose **Download update**, then **Restart & install** when the download finishes.

To publish a release, increment the app version in `package.json` and `package-lock.json`, run `npm install` and `npm run dist`, then upload the new `Suwasiri-Ayurveda-Setup-<version>.exe`, its `.blockmap` file and `latest.yml` from `release` into the configured HTTPS folder. Keep all three in the same folder. This project includes the update client and release metadata generation; the clinic still needs to choose and maintain an HTTPS host for those files. The current installer is unsigned, so configure only an HTTPS host controlled by the clinic. A Windows code-signing certificate is recommended for publisher verification.

## First use

1. Open **Suwasiri Ayurveda Center** and create the first administrator account. Use a strong password with at least 10 characters.
2. Open **Treatments & doctors** and set each doctor's consultation fee. The starting list includes **Dr. Ramani Mangala** (11485) and **Dr. A. P. Amarathunga** (10790); both fees start at Rs 0 until you enter the clinic's amount.
3. Add individual staff sign-ins under **Staff accounts**. Admin and doctor accounts have full access; receptionists manage patients, appointments and bills; pharmacists manage medicine records and stock.
4. Add medicines and receive their starting stock under **Pharmacy & stock**.
5. Register a patient, book appointments if needed, then create bills. Bills take a doctor fee, treatment prices, and medicine quantities/prices. Foreign patient treatment prices use twice the local price. Medicine quantities are checked and deducted when a bill is issued.

## Verify patient email and email a bill

1. In **Data & backups → Email delivery & verification**, enter the clinic's SMTP host, port, sender address and provider credentials, then choose **Save & test SMTP**. SMTP passwords are encrypted using Windows secure storage. A Gmail account generally needs an app password; for other providers, use the SMTP details from the clinic's email administrator.
2. Email is optional. When an address is entered during registration or changed later, the app automatically tries to email a six-digit verification code. Ask the patient to read the code to the staff member and confirm it in the app. Codes expire after 10 minutes, allow up to five attempts, and are rate-limited. Patients without email can still be registered and billed.
3. Open **Bills & payments** and choose **Email bill**. The patient receives an itemized email with the bill as a PDF attachment. The app records the recipient and send time. Editing the patient's email address clears its verified status.
4. Choose **Download PDF** to save an invoice. **WhatsApp bill** downloads the PDF and opens a prefilled WhatsApp chat; staff attach the downloaded PDF and press **Send**.

Email delivery requires an internet connection and working SMTP access. The feature does not send messages until the clinic configures SMTP.

## Data, MongoDB and offline use

The local encrypted database is the primary copy, so the app continues to work without internet or MongoDB. Patient records, visits, staff, medicines, stock movements and invoices are saved on this computer. Windows account encryption protects the local data and automatic backups.

Under **Data & backups**, an administrator or doctor can configure:

- **Local MongoDB**: the default address is `mongodb://127.0.0.1:27017/suwasiri`. If MongoDB Community Server is installed and running on this computer, the app keeps a local MongoDB mirror. If not, the local encrypted file remains active.
- **MongoDB cloud**: paste a MongoDB Atlas or other MongoDB connection string to keep a second copy online and sync changes. Connection strings are encrypted with Windows secure storage. The system uses the `suwasiri` database and syncs approximately every 30 seconds while the app is open.

When a MongoDB connection returns after an outage, the app reconnects and syncs queued local changes. Sync merges records by ID and the most recent `updatedAt` value. This works best when each staff member has a separate account and staff avoid editing the same record on different computers at the same time.

## Backups and restore

- The app keeps up to 30 daily **encrypted `.sdb` backups** in the app's Windows user-data folder under `backups`. These are tied to the Windows account that created them.
- **Download backup** creates a portable JSON backup. It contains private patient and staff information, including password hashes, and is not encrypted. Store it somewhere access-controlled.
- Restore accepts a downloaded `.json` file or an encrypted `.sdb` daily backup from the same Windows account. Restore replaces local records and connected MongoDB mirrors with the chosen backup, and requires an active administrator in the backup.
- Keep a copy on a separate drive or protected cloud location. A local backup cannot protect against loss of the computer by itself.

## What's included

- Patient CRUD with patient numbers, contact details, allergies, conditions, current medicines, emergency contact, consent status and local/foreign pricing category; patient chart view shows clinical and billing history allowed for that role.
- Appointment calendar by day, check-in and treatment queue, status history, course-session scheduling, overlap checking and manually sent verified-email reminders.
- Treatment courses with planned session goals, linked bookings, completed-session progress and clinical course notes.
- Doctor directory, registration number and configurable consultation fee.
- Editable treatment catalogue, seeded from the supplied service and price list.
- Medical visit notes, patient-safety review and vital signs restricted to administrators and doctors.
- Doctor prescriptions with dose, route, frequency, duration and quantity; pharmacy supports partial dispensing, creates medicine-only invoices, and records who dispensed.
- Medicine batches/lots with supplier, cost, expiry tracking, FEFO stock use, expiry warnings, low usable-stock indicators, stock write-offs and ledger entries. Older stock is migrated into an opening balance lot during upgrade.
- Itemised invoices with consultation, treatment, medicine, discounts, partial payments, refunds, balances, payment history, voiding and print/email receipts.
- Staff account creation, role access, password changes, deactivation and activity log.
- Optional patient email verification by expiring code, SMTP delivery settings and emailed invoice PDF receipts; invoice PDF download and WhatsApp handoff.
- Date-range financial reports with payment method/staff, treatment and medicine totals, refunds and CSV export; administrator/doctor audit log.
- Encrypted local data, automatic daily backups, manual export/restore and optional MongoDB mirrors.

## Seed information and source note

Treatment rates are in Sri Lankan rupees. Foreign treatment rates are twice the local rates. The service catalogue includes all 15 treatments from the written request. The poster supplies the clinic name, tagline and phone numbers.

There is a name mismatch in the supplied material: the written request says **Dr. Ramani Mangala, R.no. 11485**, while the poster shows **Dr. R. M. Senavirathna** beside registration number 11485. The initial entry follows the written request; it also includes **Dr. A. P. Amarathunga**, registration number 10790, from the poster. Doctor details are editable in the app.
