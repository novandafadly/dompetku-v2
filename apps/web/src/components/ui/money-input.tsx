'use client';

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { formatRibuan, parseNominal, parseRupiah, type Rupiah } from '@dompetku/domain';
import { FieldLabel, fieldShell } from './field';

function display(value: Rupiah | null): string {
  return value === null ? '' : formatRibuan(value);
}

const digitsOf = (text: string) => text.replace(/\D/g, '');

/** Indeks di `text` tepat setelah `count` angka (titik pemisah dilewati). */
function caretAfterDigits(text: string, count: number): number {
  if (count <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < text.length; i++) {
    if (/\d/.test(text.charAt(i))) seen++;
    if (seen === count) return i + 1;
  }
  return text.length;
}

export function MoneyInput({
  value,
  onChange,
  label,
  disabled,
  readOnly = false,
  labelHidden = false,
  inputMode = 'numeric',
  size = 'base',
  inputRef: externalRef,
  optional = false,
  describedBy,
}: {
  value: Rupiah | null;
  onChange: (value: Rupiah | null) => void;
  label: string;
  disabled?: boolean;
  /** Sementara tidak bisa diubah tanpa melepas fokus (mis. selama menyimpan): `aria-disabled`. */
  readOnly?: boolean;
  /** Label hanya untuk pembaca layar, bila awalan "Rp" dan konteks sudah menjelaskan field. */
  labelHidden?: boolean;
  /** 'none' untuk keypad dalam aplikasi: keyboard OS tidak muncul, keyboard fisik tetap jalan. */
  inputMode?: 'numeric' | 'none';
  /** 'hero': nominal besar Catat dengan garis bawah warna ruang; 'compact': mode keyboard HP (36 px). */
  size?: 'base' | 'hero' | 'compact';
  inputRef?: RefObject<HTMLInputElement | null>;
  optional?: boolean;
  describedBy?: string;
}) {
  const id = useId();
  const ownRef = useRef<HTMLInputElement>(null);
  const inputRef = externalRef ?? ownRef;
  // Jumlah angka di kiri caret yang harus dipertahankan setelah format ulang.
  const pendingDigits = useRef<number | null>(null);
  // Ketikan bersatuan ("35rb", "1,5jt") ditampung sebagai teks, dikonversi saat blur atau Enter.
  // `forValue`: nilai prop saat buffer dibuat; bila nilai berubah dari luar, buffer basi diabaikan.
  // `invalid`: teks tampungan tidak terbaca saat dilepas; nilai dikosongkan dan teks tetap terlihat.
  const [buf, setBuffer] = useState<{
    text: string;
    forValue: Rupiah | null;
    invalid?: boolean;
  } | null>(null);
  const buffer = buf !== null && buf.forValue === value ? buf.text : null;
  const invalid = buffer !== null && buf?.invalid === true;
  const errorId = `${id}-galat`;

  useLayoutEffect(() => {
    const input = inputRef.current;
    const count = pendingDigits.current;
    pendingDigits.current = null;
    if (!input || count === null || document.activeElement !== input) return;
    const pos = caretAfterDigits(input.value, count);
    input.setSelectionRange(pos, pos);
  });

  function commit(digits: string, caretDigits: number) {
    const n = Number(digits);
    if (!Number.isSafeInteger(n)) return;
    pendingDigits.current = caretDigits;
    onChange(n);
  }

  function handleChange(e: ChangeEvent<HTMLInputElement>) {
    const raw = e.target.value;
    if (raw === '') {
      setBuffer(null);
      onChange(null);
      return;
    }
    // Titik di ujung ("1.") juga ditampung: "1.5jt" tidak boleh jadi 15jt.
    if (/^[\d\s.,rbkjtiua]+$/i.test(raw) && (buffer !== null || /[^\d.]|\.$/.test(raw))) {
      // Tanpa satuan, nilai sah (mis. "1.250", "25,000") tetap dikirim langsung.
      const live = /^[\d.,]+$/.test(raw) ? parseNominal(raw) : null;
      if (live !== null) onChange(live);
      setBuffer({ text: raw, forValue: live ?? value });
      return;
    }
    // Ketikan di luar angka dan titik ditolak diam: input terkontrol kembali ke nilai lama.
    if (!/^[\d.]+$/.test(raw)) return;
    const caret = e.target.selectionStart ?? raw.length;
    commit(digitsOf(raw), digitsOf(raw.slice(0, caret)).length);
  }

  function flushBuffer() {
    if (buffer === null) return;
    const n = parseNominal(buffer);
    if (n !== null) {
      setBuffer(null);
      onChange(n);
      return;
    }
    // Tidak terbaca: jangan simpan nilai lama diam-diam; kosongkan dan tunjukkan alasannya.
    setBuffer({ text: buffer, forValue: null, invalid: true });
    onChange(null);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter' || buffer === null) return;
    e.preventDefault();
    flushBuffer();
  }

  function handlePaste(e: ClipboardEvent<HTMLInputElement>) {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text');
    const n = parseNominal(pasted);
    if (n === null) return;
    setBuffer(null);
    // Bersatuan atau desimal: hasil hitungan menggantikan seluruh nilai, bukan disisipkan.
    if (parseRupiah(pasted) === null) {
      pendingDigits.current = String(n).length;
      onChange(n);
      return;
    }
    const input = e.currentTarget;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const left = digitsOf(input.value.slice(0, start));
    const right = digitsOf(input.value.slice(end));
    const inserted = digitsOf(pasted);
    commit(left + inserted + right, left.length + inserted.length);
  }

  const input = (
    <input
      id={id}
      ref={inputRef}
      type="text"
      inputMode={inputMode}
      autoComplete="off"
      disabled={disabled}
      readOnly={readOnly || undefined}
      aria-disabled={readOnly || undefined}
      value={buffer ?? display(value)}
      placeholder={size === 'base' ? '0' : undefined}
      onChange={handleChange}
      onPaste={handlePaste}
      onBlur={flushBuffer}
      onKeyDown={handleKeyDown}
      aria-invalid={invalid || undefined}
      aria-describedby={invalid ? [describedBy, errorId].filter(Boolean).join(' ') : describedBy}
      className={`num min-w-0 flex-1 bg-transparent text-text outline-none placeholder:text-text-muted disabled:cursor-not-allowed disabled:text-text-muted aria-disabled:text-text-muted ${
        size === 'base'
          ? 'min-h-11 text-body font-medium'
          : size === 'hero'
            ? 'min-h-11 text-amount font-extrabold'
            : 'min-h-10 text-amount-sm font-extrabold'
      }`}
    />
  );

  const error = invalid ? (
    <p id={errorId} role="alert" className="text-caption text-danger">
      Nominal tidak terbaca. Tulis 25000, 25.000, 35rb, atau 1,5jt.
    </p>
  ) : null;

  if (size === 'base') {
    return (
      <div className="flex flex-col gap-1.5">
        {labelHidden ? (
          <label htmlFor={id} className="sr-only">
            {label}
          </label>
        ) : (
          <FieldLabel htmlFor={id} optional={optional}>
            {label}
          </FieldLabel>
        )}
        <div className={`${fieldShell(false)} px-3.5`}>
          <span aria-hidden="true" className="text-body font-bold text-text-muted">
            Rp
          </span>
          {input}
        </div>
        {error}
      </div>
    );
  }

  // Nominal Catat: garis bawah 2 px warna ruang, abu (border) selama masih kosong.
  return (
    <>
      <div
        className={`flex items-baseline gap-2 border-b-2 px-0.5 pb-1 mfi ${
          value !== null && value > 0 ? 'border-ruang' : 'border-border focus-within:border-focus'
        }`}
      >
        <label htmlFor={id} className="sr-only">
          {label}
        </label>
        <span aria-hidden="true" className="text-headline/none font-bold text-text-muted">
          Rp
        </span>
        {input}
      </div>
      {error}
    </>
  );
}
