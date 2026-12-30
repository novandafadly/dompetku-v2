-- migrate:up
-- Daftar pra-akun. Tidak terhubung ke auth, pengguna, atau ruang keuangan.
create schema beta;
revoke all on schema beta from public;
grant usage on schema beta to dompetku_web;

create table beta.waitlist (
  email text primary key check (email = lower(btrim(email)) and length(email) between 5 and 254),
  source text not null check (source in ('sakuvo', 'berdua', 'langsung')),
  consented_at timestamptz not null,
  confirmed_at timestamptz not null check (confirmed_at >= consented_at),
  consent_version text not null check (consent_version = 'v1')
);

-- Kunci HMAC dibuat di server. Alamat dan kode mentah tidak masuk ke tabel sementara.
create table beta.challenges (
  email_key text not null check (email_key ~ '^[a-f0-9]{64}$'),
  code_hash text not null check (code_hash ~ '^[a-f0-9]{64}$'),
  purpose text not null check (purpose in ('join', 'leave')),
  source text not null check (source in ('sakuvo', 'berdua', 'langsung')),
  requested_at timestamptz not null,
  used boolean not null default false,
  primary key (email_key, purpose, code_hash)
);

alter table beta.waitlist enable row level security;
alter table beta.waitlist force row level security;
alter table beta.challenges enable row level security;
alter table beta.challenges force row level security;

-- Kunci transaksi khusus daftar minat. Maksimal 120 baris per jam. Permintaan
-- paralel tidak boleh melewati kuota. Email dikirim setelah transaksi selesai.
create function beta.request_code(p_email_key text, p_code_hash text, p_purpose text, p_source text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := app.now();
begin
  perform private.require_read_committed();
  if (p_email_key ~ '^[a-f0-9]{64}$' and p_code_hash ~ '^[a-f0-9]{64}$'
      and p_purpose in ('join','leave') and p_source in ('sakuvo','berdua','langsung')) is not true
      then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('sakuvo.beta', 0));
  delete from beta.challenges where requested_at <= v_now - interval '1 hour';
  if (select count(*) >= 60 or count(*) filter (where email_key = p_email_key) >= 3
      or count(*) filter (where email_key = p_email_key and requested_at > v_now - interval '1 minute') > 0
      from beta.challenges where purpose = p_purpose) then
    return false;
  end if;
  insert into beta.challenges(email_key, code_hash, purpose, source, requested_at)
    values (p_email_key, p_code_hash, p_purpose, p_source, v_now) on conflict do nothing;
  return found;
end;
$$;

create function beta.confirm_code(p_email_key text, p_code_hash text, p_purpose text, p_email text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := app.now();
  v_request beta.challenges%rowtype;
begin
  perform private.require_read_committed();
  if (p_email_key ~ '^[a-f0-9]{64}$' and p_code_hash ~ '^[a-f0-9]{64}$'
      and p_purpose in ('join','leave') and length(p_email) <= 254
      and length(split_part(p_email, '@', 1)) <= 64
      and p_email collate "C" ~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'
      and p_email !~ '^[.]|[.][.]|[.]@') is not true then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('sakuvo.beta', 0));
  delete from beta.challenges where requested_at <= v_now - interval '1 hour';
  select * into v_request from beta.challenges
    where email_key = p_email_key and code_hash = p_code_hash and purpose = p_purpose
      and not used and requested_at > v_now - interval '30 minutes' and requested_at <= v_now;
  if not found then return false; end if;

  -- Simpan penghitung walau kode terpakai. Berhenti juga membatalkan semua kode
  -- gabung yang belum dipakai. Kode gabung tidak boleh menggagalkan niat berhenti.
  update beta.challenges set used = true
    where email_key = p_email_key and (purpose = p_purpose or p_purpose = 'leave');
  if p_purpose = 'join' then
    insert into beta.waitlist(email, source, consented_at, confirmed_at, consent_version)
      values (p_email, v_request.source, v_request.requested_at, v_now, 'v1')
      on conflict (email) do nothing;
  else
    delete from beta.waitlist where email = p_email;
  end if;
  return true;
end;
$$;

revoke all on all functions in schema beta from public;
grant execute on function beta.request_code(text,text,text,text),
  beta.confirm_code(text,text,text,text) to dompetku_web;

-- migrate:down
-- Khusus DB lokal/CI, tanpa alamat yang sudah dikonfirmasi.
do $$
begin
  if (select value from app.settings where key = 'env') is distinct from 'dev'
     and (select value from app.settings where key = 'env') is distinct from 'test' then
    raise exception using errcode = 'DK500', message = 'migrate_down_blocked_prod';
  end if;
  if exists(select 1 from beta.waitlist) then
    raise exception using errcode = 'DK500', message = 'waitlist_not_empty';
  end if;
end $$;
drop function beta.confirm_code(text,text,text,text), beta.request_code(text,text,text,text);
drop table beta.challenges, beta.waitlist;
drop schema beta;
