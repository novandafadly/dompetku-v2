'use client';

import { formatRupiah, shortDateLabel, type IsoDate } from '@dompetku/domain';
import type { Route } from 'next';
import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { BackLink } from '@/components/ui/back-link';
import { Button, buttonClass } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/state';
import { card, fieldBox, heroCard, rowDivider } from '@/components/ui/styles';
import {
  CSV_IMPORT_MAX_BYTES,
  CSV_IMPORT_MAX_ROWS,
  SAMPLE_CSV_FILENAME,
  buildSampleCsv,
  computeCsvHash,
  parseSyntheticCsv,
  splitRowsByWallet,
} from '@/features/impor-csv/parser';
import type {
  ColumnMapping,
  CommitCsvImportResult,
  CsvDateOrder,
  CsvImportBatchVM,
  CsvPreviewResult,
  CsvSelectionSummary,
  ParsedHeldRow,
  ParsedInvalidRow,
  ParsedValidRow,
} from '@/features/impor-csv/types';
import type { AccountVM, CategoryVM, LedgerErrorCode, Ruang } from '@/features/ledger/types';
import { PageHeader } from '@/features/shell/page-header';
import {
  commitCsvImportAction,
  listCsvImportsAction,
  previewCsvImportAction,
  summarizeCsvSelectionAction,
  voidCsvImportAction,
} from '../_actions/impor-csv';

type Step = 1 | 2 | 3 | 4 | 5 | 6;

interface RowChoice {
  included: boolean;
  categoryId: string;
  asTransfer: boolean;
  counterAccountId: string;
}

const STEP_LABELS: { step: Step; label: string }[] = [
  { step: 1, label: 'Unggah' },
  { step: 2, label: 'Kolom' },
  { step: 3, label: 'Pratinjau' },
  { step: 4, label: 'Kategori' },
  { step: 5, label: 'Simpan' },
  { step: 6, label: 'Selesai' },
];

function errorCopy(code: LedgerErrorCode): string {
  switch (code) {
    case 'import_file_duplicate':
      return 'Berkas identik ini sudah pernah diimpor dan masih aktif di dompet tujuan.';
    case 'import_previously_voided':
      return 'Berkas ini pernah diimpor lalu dibatalkan. Centang konfirmasi impor ulang untuk melanjutkan.';
    case 'import_batch_modified':
      return 'Sebagian transaksi dari impor ini sudah diubah atau dibatalkan terpisah. Periksa transaksi terkait sebelum membatalkan massal.';
    case 'import_opening_in_use':
      return 'Tidak bisa dibatalkan: sudah ada catatan lain yang bergantung pada tanggal buka dompet yang baru. Hapus atau pindahkan catatan itu dulu.';
    case 'import_opening_negative':
      return 'Impor ditolak: saldo awal dompet akan menjadi minus. Periksa baris sebelum tanggal buka dompet.';
    case 'import_balance_negative':
      return 'Impor ditolak karena ada baris yang membuat saldo dompet menjadi minus.';
    case 'import_counter_not_open':
      return 'Impor ditolak: ada transfer ke dompet lawan yang belum dibuka pada tanggal itu.';
    case 'import_date_invalid':
      return 'Impor ditolak: ada tanggal di luar rentang yang diizinkan (sejak 2000 sampai hari ini).';
    case 'saldo_negatif':
      return 'Impor ditolak karena akan membuat saldo dompet menjadi negatif.';
    case 'before_opening':
      return 'Ada transaksi bertanggal lebih awal daripada tanggal pembukaan dompet.';
    case 'account_archived':
    case 'category_archived':
      return 'Dompet atau kategori yang dipilih sudah diarsipkan.';
    case 'not_found':
      return 'Dompet, kategori, atau kelompok impor tidak ditemukan di ruang ini.';
    case 'network':
      return 'Koneksi terputus. Aman dicoba lagi, transaksi tidak akan tercatat dua kali.';
    case 'invalid':
      return 'Data impor tidak valid. Periksa kembali kolom dan pilihan kategori.';
    default:
      return 'Terjadi kendala saat memproses impor. Coba lagi beberapa saat.';
  }
}

function makeUuid(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }
  // Peramban lama tanpa randomUUID: UUID v4 acak dari getRandomValues, tidak pernah UUID tetap
  // (UUID tetap membuat dua impor berbeda dianggap permintaan yang sama).
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function formatShortDate(iso: string): string {
  try {
    return shortDateLabel(iso);
  } catch {
    return iso;
  }
}

export function ImporCsvClient({
  ruang,
  today,
  backHref,
  accounts,
  categories,
  initialBatches,
}: {
  ruang: Ruang;
  today: IsoDate;
  backHref: Route;
  accounts: AccountVM[];
  categories: CategoryVM[];
  initialBatches: CsvImportBatchVM[];
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<Step>(1);
  const [accountId, setAccountId] = useState<string>(accounts[0]?.id ?? '');
  const [fileName, setFileName] = useState<string>('');
  const [rawCsv, setRawCsv] = useState<string>('');
  const [fileHash, setFileHash] = useState<string>('');
  const [dateOrder, setDateOrder] = useState<CsvDateOrder>('dmy');
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<ColumnMapping>({
    dateCol: 0,
    descriptionCol: 1,
    debitCol: 2,
    creditCol: 3,
    amountCol: null,
    referenceCol: null,
  });
  const [amountMode, setAmountMode] = useState<'split' | 'signed'>('split');
  const [hasAmbiguousDates, setHasAmbiguousDates] = useState<boolean>(false);
  const [sourceFormat, setSourceFormat] = useState<'synthetic' | 'sakuvo_export'>('synthetic');

  const [invalidRows, setInvalidRows] = useState<ParsedInvalidRow[]>([]);
  const [heldRows, setHeldRows] = useState<ParsedHeldRow[]>([]);
  const [excludeInvalidAck, setExcludeInvalidAck] = useState<boolean>(false);
  const [preview, setPreview] = useState<CsvPreviewResult | null>(null);
  const [choices, setChoices] = useState<Record<number, RowChoice>>({});
  const [bulkExpenseCat, setBulkExpenseCat] = useState<string>('');
  const [bulkIncomeCat, setBulkIncomeCat] = useState<string>('');

  const [selectionSummary, setSelectionSummary] = useState<CsvSelectionSummary | null>(null);
  const [commitClientId, setCommitClientId] = useState<string>('');
  const [allowReimportVoided, setAllowReimportVoided] = useState<boolean>(false);
  const [commitResult, setCommitResult] = useState<CommitCsvImportResult | null>(null);

  const [batches, setBatches] = useState<CsvImportBatchVM[]>(initialBatches);
  const [busy, setBusy] = useState<boolean>(false);
  const [voidingId, setVoidingId] = useState<string | null>(null);
  const [confirmVoidId, setConfirmVoidId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense'),
    [categories],
  );
  const incomeCategories = useMemo(
    () => categories.filter((c) => c.type === 'income'),
    [categories],
  );
  const otherAccounts = useMemo(
    () => accounts.filter((a) => a.id !== accountId),
    [accounts, accountId],
  );

  const selectedRows = useMemo(() => {
    if (!preview) return [];
    return preview.rows.filter((r) => choices[r.rowNumber]?.included === true);
  }, [preview, choices]);

  const missingCategoryCount = useMemo(() => {
    return selectedRows.filter((r) => {
      const ch = choices[r.rowNumber];
      if (!ch) return true;
      if (ch.asTransfer) return !ch.counterAccountId;
      return !ch.categoryId;
    }).length;
  }, [selectedRows, choices]);

  function resetWizard() {
    setStep(1);
    setFileName('');
    setRawCsv('');
    setFileHash('');
    setHeaders([]);
    setInvalidRows([]);
    setHeldRows([]);
    setExcludeInvalidAck(false);
    setPreview(null);
    setChoices({});
    setSelectionSummary(null);
    setCommitClientId('');
    setAllowReimportVoided(false);
    setCommitResult(null);
    setErrorMsg(null);
    setNoticeMsg(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  /** Ekspor multi-dompet: baris dompet lain ditahan; sisanya masuk ke dompet tujuan. */
  function applyWalletSplit(
    valid: ParsedValidRow[],
    held: ParsedHeldRow[],
    targetAccId: string,
  ): ParsedValidRow[] {
    const target = accounts.find((a) => a.id === targetAccId);
    const split = splitRowsByWallet(valid, target?.name ?? '');
    setHeldRows([...held, ...split.held]);
    return split.valid;
  }

  async function runPreviewOnServer(
    validRows: ParsedValidRow[],
    hash: string,
    format: 'synthetic' | 'sakuvo_export',
    targetAccId: string,
  ): Promise<boolean> {
    if (validRows.length === 0) {
      setErrorMsg('Tidak ada baris transaksi valid yang dapat dipratinjau.');
      return false;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await previewCsvImportAction(ruang, {
        accountId: targetAccId,
        fileHash: hash,
        sourceFormat: format,
        rows: validRows.map((r) => ({
          rowNumber: r.rowNumber,
          occurredOn: r.occurredOn,
          description: r.description,
          kind: r.kind,
          amount: r.amount,
          reference: r.reference,
          sourceCategoryName: r.sourceCategoryName,
          sourceIsTransfer: r.sourceIsTransfer,
        })),
      });
      if (!res.ok) {
        setErrorMsg(errorCopy(res.error.code));
        return false;
      }
      setPreview(res.value);
      const nextChoices: Record<number, RowChoice> = {};
      for (const row of res.value.rows) {
        // Tanpa tebakan: kategori terisi hanya bila nama kategori pada ekspor persis sama.
        nextChoices[row.rowNumber] = {
          included: row.defaultIncluded,
          categoryId: row.suggestedCategoryId ?? '',
          asTransfer: false,
          counterAccountId: row.transferCandidate?.matchedWalletId ?? '',
        };
      }
      setChoices(nextChoices);
      setAllowReimportVoided(false);
      setCommitClientId(makeUuid());
      return true;
    } catch {
      setErrorMsg(errorCopy('network'));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function processCsvText(
    text: string,
    name: string,
    opts?: {
      overrideMapping?: ColumnMapping;
      overrideOrder?: CsvDateOrder;
      forcePreview?: boolean;
    },
  ) {
    setErrorMsg(null);
    setNoticeMsg(null);
    const order = opts?.overrideOrder ?? dateOrder;
    const parsed = parseSyntheticCsv(text, {
      maxDate: today,
      dateOrder: order,
      mapping: opts?.overrideMapping,
    });
    const hash = await computeCsvHash(text);
    setRawCsv(text);
    setFileName(name);
    setFileHash(hash);

    if (!parsed.ok) {
      if (parsed.code === 'invalid_header' && parsed.headers && parsed.headers.length >= 3) {
        setHeaders(parsed.headers);
        setMapping({
          dateCol: 0,
          descriptionCol: 1,
          debitCol: parsed.headers.length >= 4 ? 2 : null,
          creditCol: parsed.headers.length >= 4 ? 3 : null,
          amountCol: parsed.headers.length >= 4 ? null : 2,
          referenceCol: null,
        });
        setAmountMode(parsed.headers.length >= 4 ? 'split' : 'signed');
        setStep(2);
        setNoticeMsg(parsed.message);
        return;
      }
      setErrorMsg(parsed.message);
      return;
    }

    setHeaders(parsed.headers);
    setMapping(parsed.mapping);
    setAmountMode(parsed.mapping.amountCol !== null ? 'signed' : 'split');
    setHasAmbiguousDates(parsed.hasAmbiguousDates);
    setSourceFormat(parsed.sourceFormat);

    const valid: ParsedValidRow[] = [];
    const invalid: ParsedInvalidRow[] = [];
    const held: ParsedHeldRow[] = [];
    for (const r of parsed.rows) {
      if (r.status === 'valid') valid.push(r);
      else if (r.status === 'invalid') invalid.push(r);
      else held.push(r);
    }
    setInvalidRows(invalid);
    const validForWallet = applyWalletSplit(valid, held, accountId);
    setExcludeInvalidAck(invalid.length === 0);

    // Jika ada tanggal ambigu (mis. 03/04/2026) dan belum dikonfirmasi di tahap 2, tampilkan tahap 2 dulu.
    if (parsed.hasAmbiguousDates && !opts?.forcePreview) {
      setStep(2);
      setNoticeMsg(
        'Ditemukan tanggal ambigu (hari dan bulan sama-sama ≤ 12). Pastikan urutan tanggal sebelum pratinjau.',
      );
      return;
    }

    const ok = await runPreviewOnServer(validForWallet, hash, parsed.sourceFormat, accountId);
    if (ok) setStep(3);
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > CSV_IMPORT_MAX_BYTES) {
      setErrorMsg(
        `Ukuran berkas melebihi batas maksimal ${String(Math.round(CSV_IMPORT_MAX_BYTES / (1024 * 1024)))} MB.`,
      );
      return;
    }
    const text = await file.text();
    await processCsvText(text, file.name);
  }

  function handleDownloadSample() {
    const blob = new Blob([`\uFEFF${buildSampleCsv(today)}\r\n`], {
      type: 'text/csv;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = SAMPLE_CSV_FILENAME;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleConfirmMapping() {
    const nextMapping: ColumnMapping =
      amountMode === 'split'
        ? {
            dateCol: mapping.dateCol,
            descriptionCol: mapping.descriptionCol,
            debitCol: mapping.debitCol ?? 2,
            creditCol: mapping.creditCol ?? 3,
            amountCol: null,
            referenceCol: mapping.referenceCol,
          }
        : {
            dateCol: mapping.dateCol,
            descriptionCol: mapping.descriptionCol,
            debitCol: null,
            creditCol: null,
            amountCol: mapping.amountCol ?? 2,
            referenceCol: mapping.referenceCol,
          };
    await processCsvText(rawCsv, fileName, {
      overrideMapping: nextMapping,
      overrideOrder: dateOrder,
      forcePreview: true,
    });
  }

  async function handleChangeTargetWallet(nextAccId: string) {
    setAccountId(nextAccId);
    if (!rawCsv) return;
    const parsed = parseSyntheticCsv(rawCsv, {
      maxDate: today,
      dateOrder,
      mapping: sourceFormat === 'sakuvo_export' ? undefined : mapping,
    });
    if (!parsed.ok) return;
    const valid = parsed.rows.filter((r): r is ParsedValidRow => r.status === 'valid');
    const held = parsed.rows.filter((r): r is ParsedHeldRow => r.status === 'held');
    const validForWallet = applyWalletSplit(valid, held, nextAccId);
    await runPreviewOnServer(validForWallet, fileHash, parsed.sourceFormat, nextAccId);
  }

  function updateChoice(rowNumber: number, patch: Partial<RowChoice>) {
    setChoices((prev) => {
      const cur = prev[rowNumber];
      if (!cur) return prev;
      return { ...prev, [rowNumber]: { ...cur, ...patch } };
    });
  }

  function applyBulkCategory(kind: 'expense' | 'income', catId: string) {
    if (!preview || !catId) return;
    setChoices((prev) => {
      const next = { ...prev };
      for (const row of preview.rows) {
        const cur = next[row.rowNumber];
        if (cur && cur.included && !cur.asTransfer && row.kind === kind) {
          next[row.rowNumber] = { ...cur, categoryId: catId };
        }
      }
      return next;
    });
  }

  async function handleGoToReviewSave() {
    if (!preview) return;
    if (selectedRows.length === 0) {
      setErrorMsg('Pilih minimal satu transaksi untuk disimpan.');
      return;
    }
    if (missingCategoryCount > 0) {
      setErrorMsg('Lengkapi kategori atau dompet lawan transfer pada semua baris terpilih.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await summarizeCsvSelectionAction(ruang, {
        accountId: preview.accountId,
        items: selectedRows.map((row) => {
          const ch = choices[row.rowNumber];
          if (ch?.asTransfer) {
            return {
              rowNumber: row.rowNumber,
              kind: 'transfer' as const,
              occurredOn: row.occurredOn,
              direction: row.kind === 'expense' ? ('out' as const) : ('in' as const),
              counterAccountId: ch.counterAccountId,
              amount: row.amount,
            };
          }
          return {
            rowNumber: row.rowNumber,
            kind: row.kind,
            occurredOn: row.occurredOn,
            amount: row.amount,
          };
        }),
      });
      if (!res.ok) {
        setErrorMsg(errorCopy(res.error.code));
        return;
      }
      setSelectionSummary(res.value);
      setCommitClientId(makeUuid());
      setStep(5);
    } catch {
      setErrorMsg(errorCopy('network'));
    } finally {
      setBusy(false);
    }
  }

  async function handleCommit() {
    if (!preview || selectedRows.length === 0) return;
    const cid = commitClientId || makeUuid();
    if (!commitClientId) setCommitClientId(cid);

    setBusy(true);
    setErrorMsg(null);
    try {
      const items = selectedRows.map((row) => {
        const ch = choices[row.rowNumber];
        if (ch?.asTransfer) {
          return {
            rowNumber: row.rowNumber,
            kind: 'transfer' as const,
            occurredOn: row.occurredOn,
            amount: row.amount,
            description: row.description,
            categoryId: null,
            counterAccountId: ch.counterAccountId,
            direction: row.kind === 'expense' ? ('out' as const) : ('in' as const),
          };
        }
        return {
          rowNumber: row.rowNumber,
          kind: row.kind,
          occurredOn: row.occurredOn,
          amount: row.amount,
          description: row.description,
          categoryId: ch !== undefined && ch.categoryId !== '' ? ch.categoryId : null,
          counterAccountId: null,
          direction: null,
        };
      });

      const res = await commitCsvImportAction(ruang, {
        clientId: cid,
        accountId: preview.accountId,
        fileHash: preview.fileHash,
        sourceFormat: preview.sourceFormat,
        allowReimportVoided,
        items,
      });
      if (!res.ok) {
        setErrorMsg(errorCopy(res.error.code));
        return;
      }
      setCommitResult(res.value);
      setStep(6);
      const listRes = await listCsvImportsAction(ruang);
      if (listRes.ok) setBatches(listRes.value);
    } catch {
      setErrorMsg(errorCopy('network'));
    } finally {
      setBusy(false);
    }
  }

  async function handleVoidBatch(batchId: string) {
    setVoidingId(batchId);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await voidCsvImportAction(ruang, { batchId });
      if (!res.ok) {
        setErrorMsg(errorCopy(res.error.code));
        return;
      }
      setNoticeMsg(
        res.value.alreadyVoided
          ? 'Kelompok impor ini sudah dibatalkan sebelumnya.'
          : `Berhasil membatalkan ${String(res.value.voidedCount)} transaksi dari kelompok impor. Tanggal buka dan saldo awal dompet kembali seperti semula bila impor itu memundurkannya.`,
      );
      if (commitResult?.batchId === batchId) {
        setCommitResult({ ...commitResult, status: 'voided' });
      }
      const listRes = await listCsvImportsAction(ruang);
      if (listRes.ok) setBatches(listRes.value);
    } catch {
      setErrorMsg(errorCopy('network'));
    } finally {
      setVoidingId(null);
    }
  }

  if (accounts.length === 0) {
    return (
      <>
        <PageHeader title="Impor CSV" />
        <div className="flex flex-col gap-3 laptop:max-w-250">
          <BackLink href={backHref}>Transaksi</BackLink>
          <EmptyState
            art="meong-tidur"
            title="Belum ada dompet kas aktif."
            description="Buat dompet operasional atau tabungan terlebih dahulu sebelum mengimpor CSV."
          />
        </div>
      </>
    );
  }

  const fileBlockedActive = preview?.fileDuplicate?.status === 'committed';
  const filePreviouslyVoided = preview?.fileDuplicate?.status === 'voided';
  const canProceedFromPreview =
    preview !== null && !fileBlockedActive && (invalidRows.length === 0 || excludeInvalidAck);

  const planNotes: { key: string; text: string; blocking: boolean }[] = [];
  if (selectionSummary) {
    const pl = selectionSummary.plan;
    if (pl.openingStatus === 'adjust') {
      planNotes.push({
        key: 'opening',
        blocking: false,
        text: `Ada baris sebelum dompet dibuka. Tanggal buka dompet mundur dari ${formatShortDate(pl.openedOnBefore)} ke ${formatShortDate(pl.openedOnAfter)} dan saldo awal berubah dari ${formatRupiah(pl.openingBefore)} menjadi ${formatRupiah(pl.openingAfter)}. Saldo dompet sekarang tidak berubah oleh baris lama itu. Membatalkan impor mengembalikan keduanya.`,
      });
    }
    if (pl.openingStatus === 'negative') {
      planNotes.push({
        key: 'opening-negative',
        blocking: true,
        text: `Saldo awal dompet akan menjadi minus (${formatRupiah(pl.openingAfter)}) bila baris sebelum tanggal buka ikut masuk. Hilangkan centang pada baris-baris lama atau perbaiki saldo awal dompet dulu.`,
      });
    }
    if (pl.badDateRow !== null) {
      planNotes.push({
        key: 'bad-date',
        blocking: true,
        text: `Baris ${String(pl.badDateRow)} bertanggal di luar rentang yang diizinkan (sejak 2000 sampai hari ini).`,
      });
    }
    if (pl.lowRow) {
      planNotes.push({
        key: 'low',
        blocking: true,
        text: `Baris ${String(pl.lowRow.rowNumber)} (${formatShortDate(pl.lowRow.occurredOn)}) membuat saldo ${pl.lowRow.accountName} menjadi ${formatRupiah(pl.lowRow.balance)}. Hilangkan centang baris itu atau tambahkan saldo dulu.`,
      });
    }
    if (pl.counterUnopened) {
      planNotes.push({
        key: 'counter',
        blocking: true,
        text: `Baris ${String(pl.counterUnopened.rowNumber)} adalah transfer ke ${pl.counterUnopened.accountName}, yang baru dibuka ${formatShortDate(pl.counterUnopened.openedOn)}. Buka dompet itu lebih awal atau hilangkan centang baris tersebut.`,
      });
    }
    for (const c of pl.collapsed) {
      planNotes.push({
        key: `collapsed-${String(c.rowNumber)}`,
        blocking: false,
        text: `Baris ${String(c.rowNumber)}: sisi lawan transfer${c.accountName ? ` di ${c.accountName}` : ''} sudah tercatat, jadi hanya sisi dompet ini yang dicatat (tidak digandakan).`,
      });
    }
  }
  const planBlocked = planNotes.some((n) => n.blocking);
  const exactDuplicateCount = preview
    ? preview.rows.filter((r) => r.duplicateStatus === 'ledger_exact').length
    : 0;

  return (
    <>
      <PageHeader title="Impor CSV" />
      <div className="flex flex-col gap-4 pb-8 laptop:max-w-250">
        <div className="flex items-center justify-between gap-2">
          <BackLink href={backHref}>Transaksi</BackLink>
          {step > 1 && step < 6 ? (
            <Button variant="text" size="sm" onClick={resetWizard}>
              Batal
            </Button>
          ) : null}
        </div>

        {/* Indikator 6 tahap */}
        <ol aria-label="Tahap impor CSV" className="grid grid-cols-3 gap-1.5 tablet:grid-cols-6">
          {STEP_LABELS.map((item) => {
            const active = item.step === step;
            const done = item.step < step;
            return (
              <li
                key={item.step}
                aria-current={active ? 'step' : undefined}
                className={`rounded-lg border px-2.5 py-2 text-center text-caption font-bold ${
                  active
                    ? 'border-accent-edge bg-accent-tint text-accent-text'
                    : done
                      ? 'border-hairline bg-surface-2 text-text'
                      : 'border-hairline bg-surface text-text-muted'
                }`}
              >
                {item.step}. {item.label}
              </li>
            );
          })}
        </ol>

        {errorMsg ? (
          <div
            role="alert"
            className="rounded-xl border border-danger bg-danger-tint px-4 py-3 text-label font-medium text-danger"
          >
            {errorMsg}
          </div>
        ) : null}

        {noticeMsg ? (
          <div
            role="status"
            className="rounded-xl border border-warning bg-warning-tint px-4 py-3 text-label font-medium text-warning"
          >
            {noticeMsg}
          </div>
        ) : null}

        {/* ===== TAHAP 1: UNGGAH ===== */}
        {step === 1 ? (
          <div className="flex flex-col gap-4">
            <section className={`flex flex-col gap-4 p-4 tablet:p-5 ${heroCard}`}>
              <div className="flex flex-col gap-1">
                <h2 className="text-heading font-extrabold text-text">Unggah berkas mutasi CSV</h2>
                <p className="text-label text-text-soft">
                  Mendukung CSV UTF-8 (pemisah koma atau titik koma) hingga{' '}
                  {Math.round(CSV_IMPORT_MAX_BYTES / (1024 * 1024))} MB dan {CSV_IMPORT_MAX_ROWS}{' '}
                  baris, serta ekspor 11 kolom Sakuvo. Tidak ada transaksi yang ditulis sebelum kamu
                  menekan Simpan.
                </p>
              </div>

              <label className="flex flex-col gap-1.5">
                <span className="text-label font-bold text-text">Dompet tujuan</span>
                <select
                  aria-label="Dompet tujuan"
                  value={accountId}
                  onChange={(e) => {
                    setAccountId(e.target.value);
                  }}
                  className={`min-h-12 px-3 text-body font-medium ${fieldBox}`}
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} ({formatRupiah(acc.balance)})
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-label font-bold text-text">Pilih berkas CSV</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  aria-label="Pilih berkas CSV"
                  disabled={busy}
                  onChange={(e) => void handleFileChange(e)}
                  className={`min-h-12 cursor-pointer px-3 py-2.5 text-label ${fieldBox}`}
                />
              </label>

              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  loading={busy}
                  onClick={() => void processCsvText(buildSampleCsv(today), SAMPLE_CSV_FILENAME)}
                >
                  Coba contoh CSV fiktif
                </Button>
                <Button variant="text" size="sm" onClick={handleDownloadSample}>
                  Unduh contoh CSV
                </Button>
              </div>

              <p className="text-caption text-text-muted">
                Privasi: berkas mentah dibaca di browser kamu dan tidak disimpan di server.
              </p>
            </section>

            {/* Riwayat kelompok impor & pembatalan */}
            <section className={`flex flex-col gap-3 p-4 tablet:p-5 ${card}`}>
              <h2 className="text-subheading font-extrabold text-text">
                Riwayat impor di ruang ini
              </h2>
              {batches.length === 0 ? (
                <p className="text-label text-text-muted">Belum ada riwayat impor CSV.</p>
              ) : (
                <ul className="flex flex-col">
                  {batches.map((b) => (
                    <li
                      key={b.batchId}
                      className={`flex flex-col gap-2 py-3 tablet:flex-row tablet:items-center tablet:justify-between ${rowDivider}`}
                    >
                      <div className="min-w-0 flex flex-col gap-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-body font-bold text-text">{b.accountName}</span>
                          <span
                            className={`rounded-sm px-2 py-0.5 text-caption font-bold ${
                              b.status === 'committed'
                                ? 'bg-accent-tint text-accent-text'
                                : 'bg-surface-2 text-text-muted'
                            }`}
                          >
                            {b.status === 'committed' ? 'Aktif' : 'Dibatalkan'}
                          </span>
                          <span className="text-caption text-text-muted">
                            {b.rowCount} transaksi · {formatShortDate(b.createdAt.slice(0, 10))}
                          </span>
                        </div>
                        <p className="text-meta text-text-soft">
                          Debit {formatRupiah(b.totalDebit)} · Kredit {formatRupiah(b.totalCredit)}
                        </p>
                        {b.status === 'committed' && b.modifiedCount > 0 ? (
                          <p className="text-caption font-medium text-warning">
                            {b.modifiedCount} transaksi telah diubah/dibatalkan terpisah —
                            pembatalan massal ditahan sampai konflik diperiksa.
                          </p>
                        ) : null}
                      </div>
                      {b.status === 'committed' ? (
                        <Button
                          variant="danger"
                          size="sm"
                          loading={voidingId === b.batchId}
                          disabled={b.modifiedCount > 0}
                          onClick={() => {
                            setConfirmVoidId(b.batchId);
                          }}
                        >
                          Batalkan impor
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : null}

        {/* ===== TAHAP 2: COCOKKAN KOLOM & FORMAT TANGGAL ===== */}
        {step === 2 ? (
          <section className={`flex flex-col gap-4 p-4 tablet:p-5 ${heroCard}`}>
            <div className="flex flex-col gap-1">
              <h2 className="text-heading font-extrabold text-text">
                Cocokkan kolom &amp; format tanggal
              </h2>
              <p className="text-label text-text-soft">
                Berkas: <span className="font-bold text-text">{fileName}</span>
              </p>
            </div>

            {hasAmbiguousDates ? (
              <div className="flex flex-col gap-2 rounded-xl border border-warning bg-warning-tint p-3">
                <p className="text-label font-bold text-warning">
                  Konfirmasi urutan tanggal (contoh: 03/04/2026)
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant={dateOrder === 'dmy' ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => {
                      setDateOrder('dmy');
                    }}
                  >
                    DD/MM/YYYY (3 April)
                  </Button>
                  <Button
                    variant={dateOrder === 'mdy' ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => {
                      setDateOrder('mdy');
                    }}
                  >
                    MM/DD/YYYY (4 Maret)
                  </Button>
                </div>
              </div>
            ) : null}

            {sourceFormat !== 'sakuvo_export' ? (
              <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-label font-bold text-text">Kolom tanggal</span>
                  <select
                    value={mapping.dateCol}
                    onChange={(e) => {
                      setMapping({ ...mapping, dateCol: Number(e.target.value) });
                    }}
                    className={`min-h-11 px-3 text-label ${fieldBox}`}
                  >
                    {headers.map((h, idx) => (
                      <option key={`${h}-${String(idx)}`} value={idx}>
                        {h || `Kolom ${String(idx + 1)}`}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-label font-bold text-text">Kolom keterangan</span>
                  <select
                    value={mapping.descriptionCol}
                    onChange={(e) => {
                      setMapping({ ...mapping, descriptionCol: Number(e.target.value) });
                    }}
                    className={`min-h-11 px-3 text-label ${fieldBox}`}
                  >
                    {headers.map((h, idx) => (
                      <option key={`${h}-${String(idx)}`} value={idx}>
                        {h || `Kolom ${String(idx + 1)}`}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex flex-col gap-1 tablet:col-span-2">
                  <span className="text-label font-bold text-text">Format kolom nominal</span>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant={amountMode === 'split' ? 'primary' : 'secondary'}
                      size="sm"
                      onClick={() => {
                        setAmountMode('split');
                      }}
                    >
                      Debit &amp; Kredit terpisah
                    </Button>
                    <Button
                      variant={amountMode === 'signed' ? 'primary' : 'secondary'}
                      size="sm"
                      onClick={() => {
                        setAmountMode('signed');
                      }}
                    >
                      Satu kolom bertanda (+ / −)
                    </Button>
                  </div>
                </div>

                {amountMode === 'split' ? (
                  <>
                    <label className="flex flex-col gap-1">
                      <span className="text-label font-bold text-text">Kolom debit (keluar)</span>
                      <select
                        value={mapping.debitCol ?? 0}
                        onChange={(e) => {
                          setMapping({ ...mapping, debitCol: Number(e.target.value) });
                        }}
                        className={`min-h-11 px-3 text-label ${fieldBox}`}
                      >
                        {headers.map((h, idx) => (
                          <option key={`${h}-${String(idx)}`} value={idx}>
                            {h || `Kolom ${String(idx + 1)}`}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-label font-bold text-text">Kolom kredit (masuk)</span>
                      <select
                        value={mapping.creditCol ?? 0}
                        onChange={(e) => {
                          setMapping({ ...mapping, creditCol: Number(e.target.value) });
                        }}
                        className={`min-h-11 px-3 text-label ${fieldBox}`}
                      >
                        {headers.map((h, idx) => (
                          <option key={`${h}-${String(idx)}`} value={idx}>
                            {h || `Kolom ${String(idx + 1)}`}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                ) : (
                  <label className="flex flex-col gap-1">
                    <span className="text-label font-bold text-text">Kolom nominal bertanda</span>
                    <select
                      value={mapping.amountCol ?? 0}
                      onChange={(e) => {
                        setMapping({ ...mapping, amountCol: Number(e.target.value) });
                      }}
                      className={`min-h-11 px-3 text-label ${fieldBox}`}
                    >
                      {headers.map((h, idx) => (
                        <option key={`${h}-${String(idx)}`} value={idx}>
                          {h || `Kolom ${String(idx + 1)}`}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <label className="flex flex-col gap-1">
                  <span className="text-label font-bold text-text">Kolom referensi (opsional)</span>
                  <select
                    value={mapping.referenceCol ?? -1}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setMapping({ ...mapping, referenceCol: val >= 0 ? val : null });
                    }}
                    className={`min-h-11 px-3 text-label ${fieldBox}`}
                  >
                    <option value={-1}>Tidak ada</option>
                    {headers.map((h, idx) => (
                      <option key={`${h}-${String(idx)}`} value={idx}>
                        {h || `Kolom ${String(idx + 1)}`}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ) : null}

            <div className="flex flex-wrap justify-between gap-2 pt-2">
              <Button variant="secondary" onClick={resetWizard}>
                Ganti berkas
              </Button>
              <Button loading={busy} onClick={() => void handleConfirmMapping()}>
                Lanjut ke pratinjau
              </Button>
            </div>
          </section>
        ) : null}

        {/* ===== TAHAP 3: PRATINJAU ===== */}
        {step === 3 && preview ? (
          <div className="flex flex-col gap-4">
            <section className={`flex flex-col gap-3 p-4 tablet:p-5 ${heroCard}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-heading font-extrabold text-text">Pratinjau impor</h2>
                  <p className="text-label text-text-soft">
                    {preview.rows.length} baris valid · Dompet{' '}
                    <span className="font-bold text-text">{preview.accountName}</span>
                    {sourceFormat === 'sakuvo_export' ? ' · Ekspor Sakuvo 11 kolom' : ''}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setStep(2);
                  }}
                >
                  Ubah kolom
                </Button>
              </div>

              {fileBlockedActive && preview.fileDuplicate ? (
                <div
                  role="alert"
                  className="rounded-xl border border-danger bg-danger-tint px-4 py-3 text-label text-danger"
                >
                  Berkas identik ini sudah diimpor pada{' '}
                  {formatShortDate(preview.fileDuplicate.createdAt.slice(0, 10))} (
                  {preview.fileDuplicate.rowCount} transaksi) dan masih aktif. Batalkan impor lama
                  lebih dulu jika ingin mengimpor ulang.
                </div>
              ) : null}

              {filePreviouslyVoided && preview.fileDuplicate ? (
                <div className="rounded-xl border border-warning bg-warning-tint px-4 py-3 text-label text-warning">
                  Berkas ini pernah diimpor lalu dibatalkan. Kamu boleh mengimpor ulang dengan
                  konfirmasi pada tahap Simpan.
                </div>
              ) : null}

              {/* Ringkasan status pratinjau */}
              {exactDuplicateCount > 0 ? (
                <p className="text-label text-warning">
                  {exactDuplicateCount} baris sama persis dengan catatan yang sudah ada di dompet
                  ini, jadi tidak dicentang.
                </p>
              ) : null}
              <div className="grid grid-cols-2 gap-2 tablet:grid-cols-5">
                <div className="rounded-lg border border-hairline bg-surface-2 px-3 py-2">
                  <p className="text-caption text-text-soft">Siap diimpor</p>
                  <p className="text-subheading font-extrabold text-income">
                    {preview.summary.readyCount}
                  </p>
                </div>
                <div className="rounded-lg border border-hairline bg-surface-2 px-3 py-2">
                  <p className="text-caption text-text-soft">Kemungkinan duplikat</p>
                  <p className="text-subheading font-extrabold text-warning">
                    {preview.summary.duplicateCount}
                  </p>
                </div>
                <div className="rounded-lg border border-hairline bg-surface-2 px-3 py-2">
                  <p className="text-caption text-text-soft">Perlu diperiksa</p>
                  <p className="text-subheading font-extrabold text-warning">
                    {preview.summary.reviewCount}
                  </p>
                </div>
                <div className="rounded-lg border border-hairline bg-surface-2 px-3 py-2">
                  <p className="text-caption text-text-soft">Bermasalah</p>
                  <p className="text-subheading font-extrabold text-danger">{invalidRows.length}</p>
                </div>
                <div className="rounded-lg border border-hairline bg-surface-2 px-3 py-2">
                  <p className="text-caption text-text-soft">Ditahan</p>
                  <p className="text-subheading font-extrabold text-text-soft">{heldRows.length}</p>
                </div>
              </div>

              {/* Proyeksi saldo awal (dihitung di SQL bigint) */}
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-hairline bg-bg p-3 tablet:grid-cols-4">
                <div>
                  <p className="text-caption text-text-muted">Saldo saat ini</p>
                  <p className="text-label font-bold text-text">
                    {formatRupiah(preview.currentBalance)}
                  </p>
                </div>
                <div>
                  <p className="text-caption text-text-muted">Debit (bawaan)</p>
                  <p className="text-label font-bold text-text">
                    −{formatRupiah(preview.summary.totalDebit)}
                  </p>
                </div>
                <div>
                  <p className="text-caption text-text-muted">Kredit (bawaan)</p>
                  <p className="text-label font-bold text-income">
                    +{formatRupiah(preview.summary.totalCredit)}
                  </p>
                </div>
                <div>
                  <p className="text-caption text-text-muted">Proyeksi saldo</p>
                  <p className="text-label font-extrabold text-accent-text">
                    {formatRupiah(preview.summary.projectedBalance)}
                  </p>
                </div>
              </div>
            </section>

            {/* Baris bermasalah + izin eksplisit mengeluarkan */}
            {invalidRows.length > 0 ? (
              <section className={`flex flex-col gap-3 p-4 ${card}`}>
                <h3 className="text-subheading font-extrabold text-danger">
                  Baris bermasalah ({invalidRows.length})
                </h3>
                <ul className="flex flex-col">
                  {invalidRows.map((row) => (
                    <li key={row.rowNumber} className={`py-2 text-label ${rowDivider}`}>
                      <p className="font-bold text-text">
                        Baris {row.rowNumber}
                        {row.rawDescription ? ` · ${row.rawDescription}` : ''}
                      </p>
                      <p className="text-meta text-danger">{row.errors.join(' ')}</p>
                    </li>
                  ))}
                </ul>
                <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-label font-bold text-text">
                  <input
                    type="checkbox"
                    checked={excludeInvalidAck}
                    onChange={(e) => {
                      setExcludeInvalidAck(e.target.checked);
                    }}
                    className="size-5 accent-accent"
                  />
                  <span>Keluarkan {invalidRows.length} baris bermasalah untuk melanjutkan</span>
                </label>
              </section>
            ) : null}

            {/* Baris ditahan (ekspor Sakuvo kompleks / kaki lawan transfer) */}
            {heldRows.length > 0 ? (
              <section className={`flex flex-col gap-2 p-4 ${card}`}>
                <h3 className="text-subheading font-extrabold text-text">
                  Baris ditahan ({heldRows.length})
                </h3>
                <p className="text-meta text-text-soft">
                  Baris utang, saham, valuasi, patungan, saldo awal, kaki lawan transfer, dan baris
                  milik dompet lain pada ekspor multi-dompet tidak diimpor otomatis agar tidak
                  merusak pembukuan.
                </p>
                <ul className="flex flex-col">
                  {heldRows.map((row) => (
                    <li key={row.rowNumber} className={`py-2 text-meta ${rowDivider}`}>
                      <p className="font-bold text-text">
                        Baris {row.rowNumber} · {row.description} ({row.sourceKind})
                      </p>
                      <p className="text-text-muted">{row.reason}</p>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {/* Daftar pratinjau baris valid */}
            <section className={`flex flex-col gap-2 p-4 ${card}`}>
              <h3 className="text-subheading font-extrabold text-text">Daftar mutasi ditemukan</h3>
              <ul className="flex flex-col">
                {preview.rows.map((row) => {
                  const ch = choices[row.rowNumber];
                  return (
                    <li key={row.rowNumber} className={`flex items-start gap-3 py-3 ${rowDivider}`}>
                      <input
                        type="checkbox"
                        aria-label={`Pilih baris ${String(row.rowNumber)} ${row.description}`}
                        checked={ch?.included ?? false}
                        onChange={(e) => {
                          updateChoice(row.rowNumber, { included: e.target.checked });
                        }}
                        className="mt-1 size-5 shrink-0 accent-accent"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <p className="truncate text-body font-bold text-text">
                            {row.description}
                          </p>
                          <p
                            className={`shrink-0 text-body font-extrabold tabular-nums ${
                              row.kind === 'income' ? 'text-income' : 'text-text'
                            }`}
                          >
                            {row.kind === 'income' ? '+' : '−'}
                            {formatRupiah(row.amount)}
                          </p>
                        </div>
                        <p className="text-meta text-text-muted">
                          {formatShortDate(row.occurredOn)} · Baris {row.rowNumber}
                        </p>
                        {row.duplicateNote ? (
                          <p className="mt-1 text-caption font-medium text-warning">
                            {row.duplicateNote}
                          </p>
                        ) : null}
                        {row.transferCandidate ? (
                          <p className="mt-1 text-caption font-medium text-accent-text">
                            Kandidat transfer: {row.transferCandidate.reason}
                          </p>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>

            <div className="flex flex-wrap justify-between gap-2">
              <Button variant="secondary" onClick={resetWizard}>
                Batal
              </Button>
              <Button
                disabled={!canProceedFromPreview}
                onClick={() => {
                  setErrorMsg(null);
                  setStep(4);
                }}
              >
                Lanjut pilih dompet &amp; kategori ({selectedRows.length})
              </Button>
            </div>
          </div>
        ) : null}

        {/* ===== TAHAP 4: PILIH DOMPET & KATEGORI ===== */}
        {step === 4 && preview ? (
          <div className="flex flex-col gap-4">
            <section className={`flex flex-col gap-4 p-4 tablet:p-5 ${heroCard}`}>
              <h2 className="text-heading font-extrabold text-text">Pilih dompet &amp; kategori</h2>

              <label className="flex flex-col gap-1">
                <span className="text-label font-bold text-text">Dompet tujuan</span>
                <select
                  aria-label="Ubah dompet tujuan"
                  value={accountId}
                  disabled={busy}
                  onChange={(e) => void handleChangeTargetWallet(e.target.value)}
                  className={`min-h-12 px-3 text-body font-medium ${fieldBox}`}
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} ({formatRupiah(acc.balance)})
                    </option>
                  ))}
                </select>
              </label>

              {/* Koreksi kategori massal */}
              <div className="grid grid-cols-1 gap-3 rounded-xl border border-hairline bg-bg p-3 tablet:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <span className="text-caption font-bold text-text-soft">
                    Ubah massal kategori pengeluaran
                  </span>
                  <div className="flex gap-2">
                    <select
                      aria-label="Kategori massal pengeluaran"
                      value={bulkExpenseCat}
                      onChange={(e) => {
                        setBulkExpenseCat(e.target.value);
                      }}
                      className={`min-h-11 min-w-0 flex-1 px-2.5 text-label ${fieldBox}`}
                    >
                      <option value="">Pilih kategori…</option>
                      {expenseCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!bulkExpenseCat}
                      onClick={() => {
                        applyBulkCategory('expense', bulkExpenseCat);
                      }}
                    >
                      Terapkan
                    </Button>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-caption font-bold text-text-soft">
                    Ubah massal kategori pemasukan
                  </span>
                  <div className="flex gap-2">
                    <select
                      aria-label="Kategori massal pemasukan"
                      value={bulkIncomeCat}
                      onChange={(e) => {
                        setBulkIncomeCat(e.target.value);
                      }}
                      className={`min-h-11 min-w-0 flex-1 px-2.5 text-label ${fieldBox}`}
                    >
                      <option value="">Pilih kategori…</option>
                      {incomeCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!bulkIncomeCat}
                      onClick={() => {
                        applyBulkCategory('income', bulkIncomeCat);
                      }}
                    >
                      Terapkan
                    </Button>
                  </div>
                </div>
              </div>
            </section>

            {/* Daftar baris untuk pemetaan kategori & konfirmasi transfer */}
            <section className={`flex flex-col gap-2 p-4 ${card}`}>
              <ul className="flex flex-col">
                {preview.rows.map((row) => {
                  const ch = choices[row.rowNumber];
                  if (!ch) return null;
                  const catList = row.kind === 'expense' ? expenseCategories : incomeCategories;
                  return (
                    <li key={row.rowNumber} className={`flex flex-col gap-2.5 py-3 ${rowDivider}`}>
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          aria-label={`Sertakan baris ${String(row.rowNumber)}`}
                          checked={ch.included}
                          onChange={(e) => {
                            updateChoice(row.rowNumber, { included: e.target.checked });
                          }}
                          className="mt-1 size-5 shrink-0 accent-accent"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <p className="truncate text-body font-bold text-text">
                              {row.description}
                            </p>
                            <p
                              className={`shrink-0 text-body font-extrabold tabular-nums ${
                                row.kind === 'income' ? 'text-income' : 'text-text'
                              }`}
                            >
                              {row.kind === 'income' ? '+' : '−'}
                              {formatRupiah(row.amount)}
                            </p>
                          </div>
                          <p className="text-caption text-text-muted">
                            {formatShortDate(row.occurredOn)}
                          </p>
                        </div>
                      </div>

                      {ch.included ? (
                        <div className="flex flex-col gap-2 pl-8">
                          {otherAccounts.length > 0 ? (
                            <label className="flex items-center gap-2 text-meta font-medium text-text-soft">
                              <input
                                type="checkbox"
                                checked={ch.asTransfer}
                                onChange={(e) => {
                                  updateChoice(row.rowNumber, {
                                    asTransfer: e.target.checked,
                                    counterAccountId: ch.counterAccountId
                                      ? ch.counterAccountId
                                      : (row.transferCandidate?.matchedWalletId ??
                                        otherAccounts[0]?.id ??
                                        ''),
                                  });
                                }}
                                className="size-4 accent-accent"
                              />
                              <span>
                                Catat sebagai transfer antar-dompet
                                {row.transferCandidate ? ` (${row.transferCandidate.reason})` : ''}
                              </span>
                            </label>
                          ) : null}

                          {ch.asTransfer ? (
                            <label className="flex flex-col gap-1">
                              <span className="text-caption font-bold text-text-soft">
                                {row.kind === 'expense'
                                  ? 'Transfer ke dompet'
                                  : 'Transfer dari dompet'}
                              </span>
                              <select
                                aria-label={`Dompet lawan baris ${String(row.rowNumber)}`}
                                value={ch.counterAccountId}
                                onChange={(e) => {
                                  updateChoice(row.rowNumber, { counterAccountId: e.target.value });
                                }}
                                className={`min-h-11 px-2.5 text-label ${fieldBox}`}
                              >
                                <option value="">Pilih dompet lawan…</option>
                                {otherAccounts.map((acc) => (
                                  <option key={acc.id} value={acc.id}>
                                    {acc.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                          ) : (
                            <label className="flex flex-col gap-1">
                              <span className="text-caption font-bold text-text-soft">
                                Kategori
                              </span>
                              <select
                                aria-label={`Kategori baris ${String(row.rowNumber)}`}
                                value={ch.categoryId}
                                onChange={(e) => {
                                  updateChoice(row.rowNumber, { categoryId: e.target.value });
                                }}
                                className={`min-h-11 px-2.5 text-label ${fieldBox}`}
                              >
                                <option value="">Pilih kategori…</option>
                                {catList.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>

            <div className="flex flex-wrap justify-between gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setStep(3);
                }}
              >
                Kembali ke pratinjau
              </Button>
              <Button
                loading={busy}
                disabled={selectedRows.length === 0 || missingCategoryCount > 0}
                onClick={() => void handleGoToReviewSave()}
              >
                Tinjau &amp; simpan ({selectedRows.length})
              </Button>
            </div>
          </div>
        ) : null}

        {/* ===== TAHAP 5: KONFIRMASI SIMPAN ===== */}
        {step === 5 && preview && selectionSummary ? (
          <section className={`flex flex-col gap-4 p-4 tablet:p-5 ${heroCard}`}>
            <div className="flex flex-col gap-1">
              <h2 className="text-heading font-extrabold text-text">Konfirmasi penyimpanan</h2>
              <p className="text-label text-text-soft">
                Seluruh {selectionSummary.selectedCount} transaksi akan disimpan sekaligus ke dompet{' '}
                <span className="font-bold text-text">{preview.accountName}</span>. Jika satu baris
                gagal, tidak ada yang tersimpan.
              </p>
            </div>

            <dl className="grid grid-cols-2 gap-3 rounded-xl border border-hairline bg-bg p-4">
              <div>
                <dt className="text-caption text-text-muted">Saldo saat ini</dt>
                <dd className="text-body font-bold text-text">
                  {formatRupiah(selectionSummary.currentBalance)}
                </dd>
              </div>
              <div>
                <dt className="text-caption text-text-muted">Jumlah transaksi</dt>
                <dd className="text-body font-bold text-text">{selectionSummary.selectedCount}</dd>
              </div>
              <div>
                <dt className="text-caption text-text-muted">Total debit</dt>
                <dd className="text-body font-bold text-text">
                  −{formatRupiah(selectionSummary.totalDebit)}
                </dd>
              </div>
              <div>
                <dt className="text-caption text-text-muted">Total kredit</dt>
                <dd className="text-body font-bold text-income">
                  +{formatRupiah(selectionSummary.totalCredit)}
                </dd>
              </div>
              <div className="col-span-2 border-t border-hairline pt-2">
                <dt className="text-caption text-text-muted">Proyeksi saldo akhir</dt>
                <dd className="text-headline font-extrabold text-accent-text">
                  {formatRupiah(selectionSummary.projectedBalance)}
                </dd>
              </div>
            </dl>

            {planNotes.length > 0 ? (
              <ul className="flex flex-col gap-2" aria-label="Catatan sebelum menyimpan">
                {planNotes.map((n) => (
                  <li
                    key={n.key}
                    className={`rounded-xl border px-3 py-2.5 text-label ${
                      n.blocking
                        ? 'border-danger bg-danger-tint text-text'
                        : 'border-hairline bg-surface-2 text-text'
                    }`}
                  >
                    {n.text}
                  </li>
                ))}
              </ul>
            ) : null}

            {filePreviouslyVoided ? (
              <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border border-warning bg-warning-tint px-3 py-2.5 text-label font-bold text-warning">
                <input
                  type="checkbox"
                  checked={allowReimportVoided}
                  onChange={(e) => {
                    setAllowReimportVoided(e.target.checked);
                  }}
                  className="size-5 accent-accent"
                />
                <span>Saya mengonfirmasi impor ulang berkas yang sebelumnya telah dibatalkan.</span>
              </label>
            ) : null}

            <div className="flex flex-wrap justify-between gap-2">
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setStep(4);
                }}
              >
                Kembali
              </Button>
              <Button
                loading={busy}
                disabled={(filePreviouslyVoided && !allowReimportVoided) || planBlocked}
                onClick={() => void handleCommit()}
              >
                Simpan ke catatan
              </Button>
            </div>
          </section>
        ) : null}

        {/* ===== TAHAP 6: SELESAI ===== */}
        {step === 6 && commitResult ? (
          <section className={`flex flex-col gap-4 p-4 tablet:p-5 ${heroCard}`}>
            <div className="flex flex-col gap-1">
              <h2 className="text-heading font-extrabold text-text">
                {commitResult.status === 'voided'
                  ? 'Impor telah dibatalkan'
                  : 'Impor berhasil disimpan'}
              </h2>
              <p className="text-label text-text-soft">
                {commitResult.replayed
                  ? 'Permintaan yang sama sudah pernah diproses, tidak ada transaksi ganda.'
                  : commitResult.status === 'voided'
                    ? 'Seluruh transaksi dari kelompok impor ini telah dibatalkan dan saldo dikembalikan.'
                    : `${String(commitResult.createdCount)} transaksi tercatat.`}
              </p>
            </div>

            <dl className="grid grid-cols-2 gap-3 rounded-xl border border-hairline bg-bg p-4">
              <div>
                <dt className="text-caption text-text-muted">Total debit</dt>
                <dd className="text-body font-bold text-text">
                  −{formatRupiah(commitResult.totalDebit)}
                </dd>
              </div>
              <div>
                <dt className="text-caption text-text-muted">Total kredit</dt>
                <dd className="text-body font-bold text-income">
                  +{formatRupiah(commitResult.totalCredit)}
                </dd>
              </div>
            </dl>

            <div className="flex flex-wrap gap-2">
              <Link href={backHref} className={buttonClass('primary', 'md')}>
                Lihat di Transaksi
              </Link>
              {commitResult.status === 'committed' ? (
                <Button
                  variant="danger"
                  loading={voidingId === commitResult.batchId}
                  onClick={() => {
                    setConfirmVoidId(commitResult.batchId);
                  }}
                >
                  Batalkan seluruh impor
                </Button>
              ) : null}
              <Button variant="secondary" onClick={resetWizard}>
                Impor berkas lain
              </Button>
            </div>
          </section>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirmVoidId !== null}
        onOpenChange={(o) => {
          if (!o) setConfirmVoidId(null);
        }}
        title="Batalkan impor ini?"
        description="Semua transaksi dari impor ini dibatalkan dan saldo kembali seperti sebelum impor. Bila impor ini memundurkan tanggal buka dompet, tanggal buka dan saldo awal ikut dikembalikan. Pembatalan ditolak bila sudah ada catatan lain yang bergantung padanya."
        confirmLabel="Batalkan impor"
        cancelLabel="Jangan batalkan"
        onConfirm={() => {
          const id = confirmVoidId;
          setConfirmVoidId(null);
          if (id) void handleVoidBatch(id);
        }}
      />
    </>
  );
}
