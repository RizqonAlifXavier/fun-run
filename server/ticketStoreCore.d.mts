export const MAX_TICKETS_PER_ORDER: 4
export const MAX_PROOF_BYTES: number
export const DEFAULT_SERVER_TIERS: Array<Record<string, unknown>>
export const DEFAULT_SERVER_CATEGORIES: Array<{
  id: 'funrun' | 'kiddash'
  name: string
  quota: number
  salesMode: 'auto' | 'manual_open' | 'manual_closed'
  openAt: string
  closeAt: string
  bibPrefix: string
  nextBibSeq: number
}>

export function detectImageMagicMime(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null
export function sanitizeOrderForPublic(
  order: Record<string, unknown> | null,
  opts?: { maskPii?: boolean; redactPendingOrderId?: boolean },
): Record<string, unknown> | null
export function resolveServerPricing(
  tiers: unknown[],
  salesMode: string,
  nowMs?: number,
): {
  phase: 'COMING_SOON' | 'OPEN' | 'CLOSED'
  pricingPhase: 'COMING_SOON' | 'OPEN' | 'ENDED'
  activeTier: Record<string, unknown>
}
export function resolveServerCategoryStatus(
  cat: { salesMode?: string; openAt?: string; closeAt?: string } | undefined,
  globalSalesMode: string,
  pricingPhase: 'COMING_SOON' | 'OPEN' | 'ENDED',
  nowMs?: number,
): 'COMING_SOON' | 'OPEN' | 'CLOSED'

export interface TicketCategoryPublicSummary {
  id: 'funrun' | 'kiddash'
  name: string
  quota: number
  salesMode?: 'auto' | 'manual_open' | 'manual_closed'
  openAt?: string
  closeAt?: string
  confirmedCount: number
  reservedCount: number
  availableCount: number
}

export interface PaymentInfoPublic {
  mandiriAccountNumber: string
  mandiriAccountHolder: string
  qrisImageUrl: string
  holdMinutes: number
}

export interface CheckoutParticipantInput {
  id?: string
  categoryId?: 'funrun' | 'kiddash'
  fullName: string
  bibName?: string
  email?: string
  phone?: string
  gender?: 'Laki-laki' | 'Perempuan'
  birthDate?: string
  bloodType?: string
  jerseySize?: string
  emergencyName?: string
  emergencyPhone?: string
}

export interface CheckoutInput {
  idempotencyKey?: string
  preferredMethod?: 'qris_statis' | 'mandiri_transfer'
  buyer?: {
    fullName: string
    email: string
    phone: string
  }
  participants: CheckoutParticipantInput[]
}

export type ReserveOrderResult =
  | {
      ok: true
      resumed?: boolean
      order: Record<string, any>
      holdSecret?: string
    }
  | {
      ok: false
      code:
        | 'SOLD_OUT'
        | 'HELD_BY_OTHERS'
        | 'BUYER_HAS_UNVERIFIED_ORDER'
        | 'DUPLICATE_BIODATA'
        | 'VALIDATION_ERROR'
        | 'SALES_CLOSED'
      status: number
      error: string
      existingOrder?: Record<string, any>
      earliestExpiryAt?: string
    }

export interface TicketStoreInstance {
  getPublicState(nowMs?: number, opts?: { bypassCache?: boolean }): Promise<{
    storageMode: 'supabase' | 'memory'
    salesMode: string
    tiers: any[]
    categories: TicketCategoryPublicSummary[]
    giveaway: {
      codeLabel: string
      promoPeriodLabel: string
      announcementLabel: string
      totalSlots: number
      usedSlots: number
      remainingSlots: number
      activeFrom: string
      activeUntil: string
    }
    paymentInfo: PaymentInfoPublic
  }>
  lookupPublicOrders(query: string, nowMs?: number): Promise<Array<Record<string, any>>>
  reserveOrder(input: CheckoutInput, nowMs?: number): Promise<ReserveOrderResult>
  submitPaymentProof(
    input: {
      orderId: string
      bookingCode: string
      paymentMethod: 'qris_statis' | 'mandiri_transfer'
      senderName?: string
      note?: string
      imageBuffer: Buffer
    },
    nowMs?: number,
  ): Promise<{ ok: true; order: Record<string, any> } | { ok: false; status: number; code?: string; error: string }>
  claimGiveawayCode(
    input: {
      orderId: string
      bookingCode: string
      promoCode: string
      senderName?: string
    },
    nowMs?: number,
  ): Promise<{ ok: true; order: Record<string, any> } | { ok: false; status: number; code?: string; error: string }>
  cancelOrderHold(
    input: { orderId: string; bookingCode: string; holdSecret: string },
    nowMs?: number,
  ): Promise<{ ok: true } | { ok: false; status: number; error: string }>
  addWaitlist(
    entry: { name: string; email: string; phone: string; categoryId: 'funrun' | 'kiddash' },
    nowMs?: number,
  ): Promise<{ ok: true; entry: Record<string, any> } | { ok: false; status: number; error: string }>
  getAdminSnapshot(nowMs?: number): Promise<{
    storageMode: 'supabase' | 'memory'
    salesMode: string
    tiers: any[]
    categories: TicketCategoryPublicSummary[]
    giveaway: {
      codeLabel: string
      promoPeriodLabel: string
      announcementLabel: string
      totalSlots: number
      usedSlots: number
      remainingSlots: number
      activeFrom: string
      activeUntil: string
    }
    orders: Array<Record<string, any>>
    waitlist: Array<Record<string, any>>
    paymentInfo: PaymentInfoPublic
  }>
  getProofImage(
    orderId: string,
  ): Promise<{ ok: true; mimeType: string; data: Buffer } | { ok: false; status: number; error: string }>
  adminReviewOrder(
    input: {
      orderId: string
      decision: 'APPROVE' | 'REJECT'
      reason?: string
      originHeaders?: Record<string, string>
    },
    nowMs?: number,
  ): Promise<{ ok: true; order: Record<string, any> } | { ok: false; status: number; error: string }>
  resendApprovedETicket(
    orderId: string,
    targetEmail?: string,
    originHeaders?: Record<string, string>,
  ): Promise<{ ok: true; order: Record<string, any>; message: string } | { ok: false; status: number; error: string }>
  resendPublicPaidETicket(
    orderId: string,
    bookingCode: string,
    originHeaders?: Record<string, string>,
  ): Promise<{ ok: true; order: Record<string, any>; message: string } | { ok: false; status: number; error: string }>
  adminUpdateConfig(input: {
    action:
      | 'update_quota'
      | 'update_category_schedule'
      | 'save_tiers'
      | 'set_sales_mode'
      | 'reset_demo'
    categoryId?: 'funrun' | 'kiddash'
    quota?: number
    tiers?: any[]
    salesMode?: string
    openAt?: string
    closeAt?: string
  }): Promise<{ ok: boolean; status?: number; error?: string }>
}

export function createTicketStore(env?: Record<string, string | undefined>): TicketStoreInstance
export function getSharedTicketStore(env?: Record<string, string | undefined>): TicketStoreInstance
