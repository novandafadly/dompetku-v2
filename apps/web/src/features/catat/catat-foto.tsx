'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { InfoIcon } from '@/components/ui/icons/info';
import { ReceiptIcon } from '@/components/ui/icons/receipt';
import { WarningCircleIcon } from '@/components/ui/icons/warning-circle';
import { FOTO_COPY } from './foto-copy';
import type {
  CatatDraft,
  ReceiptApplied,
  ReceiptFill,
  ReceiptPrepareOutcome,
  ReceiptReadOutcome,
  ReceiptReadPreview,
} from './source';

export interface CatatFotoProps {
  /** Pengeluaran saja yang bisa dibaca; Masuk hanya menempelkan foto. */
  canRead: boolean;
  /** Menyimpan atau mengunggah: semua kontrol terkunci. */
  locked: boolean;
  /** Menyiapkan foto di browser; tidak mengirim apa pun. */
  prepare: (file: File) => Promise<ReceiptPrepareOutcome>;
  /**
   * Foto yang tampil sekarang (sudah digambar ulang di browser) atau null saat dihapus atau saat
   * bagian ini hilang dari layar. Yang terlihat harus sama dengan yang diunggah sesudah Simpan.
   */
  onPhoto: (blob: Blob | null) => void;
  /** Dipanggil HANYA dari tombol Baca struk; mengirim foto ke AI. */
  read: (photo: Blob) => Promise<ReceiptReadOutcome>;
  /** Ruang formulir saat ini: hasil baca untuk ruang lain dibuang (kategori tidak boleh menyeberang). */
  ruang: string;
  getDraft: () => CatatDraft;
  fill: (fill: ReceiptFill) => void;
}

/** Nilai yang diisi baca struk dan (sejauh yang kita tahu) belum diubah orang. */
type AiFilled = ReceiptFill;

/**
 * Susun isian dari struk, panggil `fill`, dan laporkan kolom yang terisi dan yang dibiarkan.
 * Kolom boleh diisi bila masih kosong ATAU nilainya masih persis yang diisi baca struk sebelumnya
 * (belum diubah orang); yang diketik atau diubah orang tidak pernah ditimpa. `mem` mengingat apa
 * yang diisi baca struk dan diperbarui di sini.
 */
function planFill(
  d: CatatDraft,
  p: ReceiptReadPreview,
  fill: (f: ReceiptFill) => void,
  mem: AiFilled,
): ReceiptApplied {
  const filled: ReceiptApplied['filled'] = [];
  const kept: ReceiptApplied['kept'] = [];
  const plan: ReceiptFill = {};
  const take = (f: ReceiptApplied['filled'][number], free: boolean) => {
    (free ? filled : kept).push(f);
    return free;
  };
  const clear: NonNullable<ReceiptFill['clear']> = [];
  if (p.amount !== null) {
    if (take('amount', !d.amount || d.amount === mem.amount)) {
      plan.amount = p.amount;
      mem.amount = p.amount;
    } else delete mem.amount;
  } else if (mem.amount !== undefined) {
    // Bacaan baru tanpa total: nominal bacaan lama yang belum diubah orang dikosongkan, bukan dipertahankan.
    if (d.amount === mem.amount) clear.push('amount');
    delete mem.amount;
  }
  if (p.categoryId !== null) {
    if (take('category', d.categoryId === undefined || d.categoryId === mem.categoryId)) {
      plan.categoryId = p.categoryId;
      mem.categoryId = p.categoryId;
    } else delete mem.categoryId;
  } else if (mem.categoryId !== undefined) {
    // Bacaan baru tidak punya kategori: isian struk lama yang belum diubah orang dikosongkan.
    if (d.categoryId === mem.categoryId) clear.push('category');
    delete mem.categoryId;
  }
  if (p.occurredOn !== null) {
    if (take('date', !d.dateChosen || d.date === mem.date)) {
      plan.date = p.occurredOn;
      mem.date = p.occurredOn;
    } else delete mem.date;
  } else if (mem.date !== undefined) {
    if (d.dateChosen && d.date === mem.date) clear.push('date');
    delete mem.date;
  }
  if (p.description !== '') {
    if (take('description', !d.description || d.description === mem.description)) {
      plan.description = p.description;
      mem.description = p.description;
    } else delete mem.description;
  } else if (mem.description !== undefined) {
    if (d.description === mem.description) clear.push('description');
    delete mem.description;
  }
  if (clear.length > 0) plan.clear = clear;
  fill(plan);
  return { filled, kept };
}

function toDataUrl(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    if (typeof FileReader === 'undefined') {
      resolve(null);
      return;
    }
    const r = new FileReader();
    r.onload = () => {
      resolve(typeof r.result === 'string' ? r.result : null);
    };
    r.onerror = () => {
      resolve(null);
    };
    r.readAsDataURL(blob);
  });
}

/**
 * Bagian foto struk di sheet Catat (mode nyata). Dimuat malas: tidak ikut JS awal rute mana pun.
 * Memilih foto TIDAK mengirim apa pun ke luar: foto hanya disiapkan di browser dan ditahan di
 * memori. Pengiriman ke AI terjadi hanya saat tombol Baca struk ditekan.
 */
export default function CatatFoto({
  canRead,
  locked,
  prepare,
  onPhoto,
  read,
  ruang,
  getDraft,
  fill,
}: CatatFotoProps) {
  const cameraId = useId();
  const galleryId = useId();
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const ruangRef = useRef(ruang);
  useEffect(() => {
    ruangRef.current = ruang;
  });
  // Kolom yang diisi baca struk dan belum diubah orang: boleh diganti bacaan berikutnya.
  const aiFilled = useRef<AiFilled>({});
  // Bagian ini hilang dari layar (mis. jenis diganti ke Transfer): foto ikut hilang dan tidak
  // boleh tetap terunggah diam-diam.
  const onPhotoRef = useRef(onPhoto);
  useEffect(() => {
    onPhotoRef.current = onPhoto;
  });
  useEffect(
    () => () => {
      onPhotoRef.current(null);
    },
    [],
  );
  const [photo, setPhoto] = useState<{ blob: Blob; url: string | null } | null>(null);
  const [phase, setPhase] = useState<'idle' | 'preparing' | 'reading'>('idle');
  const [note, setNote] = useState<{ kind: 'info' | 'error'; text: string; extra?: string } | null>(
    null,
  );

  const busy = phase !== 'idle';

  async function pick(file: File | undefined) {
    if (!file) return;
    const mine = ++seq.current;
    setNote(null);
    setPhase('preparing');
    const siap = await prepare(file).catch((): ReceiptPrepareOutcome => ({
      ok: false,
      error: 'unreadable',
    }));
    if (mine !== seq.current) return;
    setPhase('idle');
    if (!siap.ok) {
      setNote({ kind: 'error', text: FOTO_COPY.prepError[siap.error] });
      return;
    }
    // CSP `img-src 'self' data:` menolak blob:, jadi pratinjau kecil memakai data URL.
    const url = await toDataUrl(siap.blob);
    if (mine !== seq.current) return;
    setPhoto({ blob: siap.blob, url });
    onPhoto(siap.blob);
    setNote({ kind: 'info', text: FOTO_COPY.ready });
  }

  function remove() {
    seq.current += 1;
    setPhoto(null);
    setPhase('idle');
    setNote(null);
    onPhoto(null);
  }

  async function doRead() {
    if (photo === null || busy || locked) return;
    const mine = ++seq.current;
    const startRuang = ruang;
    setNote(null);
    setPhase('reading');
    let out: ReceiptReadOutcome;
    try {
      out = await read(photo.blob);
    } catch {
      out = { ok: false, code: 'network' };
    }
    if (mine !== seq.current) return;
    setPhase('idle');
    if (!out.ok) {
      setNote({ kind: 'error', text: FOTO_COPY.readError(out.code) });
      return;
    }
    if (ruangRef.current !== startRuang) {
      setNote({ kind: 'error', text: FOTO_COPY.readError('network') });
      return;
    }
    const applied = planFill(getDraft(), out.preview, fill, aiFilled.current);
    setNote({
      kind: 'info',
      text: FOTO_COPY.readDone(out.preview, applied),
      extra: FOTO_COPY.quotaRemaining(out.preview.quota.remaining, out.preview.quota.limit),
    });
  }

  const disabled = locked || busy;

  return (
    <div className="flex flex-col gap-1.5" data-testid="catat-foto">
      <span className="text-caption font-semibold text-text-muted">{FOTO_COPY.title}</span>
      <input
        ref={cameraRef}
        id={cameraId}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        aria-label={FOTO_COPY.camera}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          void pick(f);
        }}
      />
      <input
        ref={galleryRef}
        id={galleryId}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/*"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        aria-label={FOTO_COPY.gallery}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          void pick(f);
        }}
      />
      {photo === null ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-disabled={disabled || undefined}
            aria-busy={phase === 'preparing' || undefined}
            className="min-h-11 px-3.5"
            onClick={() => {
              if (!disabled) cameraRef.current?.click();
            }}
          >
            <ReceiptIcon size={16} className="mr-1.5" />
            {phase === 'preparing' ? FOTO_COPY.preparing : FOTO_COPY.camera}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-disabled={disabled || undefined}
            className="min-h-11 px-3.5"
            onClick={() => {
              if (!disabled) galleryRef.current?.click();
            }}
          >
            {FOTO_COPY.gallery}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {photo.url === null ? null : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={photo.url}
              alt="Foto struk yang dipilih"
              className="size-12 shrink-0 rounded-md border border-hairline object-cover"
            />
          )}
          {canRead ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-disabled={disabled || undefined}
              aria-busy={phase === 'reading' || undefined}
              className="min-h-11 px-3.5"
              onClick={() => {
                void doRead();
              }}
            >
              {phase === 'reading' ? FOTO_COPY.reading : FOTO_COPY.read}
            </Button>
          ) : null}
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="text"
              size="sm"
              aria-disabled={disabled || undefined}
              className="min-h-11 px-3"
              onClick={() => {
                if (!disabled) galleryRef.current?.click();
              }}
            >
              {FOTO_COPY.replace}
            </Button>
            <Button
              type="button"
              variant="text"
              size="sm"
              aria-disabled={disabled || undefined}
              className="min-h-11 px-3"
              onClick={() => {
                if (!disabled) remove();
              }}
            >
              {FOTO_COPY.remove}
            </Button>
          </div>
        </div>
      )}
      {photo !== null ? (
        <p
          className="text-caption font-medium text-text-soft text-pretty"
          data-testid="foto-disclosure"
        >
          {canRead ? FOTO_COPY.disclosure : FOTO_COPY.incomeNote}
        </p>
      ) : null}
      {note === null ? null : note.kind === 'error' ? (
        <p
          role="alert"
          data-testid="foto-error"
          className="flex items-start gap-2 rounded-lg border border-danger/25 bg-danger-tint px-3 py-2 text-meta font-semibold text-danger"
        >
          <WarningCircleIcon size={16} weight="fill" className="mt-0.5 shrink-0" />
          <span className="min-w-0 text-pretty">{note.text}</span>
        </p>
      ) : (
        <div
          role="status"
          data-testid="foto-info"
          className="flex items-start gap-2 rounded-lg border border-accent-text/25 bg-accent-tint px-3 py-2 text-meta font-semibold text-accent-text"
        >
          <InfoIcon size={16} className="mt-0.5 shrink-0" />
          <div className="min-w-0 space-y-0.5 text-pretty">
            <p>{note.text}</p>
            {note.extra === undefined ? null : (
              <p className="text-caption font-medium text-text-soft">{note.extra}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
