# AGENTS.md — Gpower CRM / POS Project Guidelines

These rules apply to all AI assistants and contributors working in this repository (**Next.js 16 + React 19 + MongoDB/Mongoose + Electron Windows Desktop App**). Keep changes minimal, verified, and compliant with every invariant below.

---

## 1. Architecture & Environment

- **Runtime:** Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS 4, Mongoose 8, and Electron 44 (`electron/`).
- **Local vs Production MongoDB:** Local development uses standalone `mongod` (`mongodb://localhost:27017/mfvpos_local`) **without a replica set**, while production uses MongoDB Atlas.
  - **NEVER** use `session.withTransaction()` for sales, stock, or credit flows — it fails on standalone MongoDB.
  - Always use **atomic conditional updates** (e.g. `stockquantity: { $gte: totalQty }` with `$inc`) paired with explicit **compensating rollbacks** on failure.
- **Secrets Hygiene:**
  - **NEVER** commit `.env.local`, `.env.release`, MongoDB Atlas connection strings, or tokens.
  - Scripts like `clone-db.js` / `clone-db.bat` must read `ONLINE_URI` from environment variables only.
  - CI secrets live in GitHub Actions Secrets (`ENV_LOCAL` or `MONGODB_URI` + `NEXTAUTH_SECRET`).

---

## 2. Authentication, Sessions & Authorization

- **Signed Sessions Only (`lib/auth/session.ts`):** Sessions use HS256 JWT (`jose`) in an `HttpOnly` cookie (`session`) signed with `SESSION_SECRET || NEXTAUTH_SECRET`. Never store unsigned JSON or raw `userId` cookies.
- **Server Auth (`lib/auth/serverAuth.ts`):** Every protected API route MUST verify the session using `requireAuth()`, `requireSuperAdmin()`, `checkServerPermission()`, or `checkAnyServerPermission()`.
  - **NEVER** trust spoofable client inputs for identity or privilege (`x-user-email` header, `requesterEmail`, `seller`, `addedBy`, or `userEmail` query/body params). Always derive the acting user from `auth.user`.
- **Passwords (`lib/auth/password.ts`):**
  - Always hash new/updated passwords with `bcryptjs` (`hashPassword`).
  - Keep `User.password` set to `select: false` in `models/User.ts`, and **never** return password fields in API responses or store passwords in `localStorage` (never reintroduce `rememberedPassword`).
  - Keep `verifyPassword()`'s transparent legacy plaintext comparison (`needsRehash: true`) intact until all existing accounts have rotated to bcrypt hashes.
- **Client Page Guards (`lib/auth/usePageGuard.ts`):**
  - Use `usePageGuard({ requiredRole | requiredPermission, redirectTo })` on protected pages.
  - Always gate rendering on `if (authLoading || !isAuthorized)` to avoid flashing unauthorized content.
  - Role hierarchy is strictly `worker < admin < sadmin` (with `'super admin'` normalized to `sadmin`).
- **MongoDB Update Safety:** Always construct explicit allowlisted `$set` / `$unset` objects on update routes with `runValidators: true` — never pass raw `request.json()` bodies directly into `findByIdAndUpdate` / `updateOne`.

---

## 3. Data Models & Business Logic Invariants

- **`Sales.sale_no` (`models/Sales.ts`, `models/Counter.ts`):**
  - Multi-item carts and split-payment transactions intentionally share the same `sale_no` across multiple `Sales` documents.
  - **NEVER** put `unique: true` on `Sales.sale_no`. Always generate new receipt numbers atomically via `getNextSaleNo()` in `models/Counter.ts`.
  - Authoritative unit prices, subtotals, discounts, and totals MUST be computed server-side from DB records (`Stock` / `Product`), never trusted from client totals.
- **Sale & Receipt Deletion (`lib/salesReversal.ts`):**
  - **ALWAYS** delete sales or receipts through `reverseAndDeleteSales()`. Never call `Sales.deleteOne` / `Sales.deleteMany` directly — doing so corrupts stock quantities, kilo weights, customer `totalPurchases`, and credit balances.
  - Block deletion (`409 Conflict`) if linked `Credit` records already have payments (`amountPaid > 0`).
- **Fractional Quantities (`Stock` & `Product`):**
  - Carton `stockquantity` supports decimals (e.g. `0.5` cartons). **NEVER** use `parseInt` on stock quantities — always use finite float parsing (`parseFiniteNumber` in `lib/dateUtils.ts`).
- **Date Format (`lib/dateUtils.ts`):**
  - `Sales.regtime`, `Expense.date`, and receipt date filters store dates as `D-M-YYYY` (no leading zeros). Normalize incoming `YYYY-MM-DD` query/body dates via `normalizeDateToDMY()`.
- **Customer Uniqueness (`models/Customer.ts`):**
  - `Customer.name` uses a case-insensitive collated unique index (`name_unique_case_insensitive`).
  - `phone` and `email` use sparse unique indexes with an `emptyToUndefined` setter — always convert empty strings to `undefined` (or `$unset` on update) so blank values never collide.
  - Escape regex metacharacters with `escapeRegex()` before building MongoDB `$regex` queries.
- **Settings Singleton (`models/Settings.ts`):**
  - Global settings use `singletonKey: 'global'` with atomic upsert; only Super Admins (`sadmin`) may update settings or read `alertEmail` / `alertTelegram`.
- **Database Indexes (`scripts/buildIndexes.js`):**
  - Any schema index change must stay compatible with `scripts/buildIndexes.js`.

---

## 4. Printing, Bluetooth & ESC/POS

- **Windows Wired Printing (`lib/printer.ts`, `app/api/print/wired/route.ts`):**
  - **NEVER** interpolate `printerName` or file paths into PowerShell/shell command strings. Always use `execFile` with parameterized arguments, validate `printerName` against `getInstalledWindowsPrinters()` (`Get-CimInstance Win32_Printer`), write temp files to `os.tmpdir()` with `crypto.randomUUID()`, and delete them in `finally`. Never write print temp files into `public/`.
- **ESC/POS Size Codes:** Keep size codes aligned across `lib/receiptFormatter.ts`, `models/Settings.ts`, and `app/settings/receipt/page.tsx`:
  - `0` = Normal, `1` = Double Height, `2` = Double Width, `3` = Double Width + Height.
  - Convert `₦` (`\u20A6`) to `N` before sending raw bytes to thermal printers.
- **Web Bluetooth (`lib/bluetooth.ts`):**
  - `isConnected()` must check live GATT state (never trust `localStorage` alone) and `sendData()` must return `false` on error or disconnect.
  - Cloning a printer on `/printers` must sync UUIDs / `wiredPrinterName` into `localStorage`; saving printer config on `/settings/profile` must sync to `POST /api/printers/save`.

---

## 5. Frontend & React 19 Conventions

- **No `set-state-in-effect` / Impure Render Calls:** This repo enforces React 19 ESLint rules strictly (`npm run lint` must exit `0` with 0 errors and 0 warnings). Avoid synchronous `setState` directly inside `useEffect` bodies (perform async state updates inside async helpers or RAF callbacks) and avoid impure calls like `Date.now()` in render paths.
- **Stable Hook Overlays (`components/Toast.tsx`, `components/ConfirmModal.tsx`):** Keep `ToastContainer` and `ConfirmModalComponent` backed by stable external stores (`useSyncExternalStore`) so parent re-renders never unmount active toasts/modals or reset timers.
- **Portals & Print Styles:**
  - Portal full-screen fixed drawers/modals to `document.body` whenever triggered inside elements with `backdrop-blur-*` (e.g. `components/Navigation.tsx`, `components/UpdateNavTab.tsx`), otherwise CSS containing blocks clip fixed elements.
  - Add `print:hidden` to global overlays/navbars so printed receipts stay clean.
- **Forms & API Handling:** Always check `res.ok` and guard `res.json().catch(() => ({}))`, disable submit buttons during requests, clean up timers on unmount, and keep `name` attributes on all radio button groups.

---

## 6. Electron Desktop & Automated Releases

- **IPC Serialization (`electron/updater.js`, `electron/main.js`):**
  - **NEVER** return raw `electron-updater` `UpdateCheckResult` objects over `ipcMain.handle` (they contain promises/tokens that crash Electron structured cloning). Return plain cloneable primitives only.
  - Always guard against duplicate IPC/updater listener registration and cancel pending Bluetooth callbacks when the window closes or navigates.
  - Restrict `setWindowOpenHandler` using `new URL(url)` checks; write desktop logs to `app.getPath('userData')` / `os.tmpdir()` (never the install directory).
- **Publishing Desktop Updates (CRITICAL):**
  - **NEVER** use `npx electron-builder --publish always` in CI or scripts — parallel uploads race and create **duplicate GitHub Releases** under the same tag, causing `404` on `latest.yml` for desktop auto-updaters.
  - Always package with `npx electron-builder --publish never` and publish all 3 artifacts (`Gpower-CRM-Setup-<version>.exe`, `Gpower-CRM-Setup-<version>.exe.blockmap`, `latest.yml`) atomically into a **single** release via `gh release create` (in `.github/workflows/release.yml`) or the sequential API uploader in `scripts/release.js`.
  - In `.github/workflows/release.yml`, never combine `paths:` and `tags:` under the same `on.push` block (invalid GitHub Actions YAML). Keep the `check` job (`ubuntu-latest`) + `concurrency` lock so non-release commits skip Windows builds.
  - To ship a desktop update: run **`npm run release:patch`** / **`npm run release:minor`** / **`SEND_UPDATE.bat`**, or bump `package.json` version and push to `master`.

---

## 7. Required Verification Before Finishing Any Change

Run all applicable checks from the repo root (note: on this machine, workspace CWD may open in `.git`, so ensure CWD is the repo root):

```powershell
npx tsc --noEmit
npm run lint
npm run build
```

For Electron or Node script edits, also verify syntax:

```powershell
node --check electron/main.js
node --check electron/server.js
node --check electron/updater.js
node --check scripts/release.js
```
