export type RaceCategoryId = 'funrun' | 'kiddash'

export type AdultJerseySize = 'S' | 'M' | 'L' | 'XL' | '2XL' | '3XL'
export type KidsJerseySize = 'Kids S' | 'Kids M' | 'Kids L' | 'Kids XL' | 'Kids 2XL'
export type JerseySize = AdultJerseySize | KidsJerseySize

export type BloodType = 'A' | 'B' | 'AB' | 'O' | 'Tidak Tahu'

export type Gender = 'Laki-laki' | 'Perempuan'

export type ScheduleControlMode = 'auto' | 'manual_open' | 'manual_closed'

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
  /** Paid + Waiting Verification confirmed seats from server */
  registeredCount: number
  /** Active unexpired 10-minute PENDING_PROOF seats held by buyers */
  reservedCount?: number
  /** Live server-authoritative remaining seats */
  availableCount?: number
  /** Per-category open/close control: auto (period/tier schedule), manual_open, manual_closed */
  salesMode?: ScheduleControlMode
  /** Optional local datetime YYYY-MM-DDTHH:mm for automatic category opening */
  openAt?: string
  /** Optional local datetime YYYY-MM-DDTHH:mm for automatic category closing */
  closeAt?: string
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
  /** 3-way control: auto (by startAt..endAt), manual_open (force active now), manual_closed (closed) */
  mode?: ScheduleControlMode
  /** Dedicated Umum 5K (funrun) quota cap for this wave (0 = use category overall quota) */
  waveQuota?: number
  /** Server-reported confirmed + waiting_verification seats consumed in this wave */
  waveConfirmedCount?: number
  /** Server-reported active unexpired holds in this wave */
  waveReservedCount?: number
  /** Server-reported live available seats remaining in this wave */
  waveAvailableCount?: number
  highlightColor: string
  prices: Record<RaceCategoryId, number>
}

export interface GiveawayPublicInfo {
  codeLabel: string
  promoPeriodLabel: string
  announcementLabel: string
  totalSlots: number
  usedSlots: number
  remainingSlots: number
  activeFrom: string
  activeUntil: string
}

export interface VoucherPublicInfo {
  label: string
  price: number
  totalSlots: number
  usedSlots: number
  remainingSlots: number
}

export interface NatalPromoPublicInfo {
  id: string
  label: string
  price: number
  funrunPrice: number
  kiddashPrice: number
  startAt: string
  endAt: string
  funrunTotalSlots: number
  funrunConfirmedSlots: number
  funrunReservedSlots: number
  funrunUsedSlots: number
  funrunRemainingSlots: number
  kiddashTotalSlots: number
  kiddashConfirmedSlots: number
  kiddashReservedSlots: number
  kiddashUsedSlots: number
  kiddashRemainingSlots: number
}

export interface BuyerContact {
  fullName: string
  email: string
  phone: string
}

export interface ParticipantBio {
  id: string
  /** Individual ticket category (allows 1 buyer to mix Fun Run 5K & Kids Dash 1K in 1 booking) */
  categoryId?: RaceCategoryId
  categoryName?: string
  unitPrice?: number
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
  /** Issued electronic ticket number upon Admin approval (e.g. ETK-202701-01) */
  ticketNumber?: string
  /** Verification QR payload for Race Pack pickup */
  ticketQrPayload?: string
}

export type ManualPaymentMethod = 'qris_statis' | 'mandiri_transfer' | 'giveaway_code'

export type PaymentStatus =
  | 'PENDING_PROOF'
  | 'WAITING_VERIFICATION'
  | 'PAID'
  | 'REJECTED'
  | 'EXPIRED'
  | 'CANCELLED'

export interface PaymentInfoConfig {
  mandiriAccountNumber: string
  mandiriAccountHolder: string
  qrisImageUrl: string
  qrisSha256?: string
  qrisMerchantName?: string
  holdMinutes: number
}

export interface PaymentSession {
  orderId: string
  pgReference: string
  channelId: ManualPaymentMethod
  channelName: string
  bankCode: 'QRIS' | 'MANDIRI'
  type: 'STATIC_QRIS' | 'BANK_TRANSFER'
  status: PaymentStatus
  amount: number
  paymentUniqueId?: string
  adminFee: number
  createdAt: string
  expiresAt: string
  paidAt?: string
  proofUploadedAt?: string
  proofSenderName?: string
  proofNote?: string
  hasProofImage?: boolean
  proofStoragePath?: string
  proofMimeType?: string
  proofHash?: string
  rejectionReason?: string
  promoCode?: string
  gatewayMode: 'manual'
  statusNote?: string
}

export type ETicketEmailStatus =
  | 'PENDING_PAYMENT'
  | 'SENDING'
  | 'SENT'
  | 'NEEDS_SMTP_CONFIG'
  | 'QUEUED_RETRY'
  | 'FAILED'

export interface ETicketRecord {
  bookingCode: string
  status: ETicketEmailStatus
  recipientEmail: string
  ccEmails: string[]
  subject: string
  messageId?: string
  downloadUrl?: string
  sentAt?: string
  attempts: number
  deliveryMode: 'sandbox_outbox' | 'smtp_relay' | 'webhook_api'
  lastNote: string
  emailHtml?: string
}

export interface EmailServiceConfig {
  enabled: boolean
  mode: 'sandbox' | 'production'
  apiEndpoint: string
  senderName: string
  senderEmail: string
}

export interface RegistrationOrder {
  orderId: string
  /** 6-char Booking Reference / PNR (e.g. JTR-8K4M2P) */
  bookingCode: string
  idempotencyKey?: string
  buyerFingerprint?: string
  /** Primary Booker / Ticket Buyer who pays and receives the E-Ticket email */
  buyer: BuyerContact
  createdAt: string
  pricingTimestampUsed?: string
  categoryId: RaceCategoryId
  categoryName: string
  tierId: string
  tierName: string
  unitPrice: number
  quantity: number
  subtotal: number
  paymentUniqueId?: string
  adminFee: number
  totalAmount: number
  isGiveaway?: boolean
  promoCode?: string
  waiverAccepted: boolean
  participants: ParticipantBio[]
  payment: PaymentSession
  /** Electronic Ticket & automated email dispatch state */
  eticket?: ETicketRecord
}

export interface CreateOrderResult {
  order: RegistrationOrder
  resumed?: boolean
  holdSecret?: string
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
