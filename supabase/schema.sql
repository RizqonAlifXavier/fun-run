-- ============================================================================
-- JTOWN SUPERHERO RUN 2027 — SUPABASE POSTGRESQL SCHEMA & ATOMIC TICKET WAR RPCs
-- Jalankan seluruh isi file ini 1x di Supabase Dashboard -> SQL Editor -> Run.
-- ============================================================================

-- 1. TABEL PENGATURAN EVENT & GELOMBANG HARGA
create table if not exists public.event_settings (
  id int primary key default 1 check (id = 1),
  sales_mode text not null default 'auto',
  tiers jsonb not null default '[]'::jsonb,
  waitlist jsonb not null default '[]'::jsonb,
  broadcast jsonb,
  updated_at timestamptz not null default now()
);

-- Seed baris pengaturan default agar get_public_ticket_state tidak gagal pada DB baru
insert into public.event_settings (id)
values (1)
on conflict (id) do nothing;

-- Migrasi idempoten aman: alihkan 50 kuota Umum 5K dari Early Bird II (100 -> 50) ke Promo Natal & Tahun Baru
update public.event_settings
set tiers = (
  select jsonb_agg(
    case
      when t->>'id' = 'early-bird' and coalesce((t->>'waveQuota')::int, 100) = 100
        then t || jsonb_build_object(
          'waveQuota', 50,
          'description', 'Gelombang Early Bird II (6–13 Des 2026) kuota 50 tiket Umum 5K (50 kuota dialihkan ke Promo Natal & Tahun Baru).'
        )
      else t
    end
  )
  from jsonb_array_elements(tiers) as t
),
updated_at = now()
where id = 1
  and jsonb_typeof(tiers) = 'array'
  and exists (
    select 1
    from jsonb_array_elements(tiers) as t
    where t->>'id' = 'early-bird' and coalesce((t->>'waveQuota')::int, 100) = 100
  );

-- 2. TABEL KUOTA KATEGORI, KONTROL BUKA/TUTUP & URUTAN NOMOR BIB
create table if not exists public.race_categories (
  id text primary key,
  name text not null,
  quota int not null check (quota >= 0),
  sales_mode text not null default 'auto' check (sales_mode in ('auto', 'manual_open', 'manual_closed')),
  open_at text not null default '',
  close_at text not null default '',
  bib_prefix text not null,
  next_bib_seq int not null,
  updated_at timestamptz not null default now()
);

-- Migrasi aman untuk database Supabase yang sudah terlanjur dibuat sebelumnya
alter table public.race_categories
  add column if not exists sales_mode text not null default 'auto',
  add column if not exists open_at text not null default '',
  add column if not exists close_at text not null default '';

insert into public.race_categories (id, name, quota, sales_mode, open_at, close_at, bib_prefix, next_bib_seq)
values
  ('funrun', 'Umum 5K', 427, 'auto', '', '', 'FR', 1001),
  ('kiddash', 'Kids Dash 1K', 150, 'auto', '2026-12-05T21:00', '2027-01-10T23:59', 'KD', 2001)
on conflict (id) do nothing;

-- 3. TABEL PESANAN TIKET & STATUS BUKTI PEMBAYARAN
create table if not exists public.orders (
  order_id text primary key,
  booking_code text unique not null,
  idempotency_key text not null,
  hold_secret text not null,
  buyer_name text not null default '',
  buyer_email text not null,
  buyer_phone text not null,
  buyer jsonb not null,
  participants jsonb not null,
  category_id text not null,
  category_name text not null,
  tier_id text not null,
  tier_name text not null,
  unit_price int not null,
  quantity int not null check (quantity >= 1 and quantity <= 4),
  subtotal int not null,
  unique_code int not null default 0,
  payment_unique_id text not null default '',
  total_amount int not null,
  funrun_qty int not null default 0,
  kiddash_qty int not null default 0,
  promo_kiddash_qty int not null default 0,
  is_giveaway boolean not null default false,
  promo_code text,
  payment_method text not null default 'qris_statis',
  payment_status text not null check (payment_status in ('PENDING_PROOF', 'WAITING_VERIFICATION', 'PAID', 'REJECTED', 'EXPIRED', 'CANCELLED')),
  expires_at timestamptz not null,
  proof_storage_path text,
  proof_mime_type text,
  proof_hash text,
  proof_sender_name text,
  proof_note text,
  proof_uploaded_at timestamptz,
  rejection_reason text,
  verified_at timestamptz,
  eticket jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Migrasi aman untuk kolom buyer_name & giveaway jika tabel orders sudah dibuat sebelumnya
alter table public.orders
  add column if not exists buyer_name text not null default '',
  add column if not exists is_giveaway boolean not null default false,
  add column if not exists promo_code text,
  add column if not exists promo_kiddash_qty int not null default 0,
  add column if not exists unique_code int not null default 0,
  add column if not exists payment_unique_id text not null default '',
  add column if not exists proof_hash text;

create index if not exists idx_orders_proof_hash
  on public.orders (proof_hash)
  where proof_hash is not null;

create unique index if not exists idx_orders_payment_unique_id
  on public.orders (payment_unique_id)
  where payment_unique_id <> '';

create index if not exists idx_orders_status_expires on public.orders (payment_status, expires_at);
create index if not exists idx_orders_active_stats
  on public.orders (payment_status, expires_at, tier_id)
  where payment_status in ('PENDING_PROOF', 'WAITING_VERIFICATION', 'PAID');
create index if not exists idx_orders_buyer_name on public.orders (buyer_name);
create index if not exists idx_orders_buyer_email on public.orders (buyer_email);
create index if not exists idx_orders_buyer_phone on public.orders (buyer_phone);
create unique index if not exists idx_orders_active_idempotency
  on public.orders (idempotency_key)
  where payment_status in ('PENDING_PROOF', 'WAITING_VERIFICATION', 'PAID');

-- 4. KUNCI RLS (HANYA SERVER SERVICE_ROLE YANG BISA BACA/TULIS)
alter table public.event_settings enable row level security;
alter table public.race_categories enable row level security;
alter table public.orders enable row level security;

-- 5. PRIVATE STORAGE BUCKET UNTUK FOTO BUKTI PEMBAYARAN (MAKS 512 KB HEMAT KUOTA FREE)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'payment-proofs',
  'payment-proofs',
  false,
  524288,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 524288,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

-- ============================================================================
-- FUNGSI ATOMIK POSTGRESQL (MENCEGAH DOUBLE-CHECKOUT SAAT TICKET WAR SISA 1)
-- ============================================================================

create or replace function public.sweep_expired_orders(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  update public.orders
  set payment_status = 'EXPIRED',
      updated_at = p_now
  where payment_status = 'PENDING_PROOF'
    and expires_at <= p_now;
  get diagnostics v_count = row_count;

  -- Pesanan EXPIRED/CANCELLED tanpa bukti bayar tetap disimpan permanen agar pembeli atau Admin
  -- masih dapat memulihkan bukti pembayaran susulan kapan saja (kuota tetap dilepas sejak EXPIRED).
  return v_count;
end;
$$;

create or replace function public.is_eb1_voucher_code(p_code text)
returns boolean
language sql
immutable
as $$
  select upper(trim(coalesce(p_code, ''))) in (
    'EB1-7K4M',
    'EB1-9P2X',
    'EB1-3N8W',
    'EB1-5H6Q',
    'EB1-2R9T',
    'EB1-8C4V',
    'EB1-6D3Y',
    'EB1-4F7Z',
    'EB1-9W5N',
    'EB1-2M8K',
    'EB1-5T3G',
    'EB1-7B9P',
    'EB1-4X6J'
  );
$$;

create or replace function public.get_public_ticket_state(p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settings public.event_settings%rowtype;
  v_sales_mode text := 'auto';
  v_tiers jsonb := '[]'::jsonb;
  v_cats jsonb;
  v_wave_stats jsonb := '{}'::jsonb;
  v_giveaway_used int := 0;
  v_voucher_used int := 0;
  v_natal_fr_conf int := 0;
  v_natal_fr_res int := 0;
  v_natal_kd_conf int := 0;
  v_natal_kd_res int := 0;
begin
  -- Pure read-only (tanpa UPDATE pada setiap hit halaman publik) agar kuat menahan lonjakan trafik Ticket War
  select * into v_settings from public.event_settings where id = 1;
  if found then
    v_sales_mode := coalesce(v_settings.sales_mode, 'auto');
    v_tiers := coalesce(v_settings.tiers, '[]'::jsonb);
  end if;

  with active_orders as (
    select
      tier_id,
      funrun_qty,
      kiddash_qty,
      coalesce(promo_kiddash_qty, 0) as promo_kiddash_qty,
      payment_status,
      is_giveaway,
      promo_code
    from public.orders
    where payment_status in ('WAITING_VERIFICATION', 'PAID')
       or (payment_status = 'PENDING_PROOF' and expires_at > p_now)
  ),
  cat_totals as (
    select
      coalesce(sum(case when payment_status in ('WAITING_VERIFICATION', 'PAID') then funrun_qty else 0 end), 0)::int as fr_conf,
      coalesce(sum(case when payment_status = 'PENDING_PROOF' then funrun_qty else 0 end), 0)::int as fr_res,
      coalesce(sum(case when payment_status in ('WAITING_VERIFICATION', 'PAID') then kiddash_qty else 0 end), 0)::int as kd_conf,
      coalesce(sum(case when payment_status = 'PENDING_PROOF' then kiddash_qty else 0 end), 0)::int as kd_res,
      coalesce(sum(case
        when payment_status in ('WAITING_VERIFICATION', 'PAID')
         and (coalesce(is_giveaway, false) = true or upper(coalesce(promo_code, '')) in ('JTOWNRUN1', 'JTOWNRUN2'))
        then greatest(1, funrun_qty)
        else 0
      end), 0)::int as gw_used,
      coalesce(sum(case
        when coalesce(is_giveaway, false) = false
         and public.is_eb1_voucher_code(promo_code)
        then 1
        else 0
      end), 0)::int as eb1_used,
      coalesce(sum(case
        when payment_status in ('WAITING_VERIFICATION', 'PAID')
         and coalesce(is_giveaway, false) = false
         and not public.is_eb1_voucher_code(promo_code)
         and tier_id = 'natal-promo'
        then funrun_qty
        else 0
      end), 0)::int as natal_fr_conf,
      coalesce(sum(case
        when payment_status = 'PENDING_PROOF'
         and coalesce(is_giveaway, false) = false
         and not public.is_eb1_voucher_code(promo_code)
         and tier_id = 'natal-promo'
        then funrun_qty
        else 0
      end), 0)::int as natal_fr_res,
      coalesce(sum(case
        when payment_status in ('WAITING_VERIFICATION', 'PAID')
         and coalesce(is_giveaway, false) = false
         and not public.is_eb1_voucher_code(promo_code)
        then promo_kiddash_qty
        else 0
      end), 0)::int as natal_kd_conf,
      coalesce(sum(case
        when payment_status = 'PENDING_PROOF'
         and coalesce(is_giveaway, false) = false
         and not public.is_eb1_voucher_code(promo_code)
        then promo_kiddash_qty
        else 0
      end), 0)::int as natal_kd_res
    from active_orders
  ),
  wave_totals as (
    select
      case
        when coalesce(is_giveaway, false) = false and public.is_eb1_voucher_code(promo_code) then 'war-ticket'
        else tier_id
      end as tier_id,
      coalesce(sum(case when payment_status in ('WAITING_VERIFICATION', 'PAID') then funrun_qty else 0 end), 0)::int as confirmed_cnt,
      coalesce(sum(case when payment_status = 'PENDING_PROOF' then funrun_qty else 0 end), 0)::int as reserved_cnt
    from active_orders
    where coalesce(is_giveaway, false) = false
      and upper(coalesce(promo_code, '')) not in ('JTOWNRUN1', 'JTOWNRUN2')
      and funrun_qty > 0
    group by 1
  )
  select
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', c.id,
          'name', c.name,
          'quota', c.quota,
          'salesMode', coalesce(c.sales_mode, 'auto'),
          'openAt', coalesce(c.open_at, ''),
          'closeAt', coalesce(c.close_at, ''),
          'confirmedCount', case when c.id = 'funrun' then ct.fr_conf else ct.kd_conf end,
          'reservedCount', case when c.id = 'funrun' then ct.fr_res else ct.kd_res end,
          'availableCount', greatest(0, c.quota - (case when c.id = 'funrun' then ct.fr_conf + ct.fr_res else ct.kd_conf + ct.kd_res end))
        ) order by c.id
      )
      from public.race_categories c
      cross join cat_totals ct
    ), '[]'::jsonb),
    coalesce((
      select jsonb_object_agg(w.tier_id, jsonb_build_object(
        'confirmedCount', w.confirmed_cnt,
        'reservedCount', w.reserved_cnt
      ))
      from wave_totals w
    ), '{}'::jsonb),
    coalesce((select gw_used from cat_totals), 0),
    coalesce((select eb1_used from cat_totals), 0),
    coalesce((select natal_fr_conf from cat_totals), 0),
    coalesce((select natal_fr_res from cat_totals), 0),
    coalesce((select natal_kd_conf from cat_totals), 0),
    coalesce((select natal_kd_res from cat_totals), 0)
  into v_cats, v_wave_stats, v_giveaway_used, v_voucher_used, v_natal_fr_conf, v_natal_fr_res, v_natal_kd_conf, v_natal_kd_res;

  return jsonb_build_object(
    'salesMode', v_sales_mode,
    'tiers', v_tiers,
    'categories', v_cats,
    'waveStats', v_wave_stats,
    'giveaway', jsonb_build_object('usedSlots', v_giveaway_used),
    'voucherProgram', jsonb_build_object('usedSlots', v_voucher_used),
    'natalPromo', jsonb_build_object(
      'funrunConfirmedSlots', v_natal_fr_conf,
      'funrunReservedSlots', v_natal_fr_res,
      'kiddashConfirmedSlots', v_natal_kd_conf,
      'kiddashReservedSlots', v_natal_kd_res
    )
  );
end;
$$;

create or replace function public.lookup_public_orders(
  p_query text,
  p_phone text default '',
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_q text := lower(trim(coalesce(p_query, '')));
  v_phone text := trim(coalesce(p_phone, ''));
  v_rows jsonb;
begin
  perform public.sweep_expired_orders(p_now);

  if length(v_q) < 4 then
    return '[]'::jsonb;
  end if;

  select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
  into v_rows
  from (
    select *
    from public.orders
    where lower(booking_code) = v_q
       or lower(order_id) = v_q
       or lower(buyer_email) = v_q
       or (length(v_phone) >= 9 and buyer_phone = v_phone)
    order by created_at desc
    limit 10
  ) t;

  return v_rows;
end;
$$;

create or replace function public.normalize_person_name(p_name text)
returns text
language sql
immutable
as $$
  select lower(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'));
$$;

create or replace function public.normalize_id_phone(p_phone text)
returns text
language plpgsql
immutable
as $$
declare
  v_d text := left(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 15);
begin
  if v_d like '620%' then
    return '62' || substr(v_d, 4);
  elsif v_d like '08%' then
    return '62' || substr(v_d, 2);
  elsif v_d like '8%' and length(v_d) >= 9 then
    return '62' || v_d;
  end if;
  return v_d;
end;
$$;

create or replace function public.find_biodata_conflict_order(
  p_buyer_name text,
  p_buyer_email text,
  p_buyer_phone text,
  p_participants jsonb,
  p_now timestamptz,
  p_exclude_order_id text default null
)
returns table (
  conflict_order_id text,
  conflict_status text,
  match_target text,
  matched_name text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(p_buyer_email, '')));
  v_phone text := public.normalize_id_phone(p_buyer_phone);
  v_row public.orders%rowtype;
begin
  -- Aturan ticket war umum: hanya cegah 1 pemesan (email / WA kanonis sama) menahan lebih dari 1 slot PENDING_PROOF belum dibayar sekaligus.
  -- Jika pesanan sebelumnya sudah upload bukti (WAITING_VERIFICATION) atau LUNAS (PAID), orang tua/pembeli boleh pesan lagi memakai nama, email, dan WA yang sama.
  for v_row in
    select *
    from public.orders o
    where (p_exclude_order_id is null or o.order_id <> p_exclude_order_id)
      and o.payment_status = 'PENDING_PROOF'
      and o.expires_at > p_now
    order by o.created_at desc
  loop
    if (v_email <> '' and lower(trim(coalesce(v_row.buyer_email, ''))) = v_email)
       or (length(v_phone) >= 9 and public.normalize_id_phone(v_row.buyer_phone) = v_phone)
    then
      conflict_order_id := v_row.order_id;
      conflict_status := v_row.payment_status;
      match_target := 'buyer_contact';
      matched_name := coalesce(nullif(v_email, ''), v_phone);
      return next;
      return;
    end if;
  end loop;
end;
$$;

create or replace function public.reserve_ticket_order(p_payload jsonb, p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.orders%rowtype;
  v_fr_needed int := coalesce((p_payload->>'funrunQty')::int, 0);
  v_kd_needed int := coalesce((p_payload->>'kiddashQty')::int, 0);
  v_total_qty int := v_fr_needed + v_kd_needed;
  v_buyer_name text := public.normalize_person_name(coalesce(p_payload->>'buyerName', p_payload->'buyer'->>'fullName'));
  v_email text := lower(trim(coalesce(p_payload->>'buyerEmail', '')));
  v_phone text := trim(coalesce(p_payload->>'buyerPhone', ''));
  v_pax_emails text[] := array[]::text[];
  v_pax_phones text[] := array[]::text[];
  v_in_pax jsonb;
  v_p_email text;
  v_p_phone text;
  v_conflict record;
  v_fr_quota int;
  v_kd_quota int;
  v_fr_conf int;
  v_fr_res int;
  v_kd_conf int;
  v_kd_res int;
  v_tier_id text := coalesce(p_payload->>'tierId', '');
  v_promo_code text := upper(trim(coalesce(p_payload->>'promoCode', '')));
  v_promo_kd_qty int := greatest(0, least(coalesce((p_payload->>'kiddashQty')::int, 0), coalesce((p_payload->>'promoKiddashQty')::int, 0)));
  v_natal_fr_used int := 0;
  v_natal_kd_used int := 0;
  v_wave_quota int := 0;
  v_wave_conf int := 0;
  v_wave_res int := 0;
  v_subtotal int := coalesce((p_payload->>'subtotal')::int, 0);
  v_payment_unique_id text := '';
  v_total_amount int := coalesce((p_payload->>'subtotal')::int, 0);
  v_earliest timestamptz;
  v_inserted public.orders%rowtype;
begin
  -- Acquire serialization lock FIRST so double-clicks with the same idempotencyKey never race past each other
  perform 1 from public.race_categories order by id for update;

  perform public.sweep_expired_orders(p_now);

  -- 1. Idempotency replay check (only active holds, waiting verification, or paid orders)
  select * into v_existing
  from public.orders
  where idempotency_key = p_payload->>'idempotencyKey'
    and (
      payment_status in ('WAITING_VERIFICATION', 'PAID')
      or (payment_status = 'PENDING_PROOF' and expires_at > p_now)
    )
  order by created_at desc
  limit 1;

  if found then
    return jsonb_build_object('status', 'EXISTING_IDEMPOTENT', 'order', to_jsonb(v_existing));
  end if;

  -- 2. Validate 1..4 tickets per booking
  if v_total_qty < 1 or v_total_qty > 4 then
    return jsonb_build_object('status', 'INVALID_QTY', 'error', 'Maksimal pembelian adalah 4 tiket per pemesanan.');
  end if;

  -- 2b. Validate optional Early Bird I voucher code (1x pakai, khusus 1 tiket Umum 5K)
  if v_promo_code <> '' then
    if not public.is_eb1_voucher_code(v_promo_code) then
      return jsonb_build_object('status', 'INVALID_VOUCHER', 'error', 'Kode voucher tidak valid atau tidak terdaftar.');
    end if;
    if v_fr_needed <> 1 or v_kd_needed <> 0 then
      return jsonb_build_object('status', 'INVALID_VOUCHER_ELIGIBILITY', 'error', 'Voucher Early Bird I (Rp 135.000) hanya berlaku untuk pemesanan 1 tiket Umum 5K.');
    end if;
    if exists (
      select 1
      from public.orders
      where upper(coalesce(promo_code, '')) = v_promo_code
        and (
          payment_status in ('WAITING_VERIFICATION', 'PAID')
          or (payment_status = 'PENDING_PROOF' and expires_at > p_now)
        )
    ) then
      return jsonb_build_object('status', 'VOUCHER_ALREADY_USED', 'error', 'Kode voucher ' || v_promo_code || ' sudah digunakan atau sedang dipakai pesanan lain.');
    end if;
  end if;

  -- 4. Guard against simultaneous UNPAID PENDING_PROOF hold hoarding by the same buyer contact
  select * into v_conflict
  from public.find_biodata_conflict_order(
    v_buyer_name,
    v_email,
    v_phone,
    p_payload->'participants',
    p_now,
    null
  )
  limit 1;

  if found then
    if v_conflict.conflict_status = 'PAID' then
      return jsonb_build_object(
        'status', 'DUPLICATE_BIODATA',
        'paymentStatus', v_conflict.conflict_status,
        'matchTarget', v_conflict.match_target,
        'matchedName', v_conflict.matched_name
      );
    else
      return jsonb_build_object(
        'status', 'BUYER_HAS_UNVERIFIED_ORDER',
        'paymentStatus', v_conflict.conflict_status,
        'matchTarget', v_conflict.match_target,
        'matchedName', v_conflict.matched_name
      );
    end if;
  end if;

  -- 5. Compute live seats under lock for BOTH adult (funrun) and child (kiddash)
  select quota into v_fr_quota from public.race_categories where id = 'funrun';
  select quota into v_kd_quota from public.race_categories where id = 'kiddash';

  select
    coalesce(sum(case when payment_status in ('WAITING_VERIFICATION', 'PAID') then funrun_qty else 0 end), 0)::int,
    coalesce(sum(case when payment_status = 'PENDING_PROOF' and expires_at > p_now then funrun_qty else 0 end), 0)::int,
    coalesce(sum(case when payment_status in ('WAITING_VERIFICATION', 'PAID') then kiddash_qty else 0 end), 0)::int,
    coalesce(sum(case when payment_status = 'PENDING_PROOF' and expires_at > p_now then kiddash_qty else 0 end), 0)::int
  into v_fr_conf, v_fr_res, v_kd_conf, v_kd_res
  from public.orders;

  if v_fr_needed > 0 and (v_fr_conf + v_fr_res + v_fr_needed > v_fr_quota) then
    select min(expires_at) into v_earliest
    from public.orders
    where payment_status = 'PENDING_PROOF' and expires_at > p_now and funrun_qty > 0;

    if v_fr_conf + v_fr_needed > v_fr_quota then
      return jsonb_build_object('status', 'SOLD_OUT', 'categoryId', 'funrun', 'available', greatest(0, v_fr_quota - v_fr_conf - v_fr_res));
    else
      return jsonb_build_object('status', 'HELD_BY_OTHERS', 'categoryId', 'funrun', 'available', greatest(0, v_fr_quota - v_fr_conf - v_fr_res), 'earliestExpiryAt', v_earliest);
    end if;
  end if;

  if v_kd_needed > 0 and (v_kd_conf + v_kd_res + v_kd_needed > v_kd_quota) then
    select min(expires_at) into v_earliest
    from public.orders
    where payment_status = 'PENDING_PROOF' and expires_at > p_now and kiddash_qty > 0;

    if v_kd_conf + v_kd_needed > v_kd_quota then
      return jsonb_build_object('status', 'SOLD_OUT', 'categoryId', 'kiddash', 'available', greatest(0, v_kd_quota - v_kd_conf - v_kd_res));
    else
      return jsonb_build_object('status', 'HELD_BY_OTHERS', 'categoryId', 'kiddash', 'available', greatest(0, v_kd_quota - v_kd_conf - v_kd_res), 'earliestExpiryAt', v_earliest);
    end if;
  end if;

  -- 5b. Atomic Promo Natal & Tahun Baru (25-27 Des 2026: max 50 Umum 5K + max 50 Kids Dash 1K)
  if v_promo_code = '' and ((v_tier_id = 'natal-promo' and v_fr_needed > 0) or v_promo_kd_qty > 0) then
    if p_now < '2026-12-25T00:00:00+07:00'::timestamptz
       or p_now >= '2026-12-28T00:00:00+07:00'::timestamptz then
      return jsonb_build_object(
        'status', 'PROMO_QUOTA_EXHAUSTED',
        'error', 'Periode Promo Natal & Tahun Baru sudah berakhir.'
      );
    end if;
    if v_tier_id = 'natal-promo' and v_fr_needed > 0 then
      select coalesce(sum(funrun_qty), 0)::int
      into v_natal_fr_used
      from public.orders
      where tier_id = 'natal-promo'
        and coalesce(is_giveaway, false) = false
        and upper(coalesce(promo_code, '')) not in ('JTOWNRUN1', 'JTOWNRUN2')
        and not public.is_eb1_voucher_code(promo_code)
        and funrun_qty > 0
        and (payment_status in ('WAITING_VERIFICATION', 'PAID') or (payment_status = 'PENDING_PROOF' and expires_at > p_now));

      if v_natal_fr_used + v_fr_needed > 50 then
        return jsonb_build_object(
          'status', 'PROMO_QUOTA_EXHAUSTED',
          'categoryId', 'funrun',
          'available', greatest(0, 50 - v_natal_fr_used)
        );
      end if;
    end if;
    if v_promo_kd_qty > 0 then
      select coalesce(sum(coalesce(promo_kiddash_qty, 0)), 0)::int
      into v_natal_kd_used
      from public.orders
      where coalesce(is_giveaway, false) = false
        and upper(coalesce(promo_code, '')) not in ('JTOWNRUN1', 'JTOWNRUN2')
        and not public.is_eb1_voucher_code(promo_code)
        and coalesce(promo_kiddash_qty, 0) > 0
        and (payment_status in ('WAITING_VERIFICATION', 'PAID') or (payment_status = 'PENDING_PROOF' and expires_at > p_now));

      if v_natal_kd_used + v_promo_kd_qty > 50 then
        return jsonb_build_object(
          'status', 'PROMO_QUOTA_EXHAUSTED',
          'categoryId', 'kiddash',
          'available', greatest(0, 50 - v_natal_kd_used)
        );
      end if;
    end if;
  end if;

  if v_fr_needed > 0 and v_promo_code = '' and v_tier_id <> 'natal-promo' then
    select coalesce((t->>'waveQuota')::int, 0)
    into v_wave_quota
    from public.event_settings s,
         jsonb_array_elements(coalesce(s.tiers, '[]'::jsonb)) t
    where s.id = 1 and t->>'id' = v_tier_id
    limit 1;

    if coalesce(v_wave_quota, 0) = 0 then
      v_wave_quota := case v_tier_id
        when 'war-ticket' then 25
        when 'early-bird' then 50
        when 'presales' then 100
        when 'normal' then 150
        when 'normal-2' then 50
        else 0
      end;
    end if;

    if v_wave_quota > 0 then
      select
        coalesce(sum(case when payment_status in ('WAITING_VERIFICATION', 'PAID') then funrun_qty else 0 end), 0)::int,
        coalesce(sum(case when payment_status = 'PENDING_PROOF' and expires_at > p_now then funrun_qty else 0 end), 0)::int
      into v_wave_conf, v_wave_res
      from public.orders
      where tier_id = v_tier_id
        and coalesce(is_giveaway, false) = false
        and upper(coalesce(promo_code, '')) not in ('JTOWNRUN1', 'JTOWNRUN2')
        and not public.is_eb1_voucher_code(promo_code)
        and funrun_qty > 0;

      if v_wave_conf + v_wave_res + v_fr_needed > v_wave_quota then
        select min(expires_at) into v_earliest
        from public.orders
        where tier_id = v_tier_id
          and coalesce(is_giveaway, false) = false
          and upper(coalesce(promo_code, '')) not in ('JTOWNRUN1', 'JTOWNRUN2')
          and not public.is_eb1_voucher_code(promo_code)
          and payment_status = 'PENDING_PROOF'
          and expires_at > p_now
          and funrun_qty > 0;

        if v_wave_conf + v_fr_needed > v_wave_quota then
          return jsonb_build_object('status', 'SOLD_OUT', 'categoryId', 'funrun', 'available', greatest(0, v_wave_quota - v_wave_conf - v_wave_res));
        else
          return jsonb_build_object('status', 'HELD_BY_OTHERS', 'categoryId', 'funrun', 'available', greatest(0, v_wave_quota - v_wave_conf - v_wave_res), 'earliestExpiryAt', v_earliest);
        end if;
      end if;
    end if;
  end if;

  -- 5c. Generate unique non-monetary backend Payment ID (PAY-XXXXXXXX) per checkout session
  loop
    v_payment_unique_id := 'PAY-' || upper(substr(md5(random()::text || clock_timestamp()::text || coalesce(p_payload->>'orderId', '')), 1, 8));
    exit when not exists (
      select 1 from public.orders o where o.payment_unique_id = v_payment_unique_id
    );
  end loop;

  v_total_amount := v_subtotal;

  -- 6. Insert locked PENDING_PROOF order atomically (with safe fallback on idx_orders_active_idempotency)
  begin
    insert into public.orders (
      order_id, booking_code, idempotency_key, hold_secret,
      buyer_name, buyer_email, buyer_phone, buyer, participants,
      category_id, category_name, tier_id, tier_name,
      unit_price, quantity, subtotal, unique_code, payment_unique_id, total_amount,
      funrun_qty, kiddash_qty, promo_kiddash_qty, promo_code, payment_method, payment_status,
      expires_at, eticket, created_at, updated_at
    ) values (
      p_payload->>'orderId',
      p_payload->>'bookingCode',
      p_payload->>'idempotencyKey',
      p_payload->>'holdSecret',
      v_buyer_name,
      v_email,
      v_phone,
      p_payload->'buyer',
      p_payload->'participants',
      p_payload->>'categoryId',
      p_payload->>'categoryName',
      case when v_promo_code <> '' then 'war-ticket' else p_payload->>'tierId' end,
      case when v_promo_code <> '' then 'Early Bird I' else p_payload->>'tierName' end,
      (p_payload->>'unitPrice')::int,
      v_total_qty,
      v_subtotal,
      0,
      v_payment_unique_id,
      v_total_amount,
      v_fr_needed,
      v_kd_needed,
      case when v_promo_code <> '' then 0 else v_promo_kd_qty end,
      nullif(v_promo_code, ''),
      coalesce(p_payload->>'paymentMethod', 'qris_statis'),
      'PENDING_PROOF',
      (p_payload->>'expiresAt')::timestamptz,
      p_payload->'eticket',
      p_now,
      p_now
    )
    returning * into v_inserted;
  exception when unique_violation then
    select * into v_existing
    from public.orders
    where idempotency_key = p_payload->>'idempotencyKey'
      and (
        payment_status in ('WAITING_VERIFICATION', 'PAID')
        or (payment_status = 'PENDING_PROOF' and expires_at > p_now)
      )
    order by created_at desc
    limit 1;

    if found then
      return jsonb_build_object('status', 'EXISTING_IDEMPOTENT', 'order', to_jsonb(v_existing));
    end if;
    raise;
  end;

  return jsonb_build_object('status', 'RESERVED', 'order', to_jsonb(v_inserted));
end;
$$;

create or replace function public.submit_order_proof(
  p_order_id text,
  p_booking_code text,
  p_payment_method text,
  p_storage_path text,
  p_mime_type text,
  p_sender_name text,
  p_note text,
  p_now timestamptz default now(),
  p_proof_hash text default null,
  p_enforce_unique_proof boolean default false,
  p_payment_unique_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ord public.orders%rowtype;
  v_sales_mode text := 'auto';
  v_fr_mode text := 'auto';
  v_kd_mode text := 'auto';
  v_fr_open_at text := '';
  v_fr_close_at text := '';
  v_kd_open_at text := '';
  v_kd_close_at text := '';
  v_fr_quota int;
  v_kd_quota int;
  v_fr_used int;
  v_kd_used int;
  v_wave_quota int := 0;
  v_wave_used int := 0;
  v_wave_mode text := 'auto';
  v_wave_end_raw text := '';
  v_natal_kd_used int := 0;
  v_has_other_unverified boolean := false;
begin
  perform 1 from public.race_categories order by id for update;

  select * into v_ord
  from public.orders
  where order_id = p_order_id and booking_code = p_booking_code
  for update;

  if not found then
    return jsonb_build_object('status', 'NOT_FOUND');
  end if;

  if v_ord.payment_status = 'PAID' then
    return jsonb_build_object('status', 'ALREADY_PAID', 'order', to_jsonb(v_ord));
  end if;

  if v_ord.payment_status = 'WAITING_VERIFICATION' then
    return jsonb_build_object('status', 'ALREADY_SUBMITTED', 'order', to_jsonb(v_ord));
  end if;

  if v_ord.payment_status = 'REJECTED' then
    return jsonb_build_object('status', 'REJECTED', 'order', to_jsonb(v_ord));
  end if;

  if v_ord.payment_status = 'CANCELLED' then
    return jsonb_build_object('status', 'CANCELLED', 'order', to_jsonb(v_ord));
  end if;

  if coalesce(trim(p_payment_unique_id), '') <> ''
     and coalesce(v_ord.payment_unique_id, '') <> ''
     and upper(trim(p_payment_unique_id)) <> upper(v_ord.payment_unique_id) then
    return jsonb_build_object(
      'status', 'PAYMENT_ID_MISMATCH',
      'expectedPaymentUniqueId', v_ord.payment_unique_id
    );
  end if;

  -- proof_hash tetap disimpan ke kolom orders untuk deteksi soft-warning pada Panel Admin,
  -- tanpa memblokir pembeli ketika file sah kebetulan identik atau berasal dari bank sama.
  -- (Param p_enforce_unique_proof dipertahankan demi kompatibilitas tanda tangan RPC.)

  -- Late-upload grace check: if timer already elapsed, only rescue if sales still open, no biodata conflict, AND category + wave seats are free
  if v_ord.payment_status = 'EXPIRED' or (v_ord.payment_status = 'PENDING_PROOF' and v_ord.expires_at <= p_now) then
    select coalesce(sales_mode, 'auto') into v_sales_mode from public.event_settings where id = 1;
    select coalesce(sales_mode, 'auto'), coalesce(open_at, ''), coalesce(close_at, ''), quota
      into v_fr_mode, v_fr_open_at, v_fr_close_at, v_fr_quota from public.race_categories where id = 'funrun';
    select coalesce(sales_mode, 'auto'), coalesce(open_at, ''), coalesce(close_at, ''), quota
      into v_kd_mode, v_kd_open_at, v_kd_close_at, v_kd_quota from public.race_categories where id = 'kiddash';

    if v_sales_mode in ('closed', 'coming_soon')
       or (v_ord.funrun_qty > 0 and v_fr_mode = 'manual_closed')
       or (v_ord.kiddash_qty > 0 and v_kd_mode = 'manual_closed')
       or (v_sales_mode = 'auto' and v_ord.funrun_qty > 0 and v_fr_mode = 'auto' and v_fr_close_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' and p_now >= ((v_fr_close_at || ':00+07:00')::timestamptz))
       or (v_sales_mode = 'auto' and v_ord.kiddash_qty > 0 and v_kd_mode = 'auto' and v_kd_close_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' and p_now >= ((v_kd_close_at || ':00+07:00')::timestamptz)) then
      update public.orders set payment_status = 'EXPIRED', updated_at = p_now where order_id = v_ord.order_id returning * into v_ord;
      return jsonb_build_object('status', 'SALES_CLOSED_EXPIRED', 'order', to_jsonb(v_ord));
    end if;

    select exists(
      select 1
      from public.find_biodata_conflict_order(
        coalesce(nullif(v_ord.buyer_name, ''), v_ord.buyer->>'fullName'),
        v_ord.buyer_email,
        v_ord.buyer_phone,
        v_ord.participants,
        p_now,
        v_ord.order_id
      )
    ) into v_has_other_unverified;

    if v_has_other_unverified then
      return jsonb_build_object('status', 'BUYER_HAS_UNVERIFIED_ORDER');
    end if;

    select
      coalesce(sum(case when payment_status in ('WAITING_VERIFICATION', 'PAID') or (payment_status = 'PENDING_PROOF' and expires_at > p_now) then funrun_qty else 0 end), 0)::int,
      coalesce(sum(case when payment_status in ('WAITING_VERIFICATION', 'PAID') or (payment_status = 'PENDING_PROOF' and expires_at > p_now) then kiddash_qty else 0 end), 0)::int
    into v_fr_used, v_kd_used
    from public.orders
    where order_id <> v_ord.order_id;

    if (v_ord.funrun_qty > 0 and v_fr_used + v_ord.funrun_qty > v_fr_quota)
       or (v_ord.kiddash_qty > 0 and v_kd_used + v_ord.kiddash_qty > v_kd_quota) then
      update public.orders set payment_status = 'EXPIRED', updated_at = p_now where order_id = v_ord.order_id returning * into v_ord;
      return jsonb_build_object('status', 'EXPIRED_NO_QUOTA', 'order', to_jsonb(v_ord));
    end if;

    if coalesce(trim(v_ord.promo_code), '') <> '' then
      if exists (
        select 1
        from public.orders
        where order_id <> v_ord.order_id
          and upper(coalesce(promo_code, '')) = upper(trim(v_ord.promo_code))
          and (
            payment_status in ('WAITING_VERIFICATION', 'PAID')
            or (payment_status = 'PENDING_PROOF' and expires_at > p_now)
          )
      ) then
        update public.orders set payment_status = 'EXPIRED', updated_at = p_now where order_id = v_ord.order_id returning * into v_ord;
        return jsonb_build_object('status', 'VOUCHER_ALREADY_USED', 'order', to_jsonb(v_ord));
      end if;
    end if;

    if v_ord.funrun_qty > 0
       and coalesce(v_ord.is_giveaway, false) = false
       and upper(coalesce(v_ord.promo_code, '')) not in ('JTOWNRUN1', 'JTOWNRUN2')
       and not public.is_eb1_voucher_code(v_ord.promo_code) then
      select coalesce((t->>'waveQuota')::int, 0),
             coalesce(t->>'mode', 'auto'),
             coalesce(t->>'endAt', '')
      into v_wave_quota, v_wave_mode, v_wave_end_raw
      from public.event_settings s,
           jsonb_array_elements(coalesce(s.tiers, '[]'::jsonb)) t
      where s.id = 1 and t->>'id' = v_ord.tier_id
      limit 1;

      if coalesce(v_wave_end_raw, '') = '' then
        v_wave_end_raw := case v_ord.tier_id
          when 'war-ticket' then '2026-12-06T00:00'
          when 'natal-promo' then '2026-12-28T00:00'
        when 'early-bird' then '2026-12-13T23:59'
          when 'presales' then '2026-12-26T23:59'
          when 'normal' then '2027-01-05T23:59'
          when 'normal-2' then '2027-01-10T23:59'
          else ''
        end;
      end if;

      if v_sales_mode = 'auto'
         and coalesce(v_wave_mode, 'auto') = 'auto'
         and v_wave_end_raw ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$'
         and p_now >= ((v_wave_end_raw || ':00+07:00')::timestamptz) then
        update public.orders set payment_status = 'EXPIRED', updated_at = p_now where order_id = v_ord.order_id returning * into v_ord;
        return jsonb_build_object('status', 'SALES_CLOSED_EXPIRED', 'order', to_jsonb(v_ord));
      end if;

      if coalesce(v_wave_quota, 0) = 0 then
        v_wave_quota := case v_ord.tier_id
          when 'war-ticket' then 25
          when 'natal-promo' then 50
          when 'early-bird' then 50
          when 'presales' then 100
          when 'normal' then 150
          when 'normal-2' then 50
          else 0
        end;
      end if;

      if v_wave_quota > 0 then
        select coalesce(sum(funrun_qty), 0)::int
        into v_wave_used
        from public.orders
        where order_id <> v_ord.order_id
          and tier_id = v_ord.tier_id
          and coalesce(is_giveaway, false) = false
          and upper(coalesce(promo_code, '')) not in ('JTOWNRUN1', 'JTOWNRUN2')
          and not public.is_eb1_voucher_code(promo_code)
          and funrun_qty > 0
          and (payment_status in ('WAITING_VERIFICATION', 'PAID') or (payment_status = 'PENDING_PROOF' and expires_at > p_now));

        if v_wave_used + v_ord.funrun_qty > v_wave_quota then
          update public.orders set payment_status = 'EXPIRED', updated_at = p_now where order_id = v_ord.order_id returning * into v_ord;
          if v_ord.tier_id = 'natal-promo' then
            return jsonb_build_object('status', 'PROMO_QUOTA_EXHAUSTED', 'order', to_jsonb(v_ord));
          end if;
          return jsonb_build_object('status', 'EXPIRED_NO_QUOTA', 'order', to_jsonb(v_ord));
        end if;
      end if;
    end if;

    if coalesce(v_ord.promo_kiddash_qty, 0) > 0
       and coalesce(v_ord.is_giveaway, false) = false
       and upper(coalesce(v_ord.promo_code, '')) not in ('JTOWNRUN1', 'JTOWNRUN2')
       and not public.is_eb1_voucher_code(v_ord.promo_code) then
      if v_sales_mode = 'auto'
         and p_now >= '2026-12-28T00:00:00+07:00'::timestamptz then
        update public.orders set payment_status = 'EXPIRED', updated_at = p_now where order_id = v_ord.order_id returning * into v_ord;
        return jsonb_build_object('status', 'SALES_CLOSED_EXPIRED', 'order', to_jsonb(v_ord));
      end if;

      select coalesce(sum(coalesce(promo_kiddash_qty, 0)), 0)::int
      into v_natal_kd_used
      from public.orders
      where order_id <> v_ord.order_id
        and coalesce(is_giveaway, false) = false
        and upper(coalesce(promo_code, '')) not in ('JTOWNRUN1', 'JTOWNRUN2')
        and not public.is_eb1_voucher_code(promo_code)
        and coalesce(promo_kiddash_qty, 0) > 0
        and (payment_status in ('WAITING_VERIFICATION', 'PAID') or (payment_status = 'PENDING_PROOF' and expires_at > p_now));

      if v_natal_kd_used + v_ord.promo_kiddash_qty > 50 then
        update public.orders set payment_status = 'EXPIRED', updated_at = p_now where order_id = v_ord.order_id returning * into v_ord;
        return jsonb_build_object('status', 'PROMO_QUOTA_EXHAUSTED', 'order', to_jsonb(v_ord));
      end if;
    end if;
  end if;

  update public.orders
  set payment_method = coalesce(nullif(p_payment_method, ''), 'qris_statis'),
      payment_status = 'WAITING_VERIFICATION',
      proof_storage_path = p_storage_path,
      proof_mime_type = p_mime_type,
      proof_hash = nullif(coalesce(p_proof_hash, ''), ''),
      proof_sender_name = p_sender_name,
      proof_note = p_note,
      proof_uploaded_at = p_now,
      updated_at = p_now
  where order_id = v_ord.order_id
  returning * into v_ord;

  return jsonb_build_object('status', 'OK', 'order', to_jsonb(v_ord));
end;
$$;

create or replace function public.apply_eb1_voucher(
  p_order_id text,
  p_booking_code text,
  p_promo_code text,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ord public.orders%rowtype;
  v_code text := upper(trim(coalesce(p_promo_code, '')));
  v_new_pax jsonb := '[]'::jsonb;
  v_item jsonb;
begin
  if not public.is_eb1_voucher_code(v_code) then
    return jsonb_build_object('status', 'INVALID_VOUCHER', 'error', 'Kode voucher tidak valid atau tidak terdaftar.');
  end if;

  perform 1 from public.race_categories order by id for update;

  select * into v_ord
  from public.orders
  where order_id = p_order_id and booking_code = p_booking_code
  for update;

  if not found then
    return jsonb_build_object('status', 'NOT_FOUND');
  end if;
  if v_ord.payment_status <> 'PENDING_PROOF' or v_ord.expires_at <= p_now then
    return jsonb_build_object('status', 'INVALID_STATE', 'error', 'Voucher hanya dapat digunakan sebelum bukti diunggah dan sebelum timer 10 menit berakhir.');
  end if;
  if coalesce(v_ord.is_giveaway, false) or coalesce(trim(v_ord.promo_code), '') <> '' then
    return jsonb_build_object('status', 'ALREADY_APPLIED');
  end if;
  if coalesce(v_ord.funrun_qty, 0) <> 1 or coalesce(v_ord.kiddash_qty, 0) <> 0 or coalesce(v_ord.quantity, 0) <> 1 then
    return jsonb_build_object('status', 'INVALID_TICKET_ELIGIBILITY');
  end if;

  if exists (
    select 1
    from public.orders
    where order_id <> v_ord.order_id
      and upper(coalesce(promo_code, '')) = v_code
      and (
        payment_status in ('WAITING_VERIFICATION', 'PAID')
        or (payment_status = 'PENDING_PROOF' and expires_at > p_now)
      )
  ) then
    return jsonb_build_object('status', 'VOUCHER_ALREADY_USED');
  end if;

  for v_item in select * from jsonb_array_elements(coalesce(v_ord.participants, '[]'::jsonb)) loop
    v_new_pax := v_new_pax || jsonb_build_array(v_item || jsonb_build_object('unitPrice', 135000));
  end loop;

  update public.orders
  set promo_code = v_code,
      tier_id = 'war-ticket',
      tier_name = 'Early Bird I',
      unit_price = 135000,
      subtotal = 135000,
      total_amount = 135000,
      participants = v_new_pax,
      updated_at = p_now
  where order_id = v_ord.order_id
  returning * into v_ord;

  return jsonb_build_object('status', 'OK', 'order', to_jsonb(v_ord));
end;
$$;

create or replace function public.claim_giveaway_order(
  p_order_id text,
  p_booking_code text,
  p_promo_code text,
  p_sender_name text default '',
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ord public.orders%rowtype;
  v_code text := upper(trim(coalesce(p_promo_code, '')));
  v_giveaway_used int := 0;
  v_fr_quota int;
  v_fr_used int;
  v_conflict record;
  v_new_pax jsonb := '[]'::jsonb;
  v_item jsonb;
begin
  if v_code not in ('JTOWNRUN1', 'JTOWNRUN2') then
    return jsonb_build_object('status', 'INVALID_CODE', 'error', 'Kode referal tidak valid atau tidak terdaftar.');
  end if;
  if p_now < '2026-12-09T00:00:00+07:00'::timestamptz then
    return jsonb_build_object('status', 'TOO_EARLY', 'error', 'Kode referal gratis baru dapat diklaim mulai 9 Desember 2026.');
  end if;
  if p_now > '2027-01-10T23:59:59+07:00'::timestamptz then
    return jsonb_build_object('status', 'ENDED', 'error', 'Periode klaim kode referal gratis telah berakhir.');
  end if;

  perform 1 from public.race_categories order by id for update;

  select * into v_ord
  from public.orders
  where order_id = p_order_id and booking_code = p_booking_code
  for update;

  if not found then
    return jsonb_build_object('status', 'NOT_FOUND');
  end if;
  if v_ord.payment_status = 'PAID' then
    return jsonb_build_object('status', 'ALREADY_PAID');
  end if;
  if v_ord.payment_status = 'WAITING_VERIFICATION' then
    return jsonb_build_object('status', 'ALREADY_SUBMITTED');
  end if;
  if v_ord.payment_status in ('REJECTED', 'CANCELLED') then
    return jsonb_build_object('status', 'INVALID_STATE');
  end if;
  if coalesce(v_ord.is_giveaway, false) or coalesce(trim(v_ord.promo_code), '') <> '' then
    return jsonb_build_object('status', 'ALREADY_APPLIED', 'error', 'Pesanan ini sudah menggunakan kode voucher/promo.');
  end if;
  if coalesce(v_ord.funrun_qty, 0) <> 1 or coalesce(v_ord.kiddash_qty, 0) <> 0 or coalesce(v_ord.quantity, 0) <> 1 then
    return jsonb_build_object('status', 'INVALID_TICKET_ELIGIBILITY');
  end if;

  if v_ord.payment_status = 'EXPIRED' or (v_ord.payment_status = 'PENDING_PROOF' and v_ord.expires_at <= p_now) then
    select * into v_conflict
    from public.find_biodata_conflict_order(
      coalesce(nullif(v_ord.buyer_name, ''), v_ord.buyer->>'fullName'),
      v_ord.buyer_email,
      v_ord.buyer_phone,
      v_ord.participants,
      p_now,
      v_ord.order_id
    )
    limit 1;
    if found then
      return jsonb_build_object(
        'status', 'BUYER_HAS_UNVERIFIED_ORDER',
        'paymentStatus', v_conflict.conflict_status,
        'matchTarget', v_conflict.match_target,
        'matchedName', v_conflict.matched_name
      );
    end if;

    select quota into v_fr_quota from public.race_categories where id = 'funrun';
    select coalesce(sum(case when payment_status in ('WAITING_VERIFICATION', 'PAID') or (payment_status = 'PENDING_PROOF' and expires_at > p_now) then funrun_qty else 0 end), 0)::int
    into v_fr_used
    from public.orders
    where order_id <> v_ord.order_id;
    if v_fr_used + v_ord.funrun_qty > v_fr_quota then
      update public.orders set payment_status = 'EXPIRED', updated_at = p_now where order_id = v_ord.order_id;
      return jsonb_build_object('status', 'EXPIRED_NO_QUOTA');
    end if;
  end if;

  if exists (
    select 1
    from public.orders
    where order_id <> v_ord.order_id
      and upper(coalesce(promo_code, '')) = v_code
      and payment_status in ('WAITING_VERIFICATION', 'PAID')
  ) then
    return jsonb_build_object('status', 'REFERRAL_CODE_USED');
  end if;

  select coalesce(sum(greatest(1, funrun_qty)), 0)::int
  into v_giveaway_used
  from public.orders
  where order_id <> v_ord.order_id
    and (coalesce(is_giveaway, false) = true or upper(coalesce(promo_code, '')) in ('JTOWNRUN1', 'JTOWNRUN2'))
    and payment_status in ('WAITING_VERIFICATION', 'PAID');

  if v_giveaway_used >= 2 then
    return jsonb_build_object('status', 'GIVEAWAY_FULL');
  end if;

  for v_item in select * from jsonb_array_elements(coalesce(v_ord.participants, '[]'::jsonb)) loop
    v_new_pax := v_new_pax || jsonb_build_array(v_item || jsonb_build_object('unitPrice', 0));
  end loop;

  update public.orders
  set is_giveaway = true,
      promo_code = v_code,
      subtotal = 0,
      unique_code = 0,
      total_amount = 0,
      unit_price = 0,
      participants = v_new_pax,
      payment_method = 'giveaway_code',
      payment_status = 'WAITING_VERIFICATION',
      proof_sender_name = coalesce(nullif(trim(p_sender_name), ''), v_ord.buyer->>'fullName'),
      proof_note = 'Klaim Tiket Gratis (Kode Referal: ' || v_code || ')',
      proof_uploaded_at = p_now,
      updated_at = p_now
  where order_id = v_ord.order_id
  returning * into v_ord;

  return jsonb_build_object('status', 'OK', 'order', to_jsonb(v_ord));
end;
$$;

create or replace function public.cancel_order_hold(
  p_order_id text,
  p_booking_code text,
  p_hold_secret text,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ord public.orders%rowtype;
begin
  select * into v_ord
  from public.orders
  where order_id = p_order_id and booking_code = p_booking_code
  for update;

  if not found then
    return jsonb_build_object('status', 'NOT_FOUND');
  end if;

  if v_ord.hold_secret <> coalesce(p_hold_secret, '') then
    return jsonb_build_object('status', 'FORBIDDEN');
  end if;

  if v_ord.payment_status <> 'PENDING_PROOF' then
    return jsonb_build_object('status', 'INVALID_STATE', 'order', to_jsonb(v_ord));
  end if;

  update public.orders
  set payment_status = 'CANCELLED',
      updated_at = p_now
  where order_id = v_ord.order_id
  returning * into v_ord;

  return jsonb_build_object('status', 'CANCELLED', 'order', to_jsonb(v_ord));
end;
$$;

create or replace function public.admin_review_order(
  p_order_id text,
  p_decision text,
  p_reason text default '',
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ord public.orders%rowtype;
  v_fr_quota int;
  v_kd_quota int;
  v_fr_used int;
  v_kd_used int;
  v_fr_seq int;
  v_kd_seq int;
  v_new_pax jsonb := '[]'::jsonb;
  v_item jsonb;
  v_cat text;
  v_bib text;
  v_idx int := 0;
  v_digits text;
  v_ticket_no text;
  v_qr_seed text;
  v_qr_chk text;
  v_qr_payload text;
begin
  perform 1 from public.race_categories order by id for update;

  select * into v_ord
  from public.orders
  where order_id = p_order_id
  for update;

  if not found then
    return jsonb_build_object('status', 'NOT_FOUND');
  end if;

  if upper(p_decision) = 'REJECT' then
    if v_ord.payment_status = 'PAID' then
      return jsonb_build_object('status', 'ALREADY_PAID', 'order', to_jsonb(v_ord));
    end if;

    update public.orders
    set payment_status = 'REJECTED',
        rejection_reason = coalesce(nullif(trim(p_reason), ''), 'Bukti pembayaran tidak sesuai / dana belum diterima.'),
        updated_at = p_now
    where order_id = v_ord.order_id
    returning * into v_ord;

    return jsonb_build_object('status', 'REJECTED', 'order', to_jsonb(v_ord));
  end if;

  -- APPROVE branch
  if v_ord.payment_status = 'PAID' then
    return jsonb_build_object('status', 'ALREADY_PAID', 'order', to_jsonb(v_ord));
  end if;

  if v_ord.payment_status <> 'WAITING_VERIFICATION'
     or (not (coalesce(v_ord.is_giveaway, false) and v_ord.total_amount = 0)
         and (coalesce(v_ord.proof_storage_path, '') = '' or v_ord.proof_uploaded_at is null)) then
    return jsonb_build_object('status', 'NO_PAYMENT_PROOF');
  end if;

  -- Enforce strict quota cap when approving EXPIRED / REJECTED / CANCELLED / expired PENDING_PROOF orders
  select quota, next_bib_seq into v_fr_quota, v_fr_seq from public.race_categories where id = 'funrun';
  select quota, next_bib_seq into v_kd_quota, v_kd_seq from public.race_categories where id = 'kiddash';

  select
    coalesce(sum(case when payment_status in ('WAITING_VERIFICATION', 'PAID') or (payment_status = 'PENDING_PROOF' and expires_at > p_now) then funrun_qty else 0 end), 0)::int,
    coalesce(sum(case when payment_status in ('WAITING_VERIFICATION', 'PAID') or (payment_status = 'PENDING_PROOF' and expires_at > p_now) then kiddash_qty else 0 end), 0)::int
  into v_fr_used, v_kd_used
  from public.orders
  where order_id <> v_ord.order_id;

  if (v_ord.funrun_qty > 0 and v_fr_used + v_ord.funrun_qty > v_fr_quota)
     or (v_ord.kiddash_qty > 0 and v_kd_used + v_ord.kiddash_qty > v_kd_quota) then
    return jsonb_build_object('status', 'QUOTA_EXCEEDED_MUST_INCREASE');
  end if;

  v_digits := coalesce(nullif(right(regexp_replace(v_ord.order_id, '\D', '', 'g'), 6), ''), '202701');

  for v_item in select * from jsonb_array_elements(v_ord.participants) loop
    v_idx := v_idx + 1;
    v_cat := coalesce(v_item->>'categoryId', v_ord.category_id);
    if coalesce(v_item->>'assignedBibNumber', '') <> '' then
      v_bib := v_item->>'assignedBibNumber';
    elsif v_cat = 'kiddash' then
      v_bib := 'KD-' || v_kd_seq::text;
      v_kd_seq := v_kd_seq + 1;
    else
      v_bib := 'FR-' || v_fr_seq::text;
      v_fr_seq := v_fr_seq + 1;
    end if;

    v_ticket_no := coalesce(nullif(v_item->>'ticketNumber', ''), 'ETK-' || v_digits || '-' || lpad(v_idx::text, 2, '0'));
    v_qr_seed := v_ord.booking_code || '|' || v_ord.order_id || '|' || v_ticket_no || '|' || v_bib || '|' || coalesce(v_item->>'fullName', '');
    v_qr_chk := upper(left(encode(sha256(convert_to(v_qr_seed, 'UTF8')), 'hex'), 10));
    v_qr_payload := 'JTOWN2027|BOOK:' || v_ord.booking_code || '|ETK:' || v_ticket_no || '|BIB:' || v_bib || '|CHK:' || v_qr_chk;

    v_new_pax := v_new_pax || jsonb_build_array(
      v_item || jsonb_build_object(
        'assignedBibNumber', v_bib,
        'ticketNumber', v_ticket_no,
        'ticketQrPayload', v_qr_payload
      )
    );
  end loop;

  update public.race_categories set next_bib_seq = v_fr_seq, updated_at = p_now where id = 'funrun';
  update public.race_categories set next_bib_seq = v_kd_seq, updated_at = p_now where id = 'kiddash';

  update public.orders
  set participants = v_new_pax,
      payment_status = 'PAID',
      rejection_reason = null,
      verified_at = p_now,
      updated_at = p_now
  where order_id = v_ord.order_id
  returning * into v_ord;

  return jsonb_build_object('status', 'APPROVED', 'order', to_jsonb(v_ord));
end;
$$;

-- Admin rescue: attach a customer's transfer screenshot received via WhatsApp directly onto
-- a PENDING_PROOF or EXPIRED order so it moves into WAITING_VERIFICATION / can be approved.
-- Strictly checks category capacity (allows panitia to reconcile paid transfers even after 10m hold or wave tick).
create or replace function public.admin_attach_order_proof(
  p_order_id text,
  p_payment_method text,
  p_storage_path text,
  p_mime_type text,
  p_sender_name text,
  p_note text,
  p_now timestamptz default now(),
  p_proof_hash text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ord public.orders%rowtype;
  v_fr_quota int;
  v_kd_quota int;
  v_fr_used int;
  v_kd_used int;
begin
  perform 1 from public.race_categories order by id for update;

  select * into v_ord
  from public.orders
  where order_id = p_order_id
  for update;

  if not found then
    return jsonb_build_object('status', 'NOT_FOUND');
  end if;

  if v_ord.payment_status = 'PAID' then
    return jsonb_build_object('status', 'ALREADY_PAID', 'order', to_jsonb(v_ord));
  end if;

  if v_ord.payment_status = 'WAITING_VERIFICATION' then
    return jsonb_build_object('status', 'ALREADY_SUBMITTED', 'order', to_jsonb(v_ord));
  end if;

  if v_ord.payment_status in ('REJECTED', 'CANCELLED') then
    return jsonb_build_object('status', v_ord.payment_status, 'order', to_jsonb(v_ord));
  end if;

  if coalesce(trim(v_ord.promo_code), '') <> '' then
    if exists (
      select 1
      from public.orders
      where order_id <> v_ord.order_id
        and upper(coalesce(promo_code, '')) = upper(trim(v_ord.promo_code))
        and (
          payment_status in ('WAITING_VERIFICATION', 'PAID')
          or (payment_status = 'PENDING_PROOF' and expires_at > p_now)
        )
    ) then
      return jsonb_build_object('status', 'VOUCHER_ALREADY_USED');
    end if;
  end if;

  select quota into v_fr_quota from public.race_categories where id = 'funrun';
  select quota into v_kd_quota from public.race_categories where id = 'kiddash';

  select
    coalesce(sum(case when payment_status in ('WAITING_VERIFICATION', 'PAID') or (payment_status = 'PENDING_PROOF' and expires_at > p_now) then funrun_qty else 0 end), 0)::int,
    coalesce(sum(case when payment_status in ('WAITING_VERIFICATION', 'PAID') or (payment_status = 'PENDING_PROOF' and expires_at > p_now) then kiddash_qty else 0 end), 0)::int
  into v_fr_used, v_kd_used
  from public.orders
  where order_id <> v_ord.order_id;

  if (v_ord.funrun_qty > 0 and v_fr_used + v_ord.funrun_qty > v_fr_quota)
     or (v_ord.kiddash_qty > 0 and v_kd_used + v_ord.kiddash_qty > v_kd_quota) then
    return jsonb_build_object('status', 'QUOTA_EXCEEDED_MUST_INCREASE');
  end if;

  update public.orders
  set payment_method = coalesce(nullif(p_payment_method, ''), 'qris_statis'),
      payment_status = 'WAITING_VERIFICATION',
      proof_storage_path = p_storage_path,
      proof_mime_type = p_mime_type,
      proof_hash = nullif(coalesce(p_proof_hash, ''), ''),
      proof_sender_name = p_sender_name,
      proof_note = p_note,
      proof_uploaded_at = p_now,
      updated_at = p_now
  where order_id = v_ord.order_id
  returning * into v_ord;

  return jsonb_build_object('status', 'OK', 'order', to_jsonb(v_ord));
end;
$$;
