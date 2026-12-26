import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { goal, share } from './__fixtures__/goal';
import { GoalCardView, type GoalCardSlots, type GoalShareState } from './goal-card-view';
import type { Ruang } from '@/features/ledger/types';

afterEach(cleanup);

const SLOTS: GoalCardSlots = {
  complete: (g) => <button type="button">{`Selesaikan ${g.name}`}</button>,
  edit: (g) => <button type="button">{`Ubah tujuan ${g.name}`}</button>,
  archive: (g) => <button type="button">{`Arsipkan tujuan ${g.name}`}</button>,
  share: (g) => <button type="button">{`Atur porsi tujuan ${g.name}`}</button>,
  setor: (g) => <button type="button">{`Setor ke tujuan ${g.name}`}</button>,
};

function card(ruang: Ruang, state: GoalShareState | null, over = {}, slots = SLOTS) {
  const g = goal(over);
  render(
    <GoalCardView goal={g} ruang={ruang} slots={slots} walletHref={null} shareState={state} />,
  );
  return screen.getByRole('region', { name: g.name });
}

describe('Tombol Setor di kartu Tujuan (PR 3)', () => {
  it('Bersama dengan porsi: Setor paling awal, lalu Atur porsi, Ubah, Arsipkan', () => {
    const el = card('bersama', { share: share(), stopped: false, canEdit: true });
    const names = [...el.querySelectorAll('button')].map((b) => b.textContent);
    expect(names).toEqual([
      'Setor ke tujuan Dana darurat',
      'Atur porsi tujuan Dana darurat',
      'Ubah tujuan Dana darurat',
      'Arsipkan tujuan Dana darurat',
    ]);
  });

  it('Bersama tanpa porsi (solo atau belum diatur) tetap punya Setor', () => {
    const solo = card('bersama', null);
    expect(solo.querySelector('button')?.textContent).toBe('Setor ke tujuan Dana darurat');
    cleanup();
    const belum = card('bersama', { share: null, stopped: false, canEdit: true });
    expect(belum.querySelector('button')?.textContent).toBe('Setor ke tujuan Dana darurat');
  });

  it('Bersama dengan porsi dihentikan karena pasangan pergi: Setor ada, Atur porsi tidak', () => {
    card('bersama', { share: null, stopped: true, canEdit: false });
    expect(screen.getByRole('button', { name: 'Setor ke tujuan Dana darurat' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Atur porsi/ })).toBeNull();
  });

  it('tujuan Pribadi tidak punya Setor', () => {
    card('pribadi', null);
    expect(screen.queryByRole('button', { name: /Setor/ })).toBeNull();
  });

  it('tanpa slot setor (pemanggil lain) tidak ada tombol', () => {
    const tanpa: GoalCardSlots = {
      complete: SLOTS.complete,
      edit: SLOTS.edit,
      archive: SLOTS.archive,
      share: (g) => <button type="button">{`Atur porsi tujuan ${g.name}`}</button>,
    };
    card('bersama', null, {}, tanpa);
    expect(screen.queryByRole('button', { name: /Setor/ })).toBeNull();
  });

  it('salinan kartu tanpa kata penagih: belum setor, telat, kurang', () => {
    const el = card('bersama', { share: share(), stopped: false, canEdit: true });
    expect(el.textContent).not.toMatch(/\b(belum setor|telat|kurang)\b/i);
    // Tidak ada penanda bahaya di dalam kartu.
    expect(el.innerHTML).not.toMatch(/text-danger|bg-danger/);
  });
});
