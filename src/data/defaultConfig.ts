import type {
  AdultJerseySize,
  KidsJerseySize,
  PaymentInfoConfig,
  PricingTier,
  RaceCategory,
  RegistrationOrder,
  RouteInfo,
} from '@/types/funrun'

export const DEFAULT_EVENT_INFO = {
  brandName: 'JTOWN SUPERHERO RUN 2027',
  eventTitle: 'JTOWN Superhero Umum 5K & Kids Dash 1K',
  tagline: 'Semangat Pahlawan di Lintasan, Lari Nyaman Tanpa Kostum Khusus!',
  eventDateLabel: 'Minggu, 24 Januari 2027',
  eventTimeLabel: '05.30 – 10.30 WIB',
  venue: 'JTOWN Food & Entertainment Center',
  racePackLocation: 'JTOWN Food & Entertainment Center — Sabtu, 23 Januari 2027 (10.00–20.00 WIB)',
  organizer: 'JTOWN Superhero Run',
  supportEmail: 'info@jtown.id',
  supportWhatsapp: '+62 811-2027-8800',
}

export const EVENT_GALLERY = [
  {
    id: 'run-start',
    title: 'Parade Semangat Umum 5K',
    caption: 'Dekorasi dan atmosfer tematik superhero yang penuh energi di sepanjang lintasan JTOWN.',
    imageUrl: '/images/superhero-hero.jpg',
    tag: 'Umum 5K',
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
    title: 'Rute Umum 5K',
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
        detail: 'Pelepasan gelombang peserta Umum 5K pukul 06.00 WIB.',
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
    a: 'Acara berlangsung pada Minggu, 24 Januari 2027 pukul 05.30–10.30 WIB bertempat di JTOWN Food & Entertainment Center. Flag Off kategori Umum 5K dimulai pukul 06.00 WIB dan Kids Dash 1K pukul 07.00 WIB.',
  },
  {
    q: 'Apakah peserta harus memakai kostum superhero saat berlari?',
    a: 'Tidak perlu. Tema visual acara dan area lintasan bernuansa superhero, namun peserta berlari nyaman menggunakan jersey olahraga biasa tanpa kostum.',
  },
  {
    q: 'Kapan penjualan tiket resmi dibuka?',
    a: 'Penjualan Umum 5K dibuka bertahap: Early Bird I (5 Des, pk.21.00–24.00 WIB, kuota terbatas 10 slot), Early Bird II (6–13 Des, 100 slot), Presales (14–26 Des, 100 slot), Normal (27 Des–5 Jan, 150 slot), dan Skenario Normal Gelombang 2 (7–10 Jan, 50 slot). Kids Dash 1K (Rp 175.000, kuota 150) buka terus 5 Des pk.21.00 WIB s/d 10 Jan 2027.',
  },
  {
    q: 'Bagaimana pengambilan Nomor Dada (BIB), Jersey, dan perlengkapan lainnya?',
    a: 'Nomor Dada (BIB) fisik, Jersey resmi, dan seluruh perlengkapan lomba lainnya (Race Pack) HANYA diambil pada Sabtu, 23 Januari 2027 pukul 10.00–20.00 WIB di JTOWN Food & Entertainment Center dengan menunjukkan E-Ticket dan kartu identitas resmi asli (jika diwakilkan dalam 1 Kode Booking, wajib membawa salinan identitas peserta terkait). Tidak melayani pengambilan di hari-H lomba.',
  },
  {
    q: 'Bagaimana metode pembayaran dan ketentuan pendaftaran peserta?',
    a: 'Pembayaran hanya melalui QRIS Statis Resmi JTOWN dengan nominal pas (tanpa biaya tambahan). Setiap pesanan dibuatkan No. ID Pembayaran Unik di backend saat masuk tahap bayar (batas waktu 10 menit, upload bukti maksimal 1 kali), serta setiap email dan nomor HP hanya berlaku satu kali untuk menghindari duplikasi data.',
  },
  {
    q: 'Apa syarat kesehatan peserta saat mengikuti lomba?',
    a: 'Peserta wajib berada dalam kondisi fisik yang sehat saat mengikuti acara guna menghindari hal-hal yang dapat merugikan diri sendiri. Apabila terjadi kambuh penyakit bawaan selama acara berlangsung, hal tersebut bukan merupakan tanggung jawab pihak penyelenggara.',
  },
]

export const GIVEAWAY_PROGRAM = {
  code: 'JTOWNRUN1',
  codes: ['JTOWNRUN1', 'JTOWNRUN2'] as readonly string[],
  promoPeriodLabel: '6–8 Des 2026',
  announcementLabel: '9 Des 2026',
  totalSlots: 2,
  activeFrom: '2026-12-09T00:00',
  activeUntil: '2027-01-10T23:59',
}

export const DEFAULT_CATEGORIES: RaceCategory[] = [
  {
    id: 'funrun',
    name: 'Umum 5K',
    audienceLabel: 'Umum · 13+ Tahun',
    ageRequirement: 'Usia minimal 13 tahun',
    distanceLabel: '5K',
    subtitle: 'Lari santai 5K kategori Umum di lintasan sekitar JTOWN dengan jersey lari resmi.',
    flagOffTime: '06.00 WIB',
    cutOffTime: '120 Menit',
    quota: 427,
    registeredCount: 0,
    salesMode: 'auto',
    openAt: '',
    closeAt: '',
    bibPrefix: 'FR',
    bibStartNumber: 1001,
    accentColor: '#0D6E42',
    secondaryColor: '#04291D',
    imageUrl: '/images/superhero-finish.jpg',
    perks: [
      'Jersey Dry-Fit (XS–XXL)',
      'Nomor Dada (BIB) Fisik',
      'Medali Finisher Superhero',
      'Pos Hidrasi & Asuransi',
    ],
  },
  {
    id: 'kiddash',
    name: 'Kids Dash 1K',
    audienceLabel: 'Anak-anak · 5–12 Tahun',
    ageRequirement: 'Usia 5–12 tahun (didampingi wali)',
    distanceLabel: '1K',
    subtitle: 'Lari ceria 1K di lintasan aman bebas kendaraan khusus untuk anak usia 5–12 tahun.',
    flagOffTime: '07.00 WIB',
    cutOffTime: '60 Menit',
    quota: 150,
    registeredCount: 0,
    salesMode: 'auto',
    openAt: '2026-12-05T21:00',
    closeAt: '2027-01-10T23:59',
    bibPrefix: 'KD',
    bibStartNumber: 2001,
    accentColor: '#0F766E',
    secondaryColor: '#DCFCE7',
    imageUrl: '/images/superhero-kiddash.jpg',
    perks: [
      'Jersey Anak (Kids S–XL)',
      'Nomor Dada (BIB) & Gelang',
      'Medali Finisher Kids Dash',
      'Snack Sehat & Marshal',
    ],
  },
]

/**
 * 5 official waves for Umum 5K + flat Kids Dash 1K (Rp 175.000/pack, quota 150):
 * Early Bird I (135k), Early Bird II (155k, 100), Presales (185k, 100),
 * Normal (225k, 150), and Normal Gelombang 2 (225k, 50).
 */
export function createDefaultTiers(): PricingTier[] {
  return [
    {
      id: 'war-ticket',
      name: 'Early Bird I',
      tag: 'EARLY BIRD I',
      description: 'Gelombang Early Bird I 1 hari (5 Des 2026, pk. 21.00–24.00 WIB) kuota terbatas untuk Umum 5K.',
      startAt: '2026-12-05T21:00',
      endAt: '2026-12-06T00:00',
      enabled: true,
      mode: 'auto',
      waveQuota: 25,
      highlightColor: '#0D6E42',
      prices: {
        funrun: 135000,
        kiddash: 175000,
      },
    },
    {
      id: 'early-bird',
      name: 'Early Bird II',
      tag: 'EARLY BIRD II',
      description: 'Gelombang Early Bird II (6–13 Des 2026) kuota 100 tiket Umum 5K.',
      startAt: '2026-12-06T00:00',
      endAt: '2026-12-13T23:59',
      enabled: true,
      mode: 'auto',
      waveQuota: 100,
      highlightColor: '#0F766E',
      prices: {
        funrun: 155000,
        kiddash: 175000,
      },
    },
    {
      id: 'presales',
      name: 'Presales',
      tag: 'PRESALES',
      description: 'Gelombang Presales (14–26 Des 2026) kuota 100 tiket Umum 5K.',
      startAt: '2026-12-14T00:00',
      endAt: '2026-12-26T23:59',
      enabled: true,
      mode: 'auto',
      waveQuota: 100,
      highlightColor: '#095633',
      prices: {
        funrun: 185000,
        kiddash: 175000,
      },
    },
    {
      id: 'normal',
      name: 'Normal',
      tag: 'NORMAL',
      description: 'Tarif Normal (27 Des 2026 – 5 Jan 2027) kuota 150 tiket Umum 5K.',
      startAt: '2026-12-27T00:00',
      endAt: '2027-01-05T23:59',
      enabled: true,
      mode: 'auto',
      waveQuota: 150,
      highlightColor: '#04291D',
      prices: {
        funrun: 225000,
        kiddash: 175000,
      },
    },
    {
      id: 'normal-2',
      name: 'Normal Gelombang 2',
      tag: 'NORMAL GEL. 2',
      description: 'Skenario Gelombang 2 tarif Normal (7–10 Jan 2027) tambahan kuota 50 tiket Umum 5K.',
      startAt: '2027-01-07T00:00',
      endAt: '2027-01-10T23:59',
      enabled: true,
      mode: 'auto',
      waveQuota: 50,
      highlightColor: '#04291D',
      prices: {
        funrun: 225000,
        kiddash: 175000,
      },
    },
  ]
}

export const OFFICIAL_QRIS_IMAGE_URL = '/images/qris-jtown.jpg'
export const OFFICIAL_QRIS_MERCHANT = 'JTOWN'
export const OFFICIAL_QRIS_SHA256 =
  '87176260366d43bd000afb50b83ab46a78d72d752a277411f9e0cf0c8ed4320b'

export const DEFAULT_PAYMENT_INFO: PaymentInfoConfig = {
  mandiriAccountNumber: 'QRIS STATIS JTOWN',
  mandiriAccountHolder: 'JTOWN',
  qrisImageUrl: OFFICIAL_QRIS_IMAGE_URL,
  qrisSha256: OFFICIAL_QRIS_SHA256,
  qrisMerchantName: OFFICIAL_QRIS_MERCHANT,
  holdMinutes: 10,
}

export function createSeedOrders(): RegistrationOrder[] {
  return []
}
