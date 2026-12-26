import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { goal, ME, PARTNER, person, shared } from '@/features/tujuan/__fixtures__/goal';
import {
  AddGoalButton,
  ArchiveGoalButton,
  CompleteGoalButton,
  EditGoalButton,
  RestoreGoalButton,
  SetorGoalButton,
  ShareGoalButton,
  TujuanHost,
} from './tujuan-client';

const m = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  latest: vi.fn(),
  complete: vi.fn(),
  archive: vi.fn(),
  restore: vi.fn(),
  toast: vi.fn(),
  preview: vi.fn(),
  setShares: vi.fn(),
  stopShares: vi.fn(),
  refresh: vi.fn(),
  catatOptions: vi.fn(),
  moveTargets: vi.fn(),
}));

vi.mock('../_actions/tujuan', () => ({
  createGoalAction: m.create,
  updateGoalAction: m.update,
  loadGoalLatestAction: m.latest,
  completeGoalAction: m.complete,
  archiveGoalAction: m.archive,
  restoreGoalAction: m.restore,
  previewGoalSharesAction: m.preview,
  setGoalSharesAction: m.setShares,
  stopGoalSharesAction: m.stopShares,
}));
vi.mock('../_actions/catat', () => ({
  saveCatat: vi.fn(),
  catatOptions: m.catatOptions,
  suggestFor: vi.fn().mockResolvedValue({ ok: true, value: [] }),
  logCatatEvent: vi.fn(),
}));
vi.mock('../_actions/catat-ai', () => ({ parseFreeTextAction: vi.fn() }));
vi.mock('../_actions/entri', () => ({
  voidEntryAction: vi.fn(),
  moveTargetsAction: m.moveTargets,
}));
vi.mock('../_actions/patungan', () => ({ createSplitAction: vi.fn(), voidSplitAction: vi.fn() }));
vi.mock('@/features/shell/nav-provider', () => ({ useNav: () => ({ query: '' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: m.refresh, push: vi.fn() }) }));
vi.mock('@/components/ui/toast', () => ({ toast: m.toast }));

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

const G = goal({ reached: true, pct: 100, saved: 10_000_000, balance: 10_000_000, remaining: 0 });

function host(partnerName: string | null = null) {
  render(
    <TujuanHost
      ruang="bersama"
      today="2026-11-15"
      wallets={[{ id: 'a2', name: 'Tabungan Jago', balance: 0 }]}
      goals={[G]}
      partnerName={partnerName}
    >
      <AddGoalButton variant="primary" />
      <EditGoalButton goalId="g1" name="Dana darurat" />
      <ArchiveGoalButton goalId="g1" name="Dana darurat" />
      <CompleteGoalButton goalId="g1" name="Dana darurat" />
      <RestoreGoalButton goalId="g9" name="Liburan" accountName="Tabungan Jago" />
    </TujuanHost>,
  );
}

function last<T>(xs: T[]): T {
  const v = xs.at(-1);
  if (v === undefined) throw new Error('kosong');
  return v;
}

describe('TujuanHost (S13)', () => {
  it('Tambah: sheet terbuka, simpan memanggil createGoalAction(ruang) dan toast menyebut ruang', async () => {
    const user = userEvent.setup();
    m.create.mockResolvedValue({ ok: true, value: { goalId: 'n', replayed: false } });
    host();
    await user.click(screen.getByRole('button', { name: 'Tambah tujuan' }));
    await user.type(await screen.findByRole('textbox', { name: /Nama tujuan/ }), 'Liburan');
    await user.type(screen.getByRole('textbox', { name: /Target/ }), '5000000');
    await user.click(screen.getByRole('button', { name: 'Simpan tujuan' }));
    await waitFor(() => {
      expect(m.create).toHaveBeenCalled();
    });
    expect(m.create.mock.calls[0]?.[0]).toBe('bersama');
    expect(m.create.mock.calls[0]?.[1]).toMatchObject({
      accountId: 'a2',
      name: 'Liburan',
      target: 5_000_000,
    });
    await waitFor(() => {
      expect(m.toast).toHaveBeenCalledWith({ message: 'Tujuan Liburan dibuat di Bersama' });
    });
  });

  it('Ubah: updateGoalAction membawa goalId; toast diperbarui', async () => {
    const user = userEvent.setup();
    m.update.mockResolvedValue({ ok: true, value: { goalId: 'g1' } });
    host();
    await user.click(screen.getByRole('button', { name: 'Ubah tujuan Dana darurat' }));
    const name = await screen.findByRole('textbox', { name: /Nama tujuan/ });
    await user.clear(name);
    await user.type(name, 'Dana baru');
    await user.click(screen.getByRole('button', { name: 'Simpan perubahan' }));
    await waitFor(() => {
      expect(m.update).toHaveBeenCalled();
    });
    expect(m.update.mock.calls[0]?.[1]).toMatchObject({ goalId: 'g1', name: 'Dana baru' });
    await waitFor(() => {
      expect(m.toast).toHaveBeenCalledWith({ message: 'Tujuan Dana baru diperbarui di Bersama' });
    });
  });

  it('Ubah: versi goal dikirim; goal_changed menyegarkan halaman, memuat keadaan terbaru, dan menampilkannya tanpa menutup', async () => {
    const user = userEvent.setup();
    m.update.mockResolvedValue({ ok: false, error: { code: 'goal_changed' } });
    m.latest.mockResolvedValue({
      ok: true,
      value: { goal: goal({ version: 5, target: 40_000_000 }), changedBy: 'Raka', byYou: false },
    });
    host();
    await user.click(screen.getByRole('button', { name: 'Ubah tujuan Dana darurat' }));
    const name = await screen.findByRole('textbox', { name: /Nama tujuan/ });
    await user.clear(name);
    await user.type(name, 'Dana baru');
    await user.click(screen.getByRole('button', { name: 'Simpan perubahan' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Raka baru mengubah');
    expect(m.update.mock.calls[0]?.[1]).toMatchObject({ goalId: 'g1', goalVersion: 1 });
    expect(m.latest).toHaveBeenCalledWith('bersama', { goalId: 'g1' });
    expect(m.refresh).toHaveBeenCalled();
    expect(m.toast).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: /Nama tujuan/ })).toHaveValue('Dana baru');
  });

  it('Selesaikan: dialog, konfirmasi, toast + Urungkan = restoreGoalAction', async () => {
    const user = userEvent.setup();
    m.complete.mockResolvedValue({ ok: true, value: { goalId: 'g1', status: 'completed' } });
    m.restore.mockResolvedValue({ ok: true, value: { goalId: 'g1', status: 'active' } });
    host();
    await user.click(screen.getByRole('button', { name: 'Selesaikan tujuan Dana darurat' }));
    await user.click(await screen.findByRole('button', { name: 'Selesaikan' }));
    await waitFor(() => {
      expect(m.complete).toHaveBeenCalledWith('bersama', { goalId: 'g1' });
    });
    await waitFor(() => {
      expect(m.toast).toHaveBeenCalled();
    });
    const arg = last(m.toast.mock.calls)[0] as {
      message: string;
      action: { label: string; onAction: () => void };
    };
    expect(arg.message).toBe('Tujuan Dana darurat selesai');
    expect(arg.action.label).toBe('Urungkan');
    arg.action.onAction();
    arg.action.onAction(); // klik ganda = satu panggilan
    await waitFor(() => {
      expect(m.restore).toHaveBeenCalledTimes(1);
    });
    expect(m.restore).toHaveBeenCalledWith('bersama', { goalId: 'g1' });
  });

  it('Selesaikan ditolak goal_not_reached: pesan di dialog, tanpa toast', async () => {
    const user = userEvent.setup();
    m.complete.mockResolvedValue({ ok: false, error: { code: 'goal_not_reached' } });
    host();
    await user.click(screen.getByRole('button', { name: 'Selesaikan tujuan Dana darurat' }));
    await user.click(await screen.findByRole('button', { name: 'Selesaikan' }));
    expect(await screen.findByText(/sudah di bawah target lagi/)).toBeTruthy();
    expect(m.toast).not.toHaveBeenCalled();
  });

  it('Arsipkan (Bersama dua anggota): kalimat anggota lain, toast Diarsipkan + Urungkan', async () => {
    const user = userEvent.setup();
    m.archive.mockResolvedValue({ ok: true, value: { goalId: 'g1', status: 'archived' } });
    host('Farida');
    await user.click(screen.getByRole('button', { name: 'Arsipkan tujuan Dana darurat' }));
    expect(await screen.findByText('Tujuan ini juga hilang dari Rencana Farida.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Arsipkan' }));
    await waitFor(() => {
      expect(m.archive).toHaveBeenCalledWith('bersama', { goalId: 'g1' });
    });
    await waitFor(() => {
      expect(m.toast).toHaveBeenCalled();
    });
    expect((last(m.toast.mock.calls)[0] as { message: string }).message).toBe(
      'Tujuan Dana darurat diarsipkan',
    );
  });

  it('Urungkan gagal goal_exists: toast informatif dengan nama dompet', async () => {
    const user = userEvent.setup();
    m.archive.mockResolvedValue({ ok: true, value: { goalId: 'g1', status: 'archived' } });
    m.restore.mockResolvedValue({ ok: false, error: { code: 'goal_exists' } });
    host();
    await user.click(screen.getByRole('button', { name: 'Arsipkan tujuan Dana darurat' }));
    await user.click(await screen.findByRole('button', { name: 'Arsipkan' }));
    await waitFor(() => {
      expect(m.toast).toHaveBeenCalled();
    });
    (last(m.toast.mock.calls)[0] as { action: { onAction: () => void } }).action.onAction();
    await waitFor(() => {
      expect(m.toast).toHaveBeenCalledWith({
        message: 'Tabungan BCA sudah punya tujuan aktif. Selesaikan atau arsipkan tujuan itu dulu.',
        tone: 'info',
      });
    });
  });

  it('Pulihkan: berhasil = toast aktif lagi; goal_exists = kalimat di bawah baris', async () => {
    const user = userEvent.setup();
    m.restore.mockResolvedValueOnce({ ok: false, error: { code: 'goal_exists' } });
    host();
    await user.click(screen.getByRole('button', { name: 'Pulihkan tujuan Liburan' }));
    expect(
      await screen.findByText(
        'Tabungan Jago sudah punya tujuan aktif. Selesaikan atau arsipkan tujuan itu dulu.',
      ),
    ).toBeTruthy();
    m.restore.mockResolvedValueOnce({ ok: true, value: { goalId: 'g9', status: 'active' } });
    await user.click(screen.getByRole('button', { name: 'Pulihkan tujuan Liburan' }));
    await waitFor(() => {
      expect(m.toast).toHaveBeenCalledWith({ message: 'Tujuan Liburan aktif lagi' });
    });
  });

  it('Pulihkan account_archived: Dompet sudah diarsipkan', async () => {
    const user = userEvent.setup();
    m.restore.mockResolvedValue({ ok: false, error: { code: 'account_archived' } });
    host();
    await user.click(screen.getByRole('button', { name: 'Pulihkan tujuan Liburan' }));
    expect(await screen.findByText('Dompet sudah diarsipkan')).toBeTruthy();
  });
});

describe('TujuanHost: Atur porsi (0164, PR 2)', () => {
  const previewOf = (youPct: number) => ({
    ok: true as const,
    value: {
      startsOn: '2026-12-01',
      sharedMoney: 180_000,
      target: 10_000_000,
      toShare: 9_820_000,
      periodStartsOn: '2026-12-23',
      periodEndsOn: '2027-01-24',
      people: [
        person({ percent: youPct, shareAmount: youPct * 200_000, needThisMonth: youPct * 25_000 }),
        person({
          userId: PARTNER,
          name: 'Nadia',
          isYou: false,
          percent: 100 - youPct,
          shareAmount: (100 - youPct) * 200_000,
          needThisMonth: null,
          periodNet: null,
          periodRemaining: null,
        }),
      ],
    },
  });

  function hostShare(ctx = shared({ shares: {}, stoppedShares: [] })) {
    render(
      <TujuanHost
        ruang="bersama"
        today="2027-01-10"
        wallets={[]}
        goals={[goal()]}
        partnerName="Nadia"
        shares={ctx.shares}
        members={ctx.members}
      >
        <ShareGoalButton goalId="g1" name="Dana darurat" />
      </TujuanHost>,
    );
  }

  it('belum ada porsi: bagi rata 50:50, pratinjau dari server, simpan membawa versi null dan mulai goal', async () => {
    const user = userEvent.setup();
    m.preview.mockResolvedValue(previewOf(50));
    m.setShares.mockResolvedValue({
      ok: true,
      value: { goalId: 'g1', planId: 'p9', changed: true },
    });
    hostShare();
    await user.click(screen.getByRole('button', { name: 'Atur porsi tujuan Dana darurat' }));
    expect(await screen.findByRole('radio', { name: 'Bagi rata 50:50' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Sejak tujuan dibuat, 1 Des 2026' })).toBeTruthy();
    await waitFor(() => {
      expect(m.preview).toHaveBeenCalledWith('bersama', {
        goalId: 'g1',
        parts: [
          { userId: ME, percent: 50 },
          { userId: PARTNER, percent: 50 },
        ],
        start: 'goal',
      });
    });
    expect((await screen.findAllByText('Rp 10.000.000')).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Simpan porsi' }));
    await waitFor(() => {
      expect(m.setShares).toHaveBeenCalledWith('bersama', {
        goalId: 'g1',
        parts: [
          { userId: ME, percent: 50 },
          { userId: PARTNER, percent: 50 },
        ],
        expectedPlan: null,
        start: 'goal',
      });
    });
    await waitFor(() => {
      expect(m.toast).toHaveBeenCalledWith({ message: 'Porsi Dana darurat disimpan' });
    });
  });

  it('Atur sendiri: isian lain menyesuaikan agar total 100; Mulai hari ini dikirim', async () => {
    const user = userEvent.setup();
    m.preview.mockResolvedValue(previewOf(70));
    m.setShares.mockResolvedValue({
      ok: true,
      value: { goalId: 'g1', planId: 'p9', changed: true },
    });
    hostShare();
    await user.click(screen.getByRole('button', { name: 'Atur porsi tujuan Dana darurat' }));
    const you = await screen.findByRole('textbox', { name: 'Porsi Kamu (%)' });
    await user.clear(you);
    await user.type(you, '70');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Porsi Nadia (%)' }).value).toBe(
      '30',
    );
    await user.click(screen.getByRole('radio', { name: 'Mulai hari ini' }));
    await user.click(screen.getByRole('button', { name: 'Simpan porsi' }));
    await waitFor(() => {
      expect(m.setShares).toHaveBeenCalledWith('bersama', {
        goalId: 'g1',
        parts: [
          { userId: ME, percent: 70 },
          { userId: PARTNER, percent: 30 },
        ],
        expectedPlan: null,
        start: 'today',
      });
    });
  });

  it('pratinjau lama yang datang belakangan tidak menimpa yang baru', async () => {
    const user = userEvent.setup();
    let resolveOld: (v: unknown) => void = () => undefined;
    m.preview.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolveOld = r;
        }),
    );
    m.preview.mockResolvedValue(previewOf(70));
    hostShare();
    await user.click(screen.getByRole('button', { name: 'Atur porsi tujuan Dana darurat' }));
    const you = await screen.findByRole('textbox', { name: 'Porsi Kamu (%)' });
    await waitFor(() => {
      expect(m.preview).toHaveBeenCalledTimes(1);
    });
    await user.clear(you);
    await user.type(you, '70');
    expect((await screen.findAllByText('Rp 14.000.000')).length).toBeGreaterThan(0);
    resolveOld(previewOf(50));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryAllByText('Rp 10.000.000')).toHaveLength(0);
    expect(screen.getAllByText('Rp 14.000.000').length).toBeGreaterThan(0);
  });

  it('sudah ada porsi: tanpa pilihan mulai; simpan membawa versi yang dilihat; hentikan dengan konfirmasi', async () => {
    const user = userEvent.setup();
    m.preview.mockResolvedValue(previewOf(40));
    m.stopShares.mockResolvedValue({ ok: true, value: { goalId: 'g1', stopped: true } });
    hostShare(shared());
    await user.click(screen.getByRole('button', { name: 'Atur porsi tujuan Dana darurat' }));
    expect(await screen.findByRole('textbox', { name: 'Porsi Kamu (%)' })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Mulai hari ini' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Hentikan porsi' }));
    expect(screen.getByText('Hentikan porsi?')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Hentikan' }));
    await waitFor(() => {
      expect(m.stopShares).toHaveBeenCalledWith('bersama', { goalId: 'g1', expectedPlan: 'p1' });
    });
    await waitFor(() => {
      expect(m.toast).toHaveBeenCalledWith({ message: 'Porsi Dana darurat dihentikan' });
    });
  });

  it('versi basi (goal_shares_changed): muat ulang angka terbaru dan beri tahu, tanpa menutup', async () => {
    const user = userEvent.setup();
    m.preview.mockResolvedValue(previewOf(40));
    m.setShares.mockResolvedValue({ ok: false, error: { code: 'goal_shares_changed' } });
    hostShare(shared());
    await user.click(screen.getByRole('button', { name: 'Atur porsi tujuan Dana darurat' }));
    const you = await screen.findByRole('textbox', { name: 'Porsi Kamu (%)' });
    await user.clear(you);
    await user.type(you, '55');
    await user.click(screen.getByRole('button', { name: 'Simpan porsi' }));
    await waitFor(() => {
      expect(m.refresh).toHaveBeenCalled();
    });
    expect(await screen.findByText(/Porsi baru saja diubah/)).toBeTruthy();
    expect(m.toast).not.toHaveBeenCalled();
  });

  it('mengetuk ulang "Bagi rata 50:50" yang sudah terpilih tidak membuat pratinjau macet', async () => {
    const user = userEvent.setup();
    m.preview.mockResolvedValue(previewOf(50));
    hostShare();
    await user.click(screen.getByRole('button', { name: 'Atur porsi tujuan Dana darurat' }));
    expect((await screen.findAllByText('Rp 10.000.000')).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('radio', { name: 'Bagi rata 50:50' }));
    await new Promise((r) => setTimeout(r, 350));
    expect(screen.queryByText('Menghitung…')).toBeNull();
    expect(screen.getAllByText('Rp 10.000.000').length).toBeGreaterThan(0);
  });

  it('mengetik "050" (nilai sama) tidak membuat pratinjau macet', async () => {
    const user = userEvent.setup();
    m.preview.mockResolvedValue(previewOf(50));
    hostShare();
    await user.click(screen.getByRole('button', { name: 'Atur porsi tujuan Dana darurat' }));
    expect((await screen.findAllByText('Rp 10.000.000')).length).toBeGreaterThan(0);
    const you = screen.getByRole('textbox', { name: 'Porsi Kamu (%)' });
    await user.clear(you);
    await user.type(you, '050');
    await new Promise((r) => setTimeout(r, 350));
    expect(screen.queryByText('Menghitung…')).toBeNull();
  });

  it('mengetuk ulang pilihan mulai yang sama tidak membuat pratinjau macet', async () => {
    const user = userEvent.setup();
    m.preview.mockResolvedValue(previewOf(50));
    hostShare();
    await user.click(screen.getByRole('button', { name: 'Atur porsi tujuan Dana darurat' }));
    expect((await screen.findAllByText('Rp 10.000.000')).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('radio', { name: 'Sejak tujuan dibuat, 1 Des 2026' }));
    await new Promise((r) => setTimeout(r, 350));
    expect(screen.queryByText('Menghitung…')).toBeNull();
  });

  it('pratinjau: Yang dibagi dari SQL dengan rumus; melewati target = kalimat tanpa nominal minus', async () => {
    const user = userEvent.setup();
    m.preview.mockResolvedValueOnce(previewOf(50));
    hostShare();
    await user.click(screen.getByRole('button', { name: 'Atur porsi tujuan Dana darurat' }));
    expect(await screen.findByText('Yang dibagi')).toBeTruthy();
    expect(
      screen.getByText(/Target Rp\s10\.000\.000 dikurangi uang bersama Rp\s180\.000/),
    ).toBeTruthy();
    cleanup();
    vi.clearAllMocks();
    const over = previewOf(50);
    over.value.sharedMoney = 12_000_000;
    over.value.toShare = 0;
    m.preview.mockResolvedValue(over);
    hostShare();
    await user.click(screen.getByRole('button', { name: 'Atur porsi tujuan Dana darurat' }));
    expect(await screen.findByText(/sudah mencapai target/)).toBeTruthy();
    expect(screen.queryByText(/dikurangi/)).toBeNull();
  });

  it('lembar: tanggal sebenarnya pada "Sejak tujuan dibuat" dan kalimat pasangan melihat porsi', async () => {
    const user = userEvent.setup();
    m.preview.mockResolvedValue(previewOf(50));
    hostShare();
    await user.click(screen.getByRole('button', { name: 'Atur porsi tujuan Dana darurat' }));
    expect(
      await screen.findByRole('radio', { name: 'Sejak tujuan dibuat, 1 Des 2026' }),
    ).toBeTruthy();
    expect(
      screen.getByText('Nadia melihat porsi ini di kartu. Uang yang sudah masuk tidak berubah.'),
    ).toBeTruthy();
  });
});

describe('TujuanHost: Setor (PR 3)', () => {
  const acc = (id: string, name: string, pocket = 'operasional') => ({
    id,
    name,
    pocket,
    walletType: 'bank',
    openedOn: '2026-01-01',
    archived: false,
    balance: 5_000_000,
  });

  beforeEach(() => {
    m.catatOptions.mockResolvedValue({
      ok: true,
      value: { accounts: [acc('p1', 'Dompet Harian')], categories: [] },
    });
    m.moveTargets.mockResolvedValue({
      ok: true,
      value: {
        accounts: [acc('a1', 'Tabungan BCA', 'tabungan'), acc('a2', 'Tabungan Jago', 'tabungan')],
        categories: [],
      },
    });
  });

  function hostSetor() {
    render(
      <TujuanHost
        ruang="bersama"
        today="2026-12-26"
        wallets={[]}
        goals={[G, goal({ goalId: 'g2', name: 'Liburan', accountId: 'a2' })]}
        partnerName="Nadia"
      >
        <SetorGoalButton goalId="g1" name="Dana darurat" accountId="a1" />
        <SetorGoalButton goalId="g2" name="Liburan" accountId="a2" />
      </TujuanHost>,
    );
  }

  it('sheet belum dimuat sebelum diketuk; diketuk = Transfer Pribadi ke Bersama dengan tujuan dompet tujuan itu', async () => {
    const user = userEvent.setup();
    hostSetor();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(m.catatOptions).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Setor ke tujuan Liburan' }));
    expect(
      await screen.findByRole('dialog', { name: 'Transfer · Pribadi → Bersama' }),
    ).toBeTruthy();
    expect(await screen.findByText('Tabungan Jago · Bersama')).toBeTruthy();
    expect(m.catatOptions).toHaveBeenCalledWith('pribadi');
  });

  it('tujuan lain di halaman yang sama: dompet tujuannya ikut berganti', async () => {
    const user = userEvent.setup();
    hostSetor();
    await user.click(screen.getByRole('button', { name: 'Setor ke tujuan Dana darurat' }));
    expect(await screen.findByText('Tabungan BCA · Bersama')).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    await user.click(screen.getByRole('button', { name: 'Setor ke tujuan Liburan' }));
    expect(await screen.findByText('Tabungan Jago · Bersama')).toBeTruthy();
  });

  it('nama aksesibel diawali teks tampak (Label in Name) dan target sentuh >= 44 px', () => {
    hostSetor();
    const b = screen.getByRole('button', { name: 'Setor ke tujuan Dana darurat' });
    expect(b.textContent).toBe('Setor');
    expect(b.className).toMatch(/min-h-11/);
  });
});
