'use client';

import { useId, useState } from 'react';
import { card } from '@/components/ui/styles';
import type { ActionResult } from '@/features/ledger/types';

/**
 * Sakelar pengingat WhatsApp (PR 4 Pengingat WhatsApp). Dua sakelar: pengingat tagihan dan
 * tampilkan nominal. Ajakan mencatat belum ada pengirimnya (PR 5), jadi tidak ditampilkan.
 * Aksi diterima lewat props supaya tampilan bisa diuji tanpa server.
 */

export interface WaReminderViewState {
  linked: boolean;
  billsEnabled: boolean;
  showAmounts: boolean;
  last: { status: 'sent' | 'failed' | 'unknown'; label: string } | null;
}

export interface WaReminderViewProps {
  state: WaReminderViewState;
  save: (input: { billsEnabled?: boolean; showAmounts?: boolean }) => Promise<ActionResult<void>>;
}

export function lastSendText(last: NonNullable<WaReminderViewState['last']>): string {
  if (last.status === 'sent')
    return `Terakhir dikirim ${last.label}. Diterima OpenWA, belum tentu sudah sampai di HP.`;
  if (last.status === 'failed') return `Terakhir gagal terkirim ${last.label}.`;
  return `Tidak pasti terkirim ${last.label}. Cek WhatsApp-mu.`;
}

export function saveFailedText(code: string): string {
  if (code === 'network') return 'Belum bisa disimpan. Periksa koneksi lalu coba lagi.';
  return 'Belum bisa disimpan. Ada kendala di server.';
}

export function WaReminderView({ state, save }: WaReminderViewProps) {
  const [bills, setBills] = useState(state.billsEnabled);
  const [amounts, setAmounts] = useState(state.showAmounts);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Status dari server berubah (putus nomor, `stop` dari WhatsApp): ikuti server.
  const key = `${String(state.linked)}:${String(state.billsEnabled)}:${String(state.showAmounts)}`;
  const [seen, setSeen] = useState(key);
  if (seen !== key) {
    setSeen(key);
    setBills(state.billsEnabled);
    setAmounts(state.showAmounts);
  }

  async function change(
    input: { billsEnabled: boolean } | { showAmounts: boolean },
    revert: () => void,
  ) {
    if (busy) return;
    setBusy(true);
    setError(null);
    let res: ActionResult<void>;
    try {
      res = await save(input);
    } catch {
      res = { ok: false, error: { code: 'network' } };
    }
    setBusy(false);
    if (!res.ok) {
      revert();
      setError(saveFailedText(res.error.code));
    }
  }

  const locked = !state.linked;
  return (
    <section aria-labelledby="wa-reminder" className={`flex flex-col gap-3 p-4 ${card}`}>
      <h2 id="wa-reminder" className="text-body font-bold text-text">
        Pengingat tagihan
      </h2>
      <p className="text-label font-medium text-text-soft text-pretty">
        {locked
          ? 'Hubungkan nomormu dulu untuk menyalakan pengingat.'
          : 'Mati sampai kamu menyalakannya sendiri.'}{' '}
        Pesan dikirim pukul 08.00 WIB: sehari sebelum jatuh tempo (H-1), pada hari H, sehari
        sesudahnya (H+1), dan tujuh hari sesudahnya (H+7), selama tagihan belum dibayar atau
        dilewati. Memutus atau mengganti nomor mematikan pengingat. Balas stop di WhatsApp untuk
        mematikan seketika.
      </p>
      <Switch
        label="Pengingat tagihan"
        hint="Kirim ringkasan tagihan yang menunggu ke WhatsApp ini."
        checked={bills}
        disabled={locked || busy}
        onChange={(v) => {
          setBills(v);
          void change({ billsEnabled: v }, () => {
            setBills(!v);
          });
        }}
      />
      <Switch
        label="Tampilkan nominal tagihan"
        hint="Dimatikan: pesan hanya memuat nama tagihan, tanpa angka. Nama tagihan tetap terlihat di pesan."
        checked={amounts}
        disabled={locked || busy}
        onChange={(v) => {
          setAmounts(v);
          void change({ showAmounts: v }, () => {
            setAmounts(!v);
          });
        }}
      />
      {error === null ? null : (
        <p role="alert" className="text-label font-semibold text-danger">
          {error}
        </p>
      )}
      {state.last === null ? null : (
        <p data-testid="wa-last" className="text-label font-semibold text-text-soft text-pretty">
          {lastSendText(state.last)}
        </p>
      )}
    </section>
  );
}

function Switch({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  return (
    <label className="flex min-h-11 items-start gap-3 rounded-xl border border-hairline p-3">
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        aria-describedby={`${id}-hint`}
        checked={checked}
        disabled={disabled}
        onChange={(e) => {
          onChange(e.target.checked);
        }}
        className="mt-1"
      />
      <span className="flex flex-col">
        <span className="text-body font-bold text-text">{label}</span>
        <span id={`${id}-hint`} className="text-label font-medium text-text-soft text-pretty">
          {hint}
        </span>
      </span>
    </label>
  );
}
