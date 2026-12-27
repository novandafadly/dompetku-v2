'use client';

import { newClientId } from '@/features/catat/client-id';
import { clearDraft, loadDraft, storeDraft } from '@/features/catat/draft-store';
import { isStaleDeploy } from '@/features/catat/stale';
import { savedToast } from '@/features/catat/saved-toast';
import type {
  CatatOptions,
  CatatSource,
  FreeTextOutcome,
  ReceiptAttachOutcome,
  ReceiptPrepareOutcome,
  ReceiptReadErrorCode,
  ReceiptReadOutcome,
  ReceiptReadPreview,
  SaveOutcome,
} from '@/features/catat/source';
import type { AccountVM, CategoryVM, Ruang } from '@/features/ledger/types';
import type { SaveCatatInput } from '../_actions/inputs';
import { catatOptions, logCatatEvent, saveCatat, suggestFor } from '../_actions/catat';
import { parseFreeTextAction } from '../_actions/catat-ai';
import { moveTargetsAction, voidEntryAction } from '../_actions/entri';
import { createSplitAction, voidSplitAction } from '../_actions/patungan';
import { savedToast as splitSavedToast } from '@/features/ledger/patungan-copy';

/**
 * Sumber Catat mode nyata (modul klien): hanya referensi Server Action dari `_actions/*`, tidak
 * pernah `server/**`. Opsi ruang awal datang dari props layout (data ruang ini saja); ruang lain
 * diminta lewat `catatOptions` saat pindah ruang di sheet (Review Focus 4). Dipasang di shell
 * nyata oleh Task 14.
 */

const SUGGESTIONS = 6;

/** Batas klien baca struk: lebih panjang dari dua penyedia (2 x 20 detik) agar galat server menang. */
const READ_TIMEOUT_MS = 50_000;

const READ_CODES: readonly ReceiptReadErrorCode[] = [
  'invalid_image',
  'file_too_large',
  'not_configured',
  'quota_exceeded',
  'rate_limited',
  'unreadable',
  'network',
];

/**
 * Kirim foto yang SUDAH disiapkan (digambar ulang, tanpa EXIF) ke rute baca. Dipanggil hanya dari
 * tombol "Baca struk"; memilih foto saja tidak pernah memanggil ini.
 */
async function readReceiptRequest(ruang: Ruang, photo: Blob): Promise<ReceiptReadOutcome> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return { ok: false, code: 'offline' };
  try {
    const res = await fetch(`/${ruang}/baca-struk`, {
      method: 'POST',
      body: photo,
      headers: { 'content-type': photo.type || 'application/octet-stream' },
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as {
      preview?: ReceiptReadPreview;
      error?: string;
      quota?: { used: number; limit: number; remaining: number; exhausted: boolean };
    };
    if (res.ok && body.preview !== undefined) return { ok: true, preview: body.preview };
    const code = READ_CODES.find((c) => c === body.error) ?? 'network';
    return { ok: false, code, ...(body.quota === undefined ? {} : { quota: body.quota }) };
  } catch {
    return { ok: false, code: 'network' };
  }
}

async function attachReceiptRequest(
  ruang: Ruang,
  entryId: string,
  photo: Blob,
): Promise<ReceiptAttachOutcome> {
  try {
    const form = new FormData();
    form.set('file', photo, 'struk.jpg');
    const res = await fetch(`/${ruang}/transaksi/${encodeURIComponent(entryId)}/struk`, {
      method: 'POST',
      body: form,
    });
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return { ok: false, code: body.error ?? 'error' };
  } catch {
    return { ok: false, code: 'network' };
  }
}

export interface RealCatatSourceArgs {
  /** Ruang halaman; opsinya sudah dimuat server untuk layout. */
  ruang: Ruang;
  /** Tanpa `options`, tidak ada ruang yang dianggap sudah dimuat: semuanya diminta lewat `catatOptions`. */
  options?: CatatOptions;
  ruangLabel: Record<Ruang, string>;
  /** Kunci akun untuk cadangan isian (FE-01); tanpa itu tidak ada cadangan. */
  accountKey?: string;
}

/** Fetch Server Action putus; `stale` bila server tidak mengenal action (klien dari rilis lama). */
function failed(e: unknown): SaveOutcome {
  return isStaleDeploy(e)
    ? { ok: false, code: 'network', stale: true }
    : { ok: false, code: 'network' };
}

/**
 * Janji yang baru berjalan saat pertama kali ditunggu (`then`/`catch`/`finally`); sesudahnya
 * semua penunggu berbagi satu hasil.
 */
function deferred<T>(start: () => Promise<T>): Promise<T> {
  let started: Promise<T> | undefined;
  const run = () => (started ??= start());
  return {
    then: (onFulfilled, onRejected) => run().then(onFulfilled, onRejected),
    catch: (onRejected) => run().catch(onRejected),
    finally: (onFinally) => run().finally(onFinally),
    [Symbol.toStringTag]: 'Promise',
  };
}

export function realCatatSource({
  ruang,
  options,
  ruangLabel,
  accountKey,
}: RealCatatSourceArgs): CatatSource {
  const loaded = new Map<Ruang, CatatOptions>(options === undefined ? [] : [[ruang, options]]);
  const frozen = new Map<string, Promise<CategoryVM[]>>();
  // Dompet tujuan antar ruang (S7-C1), per ruang tujuan, hanya selama sesi sheet ini. Dimuat saat
  // halaman "Ruang lain…" dibuka (R27): data Pribadi untuk pemanggil di rute Bersama tidak lewat
  // props RSC, URL, atau cache bersama.
  const targets = new Map<Ruang, Promise<AccountVM[]>>();

  const optionsOf = async (r: Ruang): Promise<CatatOptions> => {
    const have = loaded.get(r);
    if (have) return have;
    const res = await catatOptions(r);
    if (!res.ok) throw new Error(res.error.code);
    loaded.set(r, res.value);
    return res.value;
  };

  const fetchChips = async (
    r: Ruang,
    type: 'income' | 'expense',
    hour: number,
  ): Promise<CategoryVM[]> => {
    const { categories } = await optionsOf(r);
    const active = categories.filter((c) => c.type === type && !c.archived);
    try {
      const res = await suggestFor(r, { type, hour });
      if (res.ok) {
        const byId = new Map(active.map((c) => [c.id, c]));
        return res.value
          .map((id) => byId.get(id))
          .filter((c): c is CategoryVM => c !== undefined)
          .slice(0, SUGGESTIONS);
      }
    } catch {
      // Saran gagal: chip tetap ada (kategori pertama), Catat tidak terhalang.
    }
    return active.slice(0, SUGGESTIONS);
  };

  /** `api.create_split` lewat action; bagian anggota lain dikirim bila dipilih (Σ dijaga SQL). */
  const saveSplit = async (
    d: Parameters<CatatSource['save']>[0] & { amount: number },
    split: NonNullable<Parameters<CatatSource['save']>[0]['split']>,
  ): Promise<SaveOutcome> => {
    const people = loaded.get('bersama')?.split;
    if (people === undefined) return { ok: false, code: 'split_needs_partner' };
    const shares =
      split.partnerShare === undefined
        ? undefined
        : [
            { userId: people.partner.id, amount: split.partnerShare },
            // Pratinjau satu pengurangan; SQL menolak Σ ≠ nominal (`invalid shares`).
            { userId: people.me.id, amount: d.amount - split.partnerShare },
          ];
    try {
      const res = await createSplitAction('bersama', {
        clientId: d.clientId,
        accountId: split.accountId,
        amount: d.amount,
        categoryId: d.categoryId ?? '',
        ...(d.dateChosen ? { occurredOn: d.date } : {}),
        ...(d.description === undefined ? {} : { description: d.description }),
        ...(shares === undefined ? {} : { shares }),
        ...(d.tripId === undefined ? {} : { tripId: d.tripId }),
        allowNegative: d.allowNegative,
      });
      if (!res.ok) {
        return res.error.field === undefined
          ? { ok: false, code: res.error.code }
          : { ok: false, code: res.error.code, field: res.error.field };
      }
      const wallet = loaded.get('pribadi')?.accounts.find((a) => a.id === split.accountId)?.name;
      const theirs = res.value.shares.find((s) => s.userId === people.partner.id)?.amount ?? 0;
      return {
        ok: true,
        entryId: res.value.expenseEntryId,
        version: 1,
        replayed: res.value.replayed,
        splitId: res.value.splitId,
        toast: splitSavedToast(
          res.value.amount,
          wallet ?? 'dompet pribadi',
          people.partner.name,
          theirs,
        ),
      };
    } catch (e) {
      // Fetch Server Action putus: "Coba lagi" dengan clientId yang sama.
      return failed(e);
    }
  };

  const base: CatatSource = {
    ruangLabel,
    options(r) {
      return loaded.get(r) ?? optionsOf(r);
    },
    chips(r, type, hour) {
      // Sekali per (ruang, jenis) lalu dibekukan: posisi chip tidak berubah selama sheet terbuka.
      const key = `${r}:${type}`;
      let got = frozen.get(key);
      if (got === undefined) {
        // Ditunda sampai ada yang menunggu hasilnya: `useCatat` memanggil `chips` saat render
        // pertama, dan render yang belum di-commit bisa diulang React. Permintaan jaringan di sana
        // membuat setiap jawaban memicu render ulang yang meminta lagi (banjir `suggestFor`).
        got = deferred(() =>
          fetchChips(r, type, hour).catch((e: unknown) => {
            // Opsi ruang gagal dimuat: jangan bekukan penolakan, permintaan berikutnya mencoba lagi.
            frozen.delete(key);
            throw e;
          }),
        );
        frozen.set(key, got);
      }
      return got;
    },
    spaceTransferTargets(toRuang) {
      let got = targets.get(toRuang);
      if (got === undefined) {
        // Ruang sumber = kebalikan tujuan (hanya dua ruang): action memuat dompet ruang tujuan.
        const from: Ruang = toRuang === 'pribadi' ? 'bersama' : 'pribadi';
        got = moveTargetsAction(from, toRuang, true).then((res) => {
          if (!res.ok) throw new Error(res.error.code);
          return res.value.accounts;
        });
        targets.set(toRuang, got);
        got.catch(() => {
          // Gagal tidak dibekukan: pembukaan halaman berikutnya mencoba lagi.
          targets.delete(toRuang);
        });
      }
      return got;
    },
    async prepareReceipt(file): Promise<ReceiptPrepareOutcome> {
      // Dimuat malas: kode pengecil foto tidak ikut bundel awal.
      const { browserEnv, siapkanStruk } = await import('@/features/transaksi/struk-siapkan');
      const env = browserEnv();
      if (env === null) return { ok: false, error: 'unsupported' };
      const out = await siapkanStruk(file, env);
      return out.ok ? { ok: true, blob: out.blob } : { ok: false, error: out.error };
    },
    async readReceipt(r, photo): Promise<ReceiptReadOutcome> {
      return readReceiptRequest(r, photo);
    },
    async attachReceipt(r, entryId, photo): Promise<ReceiptAttachOutcome> {
      return attachReceiptRequest(r, entryId, photo);
    },
    async parseFreeText(r, text): Promise<FreeTextOutcome> {
      try {
        const res = await parseFreeTextAction(r, { text });
        if (!res.ok) {
          return res.error.code === 'invalid'
            ? { ok: false, code: 'empty' }
            : { ok: false, code: 'network' };
        }
        return res.value;
      } catch {
        return { ok: false, code: 'network' };
      }
    },
    async save(d): Promise<SaveOutcome> {
      if (d.amount === null) return { ok: false, code: 'invalid', field: 'amount' };
      // Bagi tagihan (S12-CT1): pengeluaran Bersama dibayar dari dompet Pribadi pembayar.
      if (d.split !== undefined && d.type === 'expense' && d.ruang === 'bersama') {
        return saveSplit({ ...d, amount: d.amount }, d.split);
      }
      const common = {
        clientId: d.clientId,
        amount: d.amount,
        // Tanggal tidak dipilih = server memakai app.today() (tanggal klien bisa basi).
        ...(d.dateChosen ? { occurredOn: d.date } : {}),
        ...(d.description === undefined ? {} : { description: d.description }),
        allowNegative: d.allowNegative,
      };
      const crossTo = d.type === 'transfer' ? d.toRuang : undefined;
      const input: SaveCatatInput =
        crossTo !== undefined
          ? {
              kind: 'space_transfer',
              toRuang: crossTo,
              fromAccountId: d.accountId,
              toAccountId: d.counterAccountId ?? '',
              ...(d.sharedNote === undefined ? {} : { sharedNote: d.sharedNote }),
              ...common,
            }
          : d.type === 'transfer'
            ? {
                kind: 'transfer',
                fromAccountId: d.accountId,
                toAccountId: d.counterAccountId ?? '',
                ...common,
              }
            : {
                kind: d.type,
                accountId: d.accountId,
                categoryId: d.categoryId ?? '',
                ...(d.type === 'expense' && d.reimbursable === true ? { reimbursable: true } : {}),
                ...(d.type === 'expense' && d.tripId !== undefined ? { tripId: d.tripId } : {}),
                ...common,
              };
      try {
        const res = await saveCatat(d.ruang, input);
        if (!res.ok) {
          return res.error.field === undefined
            ? { ok: false, code: res.error.code }
            : { ok: false, code: res.error.code, field: res.error.field };
        }
        const accounts = loaded.get(d.ruang)?.accounts ?? [];
        const name = (id: string | undefined) => accounts.find((a) => a.id === id)?.name ?? '';
        return {
          ok: true,
          ...res.value,
          toast: savedToast(
            ruangLabel[d.ruang],
            d.amount,
            d.type,
            name(d.accountId),
            name(d.counterAccountId),
            {
              ...(crossTo === undefined ? {} : { toRuang: ruangLabel[crossTo] }),
              reimbursable: d.type === 'expense' && d.reimbursable === true,
            },
          ),
        };
      } catch (e) {
        // Fetch Server Action putus (offline, server mati): "Coba lagi" dengan clientId yang sama.
        return failed(e);
      }
    },
    track({ ruang: r, ...e }) {
      // Kirim-dan-lupakan: tidak ditunggu, tidak pernah melempar ke UI (nilai kembali void).
      try {
        logCatatEvent(r, e).catch(() => undefined);
      } catch {
        // Referensi action gagal dipanggil (mis. fetch tidak tersedia): telemetri diam.
      }
    },
    async undo({ entryId, version, ruang: r, splitId }) {
      try {
        if (splitId !== undefined) {
          const res = await voidSplitAction('bersama', { clientId: newClientId(), splitId });
          return res.ok;
        }
        const res = await voidEntryAction(r, {
          clientId: newClientId(),
          entryId,
          expectedVersion: version,
        });
        return res.ok;
      } catch {
        return false;
      }
    },
  };
  if (accountKey === undefined) return base;
  const saveNow = base.save.bind(base);
  return {
    ...base,
    async save(d) {
      // Cadangan isian sebelum dikirim: sesi habis (redirect) atau aplikasi lama tidak menghilangkannya.
      storeDraft(accountKey, d);
      const out = await saveNow(d);
      // Jawaban server sudah datang (berhasil atau ditolak): cadangan tidak diperlukan lagi.
      if (out.ok || (out.code !== 'network' && out.stale !== true)) clearDraft(accountKey);
      return out;
    },
    recoverDraft: () => loadDraft(accountKey),
    dropDraft: () => {
      clearDraft(accountKey);
    },
  };
}
