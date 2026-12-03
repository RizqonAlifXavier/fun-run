# Ticket War Reservation & Manual QRIS / Mandiri Payment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace simulated payment gateway channels with a frictionless 2-step buyer checkout that atomically locks Fun Run 5K (adult) and Kids Dash 1K (child) seats on the server the instant `"Lanjut ke Pembayaran"` is clicked, accepts static QRIS or Bank Mandiri manual transfer proof uploads (stopping the 10-minute hold timer), and dispatches E-Ticket emails + PDFs when Admin approves in `#/admin`.

**Architecture:** A server-authoritative Ticket War engine (`server/ticketStoreCore.mjs`) backed by Supabase PostgreSQL row-level `FOR UPDATE` RPCs + private Supabase Storage (`supabase/schema.sql`), with an automatic Promise-mutex in-memory fallback when `SUPABASE_URL` is unset for local dev and deterministic concurrency backtests. Exposed via two Vercel Serverless Functions (`api/tickets.js` and `api/admin-orders.js`, plus Vite dev middleware) consumed by a streamlined 2-step `RegistrationFlow.vue` and proof-reviewing `AdminPanelView.vue`.

**Tech Stack:** Vue 3 (`<script setup lang="ts">`), Vite 8, Node.js 24 ESM (`fetch`, `node:crypto`, `node:test`), Supabase PostgreSQL + Storage REST API.

**Spec:** `docs/superpowers/specs/2026-12-02-ticket-war-manual-payment-design.md`

## Global Constraints

- Only 2 payment methods: `qris_statis` and `mandiri_transfer`, `adminFee = 0`, exact ticket nominal (`unitPrice * qty`, **no** 3-digit unique transfer code).
- `MAX_TICKETS_PER_ORDER = 4` across Fun Run 5K (`funrun`, default quota `200`, BIB `FR-1001..`) and Kids Dash 1K (`kiddash`, default quota `100`, BIB `KD-2001..`).
- Maximum **1 active unverified order** (`PENDING_PROOF` unexpired or `WAITING_VERIFICATION`) per normalized buyer email or phone number.
- Default payment hold duration: `PAYMENT_HOLD_MINUTES = 10` minutes (`PENDING_PROOF` only; `WAITING_VERIFICATION` never expires).
- Total Vercel Serverless Functions in `api/*.js` must remain `<= 5` (`send-eticket.js`, `admin-auth.js`, `download-eticket.js`, `tickets.js`, `admin-orders.js`).
- Zero new runtime npm packages; strict TypeScript (`noUncheckedIndexedAccess: true`); no `LUNAS` badges on E-Tickets; no technical SMTP/Supabase/PG forms inside `#/admin`.

## Review Focus

1. **Mixed Adult + Kids Partial-Quota Leak:** Booking `2 Fun Run 5K + 1 Kids Dash 1K` when `funrun` has seats but `kiddash` has `0` available must reject the entire checkout without decrementing `funrun` availability. *(Tested in Task 1).*
2. **Disguised Non-Image / Oversized Proof Upload:** Uploading a PDF/HTML renamed to `.jpg` (invalid magic bytes) or a payload `> 2 MB` must fail with `400`/`413` while keeping the buyer's `PENDING_PROOF` 10-minute hold alive for retry. *(Tested in Task 2).*
3. **Timer Elapsing After Proof Upload:** Running expiry sweeps 30 minutes after an order enters `WAITING_VERIFICATION` must never mark it `EXPIRED` or release its seats. *(Tested in Task 1).*
4. **Rival Buyer Sabotaging Hold via Lookup:** Looking up a runner's order by email/WhatsApp and calling `cancel_hold` without the creator session's `holdSecret` must fail with `403` and preserve the hold. *(Tested in Task 2).*
5. **Admin Approving an `EXPIRED` Order After Final Seat Was Taken:** Approving an `EXPIRED` order when another buyer already holds/paid for the last category slot must fail with `409` (`QUOTA_EXCEEDED_MUST_INCREASE`) until Admin explicitly raises category quota. *(Tested in Task 1).*

---

### Task 1: Supabase SQL Schema & Atomic Server Ticket Store Engine

**Files:**
- Create: `supabase/schema.sql`
- Create: `server/ticketStoreCore.mjs`
- Create: `server/ticketStoreCore.d.mts`
- Create: `tests/ticket-war-engine.test.ts`

**Interfaces:**
- Consumes: `processSendETicketRequest`, `renderServerETicketHtml` from `server/emailCore.mjs`; `createETicketDownloadToken` from `server/eticketPdf.mjs`.
- Produces (exported from `server/ticketStoreCore.mjs` & typed in `server/ticketStoreCore.d.mts`):
  - `MAX_TICKETS_PER_ORDER = 4`
  - `createTicketStore(env?: Record<string, string | undefined>): TicketStoreInstance`
  - `detectImageMagicMime(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null`
  - `TicketStoreInstance` methods (all async, serialized via PostgreSQL `FOR UPDATE` in Supabase mode or Promise-mutex queue in memory mode):
    - `getPublicState(nowMs?: number)` -> `{ storageMode: 'supabase' | 'memory', salesMode, tiers, categories: Array<{ id, name, quota, confirmedCount, reservedCount, availableCount }>, paymentInfo: { mandiriAccountNumber, mandiriAccountHolder, qrisImageUrl, holdMinutes } }`
    - `lookupPublicOrders(query: string, nowMs?: number)` -> sanitized `PublicOrderView[]` (strips `holdSecret`, `proofStoragePath`, `birthDate`, `emergencyName`, `emergencyPhone`; masks phone)
    - `reserveOrder(input: CheckoutInput, nowMs?: number)` -> `{ ok: true, resumed?: boolean, order: ServerOrder, holdSecret?: string } | { ok: false, code: 'SOLD_OUT' | 'HELD_BY_OTHERS' | 'BUYER_HAS_UNVERIFIED_ORDER' | 'VALIDATION_ERROR' | 'SALES_CLOSED', status: number, error: string, existingOrder?: PublicOrderView, earliestExpiryAt?: string }`
    - `submitPaymentProof(input: { orderId: string, bookingCode: string, paymentMethod: 'qris_statis' | 'mandiri_transfer', senderName?: string, note?: string, imageBuffer: Buffer }, nowMs?: number)` -> `{ ok: true, order: PublicOrderView } | { ok: false, status: number, error: string }`
    - `cancelOrderHold(input: { orderId: string, bookingCode: string, holdSecret: string }, nowMs?: number)` -> `{ ok: true } | { ok: false, status: number, error: string }`
    - `addWaitlist(entry: { name: string, email: string, phone: string, categoryId: 'funrun' | 'kiddash' }, nowMs?: number)`
    - `getAdminSnapshot(nowMs?: number)` -> `{ storageMode, salesMode, tiers, categories, orders: ServerOrder[], waitlist }`
    - `getProofImage(orderId: string)` -> `{ ok: true, mimeType: string, data: Buffer } | { ok: false, status: number, error: string }`
    - `adminReviewOrder(input: { orderId: string, decision: 'APPROVE' | 'REJECT', reason?: string, originHeaders?: Record<string, string> }, nowMs?: number)` -> `{ ok: true, order: ServerOrder } | { ok: false, status: number, error: string }`
    - `adminUpdateConfig(input: { action: 'update_quota' | 'save_tiers' | 'set_sales_mode', categoryId?: string, quota?: number, tiers?: unknown[], salesMode?: string })`

- [ ] **Step 1: Write failing concurrency, mixed-quota, proof-timer, and rescue-cap tests in `tests/ticket-war-engine.test.ts`**

```ts
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createTicketStore, detectImageMagicMime, MAX_TICKETS_PER_ORDER } from '../server/ticketStoreCore.mjs'

const VALID_PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

describe('Ticket War Atomic Reservation & Manual Payment Engine', () => {
  it('enforces MAX_TICKETS_PER_ORDER = 4 and blocks 29 of 30 concurrent buyers racing for 1 last adult or child seat', async () => {
    assert.equal(MAX_TICKETS_PER_ORDER, 4)
    const store = createTicketStore({ PAYMENT_HOLD_MINUTES: '10' })
    await store.adminUpdateConfig({ action: 'set_sales_mode', salesMode: 'open' })
    await store.adminUpdateConfig({ action: 'update_quota', categoryId: 'funrun', quota: 1 })
    await store.adminUpdateConfig({ action: 'update_quota', categoryId: 'kiddash', quota: 1 })

    const adultRace = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        store.reserveOrder({
          idempotencyKey: `IDEMP-ADULT-${i}`,
          buyer: { fullName: `Runner ${i}`, email: `r${i}@test.id`, phone: `08120000${String(i).padStart(4, '0')}` },
          participants: [{ fullName: `Runner ${i}`, bibName: `RUN${i}`, categoryId: 'funrun', gender: 'Laki-laki', birthDate: '1995-01-01', bloodType: 'O', jerseySize: 'L', emergencyName: 'Wali', emergencyPhone: '081300001111' }],
        }),
      ),
    )
    assert.equal(adultRace.filter((r) => r.ok).length, 1)
    assert.equal(adultRace.filter((r) => !r.ok && r.code === 'HELD_BY_OTHERS').length, 29)

    const childRace = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        store.reserveOrder({
          idempotencyKey: `IDEMP-KIDS-${i}`,
          buyer: { fullName: `Parent ${i}`, email: `p${i}@test.id`, phone: `08150000${String(i).padStart(4, '0')}` },
          participants: [{ fullName: `Kid ${i}`, bibName: `KID${i}`, categoryId: 'kiddash', gender: 'Perempuan', birthDate: '2018-05-05', bloodType: 'A', jerseySize: 'Kids M', emergencyName: 'Parent', emergencyPhone: '081500001111' }],
        }),
      ),
    )
    assert.equal(childRace.filter((r) => r.ok).length, 1)
    assert.equal(childRace.filter((r) => !r.ok && r.code === 'HELD_BY_OTHERS').length, 29)
  })

  it('rolls back mixed adult+child checkout atomically when child quota is 0, stops timer on proof upload, and blocks over-quota expired approval', async () => {
    const store = createTicketStore({ PAYMENT_HOLD_MINUTES: '10' })
    const t0 = Date.parse('2026-12-12T10:00:00Z')
    await store.adminUpdateConfig({ action: 'set_sales_mode', salesMode: 'open' })
    await store.adminUpdateConfig({ action: 'update_quota', categoryId: 'funrun', quota: 5 })
    await store.adminUpdateConfig({ action: 'update_quota', categoryId: 'kiddash', quota: 0 })

    const mixedFail = await store.reserveOrder({
      idempotencyKey: 'MIX-FAIL-1',
      buyer: { fullName: 'Danu', email: 'danu@test.id', phone: '081299998888' },
      participants: [
        { fullName: 'Danu', bibName: 'DANU', categoryId: 'funrun', gender: 'Laki-laki', birthDate: '1995-01-01', bloodType: 'O', jerseySize: 'L', emergencyName: 'A', emergencyPhone: '081211112222' },
        { fullName: 'Bima', bibName: 'BIMA', categoryId: 'kiddash', gender: 'Laki-laki', birthDate: '2018-01-01', bloodType: 'O', jerseySize: 'Kids M', emergencyName: 'Danu', emergencyPhone: '081299998888' },
      ],
    }, t0)
    assert.equal(mixedFail.ok, false)
    const stateAfterRollback = await store.getPublicState(t0)
    assert.equal(stateAfterRollback.categories.find((c) => c.id === 'funrun')?.availableCount, 5)

    // Set kiddash quota = 1, Buyer A locks it and lets 10m expire
    await store.adminUpdateConfig({ action: 'update_quota', categoryId: 'kiddash', quota: 1 })
    const buyerA = await store.reserveOrder({
      idempotencyKey: 'KD-A',
      buyer: { fullName: 'Buyer A', email: 'a@test.id', phone: '081211110001' },
      participants: [{ fullName: 'Kid A', bibName: 'KIDA', categoryId: 'kiddash', gender: 'Laki-laki', birthDate: '2018-01-01', bloodType: 'O', jerseySize: 'Kids S', emergencyName: 'A', emergencyPhone: '081211110001' }],
    }, t0)
    assert.equal(buyerA.ok, true)

    // After 11 minutes Buyer A expires; Buyer B locks & uploads proof
    const t11 = t0 + 11 * 60 * 1000
    const buyerB = await store.reserveOrder({
      idempotencyKey: 'KD-B',
      buyer: { fullName: 'Buyer B', email: 'b@test.id', phone: '081211110002' },
      participants: [{ fullName: 'Kid B', bibName: 'KIDB', categoryId: 'kiddash', gender: 'Perempuan', birthDate: '2018-02-02', bloodType: 'B', jerseySize: 'Kids M', emergencyName: 'B', emergencyPhone: '081211110002' }],
    }, t11)
    assert.equal(buyerB.ok, true)
    if (!buyerA.ok || !buyerB.ok) throw new Error('expected ok')

    assert.equal(detectImageMagicMime(Buffer.from('%PDF-1.4 fake')), null)
    assert.equal(detectImageMagicMime(VALID_PNG), 'image/png')

    const uploaded = await store.submitPaymentProof({
      orderId: buyerB.order.orderId,
      bookingCode: buyerB.order.bookingCode,
      paymentMethod: 'qris_statis',
      imageBuffer: VALID_PNG,
    }, t11 + 5000)
    assert.equal(uploaded.ok, true)

    // 45 minutes later, WAITING_VERIFICATION must NOT expire!
    const t60 = t11 + 45 * 60 * 1000
    const snap = await store.getAdminSnapshot(t60)
    assert.equal(snap.orders.find((o) => o.orderId === buyerB.order.orderId)?.payment.status, 'WAITING_VERIFICATION')

    // Admin trying to rescue-approve expired Buyer A must fail with 409 because Buyer B holds the 1 seat
    const rescueFail = await store.adminReviewOrder({ orderId: buyerA.order.orderId, decision: 'APPROVE' }, t60)
    assert.equal(rescueFail.ok, false)
    if (!rescueFail.ok) assert.equal(rescueFail.status, 409)
  })
})
```

- [ ] **Step 2: Run `tests/ticket-war-engine.test.ts` to verify it fails**

Run: `node --import ./tests/register-alias.mjs --test tests/ticket-war-engine.test.ts`
Expected: FAIL (`Cannot find module '../server/ticketStoreCore.mjs'`)

- [ ] **Step 3: Write `supabase/schema.sql`, `server/ticketStoreCore.mjs`, and `server/ticketStoreCore.d.mts`**

Implement:
- `supabase/schema.sql`: Tables `event_settings`, `race_categories`, `orders`, RLS enabled with zero public policies, private bucket `payment-proofs`, and PL/pgSQL `SECURITY DEFINER` RPCs (`sweep_expired_orders`, `get_public_ticket_state`, `reserve_ticket_order`, `submit_order_proof`, `cancel_order_hold`, `admin_review_order`, `admin_save_config`) using `PERFORM 1 FROM race_categories ORDER BY id FOR UPDATE`.
- `server/ticketStoreCore.mjs` + `.d.mts`:
  - `detectImageMagicMime(buf)` checking JPEG (`FF D8 FF`), PNG (`89 50 4E 47 0D 0A 1A 0A`), and WebP (`RIFF....WEBP`) headers + max `2_097_152` bytes.
  - Exact nominal calculation from server active tier (`unitPrice * qty`, `adminFee = 0`, no unique code).
  - Promise-mutex queue in memory mode and PostgREST `/rest/v1/rpc/*` + Storage `/storage/v1/object/payment-proofs/*` in Supabase mode (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`).
  - On `adminReviewOrder({ decision: 'APPROVE' })`: allocates sequential `FR-1001..` / `KD-2001..` BIBs, builds E-Ticket numbers (`ETK-<digits>-<seq>`) and SHA-256 QR payloads, and dispatches E-Ticket email + PDF via `processSendETicketRequest` (or marks `NEEDS_SMTP_CONFIG` cleanly when SMTP is unconfigured).

- [ ] **Step 4: Run `tests/ticket-war-engine.test.ts` to verify it passes**

Run: `node --import ./tests/register-alias.mjs --test tests/ticket-war-engine.test.ts`
Expected: PASS (2/2 tests passing)

---

### Task 2: Public & Admin Serverless API Routes (`api/tickets.js`, `api/admin-orders.js`, Vite Middleware)

**Files:**
- Create: `api/tickets.js`
- Create: `api/admin-orders.js`
- Create: `public/images/qris-statis.svg`
- Modify: `server/emailRelayPlugin.ts`
- Modify: `.env.example`
- Modify: `tests/ticket-war-engine.test.ts`

**Interfaces:**
- Consumes: `createTicketStore` from `server/ticketStoreCore.mjs`; `processAdminSessionCheck` from `server/adminAuthCore.mjs`; `verifySameOriginRequest`, `checkRateLimit`, `getClientIp` from `server/securityGuard.mjs`.
- Produces:
  - `GET /api/tickets` (`?lookup=...`) & `POST /api/tickets` (`action: 'checkout' | 'upload_proof' | 'cancel_hold' | 'waitlist'`)
  - `GET /api/admin-orders` (`?proofOrderId=...` streams binary image; default returns admin snapshot) & `POST /api/admin-orders` (`action: 'approve' | 'reject' | 'resend_email' | 'update_quota' | 'save_tiers' | 'set_sales_mode'`)

- [ ] **Step 1: Add failing HTTP route tests (disguised proof upload & rival `cancel_hold` sabotage guard) to `tests/ticket-war-engine.test.ts`**

Add a third `it(...)` block importing `GET`/`POST` from `../api/tickets.js` and `../api/admin-orders.js` asserting:
1. `POST /api/tickets` (`action: 'checkout'`) locks 1 seat and returns `{ ok: true, order, holdSecret }`.
2. `POST /api/tickets` (`action: 'cancel_hold'`) with wrong/missing `holdSecret` returns HTTP `403` and leaves the hold intact.
3. `POST /api/tickets` (`action: 'upload_proof'`) with fake PDF bytes returns HTTP `400` while preserving `PENDING_PROOF`; uploading valid PNG base64 returns HTTP `200` with `WAITING_VERIFICATION`.
4. `GET /api/admin-orders` without `jtown_admin_sess` cookie returns HTTP `401`; with valid signed admin cookie streams `image/png` on `?proofOrderId=...` and approves order to `PAID` (`FR-1001`) on `POST` `{ action: 'approve' }`.

- [ ] **Step 2: Run `tests/ticket-war-engine.test.ts` to verify it fails**

Run: `node --import ./tests/register-alias.mjs --test tests/ticket-war-engine.test.ts`
Expected: FAIL (`Cannot find module '../api/tickets.js'`)

- [ ] **Step 3: Implement `api/tickets.js`, `api/admin-orders.js`, `public/images/qris-statis.svg`, `.env.example`, and wire both routes in `server/emailRelayPlugin.ts`**

Ensure total files in `api/` is `5` (`admin-auth.js`, `download-eticket.js`, `send-eticket.js`, `tickets.js`, `admin-orders.js`). Update `.env.example` with `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PAYMENT_MANDIRI_ACCOUNT_NUMBER`, `PAYMENT_MANDIRI_ACCOUNT_HOLDER`, `PAYMENT_QRIS_IMAGE_URL=/images/qris-statis.svg`, and `PAYMENT_HOLD_MINUTES=10`.

- [ ] **Step 4: Run `tests/ticket-war-engine.test.ts` to verify all route tests pass**

Run: `node --import ./tests/register-alias.mjs --test tests/ticket-war-engine.test.ts`
Expected: PASS (3/3 tests passing)

---

### Task 3: Frontend Store, Types & Comprehensive 300-Seat Backtest Update

**Files:**
- Modify: `src/types/funrun.ts`
- Modify: `src/data/defaultConfig.ts`
- Modify: `src/stores/funrunStore.ts`
- Modify: `package.json` (run all `tests/*.test.ts` files in `npm test`)
- Modify: `tests/payment-backtest.test.ts`

**Interfaces:**
- Consumes: `/api/tickets` and `/api/admin-orders` (in browser runtime via `fetch`, and in headless Node tests via direct dispatch to the shared singleton `TicketStoreInstance` when `typeof window === 'undefined'`).
- Produces (exported from `src/stores/funrunStore.ts`):
  - `MAX_TICKETS_PER_ORDER = 4`
  - Reactive state: `categories`, `tiers`, `salesMode`, `paymentInfo`, `orders`, `waitlist`, `storageMode`, `isSubmittingCheckout`, `isUploadingProof`
  - Actions:
    - `refreshPublicState(): Promise<void>`
    - `checkoutAndLockSeats(params: { buyer: BuyerContact, participants: ParticipantBio[], waiverAccepted: boolean, preferredMethod?: 'qris_statis' | 'mandiri_transfer', idempotencyKey: string }): Promise<CreateOrderResult>`
    - `uploadOrderPaymentProof(params: { orderId: string, bookingCode: string, paymentMethod: 'qris_statis' | 'mandiri_transfer', fileBase64: string, senderName?: string, note?: string }): Promise<{ ok: boolean, order?: RegistrationOrder, message: string }>`
    - `cancelActiveHold(orderId: string, bookingCode: string): Promise<{ ok: boolean, message: string }>`
    - `lookupOrdersFromServer(query: string): Promise<RegistrationOrder[]>`
    - `refreshAdminSnapshot(): Promise<void>`
    - `adminApproveOrder(orderId: string): Promise<{ ok: boolean, message: string }>`
    - `adminRejectOrder(orderId: string, reason?: string): Promise<{ ok: boolean, message: string }>`

- [ ] **Step 1: Update `package.json` test script and adapt `tests/payment-backtest.test.ts` for the Manual QRIS/Mandiri + 300-Seat Ticket War model**

Update `"test"` in `package.json` to run both `tests/ticket-war-engine.test.ts` and `tests/payment-backtest.test.ts`. Update `tests/payment-backtest.test.ts` to test `MAX_TICKETS_PER_ORDER = 4`, exact nominal (`adminFee = 0`, no kode unik), 1 unverified order per buyer, 10-minute hold expiry auto-release, proof upload stopping timer, and full 300-seat (`200 Fun Run 5K + 100 Kids Dash 1K`) concurrent Ticket War + Admin verification reconciliation.

- [ ] **Step 2: Run `npm test` to verify `payment-backtest.test.ts` fails before store update**

Run: `npm test`
Expected: FAIL (`checkoutAndLockSeats` / updated types not yet implemented)

- [ ] **Step 3: Implement updated types in `src/types/funrun.ts`, clean 2-method config in `src/data/defaultConfig.ts`, and server-synced `src/stores/funrunStore.ts`**

Remove legacy SNAP BI `bca_va`, `bni_va`, `bri_va`, `card_bank` channels. Store creator `holdSecret` map in `sessionStorage` keyed by `orderId` so `cancelActiveHold` works with zero user friction.

- [ ] **Step 4: Run `npm test` to verify all unit & 300-seat Ticket War backtests pass**

Run: `npm test`
Expected: PASS (all suites passing, `0` failures)

---

### Task 4: Streamlined 2-Step Buyer UI (`RegistrationFlow.vue`) & Admin Proof Verification UI (`AdminPanelView.vue`)

**Files:**
- Create: `src/utils/imageProofCompressor.ts`
- Modify: `src/components/RegistrationFlow.vue`
- Modify: `src/components/AdminPanelView.vue`
- Modify: `src/components/LandingView.vue` (if referencing old `MAX_TICKETS_PER_ORDER` / SNAP BI VA copy)

**Interfaces:**
- Consumes: `useFunrunStore()` exports from Task 3; `downloadAllETicketsPng`, `downloadIndividualETicketPng` from `src/utils/eticketDownload.ts`.
- Produces:
  - `compressProofImageToBase64(file: File): Promise<{ base64: string, previewUrl: string, mimeType: string, sizeBytes: number }>` in `src/utils/imageProofCompressor.ts` (passes small WebP/PNG/JPEG `<= 900 KB` directly; downscales larger mobile camera photos via `<canvas>` to max `1600px` JPEG `0.82` quality).
  - **2-Step `RegistrationFlow.vue`**:
    - Stepper shows only **2 steps**: `1. Pilih Tiket & Data Peserta` and `2. Pembayaran & E-Ticket`.
    - Step 1 caps total tickets at **4** (`Fun Run 5K` + `Kids Dash 1K`), displays live remaining & currently-held slot badges, and has primary CTA **`Lanjut ke Pembayaran`** which immediately locks quota on the server and enters Step 2! On `409` Ticket War contention, displays a clear non-destructive alert while keeping all typed participant data intact.
    - Step 2 (`PENDING_PROOF`): Live 10-minute countdown, instant tab toggle between **QRIS Statis** (shows QRIS image + *Download Gambar QRIS* button) and **Transfer Bank Mandiri** (shows Mandiri account number, holder name, 1-tap *Salin No. Rekening*, and 1-tap *Salin Nominal*), plus 1-tap photo upload input (with instant thumbnail preview & optional *Nama Pengirim*) + **`Kirim Bukti Pembayaran`** + **`Ubah Pesanan / Lepas Kunci Slot`**.
    - Step 2 (`WAITING_VERIFICATION`): Calm locked-slot card (*timer 10 menit telah dihentikan, kuota aman terkunci*), auto-polling every 10s so Admin approval transitions live to the Boarding-Pass E-Ticket view.
    - Step 2 (`PAID` / `REJECTED` / `EXPIRED`): Boarding-Pass E-Tickets (PNG/PDF download, email preview/resend, no `LUNAS` badge) or clear rejection/expiry message with re-book button.
  - **`AdminPanelView.vue`**:
    - Storage status pill (`Supabase Terhubung` vs `Mode Memori Lokal — Isi SUPABASE_URL untuk Live`).
    - Order status filter tabs with live count badge on **`Menunggu Verifikasi (X)`**.
    - **`Lihat Bukti`** modal displaying `/api/admin-orders?proofOrderId=<orderId>`, payment method, sender name, and exact nominal.
    - 1-click **`Setujui & Kirim E-Ticket`** and **`Tolak & Lepas Kuota`** actions.

- [ ] **Step 1: Create `src/utils/imageProofCompressor.ts` and update `RegistrationFlow.vue`, `AdminPanelView.vue`, and `LandingView.vue`**

Implement the 2-step frictionless buyer flow and Admin proof-review modal/actions adhering strictly to `noUncheckedIndexedAccess: true` and corporate `Inter` deep-emerald styling.

- [ ] **Step 2: Run full type-check, production build, and test suite**

Run: `npm test && npm run build`
Expected: `npm test` exits `0` (`0` failures) and `npm run build` (`vue-tsc --build` + `vite build`) exits `0` with zero TypeScript or bundler errors.
