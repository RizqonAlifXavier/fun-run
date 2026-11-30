import type {
  AdultJerseySize,
  KidsJerseySize,
  PaymentGatewayConfig,
  PricingTier,
  RaceCategory,
  RegistrationOrder,
  RouteInfo,
} from '@/types/funrun'

export const DEFAULT_EVENT_INFO = {
  brandName: 'JTOWN SUPERHERO RUN 2027',
  eventTitle: 'JTOWN Superhero Fun Run 5K & Kids Dash 1K',
  tagline: 'Semangat Pahlawan di Lintasan, Lari Nyaman Tanpa Kostum Khusus!',
  eventDateLabel: 'Minggu, 24 Januari 2027',
  eventTimeLabel: '05.30 – 10.30 WIB',
  venue: 'JTOWN Food & Entertainment Center',
  racePackLocation: 'JTOWN Food & Entertainment Center — 22–23 Januari 2027 (10.00–20.00 WIB)',
  organizer: 'JTOWN Superhero Run',
  supportEmail: 'info@jtown.id',
  supportWhatsapp: '+62 811-2027-8800',
}

export const EVENT_GALLERY = [
  {
    id: 'run-start',
    title: 'Parade Semangat Fun Run 5K',
    caption: 'Dekorasi dan atmosfer tematik superhero yang penuh energi di sepanjang lintasan JTOWN.',
    imageUrl: '/images/superhero-hero.jpg',
    tag: 'Fun Run 5K',
  },
  {
    id: 'run-spirit',
    title: 'Lari Nyaman Tanpa Kostum Khusus',
    caption: 'Peserta berlari mengenakan jersey olahraga resmi sambil melintasi gerbang finis tematik superhero.',
    imageUrl: '/images/superhero-finish.jpg',
    tag: 'Finish Arch',
  },
  {
    id: 'run-kidsdash',
    title: 'Kids Dash 1K Bersama Karakter Hero',
    caption: 'Anak-anak berlari aman di rute 1K mengenakan kaus olahraga biasa sambil disemangati maskot superhero.',
    imageUrl: '/images/superhero-kiddash.jpg',
    tag: 'Kids Dash 1K',
  },
]

export const EVENT_ROUTES: RouteInfo[] = [
  {
    categoryId: 'funrun',
    title: 'Rute Fun Run 5K (Dewasa)',
    distanceLabel: '5K',
    flagOffTime: '06.00 WIB',
    durationEstimate: '30 – 75 Menit',
    hydrationCount: '2 Pos Hidrasi',
    elevationLabel: 'Datar & Ramah Pemula',
    summary:
      'Start dari Gerbang Utama JTOWN Food & Entertainment Center, melintasi Jalan Boulevard Timur, Bundaran Taman Kota, dan kembali finis di Plaza Utama JTOWN.',
    checkpoints: [
      {
        order: 'START',
        label: 'Gerbang Utama JTOWN',
        distance: '0.0 KM',
        detail: 'Pelepasan gelombang peserta Fun Run 5K pukul 06.00 WIB.',
      },
      {
        order: 'KM 1.8',
        label: 'Boulevard Timur & Water Station 1',
        distance: '1.8 KM',
        detail: 'Titik hidrasi air mineral, isotonik, dan pos marshal lalu lintas.',
      },
      {
        order: 'KM 3.2',
        label: 'Putaran Taman Hijau & Water Station 2',
        distance: '3.2 KM',
        detail: 'Titik putar balik utama dilengkapi tim medis siaga & pos hidrasi kedua.',
      },
      {
        order: 'FINISH',
        label: 'Plaza Utama JTOWN',
        distance: '5.0 KM',
        detail: 'Garis finis, pembagian medali finisher, refreshment, dan zona hiburan.',
      },
    ],
  },
  {
    categoryId: 'kiddash',
    title: 'Rute Kids Dash 1K (Anak-anak)',
    distanceLabel: '1K',
    flagOffTime: '07.00 WIB',
    durationEstimate: '10 – 25 Menit',
    hydrationCount: '1 Pos Hidrasi + Marshal',
    elevationLabel: 'Loop Aman Bebas Kendaraan',
    summary:
      'Rute melingkar 1K di dalam kawasan JTOWN Food & Entertainment Center yang bebas kendaraan, lengkap dengan petugas pendamping di setiap tikungan.',
    checkpoints: [
      {
        order: 'START',
        label: 'Gerbang Utama JTOWN',
        distance: '0.0 KM',
        detail: 'Start ramah anak pukul 07.00 WIB (orang tua dapat mendampingi di area tepi).',
      },
      {
        order: '300 M',
        label: 'Promenade Selatan JTOWN',
        distance: '0.3 KM',
        detail: 'Lintasan lebar dan teduh dijaga marshal anak dan tim P3K.',
      },
      {
        order: '700 M',
        label: 'Pos Hidrasi & Cheer Zone',
        distance: '0.7 KM',
        detail: 'Pos minuman sehat anak serta zona sorak penyemangat keluarga.',
      },
      {
        order: 'FINISH',
        label: 'Plaza Utama JTOWN',
        distance: '1.0 KM',
        detail: 'Penyerahan medali finisher Kids Dash 1K dan snack sehat di area finis.',
      },
    ],
  },
]

export const ADULT_JERSEY_CHART: Array<{
  size: AdultJerseySize
  chestCm: string
  lengthCm: string
}> = [
  { size: 'XS', chestCm: '46 cm', lengthCm: '64 cm' },
  { size: 'S', chestCm: '48 cm', lengthCm: '66 cm' },
  { size: 'M', chestCm: '50 cm', lengthCm: '68 cm' },
  { size: 'L', chestCm: '53 cm', lengthCm: '71 cm' },
  { size: 'XL', chestCm: '56 cm', lengthCm: '74 cm' },
  { size: 'XXL', chestCm: '59 cm', lengthCm: '76 cm' },
]

export const KIDS_JERSEY_CHART: Array<{
  size: KidsJerseySize
  chestCm: string
  lengthCm: string
}> = [
  { size: 'Kids S', chestCm: '34 cm (4–6 thn)', lengthCm: '46 cm' },
  { size: 'Kids M', chestCm: '37 cm (6–8 thn)', lengthCm: '50 cm' },
  { size: 'Kids L', chestCm: '40 cm (8–10 thn)', lengthCm: '54 cm' },
  { size: 'Kids XL', chestCm: '43 cm (10–12 thn)', lengthCm: '58 cm' },
]

export const FAQ_ITEMS = [
  {
    q: 'Kapan dan di mana acara ini berlangsung?',
    a: 'Acara berlangsung pada Minggu, 24 Januari 2027 bertempat di JTOWN Food & Entertainment Center.',
  },
  {
    q: 'Apakah peserta harus memakai kostum superhero saat berlari?',
    a: 'Tidak perlu. Tema visual acara dan area lintasan bernuansa superhero, namun peserta berlari nyaman menggunakan jersey olahraga biasa tanpa kostum.',
  },
  {
    q: 'Kapan penjualan tiket resmi dibuka?',
    a: 'Saat ini seluruh penjualan tiket masih Coming Soon. Anda dapat mendaftarkan email dan nomor WhatsApp di menu Pengingat agar mendapat kabar pertama saat pendaftaran dibuka.',
  },
  {
    q: 'Bagaimana pengambilan Nomor Dada (BIB) dan Jersey peserta?',
    a: 'Nomor Dada (BIB) fisik dan Jersey resmi diambil langsung saat jadwal pengambilan Race Pack di JTOWN Food & Entertainment Center pada 22–23 Januari 2027.',
  },
]

export const DEFAULT_CATEGORIES: RaceCategory[] = [
  {
    id: 'funrun',
    name: 'Fun Run (Dewasa)',
    audienceLabel: 'Dewasa · 13+ Tahun',
    ageRequirement: 'Usia minimal 13 tahun',
    distanceLabel: '5K',
    subtitle: 'Lari santai 5K di lintasan sekitar JTOWN dengan jersey lari resmi.',
    flagOffTime: '06.00 WIB',
    cutOffTime: '120 Menit',
    quota: 1800,
    registeredCount: 0,
    bibPrefix: 'FR',
    bibStartNumber: 1001,
    accentColor: '#0D6E42',
    secondaryColor: '#04291D',
    imageUrl: '/images/superhero-finish.jpg',
    perks: [
      'Jersey Lari Dry-Fit Resmi (XS–XXL)',
      'Nomor Dada (BIB) Fisik Race Pack',
      'Medali Finisher Edisi Superhero',
      'Pos Hidrasi & Asuransi Acara',
    ],
  },
  {
    id: 'kiddash',
    name: 'Kids Dash (Anak-anak)',
    audienceLabel: 'Anak-anak · 5–12 Tahun',
    ageRequirement: 'Usia 5–12 tahun (didampingi wali)',
    distanceLabel: '1K',
    subtitle: 'Lari ceria 1K di lintasan aman bebas kendaraan khusus untuk anak usia 5–12 tahun.',
    flagOffTime: '07.00 WIB',
    cutOffTime: '60 Menit',
    quota: 800,
    registeredCount: 0,
    bibPrefix: 'KD',
    bibStartNumber: 2001,
    accentColor: '#0F766E',
    secondaryColor: '#DCFCE7',
    imageUrl: '/images/superhero-kiddash.jpg',
    perks: [
      'Jersey Lari Anak Resmi (Kids S–XL)',
      'Nomor Dada (BIB) Fisik + Gelang Anak',
      'Medali Finisher Kids Dash 1K',
      'Snack Sehat & Pendampingan Marshal',
    ],
  },
]

/**
 * Creates 4 upcoming time-window pricing tiers ahead of the Jan 24, 2027 event date.
 */
export function createDefaultTiers(): PricingTier[] {
  return [
    {
      id: 'early-bird',
      name: 'Early Bird',
      tag: 'EARLY BIRD',
      description: 'Gelombang pembukaan pertama (Coming Soon)',
      startAt: '2026-12-10T09:00',
      endAt: '2026-12-17T23:59',
      enabled: true,
      highlightColor: '#0D6E42',
      prices: {
        funrun: 155000,
        kiddash: 105000,
      },
    },
    {
      id: 'presale-1',
      name: 'Presale 1',
      tag: 'PRESALE 1',
      description: 'Gelombang penjualan kedua (Coming Soon)',
      startAt: '2026-12-18T00:00',
      endAt: '2026-12-31T23:59',
      enabled: true,
      highlightColor: '#0F766E',
      prices: {
        funrun: 185000,
        kiddash: 125000,
      },
    },
    {
      id: 'presale-2',
      name: 'Presale 2',
      tag: 'PRESALE 2',
      description: 'Gelombang awal Januari 2027 (Coming Soon)',
      startAt: '2027-01-01T00:00',
      endAt: '2027-01-12T23:59',
      enabled: true,
      highlightColor: '#095633',
      prices: {
        funrun: 205000,
        kiddash: 145000,
      },
    },
    {
      id: 'reguler',
      name: 'Harga Reguler',
      tag: 'REGULER',
      description: 'Tarif normal hingga penutupan pendaftaran',
      startAt: '2027-01-13T00:00',
      endAt: '2027-01-21T23:59',
      enabled: true,
      highlightColor: '#04291D',
      prices: {
        funrun: 225000,
        kiddash: 165000,
      },
    },
  ]
}

const envMeta = (typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {}) as Record<
  string,
  string | undefined
>

export const DEFAULT_PG_CONFIG: PaymentGatewayConfig = {
  providerName: 'Bank Mandiri SNAP BI Open API (Kopra & Livin’ Multipayment)',
  partnerBankName: 'Bank Mandiri',
  mode: envMeta.VITE_PG_MODE === 'production' ? 'production' : 'sandbox',
  apiBaseUrl: envMeta.VITE_PG_API_BASE_URL || 'https://sandbox.bankmandiri.co.id/openapi',
  merchantId: envMeta.VITE_PG_MERCHANT_ID || 'BMRI-JTOWNRUN-2027',
  clientKey: envMeta.VITE_PG_CLIENT_KEY || 'BMRI-SNAP-CLIENT-2027',
  billerCode: envMeta.VITE_PG_BILLER_CODE || '89508',
  snapChannelId: envMeta.VITE_PG_SNAP_CHANNEL_ID || '95221',
  webhookUrl: envMeta.VITE_PG_WEBHOOK_URL || 'https://api.jtownfunrun.id/webhooks/mandiri-snap',
  expiryMinutes: 15,
  channels: [
    {
      id: 'mandiri_va',
      name: 'Mandiri Virtual Account (Livin’ by Mandiri / Multipayment)',
      bankCode: 'MANDIRI',
      type: 'VIRTUAL_ACCOUNT',
      description: 'Official Partner Bank Mandiri — Bebas biaya admin & konfirmasi otomatis',
      adminFee: 0,
      vaPrefix: '89508',
      enabled: true,
      instructions: [
        'Buka aplikasi Livin’ by Mandiri lalu pilih menu "Bayar" > "Multipayment".',
        'Pilih penyedia jasa "JTOWN Superhero Run (89508)" dan masukkan Nomor Virtual Account.',
        'Periksa rincian nominal tagihan, lalu konfirmasi dengan PIN Livin’ Anda.',
      ],
    },
    {
      id: 'qris_bank',
      name: 'QRIS Bank Mandiri (Livin’ & Semua E-Wallet / Mobile Banking)',
      bankCode: 'MANDIRI_QRIS',
      type: 'QRIS',
      description: 'Scan QRIS berstandar Bank Indonesia via Livin’ atau aplikasi pembayaran lain',
      adminFee: 1500,
      enabled: true,
      instructions: [
        'Buka fitur QRIS pada Livin’ by Mandiri atau aplikasi pembayaran Anda.',
        'Scan kode QRIS di layar dan pastikan nama merchant "JTOWN SUPERHERO RUN 2027".',
      ],
    },
    {
      id: 'card_bank',
      name: 'Mandiri Debit / Kartu Kredit Online (3DS 2.0)',
      bankCode: 'MANDIRI_CARD',
      type: 'CARD',
      description: 'Pembayaran kartu berlogo Visa / Mastercard / GPN dengan proteksi 3D Secure',
      adminFee: 4500,
      enabled: true,
      instructions: [
        'Pastikan kartu debit/kredit Anda aktif untuk transaksi e-commerce (3D Secure OTP).',
      ],
    },
    {
      id: 'bca_va',
      name: 'BCA Virtual Account',
      bankCode: 'BCA',
      type: 'VIRTUAL_ACCOUNT',
      description: 'Pembayaran antarbank melalui myBCA atau BCA Mobile',
      adminFee: 4000,
      vaPrefix: '39012',
      enabled: true,
      instructions: ['Pilih m-Transfer > BCA Virtual Account dan masukkan nomor VA.'],
    },
    {
      id: 'bni_va',
      name: 'BNI Virtual Account',
      bankCode: 'BNI',
      type: 'VIRTUAL_ACCOUNT',
      description: 'Pembayaran melalui wondr by BNI / BNI Mobile',
      adminFee: 4000,
      vaPrefix: '82770',
      enabled: true,
      instructions: ['Pilih Transfer > Virtual Account Billing pada BNI Mobile.'],
    },
    {
      id: 'bri_va',
      name: 'BRI Virtual Account (BRIVA)',
      bankCode: 'BRI',
      type: 'VIRTUAL_ACCOUNT',
      description: 'Pembayaran melalui BRImo atau ATM BRI',
      adminFee: 4000,
      vaPrefix: '26215',
      enabled: true,
      instructions: ['Buka BRImo > Pembayaran > BRIVA lalu masukkan kode bayar.'],
    },
  ],
}

export function createSeedOrders(): RegistrationOrder[] {
  return []
}
