import 'server-only';
import type { LedgerErrorCode } from '@/features/ledger/types';
import { domainError } from '../db';

/**
 * Pemetaan galat `api.*` (BSD §9.2) ke kode UI (`LedgerErrorCode`).
 * `null` = bukan galat domain/jaringan: pemanggil melempar ulang (error boundary).
 * Log tidak pernah memuat argumen SQL, `detail`, nominal, atau deskripsi: hanya SQLSTATE dan
 * pesan bila pesannya kode mesin (`[a-z_]`).
 */
export interface LedgerError {
  code: LedgerErrorCode;
  field?: string;
}

/** DK422 yang punya layar/teks sendiri di UI; DK422 lain = `unknown`. */
const RULES = new Set<LedgerErrorCode>([
  'saldo_negatif',
  'before_opening',
  // 0169: Smart Import CSV, penolakan yang disebut barisnya di pratinjau.
  'import_opening_negative',
  'import_balance_negative',
  'import_counter_not_open',
  'import_date_invalid',
  'account_archived',
  'category_archived',
  'category_depth',
  'restore_window_closed',
  // S7: dompet, transfer antar ruang, talangan, pindah ruang (salinan bingkai S7 Task 1).
  'balance_not_zero',
  'cross_space_not_allowed',
  'cross_space_kantor',
  'not_reimbursable',
  'reimbursement_exceeds',
  'reimbursement_exists',
  // 0153: Kas Terpisah.
  'not_kas',
  'kas_to_kas',
  'kas_mismatch',
  'kas_in_use',
  // 0154: Pengaturan.
  'partner_exists',
  // 0175: keluar dari Bersama.
  'space_archived',
  'already_paired',
  'no_partner',
  'entry_moved',
  'kind_not_movable',
  'not_creator',
  // S9: anggaran dan tagihan (bingkai S9 "Salinan galat S9"; pesan DB tanpa nominal).
  'obligation_double',
  'category_in_obligation',
  'category_not_root',
  // S10: anggaran rincian (0125).
  'parent_budget_required',
  'sub_exceeds_parent',
  'sub_not_wajib',
  // S10: ekspor (0127).
  'export_too_large',
  'already_posted',
  'bill_archived',
  'bill_account_kantor',
  // S11: utang/piutang dan kontak (0130–0131); DK404 debt_not_found/contact_not_found = not_found.
  'debt_personal_only',
  'contact_name_taken',
  'contact_archived',
  'debt_deleted',
  'payment_exceeds',
  'payment_before_opened',
  'debt_account_kantor',
  'debt_principal_locked',
  // S12: dompet Trading di ruang Bersama ditolak (0134).
  'pocket_personal_only',
  // S12: bagi tagihan Bersama (0136); DK404 split_not_found/settlement_not_found = not_found.
  'split_shared_only',
  'split_needs_partner',
  'split_account_invalid',
  'split_locked',
  'split_unsettled',
  'split_member_left',
  'settlement_received',
  'settlement_voided',
  'settlement_not_received',
  // S13: tujuan tabungan (0137–0138); DK404 goal_not_found/account_not_found = not_found.
  'goal_target_past',
  'goal_not_active',
  'goal_not_reached',
  'account_has_goal',
  'goal_pocket_invalid',
  // 0164: porsi setoran Tujuan Bersama (DK409 goal_shares_changed dipetakan di toLedgerError).
  'goal_not_shared',
  'share_members_invalid',
  // S14: aset non-saham dan dompet saham (0140–0143); DK400 asset_kind_invalid = invalid (field asset_kind).
  'asset_negative',
  'asset_account_invalid',
  'stock_account_trade_only',
  'before_latest_entry',
  'account_has_holdings',
  // S14 Task 10: saham (0143); DK400 ticker_invalid/price_invalid = invalid (kolom ticker/close),
  // DK404 holding_not_found/trade_not_found = not_found.
  'insufficient_shares',
  'trade_not_latest',
  'price_spike_unconfirmed',
  // S15: trip (0147–0148); DK404 trip_not_found = not_found.
  'trip_archived',
  'trip_entry_invalid',
  'trip_limit',
  // 0170: Review berdua; DK409 agreement_changed dipetakan di toLedgerError.
  'agreement_not_together',
  'agreement_own_proposal',
  'agreement_period',
  'agreement_shared_only',
]);

/**
 * Indeks unik nama aktif: kategori (0100), dompet (0109), dan trip (0146). Nama indeks = kontrak; 23505 dari
 * indeks lain tetap `unknown`.
 */
const NAME_INDEXES = new Set([
  'categories_name_unique',
  'accounts_name_unique',
  // S15: nama trip aktif unik per ruang (0146).
  'trips_name_unique',
]);

const MACHINE_CODE = /^[a-z_]{1,64}$/;

/** Kode errno Node untuk koneksi yang gagal/putus. */
const NETWORK_ERRNO = new Set([
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ECONNRESET',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

/**
 * Pesan pg/pg-pool tanpa `code`: pool habis (`connectionTimeoutMillis`) dan koneksi terputus.
 * Dicocokkan di awal pesan saja agar teks bebas lain tidak ikut.
 */
const NETWORK_MESSAGE =
  /^(timeout exceeded when trying to connect|Connection terminated(?: unexpectedly| due to connection timeout)?$|Client has encountered a connection error)/;

function isNetwork(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  const { code, message } = e as { code?: unknown; message?: unknown };
  if (typeof code === 'string') {
    if (NETWORK_ERRNO.has(code)) return true;
    // SQLSTATE kelas 08 (connection exception) dan 57P01..57P03 (server dimatikan/belum siap).
    if (/^08[0-9A-Z]{3}$/.test(code) || /^57P0[1-3]$/.test(code)) return true;
  }
  return typeof message === 'string' && NETWORK_MESSAGE.test(message);
}

function logUnmapped(code: string, message: string): void {
  const safe = MACHINE_CODE.test(message) ? message : '(pesan disembunyikan)';
  console.error(`[ledger] galat domain tak terpetakan: ${code} ${safe}`);
}

export function toLedgerError(e: unknown): LedgerError | null {
  const d = domainError(e);
  if (d) {
    switch (d.code) {
      case 'DK409':
        // S13: tujuan aktif kedua pada dompet yang sama punya teks sendiri; DK409 lain = bentrok versi.
        if (d.message === 'goal_shares_changed') return { code: 'goal_shares_changed' };
        // 0170: usulan/kesepakatan yang dilihat klien sudah berganti.
        if (d.message === 'agreement_changed') return { code: 'agreement_changed' };
        // 0164: versi tujuan yang dilihat klien sudah berlalu (pasangan/tab lain mengubahnya lebih dulu).
        if (d.message === 'goal_changed') return { code: 'goal_changed' };
        // 0169: Smart Import CSV (#136): duplikat berkas, konfirmasi impor ulang, blokir batal jika diedit.
        if (d.message === 'import_file_duplicate') return { code: 'import_file_duplicate' };
        if (d.message === 'import_previously_voided') return { code: 'import_previously_voided' };
        if (d.message === 'import_batch_modified') return { code: 'import_batch_modified' };
        if (d.message === 'import_opening_in_use') return { code: 'import_opening_in_use' };
        return { code: d.message === 'goal_exists' ? 'goal_exists' : 'conflict' };
      case 'DK410':
        return { code: 'idem_mismatch' };
      case 'DK401':
        // Sesi DB kosong di tengah aksi: ke UI tetap `not_found` (disamarkan), tetapi dicatat
        // karena `withUser` selalu mengisi pengguna, jadi DK401 berarti anomali, bukan kebiasaan.
        console.error('[ledger] sesi DB kosong di tengah aksi: DK401');
        return { code: 'not_found' };
      case 'DK404':
        return { code: 'not_found' };
      case 'DK400': {
        const detail = (e as { detail?: unknown }).detail;
        return typeof detail === 'string' && MACHINE_CODE.test(detail)
          ? { code: 'invalid', field: detail }
          : { code: 'invalid' };
      }
      case '23505': {
        const constraint = (e as { constraint?: unknown }).constraint;
        if (typeof constraint === 'string' && NAME_INDEXES.has(constraint)) {
          return { code: 'name_taken' };
        }
        break;
      }
      case 'DK422':
        // Talangan di luar pengeluaran Pribadi: galat input kolom `reimbursable`, sama dengan
        // penolakan saveCatat sebelum DB (UI tidak menawarkan toggle itu di sana).
        if (d.message === 'reimbursable_personal_expense_only') {
          return { code: 'invalid', field: 'reimbursable' };
        }
        if (RULES.has(d.message as LedgerErrorCode)) return { code: d.message as LedgerErrorCode };
        // Hapus/pulihkan utang tanpa versi (S11): keadaan sudah berubah di tab lain = muat ulang.
        // S15: entri dibatalkan di tab lain sebelum ditandai/diubah (set_entries_trip, update_entry).
        if (
          d.message === 'already_voided' ||
          d.message === 'not_voided' ||
          d.message === 'entry_voided'
        ) {
          return { code: 'conflict' };
        }
        break;
    }
    // DK500, DK422 lain, 23505, DKnnn baru: bug atau invarian, bukan keadaan UI.
    logUnmapped(d.code, d.message);
    return { code: 'unknown' };
  }
  if (isNetwork(e)) return { code: 'network' };
  return null;
}

/**
 * Keanggotaan ruang hilang atau sesi DB kosong di tengah request (`DK401` dari `require_user`,
 * `DK404 space_not_found` dari `app.assert_member`). Loader page mengubahnya menjadi 404
 * (`notFound()`), bukan layar gagal muat (`*Failed`).
 */
export function isSpaceNotFoundError(e: unknown): boolean {
  const d = domainError(e);
  if (d === null) return false;
  return d.code === 'DK401' || (d.code === 'DK404' && d.message === 'space_not_found');
}
