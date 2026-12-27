import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { goal } from './__fixtures__/goal';
import {
  GoalSheet,
  type GoalSaveResult,
  type GoalSheetProps,
  type UpdateGoalSubmit,
} from './goal-sheet';
import type { GoalLatest } from './types';

afterEach(cleanup);

/** Tujuan Bersama yang dibuka Nadia di versi 3 (target 30 juta). */
const OPENED = goal({ version: 3, target: 30_000_000, name: 'Rumah' });
const LATEST = goal({ version: 4, target: 40_000_000, name: 'Rumah', targetOn: '2027-03-25' });

function setup(results: GoalSaveResult[], over: Partial<GoalSheetProps> = {}) {
  const queue = [...results];
  const onUpdate = vi.fn<(i: UpdateGoalSubmit) => Promise<GoalSaveResult>>(() =>
    Promise.resolve(queue.shift() ?? { ok: true }),
  );
  const onSaved = vi.fn();
  const onOpenChange = vi.fn();
  const props: GoalSheetProps = {
    open: true,
    onOpenChange,
    ruang: 'bersama',
    today: '2026-12-26',
    goal: OPENED,
    wallets: [],
    onCreate: vi.fn(() => Promise.resolve({ ok: true } as GoalSaveResult)),
    onUpdate,
    onSaved,
    ...over,
  };
  const view = render(<GoalSheet {...props} />);
  return { onUpdate, onSaved, onOpenChange, props, view };
}

const changed = (latest: GoalLatest | undefined): GoalSaveResult =>
  latest === undefined
    ? { ok: false, code: 'goal_changed' }
    : { ok: false, code: 'goal_changed', latest };

async function rename(user: ReturnType<typeof userEvent.setup>, to: string) {
  const field = await screen.findByRole('textbox', { name: /Nama tujuan/ });
  await user.clear(field);
  await user.type(field, to);
}

describe('Ubah tujuan: bentrok versi (PR 4)', () => {
  it('B1: mengirim versi yang dilihat saat dibuka', async () => {
    const user = userEvent.setup();
    const { onUpdate } = setup([{ ok: true }]);
    await rename(user, 'Rumah impian');
    await user.click(screen.getByRole('button', { name: 'Simpan perubahan' }));
    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalledTimes(1);
    });
    expect(onUpdate.mock.calls[0]?.[0]).toMatchObject({ goalId: 'g1', goalVersion: 3 });
  });

  it('B1: halaman memuat ulang selagi lembar terbuka (versi 4) tetap mengirim versi 3 dengan isian lama', async () => {
    const user = userEvent.setup();
    const { onUpdate, props, view } = setup([
      changed({ goal: LATEST, changedBy: 'Raka', byYou: false }),
    ]);
    await rename(user, 'Rumah impian');
    // Muat ulang di belakang: props.goal menjadi versi 4 (target 40 juta), lembar masih terbuka.
    view.rerender(<GoalSheet {...props} goal={LATEST} />);
    await user.click(screen.getByRole('button', { name: 'Simpan perubahan' }));
    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalledTimes(1);
    });
    expect(onUpdate.mock.calls[0]?.[0]).toMatchObject({
      name: 'Rumah impian',
      target: 30_000_000,
      goalVersion: 3,
    });
    // Isian yang diketik tidak diganti diam-diam oleh data baru.
    expect(screen.getByRole('textbox', { name: /Nama tujuan/ })).toHaveValue('Rumah impian');
    expect(screen.getByRole('textbox', { name: /Target/ })).toHaveValue('30.000.000');
  });

  it('B2: bentrok menampilkan angka terbaru dan tidak menutup lembar; isian tetap ada', async () => {
    const user = userEvent.setup();
    const { onSaved, onOpenChange } = setup([
      changed({ goal: LATEST, changedBy: 'Raka', byYou: false }),
    ]);
    await rename(user, 'Rumah impian');
    await user.click(screen.getByRole('button', { name: 'Simpan perubahan' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Raka baru mengubah tujuan ini.');
    expect(alert.textContent).toContain('Perubahanmu belum tersimpan');
    const latest = screen.getByRole('group', { name: 'Angka terbaru' });
    expect(latest.textContent).toMatch(/Rp\s?40\.000\.000/);
    expect(onSaved).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: /Nama tujuan/ })).toHaveValue('Rumah impian');
    // Tidak merah, tidak menyalahkan.
    expect(alert.textContent).not.toMatch(/salah|lalai|telat|gagal/i);
    // Simpan di kaki mati selama konflik belum dipilih.
    expect(screen.getByRole('button', { name: 'Simpan perubahan' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('B2: Pakai angka terbaru mengganti isian dengan yang terbaru dan menyimpan di atas versi baru', async () => {
    const user = userEvent.setup();
    const { onUpdate, onSaved } = setup([
      changed({ goal: LATEST, changedBy: 'Raka', byYou: false }),
    ]);
    await rename(user, 'Rumah impian');
    await user.click(screen.getByRole('button', { name: 'Simpan perubahan' }));
    await user.click(await screen.findByRole('button', { name: 'Pakai angka terbaru' }));
    expect(screen.getByRole('textbox', { name: /Target/ })).toHaveValue('40.000.000');
    expect(screen.getByRole('textbox', { name: /Nama tujuan/ })).toHaveValue('Rumah');
    expect(screen.queryByRole('alert')).toBeNull();
    // Tanpa perubahan lagi dari keadaan terbaru: tutup tanpa memanggil server.
    await user.click(screen.getByRole('button', { name: 'Simpan perubahan' }));
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('B2/QB-04: Simpan punyaku hanya menyimpan yang diubah orangnya; target yang tidak disentuh ikut terbaru (40 juta), bukan kembali ke 30 juta', async () => {
    const user = userEvent.setup();
    const { onUpdate, onSaved } = setup([
      changed({ goal: LATEST, changedBy: 'Raka', byYou: false }),
      { ok: true },
    ]);
    await rename(user, 'Rumah impian');
    await user.click(screen.getByRole('button', { name: 'Simpan perubahan' }));
    await user.click(await screen.findByRole('button', { name: 'Simpan punyaku' }));
    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalledTimes(2);
    });
    expect(onUpdate.mock.calls[1]?.[0]).toMatchObject({
      name: 'Rumah impian',
      target: 40_000_000,
      targetOn: '2027-03-25',
      goalVersion: 4,
    });
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
  });

  it('Simpan punyaku: kolom yang diubah orangnya tetap walau pasangan mengubah kolom itu juga; yang tidak disentuh ikut terbaru', async () => {
    const user = userEvent.setup();
    const latest = goal({
      version: 4,
      target: 40_000_000,
      name: 'Rumah Raka',
      targetOn: '2027-03-25',
    });
    const { onUpdate } = setup([
      changed({ goal: latest, changedBy: 'Raka', byYou: false }),
      { ok: true },
    ]);
    const target = await screen.findByRole('textbox', { name: /Target/ });
    await user.clear(target);
    await user.type(target, '35000000');
    await user.click(screen.getByRole('button', { name: 'Simpan perubahan' }));
    await user.click(await screen.findByRole('button', { name: 'Simpan punyaku' }));
    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalledTimes(2);
    });
    expect(onUpdate.mock.calls[1]?.[0]).toMatchObject({
      name: 'Rumah Raka',
      target: 35_000_000,
      targetOn: '2027-03-25',
      goalVersion: 4,
    });
  });

  it('Simpan punyaku: tanggal yang diubah orangnya tetap, nama dan target ikut terbaru', async () => {
    const user = userEvent.setup();
    const { onUpdate } = setup([
      changed({ goal: LATEST, changedBy: 'Raka', byYou: false }),
      { ok: true },
    ]);
    await user.click(await screen.findByRole('button', { name: 'Hapus tanggal' }));
    await user.click(screen.getByRole('button', { name: 'Simpan perubahan' }));
    await user.click(await screen.findByRole('button', { name: 'Simpan punyaku' }));
    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalledTimes(2);
    });
    expect(onUpdate.mock.calls[1]?.[0]).toMatchObject({
      name: 'Rumah',
      target: 40_000_000,
      targetOn: null,
      goalVersion: 4,
    });
  });

  it('teks konflik menunjuk isian di atas kotak (kotak dirender sesudah form)', async () => {
    const user = userEvent.setup();
    setup([changed({ goal: LATEST, changedBy: 'Raka', byYou: false })]);
    await rename(user, 'Rumah impian');
    await user.click(screen.getByRole('button', { name: 'Simpan perubahan' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Isianmu masih ada di atas.');
    expect(alert.textContent).not.toContain('di bawah');
    const form = screen.getByRole('textbox', { name: /Nama tujuan/ }).closest('form');
    expect(form?.compareDocumentPosition(alert)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('B3: satu orang membuka dua layar: pesan menyebut layar lain, bukan nama', async () => {
    const user = userEvent.setup();
    setup([changed({ goal: LATEST, changedBy: null, byYou: true })]);
    await rename(user, 'Rumah impian');
    await user.click(screen.getByRole('button', { name: 'Simpan perubahan' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Tujuan ini baru kamu ubah dari layar lain.',
    );
  });

  it('B3: tanpa bentrok, simpan seperti biasa tanpa langkah tambahan', async () => {
    const user = userEvent.setup();
    const { onSaved } = setup([{ ok: true }]);
    await rename(user, 'Rumah impian');
    await user.click(screen.getByRole('button', { name: 'Simpan perubahan' }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith({ name: 'Rumah impian', created: false });
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['completed', 'Raka baru menyelesaikan tujuan ini.'],
    ['archived', 'Raka baru mengarsipkan tujuan ini.'],
  ] as const)(
    'B4: tujuan baru %s pasangan: pesan yang benar dan hanya Tutup, bukan kendala server',
    async (status, text) => {
      const user = userEvent.setup();
      const { onOpenChange, onSaved } = setup([
        changed({ goal: goal({ version: 4, status }), changedBy: 'Raka', byYou: false }),
      ]);
      await rename(user, 'Rumah impian');
      await user.click(screen.getByRole('button', { name: 'Simpan perubahan' }));
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain(text);
      expect(alert.textContent).toContain('Perubahanmu tidak disimpan.');
      expect(alert.textContent).not.toMatch(/server|terputus/i);
      expect(screen.queryByRole('button', { name: 'Simpan punyaku' })).toBeNull();
      const box = alert.parentElement;
      if (box === null) throw new Error('kotak konflik tidak ada');
      await user.click(within(box).getByRole('button', { name: 'Tutup' }));
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(onSaved).not.toHaveBeenCalled();
    },
  );

  it('bentrok tanpa keadaan terbaru (gagal dimuat): pesan tenang, isian tetap', async () => {
    const user = userEvent.setup();
    setup([changed(undefined)]);
    await rename(user, 'Rumah impian');
    await user.click(screen.getByRole('button', { name: 'Simpan perubahan' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Tujuan ini baru diubah');
    expect(screen.getByRole('textbox', { name: /Nama tujuan/ })).toHaveValue('Rumah impian');
  });
});
