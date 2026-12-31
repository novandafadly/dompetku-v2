/* eslint-disable @typescript-eslint/unbound-method -- tes memeriksa pemanggilan vi.fn pada objek tiruan */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountVM, CategoryVM } from '@/features/ledger/types';

const PREPARED = new Blob(['jpeg-bytes'], { type: 'image/jpeg' });
const m = vi.hoisted(() => ({ siapkan: vi.fn() }));

import CatatFoto from './catat-foto';
import { CatatSheet } from './catat-sheet';
import type { CatatSource, ReceiptReadOutcome, SaveOutcome } from './source';

const ACCOUNTS: AccountVM[] = [
  {
    id: 'acc-bca',
    name: 'BCA',
    walletType: 'bank',
    pocket: 'operasional',
    balance: 2_000_000,
    openedOn: '2026-01-01',
    archived: false,
  },
];
const CATEGORIES: CategoryVM[] = [
  {
    id: 'cat-belanja',
    name: 'Belanja',
    type: 'expense',
    icon: 'ForkKnife',
    parentId: null,
    archived: false,
  },
  { id: 'cat-gaji', name: 'Gaji', type: 'income', icon: 'Wallet', parentId: null, archived: false },
];

const PREVIEW = {
  needsCheck: false,
  amount: 87_500,
  description: 'Alfamart',
  categoryId: 'cat-belanja',
  occurredOn: '2026-12-26' as const,
  source: 'gemini' as const,
  quota: { used: 1, limit: 15, remaining: 14, exhausted: false },
};

function makeSource(over: Partial<CatatSource> = {}): CatatSource & {
  readReceipt: ReturnType<typeof vi.fn>;
  attachReceipt: ReturnType<typeof vi.fn>;
  save: ReturnType<typeof vi.fn>;
} {
  return {
    ruangLabel: { pribadi: 'Pribadi', bersama: 'Bersama' },
    options: () => ({ accounts: ACCOUNTS, categories: CATEGORIES, defaultAccountId: 'acc-bca' }),
    chips: (_r: unknown, type: string) => CATEGORIES.filter((c) => c.type === type),
    spaceTransferTargets: () => [],
    save: vi.fn().mockResolvedValue({
      ok: true,
      entryId: 'e-1',
      version: 1,
      replayed: false,
      toast: 'Tercatat',
    } satisfies SaveOutcome),
    undo: () => Promise.resolve(true),
    photoSection: CatatFoto,
    prepareReceipt: m.siapkan,
    readReceipt: vi
      .fn()
      .mockResolvedValue({ ok: true, preview: PREVIEW } satisfies ReceiptReadOutcome),
    attachReceipt: vi.fn().mockResolvedValue({ ok: true }),
    ...over,
  } as never;
}

function renderSheet(source: CatatSource) {
  return render(
    <CatatSheet
      open
      onOpenChange={() => undefined}
      ruang="pribadi"
      source={source}
      today="2026-12-27"
      keypad="os"
    />,
  );
}

async function pickPhoto(user: ReturnType<typeof userEvent.setup>) {
  const input = await screen.findByLabelText<HTMLInputElement>('Pilih dari galeri');
  await user.upload(input, new File(['x'], 'struk.heic', { type: 'image/jpeg' }));
  await screen.findByText(/Foto siap/);
}

beforeEach(() => {
  vi.clearAllMocks();
  m.siapkan.mockResolvedValue({ ok: true, blob: PREPARED });
});

describe('CatatSheet: foto struk', () => {
  it('tanpa readReceipt (prototipe) bagian foto tidak muncul', () => {
    const src = makeSource();
    delete (src as { readReceipt?: unknown }).readReceipt;
    delete (src as { photoSection?: unknown }).photoSection;
    renderSheet(src);
    expect(screen.queryByTestId('catat-foto')).toBeNull();
  });

  it('memilih foto TIDAK mengirim apa pun ke AI; pengungkapan terlihat dekat tombol Baca struk', async () => {
    const user = userEvent.setup();
    const src = makeSource();
    renderSheet(src);
    await pickPhoto(user);
    expect(src.readReceipt).not.toHaveBeenCalled();
    expect(src.attachReceipt).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Baca struk' })).toBeTruthy();
    expect(screen.getByTestId('foto-disclosure').textContent).toMatch(
      /Google Gemini atau Anthropic Claude/,
    );
  });

  it('Baca struk mengirim foto yang sudah disiapkan, mengisi kolom kosong, tanpa menyimpan', async () => {
    const user = userEvent.setup();
    const src = makeSource();
    renderSheet(src);
    await pickPhoto(user);
    await user.click(screen.getByRole('button', { name: 'Baca struk' }));
    await waitFor(() => {
      expect(src.readReceipt).toHaveBeenCalledTimes(1);
    });
    expect(src.readReceipt).toHaveBeenCalledWith('pribadi', PREPARED);
    expect(await screen.findByText(/Terbaca dengan Gemini/)).toBeTruthy();
    expect(screen.getByTestId('foto-info').textContent).toMatch(
      /Sisa bantuan AI hari ini: 14 dari 15/,
    );
    expect(src.save).not.toHaveBeenCalled();
  });

  it('nominal yang sudah diketik tidak ditimpa dan diberi tahu', async () => {
    const user = userEvent.setup();
    const src = makeSource();
    renderSheet(src);
    const amount = screen.getByLabelText(/Nominal|Jumlah/i);
    await user.type(amount, '12000');
    await pickPhoto(user);
    await user.click(screen.getByRole('button', { name: 'Baca struk' }));
    const info = await screen.findByTestId('foto-info');
    expect(info.textContent).toMatch(/Tidak diubah karena sudah kamu isi: nominal/);
    expect((amount as HTMLInputElement).value.replace(/\D/g, '')).toBe('12000');
  });

  it('Baca struk gagal (kuota habis): pesan jelas, foto tetap menempel dan terunggah saat Simpan', async () => {
    const user = userEvent.setup();
    const src = makeSource({
      readReceipt: vi.fn().mockResolvedValue({ ok: false, code: 'quota_exceeded' }),
    });
    renderSheet(src);
    await pickPhoto(user);
    await user.click(screen.getByRole('button', { name: 'Baca struk' }));
    expect((await screen.findByTestId('foto-error')).textContent).toMatch(
      /Kuota AI hari ini habis/,
    );
    expect(screen.getByRole('button', { name: 'Baca struk' })).toBeTruthy();
  });

  it('Simpan: satu transaksi lalu satu unggah foto ke transaksi itu', async () => {
    const user = userEvent.setup();
    const src = makeSource();
    renderSheet(src);
    await pickPhoto(user);
    await user.click(screen.getByRole('button', { name: 'Baca struk' }));
    await screen.findByText(/Terbaca dengan Gemini/);
    await user.click(screen.getByRole('button', { name: /Simpan|Catat/ }));
    await waitFor(() => {
      expect(src.attachReceipt).toHaveBeenCalledTimes(1);
    });
    expect(src.save).toHaveBeenCalledTimes(1);
    expect(src.attachReceipt).toHaveBeenCalledWith('pribadi', 'e-1', PREPARED);
  });

  it('foto dilepas sebelum Simpan: tidak ada unggahan', async () => {
    const user = userEvent.setup();
    const src = makeSource();
    renderSheet(src);
    await pickPhoto(user);
    await user.click(screen.getByRole('button', { name: 'Hapus foto' }));
    await user.type(screen.getByLabelText(/Nominal|Jumlah/i), '5000');
    await user.click(screen.getByText('Belanja'));
    await user.click(screen.getByRole('button', { name: /Simpan|Catat/ }));
    await waitFor(() => {
      expect(src.save).toHaveBeenCalledTimes(1);
    });
    expect(src.attachReceipt).not.toHaveBeenCalled();
  });

  it('format tidak didukung: pesan, tidak ada foto', async () => {
    const user = userEvent.setup();
    m.siapkan.mockResolvedValue({ ok: false, error: 'type' });
    const src = makeSource();
    renderSheet(src);
    const input = await screen.findByLabelText<HTMLInputElement>('Pilih dari galeri');
    await user.upload(input, new File(['x'], 'a.gif', { type: 'image/gif' }));
    expect((await screen.findByTestId('foto-error')).textContent).toMatch(/tidak didukung/);
    expect(screen.queryByRole('button', { name: 'Baca struk' })).toBeNull();
  });

  it('ganti ke Transfer lalu kembali: foto hilang dari layar dan tidak ikut terunggah', async () => {
    const user = userEvent.setup();
    const src = makeSource();
    renderSheet(src);
    await pickPhoto(user);
    await user.click(screen.getByRole('button', { name: /Pengeluaran · Pribadi/ }));
    await user.click(screen.getByRole('menuitemradio', { name: /Transfer/ }));
    expect(screen.queryByTestId('catat-foto')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Transfer · Pribadi/ }));
    await user.click(screen.getByRole('menuitemradio', { name: /Pengeluaran/ }));
    // Yang terlihat: bagian foto kosong lagi, tanpa pratinjau foto.
    expect(await screen.findByTestId('catat-foto')).toBeTruthy();
    expect(screen.queryByAltText('Foto struk yang dipilih')).toBeNull();
    await user.type(screen.getByLabelText(/Nominal|Jumlah/i), '5000');
    await user.click(screen.getByText('Belanja'));
    await user.click(screen.getByRole('button', { name: /Simpan|Catat/ }));
    await waitFor(() => {
      expect(src.save).toHaveBeenCalledTimes(1);
    });
    expect(src.attachReceipt).not.toHaveBeenCalled();
  });

  it('ganti foto lalu Baca struk lagi: isian dari struk pertama diganti bacaan kedua', async () => {
    const user = userEvent.setup();
    const kedua = {
      ...PREVIEW,
      amount: 12_300,
      description: 'Indomaret',
      occurredOn: '2026-12-20' as const,
    };
    const readReceipt = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, preview: PREVIEW })
      .mockResolvedValueOnce({ ok: true, preview: kedua });
    const src = makeSource({ readReceipt });
    renderSheet(src);
    const amount = screen.getByLabelText<HTMLInputElement>(/Nominal|Jumlah/i);
    await pickPhoto(user);
    await user.click(screen.getByRole('button', { name: 'Baca struk' }));
    await waitFor(() => {
      expect(amount.value.replace(/\D/g, '')).toBe('87500');
    });
    await user.click(screen.getByRole('button', { name: 'Hapus foto' }));
    await pickPhoto(user);
    await user.click(screen.getByRole('button', { name: 'Baca struk' }));
    await waitFor(() => {
      expect(amount.value.replace(/\D/g, '')).toBe('12300');
    });
    expect(screen.getByTestId('foto-info').textContent).not.toMatch(/sudah kamu isi/);
  });

  it('total tidak terbaca: nominal dibiarkan kosong, toko dan tanggal terisi, orang diminta mengisi', async () => {
    const user = userEvent.setup();
    const tanpaTotal = { ...PREVIEW, amount: null };
    const src = makeSource({
      readReceipt: vi.fn().mockResolvedValue({ ok: true, preview: tanpaTotal }),
    });
    renderSheet(src);
    const amount = screen.getByLabelText<HTMLInputElement>(/Nominal|Jumlah/i);
    await pickPhoto(user);
    await user.click(screen.getByRole('button', { name: 'Baca struk' }));
    const info = await screen.findByTestId('foto-info');
    expect(info.textContent).toMatch(/Total tidak terbaca. Isi nominal sendiri/);
    expect(info.textContent).toMatch(/Terisi: kategori, tanggal, keterangan/);
    expect(info.textContent).not.toMatch(/nominal,/);
    expect(amount.value.replace(/\D/g, '')).toBe('');
    expect(src.save).not.toHaveBeenCalled();
  });

  it('total terbaca tetapi ragu: nominal terisi dan ditandai Perlu cek', async () => {
    const user = userEvent.setup();
    const src = makeSource({
      readReceipt: vi
        .fn()
        .mockResolvedValue({ ok: true, preview: { ...PREVIEW, needsCheck: true } }),
    });
    renderSheet(src);
    const amount = screen.getByLabelText<HTMLInputElement>(/Nominal|Jumlah/i);
    await pickPhoto(user);
    await user.click(screen.getByRole('button', { name: 'Baca struk' }));
    expect((await screen.findByTestId('foto-info')).textContent).toMatch(
      /Perlu cek: total pada foto/,
    );
    expect(amount.value.replace(/\D/g, '')).toBe('87500');
  });

  it('bacaan kedua tanpa total: nominal bacaan pertama yang belum diubah dikosongkan, tidak dipertahankan', async () => {
    const user = userEvent.setup();
    const readReceipt = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, preview: PREVIEW })
      .mockResolvedValueOnce({ ok: true, preview: { ...PREVIEW, amount: null } });
    const src = makeSource({ readReceipt });
    renderSheet(src);
    const amount = screen.getByLabelText<HTMLInputElement>(/Nominal|Jumlah/i);
    await pickPhoto(user);
    await user.click(screen.getByRole('button', { name: 'Baca struk' }));
    await waitFor(() => {
      expect(amount.value.replace(/\D/g, '')).toBe('87500');
    });
    await user.click(screen.getByRole('button', { name: 'Hapus foto' }));
    await pickPhoto(user);
    await user.click(screen.getByRole('button', { name: 'Baca struk' }));
    await waitFor(() => {
      expect(amount.value.replace(/\D/g, '')).toBe('');
    });
  });

  it('isian yang diubah orang sesudah baca struk tidak ditimpa bacaan berikutnya', async () => {
    const user = userEvent.setup();
    const kedua = { ...PREVIEW, amount: 12_300 };
    const readReceipt = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, preview: PREVIEW })
      .mockResolvedValueOnce({ ok: true, preview: kedua });
    const src = makeSource({ readReceipt });
    renderSheet(src);
    const amount = screen.getByLabelText<HTMLInputElement>(/Nominal|Jumlah/i);
    await pickPhoto(user);
    await user.click(screen.getByRole('button', { name: 'Baca struk' }));
    await waitFor(() => {
      expect(amount.value.replace(/\D/g, '')).toBe('87500');
    });
    await user.clear(amount);
    await user.type(amount, '9000');
    await user.click(screen.getByRole('button', { name: 'Baca struk' }));
    expect((await screen.findByTestId('foto-info')).textContent).toMatch(
      /Tidak diubah karena sudah kamu isi: nominal/,
    );
    expect(amount.value.replace(/\D/g, '')).toBe('9000');
  });

  it('bacaan kedua tanpa tanggal, kategori, dan keterangan: isian struk lama yang belum diubah dikosongkan', async () => {
    const user = userEvent.setup();
    const kosong = {
      ...PREVIEW,
      amount: 12_300,
      description: '',
      categoryId: null,
      occurredOn: null,
    };
    const readReceipt = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, preview: PREVIEW })
      .mockResolvedValueOnce({ ok: true, preview: kosong });
    const src = makeSource({ readReceipt });
    renderSheet(src);
    const amount = screen.getByLabelText<HTMLInputElement>(/Nominal|Jumlah/i);
    await pickPhoto(user);
    await user.click(screen.getByRole('button', { name: 'Baca struk' }));
    await waitFor(() => {
      expect(amount.value.replace(/\D/g, '')).toBe('87500');
    });
    expect(screen.getByDisplayValue('Alfamart')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Hapus foto' }));
    await pickPhoto(user);
    await user.click(screen.getByRole('button', { name: 'Baca struk' }));
    await waitFor(() => {
      expect(amount.value.replace(/\D/g, '')).toBe('12300');
    });
    expect(screen.queryByDisplayValue('Alfamart')).toBeNull();
    // Kategori struk lama tidak tersisa: Simpan baru bisa setelah kategori dipilih orang.
    expect(screen.getByRole('radio', { name: /Belanja/ }).getAttribute('aria-checked')).toBe(
      'false',
    );
    await user.click(screen.getByText('Belanja'));
    await user.click(screen.getByRole('button', { name: /Simpan|Catat/ }));
    await waitFor(() => {
      expect(src.save).toHaveBeenCalledTimes(1);
    });
    expect(src.save).toHaveBeenCalledWith(
      expect.objectContaining({ date: '2026-12-27', description: '' }),
    );
  });
});
