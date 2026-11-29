export type RaceCategoryId = 'funrun' | 'kiddash'

export type AdultJerseySize = 'XS' | 'S' | 'M' | 'L' | 'XL' | 'XXL'
export type KidsJerseySize = 'Kids S' | 'Kids M' | 'Kids L' | 'Kids XL'
export type JerseySize = AdultJerseySize | KidsJerseySize

export type BloodType = 'A' | 'B' | 'AB' | 'O' | 'Tidak Tahu'

export type Gender = 'Laki-laki' | 'Perempuan'

export interface RaceCategory {
  id: RaceCategoryId
  name: string
  audienceLabel: string
  ageRequirement: string
  distanceLabel: string
  subtitle: string
  flagOffTime: string
  cutOffTime: string
  quota: number
  registeredCount: number
  bibPrefix: string
  bibStartNumber: number
  accentColor: string
  secondaryColor: string
  imageUrl: string
  perks: string[]
}

export interface PricingTier {
  id: string
  name: string
  tag: string
  description: string
  /** Local datetime string: YYYY-MM-DDTHH:mm */
  startAt: string
  /** Local datetime string: YYYY-MM-DDTHH:mm */
  endAt: string
  enabled: boolean
  highlightColor: string
  prices: Record<RaceCategoryId, number>
}

export interface ParticipantBio {
  id: string
  fullName: string
  bibName: string
  email: string
  phone: string
  gender: Gender
  birthDate: string
  bloodType: BloodType
  jerseySize: JerseySize
  emergencyName: string
  emergencyPhone: string
  assignedBibNumber?: string
}

export type BankChannelId =
  | 'partner_bank_va'
  | 'bca_va'
  | 'mandiri_va'
  | 'bni_va'
  | 'bri_va'
  | 'qris_bank'
  | 'card_bank'

export type BankChannelType = 'VIRTUAL_ACCOUNT' | 'QRIS' | 'CARD'

export interface BankChannel {
  id: BankChannelId
  name: string
  bankCode: string
  type: BankChannelType
  description: string
  adminFee: number
  vaPrefix?: string
  enabled: boolean
  instructions: string[]
}

export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED'

export interface PaymentGatewayConfig {
  providerName: string
  partnerBankName: string
  mode: 'sandbox' | 'production'
  apiBaseUrl: string
  merchantId: string
  clientKey: string
  /** Mandiri Bill Payment Company / Biller Code (e.g. 89508) */
  billerCode?: string
  /** SNAP BI CHANNEL-ID header (e.g. 95221 for Mandiri Kopra / Open API) */
  snapChannelId?: string
  webhookUrl: string
  expiryMinutes: number
  channels: BankChannel[]
}

export interface PaymentSession {
  transactionId: string
  pgReference: string
  idempotencyKey: string
  /** SNAP BI X-EXTERNAL-ID header reference */
  externalId?: string
  channelId: BankChannelId
  channelName: string
  channelType: BankChannelType
  bankCode: string
  status: PaymentStatus
  amount: number
  adminFee: number
  totalAmount: number
  /** Mandiri Bill Payment Biller / Company Code */
  billerCode?: string
  /** Mandiri SNAP Customer Number */
  customerNo?: string
  vaNumber?: string
  qrisPayload?: string
  cardMasked?: string
  paymentUrl?: string
  createdAt: string
  expiresAt: string
  paidAt?: string
  gatewayMode: 'sandbox' | 'production'
  statusNote?: string
}

export interface MandiriSnapAmount {
  value: string
  currency: 'IDR'
}

export interface MandiriSnapVaPayload {
  partnerServiceId: string
  customerNo: string
  virtualAccountNo: string
  virtualAccountName: string
  virtualAccountEmail: string
  virtualAccountPhone: string
  trxId: string
  totalAmount: MandiriSnapAmount
  expiredDate: string
  additionalInfo: {
    channel: string
    eventTitle: string
    idempotencyKey: string
  }
}

export interface RegistrationOrder {
  orderId: string
  idempotencyKey: string
  buyerFingerprint: string
  createdAt: string
  pricingTimestampUsed: string
  categoryId: RaceCategoryId
  categoryName: string
  tierId: string
  tierName: string
  unitPrice: number
  quantity: number
  subtotal: number
  adminFee: number
  totalAmount: number
  waiverAccepted: boolean
  participants: ParticipantBio[]
  payment: PaymentSession
}

export interface CreatePaymentRequest {
  orderId: string
  idempotencyKey: string
  amount: number
  channel: BankChannel
  customerName: string
  customerEmail: string
  customerPhone: string
  description: string
  cardLast4?: string
}

export interface GuardEventLog {
  id: string
  timestamp: string
  reason:
    | 'IN_FLIGHT_CLICK'
    | 'IDEMPOTENCY_HIT'
    | 'ACTIVE_PENDING_ORDER'
    | 'ALREADY_PAID_LOCK'
    | 'WEBHOOK_SECURITY_REJECT'
    | 'RATE_LIMIT_LOCK'
  orderId?: string
  idempotencyKey?: string
  message: string
}

export interface CreateOrderResult {
  order: RegistrationOrder
  blockedDuplicate: boolean
  guardMessage?: string
}

export type PortalMode = 'buyer' | 'admin'
export type BuyerView = 'home' | 'register'

export type SalesMode = 'coming_soon' | 'auto' | 'open' | 'closed'
export type EffectiveSalesStatus = 'COMING_SOON' | 'OPEN' | 'CLOSED'

export interface WaitlistEntry {
  id: string
  name: string
  email: string
  phone: string
  categoryId: RaceCategoryId
  createdAt: string
  notifiedAt?: string
}

export interface WaitlistBroadcast {
  sentAt: string
  recipientCount: number
  message: string
}

export interface RouteCheckpoint {
  order: string
  label: string
  distance: string
  detail: string
}

export interface RouteInfo {
  categoryId: RaceCategoryId
  title: string
  distanceLabel: string
  flagOffTime: string
  durationEstimate: string
  hydrationCount: string
  elevationLabel: string
  summary: string
  checkpoints: RouteCheckpoint[]
}


