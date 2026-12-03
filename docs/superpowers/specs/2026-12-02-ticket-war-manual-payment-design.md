# JTOWN Superhero Run 2027 — Frictionless 2-Step Ticket War & Manual QRIS / Mandiri Payment Design

- **Date:** 2026-12-02
- **Status:** Revised Draft (Pending User Approval)
- **Target Stack:** Vue 3 + TypeScript + Vite 8 SPA + Vercel Node.js Serverless Functions (`api/*.js`) + Supabase (PostgreSQL + Private Storage)

---

## 1. Intent & Why

Because preparation time is tight, **JTOWN Superhero Run 2027** uses direct manual payment via **QRIS Statis** and **Transfer Rekening Bank Mandiri** (exact ticket price, no admin fee, no unique 3-digit code).

The experience must feel **effortless and fast for buyers on mobile**—no confusing multi-step hurdles or tedious verification forms—while enforcing **strict server-side Ticket War quota locking the exact moment a buyer clicks `"Lanjut ke Pembayaran"`**. When only **1 ticket** remains and multiple people click `"Lanjut ke Pembayaran"` at the same time, **only 1 buyer** locks that slot and enters the payment page, while others are stopped cleanly without losing the form data they already typed.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
1. **Streamlined 2-Step Buyer Experience (Zero Friction):**
   - **Step 1 — Pilih Tiket & Isi Data Peserta (Max 4 Tiket):** Buyer picks ticket quantities (`Fun Run 5K` / `Kids Dash 1K`), fills participant details, checks the waiver, and clicks **`Lanjut ke Pembayaran`**.
   - **Instant Lock on `"Lanjut ke Pembayaran"`:** That single click immediately locks the seats on the server for **10 minutes** (`PENDING_PROOF`) and opens **Step 2 (Pembayaran & Upload Bukti)**—no intermediate payment-selection step beforehand!
   - **Step 2 — Bebas Pilih Tab QRIS Statis / Transfer Mandiri + 1-Tap Upload Bukti:**
     - Because both payment methods have the **exact same nominal (`adminFee = 0`, no kode unik)**, the buyer can freely switch tabs right on the payment page between **QRIS Statis** (scan / download QR image) and **Transfer Bank Mandiri** (1-tap copy account number & nominal).
     - Uploading payment proof requires **only selecting the receipt photo/screenshot** (auto-compressed on mobile so large camera photos upload fast; *Nama Pengirim* is optional, not forced) and tapping **`Kirim Bukti Pembayaran`**.
   - **Effortless Auto-Resume & 1-Box Order Lookup:**
     - Refreshing or reopening the browser on the buyer's phone automatically restores their active payment screen & countdown.
     - Checking order status uses **1 simple search input** (Kode Booking, Email, or No. WhatsApp)—no multi-field verification friction. Security works silently behind the scenes: only the session that created the hold (`holdSecret`) can cancel an active hold, so knowing someone else's WA/email can never sabotage their ticket!
   - **Preserved Form on Ticket War Contention:** If a buyer loses the race for the last remaining ticket upon clicking `"Lanjut ke Pembayaran"`, they get a clear friendly banner (*"Tiket terakhir baru saja dikunci pembeli lain — otomatis tersedia lagi jika tidak dibayar dalam 10 menit"*) **while all participant data they typed stays intact on screen** so they never have to re-type!

2. **Strict Anti-Double-Checkout & Anti-Hoarding Logic:**
   - Maximum **4 tickets** per order (`MAX_TICKETS_PER_ORDER = 4`).
   - Maximum **1 active unverified order** (`PENDING_PROOF` or `WAITING_VERIFICATION`) per **Email** or **No. WhatsApp** (if the same buyer clicks again, the app smoothly resumes their existing active order instead of throwing a harsh error or double-locking seats; if they already uploaded proof and are in `WAITING_VERIFICATION`, it opens their waiting-verification status card!).
   - PostgreSQL row-level `FOR UPDATE` lock inside `reserve_ticket_order` guarantees strictly **0 double-checkouts** when 1 ticket is left and $N$ buyers click `"Lanjut ke Pembayaran"` simultaneously.

3. **Proof Upload Stops Timer (`WAITING_VERIFICATION`) → 1-Click Admin Approval Sends Email & PDF E-Ticket:**
   - Once the receipt image is uploaded, status becomes `WAITING_VERIFICATION` and **the 10-minute timer stops permanently** (quota stays safely locked).
   - If 10 minutes pass in `PENDING_PROOF` without uploading proof, status becomes `EXPIRED` and the locked seats return automatically to public quota.
   - In `#/admin`, panitia views the uploaded receipt photo & exact nominal, then clicks:
     - **`Setujui & Kirim E-Ticket`** → Server assigns sequential BIB (`FR-1001…`, `KD-2001…`), marks `PAID`, and **automatically sends the E-Ticket Email + Boarding-Pass PDF attachment** (and if the buyer still has the page open, it auto-updates live into their downloadable PNG/PDF E-Ticket!).
     - **`Tolak & Lepas Kuota`** → Marks `REJECTED` and frees the seats back to public quota.

### Non-Goals
- No automated SNAP BI / dynamic VA / credit card gateway channels.
- No 3-digit unique transfer code (`kode unik`).
- No complicated multi-factor lookup forms for buyers.

### Anti-Goals
- **Never** let 2 buyers both lock the final 1 remaining seat.
- **Never** wipe a buyer's typed form if checkout fails due to last-second Ticket War contention.
- **Never** expire an order after the buyer has uploaded their payment proof (`WAITING_VERIFICATION`).
- **Never** expose `SUPABASE_SERVICE_ROLE_KEY` or private receipt storage paths publicly.

---

## 3. Approaches Selected

- **Selected Storage Architecture:** **Supabase (PostgreSQL + Private Storage)** via server-only Vercel Functions (`api/tickets.js` & `api/admin-orders.js`, keeping total Vercel Functions at **5**), plus an automatic **in-memory mutex fallback** when `SUPABASE_URL` is unset so local development and automated *Ticket War* backtests (`npm test`) run out of the box.

---

## 4. Technical Architecture Summary

### 4.1 Environment Variables (`.env` & Vercel — Server-Only)
- `SUPABASE_URL` & `SUPABASE_SERVICE_ROLE_KEY`
- `PAYMENT_MANDIRI_ACCOUNT_NUMBER` (default placeholder `1230009876543`)
- `PAYMENT_MANDIRI_ACCOUNT_HOLDER` (default placeholder `PANITIA JTOWN SUPERHERO RUN`)
- `PAYMENT_QRIS_IMAGE_URL` (default `/images/qris-statis.png`)
- `PAYMENT_HOLD_MINUTES` (default `10`)

### 4.2 Database & Atomic Ticket War RPCs (`supabase/schema.sql`)
- Tables (RLS enabled, server service-role access only): `event_settings`, `race_categories` (`funrun` quota 200, `kiddash` quota 100), and `orders`.
- Private Storage Bucket: `payment-proofs`.
- Atomic PostgreSQL RPCs:
  1. `sweep_expired_orders()`: Marks `PENDING_PROOF` orders with `expires_at <= now()` as `EXPIRED`.
  2. `get_public_ticket_state()`: Sweeps expired holds and returns real-time `available`, `reserved`, and `confirmed` counts per category + `tiers` & `sales_mode`.
  3. `reserve_ticket_order(p_payload jsonb)`:
     - Acquires `FOR UPDATE` row lock on `race_categories` (serializing all concurrent `"Lanjut ke Pembayaran"` clicks).
     - Checks idempotency & existing active `PENDING_PROOF` / `WAITING_VERIFICATION` order for the same buyer email/phone (smoothly returning the existing order so buyers are redirected to their active order without friction).
     - Enforces `1 <= quantity <= 4` and `confirmed + held + requested <= quota`.
     - If insufficient seats, distinguishes `SOLD_OUT` vs `HELD_BY_OTHERS` (returning `earliestExpiryAt` so UI can show when held seats may free up).
     - Inserts `PENDING_PROOF` order (`expires_at = now() + 10 min`) with a random `hold_secret` for creator-only hold cancellation.
  4. `submit_order_proof(...)`: Transitions `PENDING_PROOF → WAITING_VERIFICATION` (stopping expiry; also rescues late mobile uploads if seats are still free), recording the selected tab (`qris_statis` or `mandiri_transfer`), proof image path, and optional sender name.
  5. `admin_review_order(...)`: Atomically approves (allocating sequential `FR-xxxx` / `KD-xxxx` BIBs while enforcing `occupied <= quota`) or rejects (releasing seats immediately).

### 4.3 API Routes (`api/tickets.js` & `api/admin-orders.js` + Vite Dev Middleware)
- **`GET /api/tickets`**: Live category quotas + pricing tiers + payment display details (`mandiriAccountNumber`, `mandiriAccountHolder`, `qrisImageUrl`) + simple 1-input order lookup (`?lookup=...`, stripping non-ticket PII & `hold_secret`).
- **`POST /api/tickets`**:
  - `checkout`: Atomic seat lock triggered on `"Lanjut ke Pembayaran"`.
  - `upload_proof`: Validates JPEG/PNG/WebP magic bytes (`<= 2 MB`), stores in private `payment-proofs`, locks slot in `WAITING_VERIFICATION`.
  - `cancel_hold`: Voluntarily releases `PENDING_PROOF` hold (authorized silently via `holdSecret` in buyer's browser `sessionStorage`) if buyer clicks *"Ubah Pesanan"* to edit participant details.
  - `waitlist`: Saves Coming Soon waitlist registration.
- **`GET & POST /api/admin-orders`** (authenticated via `jtown_admin_sess` HttpOnly cookie): Lists orders, streams private proof images (`?proofOrderId=...`), approves orders (triggering automatic E-Ticket Email + PDF attachment), rejects orders, resends E-Ticket emails, and updates quotas/tiers/sales mode.
