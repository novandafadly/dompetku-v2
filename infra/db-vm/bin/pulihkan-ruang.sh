#!/usr/bin/env bash
# Pulihkan SATU rumah tangga dari cadangan ke produksi (dijalankan manusia di VM DB, bukan tombol app).
# Cadangan dipulihkan dulu ke container sementara (pola restore-test.sh; lihat docs/ops/runbook-pulihkan-ruang.md);
# skrip ini membandingkan lalu, hanya dengan --terapkan, mengganti baris rumah tangga itu di produksi
# dalam SATU transaksi. Tanpa --terapkan: hanya membaca dan melapor (tidak menulis apa pun).
#
# Pemakaian:
#   pulihkan-ruang.sh --rumah <uuid> [--terapkan --ketik <uuid>] [--simpan <direktori>]
#
# Sambungan lewat dua perintah psql, ditentukan lingkungan (bawaan sesuai VM DB):
#   SRC_PSQL  psql ke cadangan terpulih   (bawaan: docker exec -i -u postgres dompetku-pulih psql -d dompetku)
#   DST_PSQL  psql ke produksi, superuser (bawaan: docker exec -i -u postgres dompetku-postgres-1 psql -d dompetku)
#
# Aturan keselamatan (apa pun yang meragukan = berhenti, tidak ada yang ditulis):
#  - tabel dengan kolom space_id/user_id/household_id yang belum diputuskan di pulihkan-ruang.tabel = berhenti
#  - skema produksi dan cadangan harus sama persis (kolom tiap tabel); beda = berhenti
#  - ditolak: ruang arsip (Bersama yang sudah ditutup), ada foto struk, anggota yang akunnya sudah dihapus
#    atau sedang meminta hapus (akun terhapus tidak boleh hidup lagi), anggota cadangan != anggota produksi
#  - penulisan: session_replication_role=replica hanya di transaksi ini, salinan baris yang diganti disimpan
#    dulu, sidik jari isi (md5 semua baris) harus sama dengan cadangan, dan private.dq_run tidak boleh
#    punya pelanggaran error; ada yang beda = ROLLBACK semuanya
#  - skema auth tidak dipulihkan (kredensial, sesi, passkey)
# Kode keluar: 0 sukses; 2 argumen salah; 3 ditolak/berhenti sebelum menulis; 4 gagal saat menulis (rollback).
set -euo pipefail
umask 077
export LC_ALL=C

HERE=$(cd "$(dirname "$0")" && pwd)
LIST=${PULIH_TABEL:-$HERE/pulihkan-ruang.tabel}
SRC=${SRC_PSQL:-docker exec -i -u postgres dompetku-pulih psql -d dompetku}
DST=${DST_PSQL:-docker exec -i -u postgres dompetku-postgres-1 psql -d dompetku}

say() { printf 'pulihkan-ruang: %s\n' "$*" >&2; }
die() {
  say "BERHENTI: $1"
  exit "${2:-3}"
}
src() { $SRC -X -qtAv ON_ERROR_STOP=1 "$@"; }
dst() { $DST -X -qtAv ON_ERROR_STOP=1 "$@"; }

HID=''
APPLY=0
CONFIRM=''
KEEP=''
while (($#)); do
  case $1 in
    --rumah) HID=${2:-}; shift 2 ;;
    --terapkan) APPLY=1; shift ;;
    --ketik) CONFIRM=${2:-}; shift 2 ;;
    --simpan) KEEP=${2:-}; shift 2 ;;
    *) die "argumen tidak dikenal: $1" 2 ;;
  esac
done
UUID_RE='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
[[ $HID =~ $UUID_RE ]] || die '--rumah <uuid> wajib (huruf kecil)' 2
if ((APPLY)); then
  [[ $CONFIRM == "$HID" ]] || die 'menulis butuh --ketik <id rumah tangga yang sama, diketik ulang>' 2
  [[ -n $KEEP ]] || die 'menulis butuh --simpan <direktori> untuk salinan baris yang diganti' 2
fi

# --- daftar tabel -----------------------------------------------------------------------------------
declare -a KIND TABLE
while read -r k t _; do
  [[ -z $k || $k == '#'* ]] && continue
  case $k in rumah | hid | ruang | anggota | lewati) ;; *) die "jenis tidak dikenal di daftar: $k" 2 ;; esac
  [[ $t =~ ^[a-z_]+\.[a-z_0-9]+$ ]] || die "nama tabel tidak sah di daftar: $t" 2
  [[ $k == lewati ]] && continue
  KIND+=("$k")
  TABLE+=("$t")
done <"$LIST"

# Setiap tabel berkolom space_id/user_id/household_id harus ada di daftar (dipulihkan atau dilewati).
CATALOG="select table_schema||'.'||table_name from information_schema.columns c
  where table_schema in ('app','audit','beta','private','public') and column_name in ('space_id','user_id','household_id')
    and exists (select 1 from pg_tables t where t.schemaname=c.table_schema and t.tablename=c.table_name)
  group by 1 order by 1"
DECIDED=$(awk '!/^#/ && NF {print $2}' "$LIST" | sort -u)
for side in src dst; do
  while read -r t; do
    [[ -z $t ]] && continue
    grep -qxF "$t" <<<"$DECIDED" || die "tabel $t ($side) belum diputuskan di $(basename "$LIST")"
  done < <($side -c "$CATALOG")
done

# --- skema harus sama --------------------------------------------------------------------------------
COLQ="select string_agg(c.relname||'.'||a.attname||':'||format_type(a.atttypid,a.atttypmod), ',' order by c.relname, a.attnum)
  from pg_attribute a join pg_class c on c.oid=a.attrelid
  where c.relnamespace in ('app'::regnamespace, 'audit'::regnamespace) and c.relkind='r' and a.attnum>0 and not a.attisdropped"
[[ "$(src -c "$COLQ" | md5sum)" == "$(dst -c "$COLQ" | md5sum)" ]] ||
  die 'skema cadangan dan produksi beda (cadangan lebih tua dari migrasi?): tidak ada yang ditulis'

# --- rumah tangga, anggota, penolakan ----------------------------------------------------------------
[[ "$(src -c "select count(*) from app.households where id='$HID'")" == 1 ]] || die 'rumah tangga tidak ada di cadangan'
[[ "$(dst -c "select count(*) from app.households where id='$HID'")" == 1 ]] || die 'rumah tangga tidak ada di produksi (sudah dihapus? tidak dipulihkan)'

SPACES=$(src -c "select coalesce(string_agg(quote_literal(id::text)||'::uuid', ','), '') from app.spaces where household_id='$HID'")
DSPACES=$(dst -c "select coalesce(string_agg(quote_literal(id::text)||'::uuid', ','), '') from app.spaces where household_id='$HID'")
[[ -n $SPACES ]] || die 'rumah tangga di cadangan tanpa ruang'
MEM_Q="select coalesce(string_agg(quote_literal(user_id::text)||'::uuid', ',' order by user_id::text), '') from (select distinct user_id from app.space_members where space_id in (SPC)) m"
USERS=$(src -c "${MEM_Q//SPC/$SPACES}")
DUSERS=$(dst -c "${MEM_Q//SPC/${DSPACES:-null}}")
[[ -n $USERS ]] || die 'rumah tangga di cadangan tanpa anggota'
[[ $USERS == "$DUSERS" ]] || die 'anggota cadangan tidak sama dengan anggota produksi: tidak dipulihkan'
[[ "$(dst -c "select count(*) from auth.\"user\" where id in ($USERS)")" == "$(grep -o '::uuid' <<<"$USERS" | wc -l)" ]] ||
  die 'ada anggota yang akunnya sudah dihapus dari produksi: akun terhapus tidak boleh hidup lagi'
[[ "$(dst -c "select count(*) from app.account_closures where user_id in ($USERS)")" == 0 ]] ||
  die 'ada anggota yang sedang meminta hapus akun'
for side in src dst; do
  sp=$SPACES
  [[ $side == dst ]] && sp=$DSPACES
  [[ "$($side -c "select count(*) from app.spaces where id in ($sp) and closed_at is not null")" == 0 ]] ||
    die "ada ruang arsip di $side (Bersama yang sudah ditutup): tidak dipulihkan"
  [[ "$($side -c "select count(*) from app.entry_attachments where space_id in ($sp)")" == 0 ]] ||
    die "ada foto struk di $side: tidak dipulihkan (foto tidak ikut diperiksa sidik jarinya)"
done
[[ $SPACES == "$DSPACES" ]] || die 'ruang cadangan tidak sama dengan ruang produksi: tidak dipulihkan'

# --- predikat, kolom, sidik jari per tabel --------------------------------------------------------------
pred() {
  case $1 in
    rumah) echo "id = '$HID'::uuid" ;;
    hid) echo "household_id = '$HID'::uuid" ;;
    ruang) echo "space_id in ($SPACES)" ;;
    anggota) echo "user_id in ($USERS)" ;;
  esac
}
cols() { # kolom bukan-generated, dari cadangan
  src -c "select string_agg(quote_ident(attname), ',' order by attnum) from pg_attribute
    where attrelid='$1'::regclass and attnum>0 and not attisdropped and attgenerated=''"
}
fpsql() { # fpsql <tabel> <kolom> <predikat>: ekspresi SQL sidik jari (md5:jumlah baris)
  echo "select md5(coalesce(string_agg(r::text, E'\n' order by r::text), '')) || ':' || count(*) from (select $2 from $1 where $3) r"
}
fp() { # fp <psql-fn> <tabel> <kolom> <predikat>
  "$1" -c "$(fpsql "$2" "$3" "$4")"
}

printf '%-38s %8s %8s  %s\n' tabel cadangan produksi status
DIFF=0
declare -a FPS COLS FPC DFP
SEAT=''
for i in "${!TABLE[@]}"; do
  t=${TABLE[$i]}
  p=$(pred "${KIND[$i]}")
  c=$(cols "$t")
  COLS[i]=$c
  # Tempat pasangan yang dipesan (partner_seat_reserved) milik PRODUKSI: undangan yang dicabut sesudah cadangan
  # sudah melepas tempat itu, jadi kolom ini tidak dipulihkan dan tidak dibandingkan (undangan juga dilewati).
  fc=$c
  if [[ $t == app.households ]]; then
    fc=$(sed -e 's/,partner_seat_reserved//' -e 's/partner_seat_reserved,//' <<<"$c")
    SEAT=$(dst -c "select partner_seat_reserved from app.households where id='$HID'")
    [[ $SEAT == t || $SEAT == f ]] || die 'partner_seat_reserved produksi tidak terbaca'
  fi
  FPC[i]=$fc
  FPS[i]=$(fp src "$t" "$fc" "$p")
  d=$(fp dst "$t" "$fc" "$p")
  DFP[i]=$d
  st=sama
  [[ ${FPS[$i]} == "$d" ]] || { st=BEDA; DIFF=$((DIFF + 1)); }
  printf '%-38s %8s %8s  %s\n' "$t" "${FPS[$i]##*:}" "${d##*:}" "$st"
done
say "$DIFF tabel berbeda dari cadangan"
if ((!APPLY)); then
  say 'dry-run: tidak ada yang ditulis. Tambah --terapkan --ketik <id> --simpan <direktori> untuk mengganti.'
  exit 0
fi
((DIFF > 0)) || { say 'tidak ada yang perlu dipulihkan'; exit 0; }

# --- salinan baris yang akan diganti ---------------------------------------------------------------
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
OUT=$KEEP/$HID-$STAMP
mkdir -p "$OUT"
for i in "${!TABLE[@]}"; do
  t=${TABLE[$i]}
  dst -c "copy (select ${COLS[$i]} from $t where $(pred "${KIND[$i]}")) to stdout" >"$OUT/$t.tsv"
done
say "salinan baris produksi tersimpan di $OUT"

# --- satu transaksi ------------------------------------------------------------------------------------
SQL=$(mktemp)
trap 'rm -f "$SQL"' EXIT
{
  echo '\set ON_ERROR_STOP 1'
  echo 'begin;'
  echo "set local session_replication_role = replica;" # hanya transaksi ini
  echo "set local lock_timeout = '10s';"
  for i in "${!TABLE[@]}"; do
    echo "lock table ${TABLE[$i]} in share row exclusive mode;"
  done
  # Tulisan pengguna yang commit sesudah isi produksi dibaca (dan salinannya disimpan) tetapi sebelum kunci
  # ini terambil tidak boleh tertimpa tanpa salinan: isi produksi harus masih sama dengan yang dibaca tadi.
  for i in "${!TABLE[@]}"; do
    t=${TABLE[$i]}
    echo "do \$cur\$ begin if ($(fpsql "$t" "${FPC[$i]}" "$(pred "${KIND[$i]}")")) is distinct from '${DFP[$i]}' then raise exception 'produksi berubah sejak dibaca: $t'; end if; end \$cur\$;"
  done
  for ((i = ${#TABLE[@]} - 1; i >= 0; i--)); do
    echo "delete from ${TABLE[$i]} where $(pred "${KIND[$i]}");"
  done
  for i in "${!TABLE[@]}"; do
    echo "copy ${TABLE[$i]} (${COLS[$i]}) from stdin;"
    src -c "copy (select ${COLS[$i]} from ${TABLE[$i]} where $(pred "${KIND[$i]}")) to stdout"
    echo '\.'
  done
  echo "update app.households set partner_seat_reserved = '$SEAT' where id = '$HID'::uuid;"
  for i in "${!TABLE[@]}"; do
    t=${TABLE[$i]}
    want=${FPS[$i]}
    echo "do \$chk\$ begin if ($(fpsql "$t" "${FPC[$i]}" "$(pred "${KIND[$i]}")")) is distinct from '$want' then raise exception 'sidik jari beda: $t'; end if; end \$chk\$;"
  done
  echo "do \$dq\$ begin if exists (select 1 from private.dq_run() where severity = 'error' and violations > 0) then raise exception 'dq_run melaporkan pelanggaran sesudah pemulihan'; end if; end \$dq\$;"
  echo 'commit;'
} >"$SQL"
if $DST -X -q -f - <"$SQL"; then
  say "SELESAI: $DIFF tabel dipulihkan dalam satu transaksi. Jalankan dompetku-dq sekarang dan sebut di catatan operasi."
else
  say "GAGAL, semuanya di-rollback (produksi tidak berubah). Salinan ada di $OUT. Bila sebabnya 'produksi berubah sejak dibaca', ulangi dari dry-run."
  exit 4
fi
