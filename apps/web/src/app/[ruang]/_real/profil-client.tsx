'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { MeongTile } from '@/components/ui/category-icon';
import { FUR_CHOICES, type Fur } from '@/components/ui/meong-fur';
import { focusRing } from '@/components/ui/styles';
import { TextField } from '@/components/ui/text-field';
import { initialOfName, nameProblem, type ProfileVM } from '@/features/profil/aturan';
import { updateProfileNameAction, updateSettingsAction } from '../_actions/pengaturan';
import { MenuBack } from './menu-back';

export const ProfilBack = MenuBack;

/** Nama panggilan: dipakai di sapaan Beranda dan terlihat pasangan di Bersama. */
export function NameForm({ initial }: { initial: ProfileVM }) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial.displayName);
  const [value, setValue] = useState(initial.displayName);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();
  const changed = value.trim() !== saved;
  const shownInitial = initialOfName(value) || initial.initial;
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setDone(false);
        const problem = nameProblem(value);
        setError(problem);
        if (problem !== null) return;
        start(async () => {
          const res = await updateProfileNameAction({ name: value });
          if (res.ok) {
            setSaved(res.value.displayName);
            setValue(res.value.displayName);
            setDone(true);
            router.refresh();
          } else {
            setError('Belum tersimpan. Coba lagi.');
          }
        });
      }}
      className="flex flex-col gap-4"
    >
      <div className="flex items-start gap-3">
        <span
          data-initial=""
          aria-hidden="true"
          className="mt-6.5 flex size-12 shrink-0 items-center justify-center rounded-full border border-border bg-surface-3 text-title font-extrabold text-text"
        >
          {shownInitial}
        </span>
        <div className="min-w-0 flex-1">
          <TextField
            label="Nama panggilan"
            name="display_name"
            value={value}
            onChange={(v) => {
              setValue(v);
              setDone(false);
              setError(null);
            }}
            autoComplete="nickname"
            error={error ?? undefined}
            hint="Muncul di sapaan Beranda dan dilihat pasanganmu di Bersama."
          />
        </div>
      </div>
      {done && !changed ? (
        <p role="status" className="text-body font-medium text-text">
          Nama panggilan tersimpan.
        </p>
      ) : null}
      <Button type="submit" size="lg" loading={pending} disabled={!changed}>
        Simpan nama
      </Button>
    </form>
  );
}

/** Warna bulu Meong Pribadi (0156): simpan begitu dipilih. */
export function FurForm({ initial }: { initial: Fur }) {
  const router = useRouter();
  const [value, setValue] = useState<Fur>(initial);
  const [error, setError] = useState(false);
  const [pending, start] = useTransition();
  return (
    <fieldset className="flex flex-col gap-2" disabled={pending}>
      <legend className="sr-only">Warna Meong</legend>
      <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
        {FUR_CHOICES.map((f) => (
          <label
            key={f.id}
            className={`flex min-h-11 items-center gap-3 rounded-xl border p-3 ${
              value === f.id ? 'border-accent-text' : 'border-hairline'
            }`}
          >
            <input
              type="radio"
              name="fur"
              aria-label={f.label}
              checked={value === f.id}
              onChange={() => {
                setError(false);
                start(async () => {
                  const res = await updateSettingsAction({ fur: f.id });
                  if (res.ok) {
                    setValue(res.value.fur);
                    router.refresh();
                  } else {
                    setError(true);
                  }
                });
              }}
              className={`size-5 shrink-0 accent-accent ${focusRing}`}
            />
            <MeongTile tile={f.tile} size={32} />
            <span className="text-body font-bold text-text">{f.label}</span>
          </label>
        ))}
      </div>
      {error ? (
        <p role="alert" className="text-body font-medium text-danger">
          Belum tersimpan. Coba lagi.
        </p>
      ) : null}
    </fieldset>
  );
}
