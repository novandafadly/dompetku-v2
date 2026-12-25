import { DRAFT_KEY_PREFIX } from '@/lib/draft-key';
import type { CatatDraft } from './source';

/**
 * Isian Catat yang belum tersimpan (FE-01). Disimpan di `sessionStorage` per akun sebelum Simpan
 * dikirim, supaya sesi habis (redirect ke /masuk) atau aplikasi lama sesudah rilis tidak
 * menghilangkan isian. Hanya isian pengguna; tidak ada token atau kunci. Keluar membersihkannya
 * (`clearClientCaches`), perangkat bersama tidak menyimpan sisa akun lama.
 */
export { DRAFT_KEY_PREFIX };

const keyOf = (account: string) => `${DRAFT_KEY_PREFIX}${account}`;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

function str(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 400;
}

/** Bentuk isian dari storage tidak dipercaya: hanya kolom dikenal dan bertipe benar yang lolos. */
export function parseDraft(raw: unknown): CatatDraft | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const type = r.type === 'expense' || r.type === 'income' || r.type === 'transfer' ? r.type : null;
  if (type === null) return null;
  if (r.ruang !== 'pribadi' && r.ruang !== 'bersama') return null;
  if (!str(r.accountId) || r.accountId === '') return null;
  if (!str(r.clientId) || r.clientId === '') return null;
  if (!str(r.date) || !ISO.test(r.date)) return null;
  const amount = r.amount;
  if (
    amount !== null &&
    !(typeof amount === 'number' && Number.isSafeInteger(amount) && amount > 0)
  )
    return null;
  const d: CatatDraft = {
    type,
    amount,
    accountId: r.accountId,
    date: r.date,
    dateChosen: r.dateChosen === true,
    ruang: r.ruang,
    clientId: r.clientId,
  };
  if (str(r.categoryId)) d.categoryId = r.categoryId;
  if (str(r.counterAccountId)) d.counterAccountId = r.counterAccountId;
  if (str(r.description)) d.description = r.description;
  if (str(r.tripId)) d.tripId = r.tripId;
  if (r.reimbursable === true) d.reimbursable = true;
  if (r.toRuang === 'pribadi' || r.toRuang === 'bersama') d.toRuang = r.toRuang;
  if (str(r.sharedNote)) d.sharedNote = r.sharedNote;
  return d;
}

export function storeDraft(account: string, draft: CatatDraft): void {
  try {
    window.sessionStorage.setItem(keyOf(account), JSON.stringify(draft));
  } catch {
    // Storage diblokir atau penuh: Simpan tetap jalan tanpa cadangan.
  }
}

export function loadDraft(account: string): CatatDraft | null {
  try {
    const raw = window.sessionStorage.getItem(keyOf(account));
    return raw === null ? null : parseDraft(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function clearDraft(account: string): void {
  try {
    window.sessionStorage.removeItem(keyOf(account));
  } catch {
    // Abaikan.
  }
}
