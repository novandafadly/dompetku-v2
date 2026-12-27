import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { EntryVM, MonthSummaryVM } from '@/features/ledger/types';
import { TransaksiFailed, TransaksiReal } from './transaksi';

vi.mock('@/features/shell/page-header', () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock('./transaksi-islands', () => ({
  CatatEmptyIsland: () => <button type="button">Catat</button>,
  RetryIsland: () => <button type="button">Coba lagi</button>,
}));

const ZERO: MonthSummaryVM = { pemasukan: 0, pengeluaran: 0, selisih: 0, transfer: 0 };

function entry(id: string, over: Partial<EntryVM> = {}): EntryVM {
  return {
    id,
    version: 1,
    kind: 'expense',
    occurredOn: '2026-11-02',
    createdAt: '2026-11-02T08:00:00+07:00',
    createdBy: { id: 'u', name: 'Novanda', initial: 'N' },
    accountId: 'acc-1',
    accountName: 'BCA',
    amount: 25_000,
    categoryName: 'Makan',
    ...over,
  };
}

const base = {
  ruang: 'pribadi' as const,
  today: '2026-11-02',
  month: '2026-11',
  minMonth: '2026-10',
  query: '',
};

describe('TransaksiReal', () => {
  it('daftar per hari (server) + ringkasan bulan + tautan Sampah di bawah daftar', () => {
    render(
      <TransaksiReal
        {...base}
        data={{
          entries: [
            entry('e1', { description: 'Nasi padang' }),
            entry('e2', { occurredOn: '2026-11-01', kind: 'income', amount: 100_000 }),
          ],
          summary: { pemasukan: 100_000, pengeluaran: 25_000, selisih: 75_000, transfer: 0 },
          hasAny: true,
          firstMonth: '2026-10',
        }}
      />,
    );
    const today = screen.getByRole('region', { name: /^Hari ini/ });
    expect(within(today).getByRole('heading', { level: 3 })).toHaveTextContent(/Rp\s?25\.000/);
    const link = within(today).getByRole('link');
    expect(link).toHaveAttribute('href', '/pribadi/transaksi/e1');
    expect(link).toHaveTextContent('Nasi padang');
    expect(link).toHaveTextContent('Makan · BCA');
    expect(screen.getByRole('region', { name: /^Kemarin/ })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    // Kotak cari ada (formulir GET); chip filter prototipe (state klien) tidak dirender.
    expect(screen.getByRole('searchbox')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Filter' })).toBeNull();
    // Navigasi bulan: tautan server, bulan berikutnya mati di bulan berjalan.
    expect(screen.getByRole('link', { name: 'Bulan sebelumnya' })).toHaveAttribute(
      'href',
      '/pribadi/transaksi?bulan=2026-10',
    );
    expect(screen.getByRole('button', { name: 'Bulan berikutnya' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Sampah' })).toHaveAttribute('href', '/pribadi/sampah');
  });

  it('ringkasan dari MonthSummaryVM, tanpa anggaran', async () => {
    const { container } = render(
      <TransaksiReal
        {...base}
        data={{
          entries: [entry('e1')],
          summary: { pemasukan: 100_000, pengeluaran: 25_000, selisih: 75_000, transfer: 40_000 },
          hasAny: true,
          firstMonth: '2026-10',
        }}
      />,
    );
    // HP: segmen Ringkasan; laptop (lebar happy-dom bawaan): kolom ringkasan sudah tampil.
    const tab = screen.queryByRole('tab', { name: 'Ringkasan' });
    if (tab) fireEvent.click(tab);
    const table = await screen.findByRole('table', { name: 'Ringkasan bulan' });
    expect(within(table).getByRole('row', { name: /Pemasukan/ })).toHaveTextContent(/100\.000/);
    expect(within(table).getByRole('row', { name: /Selisih/ })).toHaveTextContent(/75\.000/);
    expect(container).toHaveTextContent(/Tidak termasuk: Transfer antar dompet Rp\s?40\.000/);
    expect(screen.queryByText('Anggaran bulan ini')).toBeNull();
  });

  it('kosong pertama kali: Belum ada transaksi di {Ruang}. + Catat', () => {
    render(
      <TransaksiReal
        {...base}
        ruang="bersama"
        data={{ entries: [], summary: ZERO, hasAny: false, firstMonth: null }}
      />,
    );
    expect(screen.getByText('Belum ada transaksi di Bersama.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Catat' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Sampah' })).toHaveAttribute('href', '/bersama/sampah');
  });

  it('kosong karena bulan: salinan prototipe, tanpa Catat', () => {
    render(
      <TransaksiReal
        {...base}
        month="2026-10"
        data={{ entries: [], summary: ZERO, hasAny: true, firstMonth: '2026-10' }}
      />,
    );
    expect(screen.getByText('Belum ada transaksi di Oktober.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Catat' })).toBeNull();
    // Bulan sebelumnya mati di bulan paling awal (dompet pertama dibuka).
    expect(screen.getByRole('button', { name: 'Bulan sebelumnya' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Bulan berikutnya' })).toHaveAttribute(
      'href',
      '/pribadi/transaksi',
    );
  });

  it('tautan membawa query tema', () => {
    render(
      <TransaksiReal
        {...base}
        query="?theme=light"
        data={{ entries: [entry('e1')], summary: ZERO, hasAny: true, firstMonth: '2026-10' }}
      />,
    );
    expect(screen.getByRole('link', { name: /Makan/ })).toHaveAttribute(
      'href',
      '/pribadi/transaksi/e1?theme=light',
    );
    expect(screen.getByRole('link', { name: 'Sampah' })).toHaveAttribute(
      'href',
      '/pribadi/sampah?theme=light',
    );
  });

  it('kotak cari + filter: formulir GET ke halaman ini dengan nilai aktif dan Atur ulang', () => {
    const CAT = '11111111-1111-4111-8111-111111111111';
    render(
      <TransaksiReal
        {...base}
        month="2026-11"
        query="?theme=gelap"
        filter={{ q: 'kopi', categoryId: CAT, from: '2026-10-01' }}
        categories={[
          { id: CAT, parentId: null, name: 'Makan', type: 'expense', icon: 'x', archived: false },
        ]}
        accounts={[
          {
            id: 'acc-1',
            name: 'BCA',
            pocket: 'operasional',
            walletType: 'bank',
            openedOn: '2026-01-01',
            archived: false,
            balance: 0,
          },
        ]}
        data={{ entries: [], summary: ZERO, hasAny: true, firstMonth: '2026-10' }}
      />,
    );
    const form = screen.getByRole('search', { name: 'Cari transaksi' });
    expect(form).toHaveAttribute('method', 'get');
    expect(form).toHaveAttribute('action', '/pribadi/transaksi');
    expect(within(form).getByRole('searchbox')).toHaveValue('kopi');
    expect(within(form).getByLabelText('Kategori')).toHaveValue(CAT);
    expect(within(form).getByLabelText('Dari tanggal')).toHaveValue('2026-10-01');
    expect(form.querySelector('input[name="bulan"]')).toBeNull();
    expect(form.querySelector('input[name="theme"]')).toHaveValue('gelap');
    expect(screen.getByText('Tidak ada yang cocok dengan “kopi”.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Atur ulang' })).toHaveAttribute(
      'href',
      '/pribadi/transaksi?theme=gelap',
    );
    // Navigasi bulan membawa filter.
    expect(screen.getAllByRole('link', { name: 'Bulan sebelumnya' })[0]).toHaveAttribute(
      'href',
      expect.stringContaining('q=kopi'),
    );
  });
});

describe('TransaksiFailed', () => {
  it('gagal muat: salinan tetap + Coba lagi, role alert', () => {
    render(<TransaksiFailed />);
    const alert = screen.getByRole('alert');
    // Salinan tetap utuh: judul + penjelasan, dibaca berurutan.
    expect(within(alert).getByRole('heading', { level: 2 })).toHaveTextContent(
      'Transaksi belum bisa dimuat.',
    );
    expect(alert).toHaveTextContent(
      /^Transaksi belum bisa dimuat\.\s*Periksa koneksi lalu coba lagi\.\s*Coba lagi$/,
    );
    expect(within(alert).getByRole('button', { name: 'Coba lagi' })).toBeVisible();
  });

  describe('cakupan pencarian kata kunci (UX-A04)', () => {
    const CAT = '11111111-1111-4111-8111-111111111111';
    const empty = { entries: [], summary: ZERO, hasAny: true, firstMonth: '2025-10' };

    it('kosong tanpa rentang: sebut kata kunci dan bulannya + tombol 12 bulan terakhir', () => {
      render(
        <TransaksiReal
          {...base}
          query="?theme=gelap"
          filter={{ q: 'kopi', categoryId: CAT }}
          data={empty}
        />,
      );
      expect(
        screen.getByText('Tidak ada yang cocok dengan “kopi” di November 2026.'),
      ).toBeVisible();
      const widen = screen.getByRole('link', { name: 'Cari di 12 bulan terakhir' });
      const url = new URL(widen.getAttribute('href') ?? '', 'http://x');
      expect(url.pathname).toBe('/pribadi/transaksi');
      expect(url.searchParams.get('q')).toBe('kopi');
      expect(url.searchParams.get('kategori')).toBe(CAT);
      expect(url.searchParams.get('theme')).toBe('gelap');
      expect(url.searchParams.get('dari')).toBe('2025-12-01');
      expect(url.searchParams.get('sampai')).toBe('2026-11-02');
    });

    it('ada hasil tanpa rentang: satu baris kecil + tombol yang sama', () => {
      render(
        <TransaksiReal
          {...base}
          filter={{ q: 'nasi' }}
          data={{ ...empty, entries: [entry('e1', { description: 'Nasi padang' })] }}
        />,
      );
      expect(screen.getByTestId('cari-lingkup')).toHaveTextContent(
        'Pencarian ini hanya melihat November 2026.',
      );
      expect(screen.getByRole('link', { name: 'Cari di 12 bulan terakhir' })).toBeVisible();
    });

    it('dengan rentang: jalan kembali ke bulan semula, filter lain tetap', () => {
      render(
        <TransaksiReal
          {...base}
          month="2026-10"
          filter={{ q: 'nasi', categoryId: CAT, from: '2025-12-01', to: '2026-11-02' }}
          data={{ ...empty, entries: [entry('e1', { description: 'Nasi padang' })] }}
        />,
      );
      const note = screen.getByTestId('cari-lingkup');
      expect(note).toHaveTextContent('Mencari di 1 Des – 2 Nov.');
      const back = within(note).getByRole('link', { name: 'Kembali ke Oktober 2026' });
      const url = new URL(back.getAttribute('href') ?? '', 'http://x');
      expect(url.searchParams.get('bulan')).toBe('2026-10');
      expect(url.searchParams.get('q')).toBe('nasi');
      expect(url.searchParams.get('kategori')).toBe(CAT);
      expect(url.searchParams.has('dari')).toBe(false);
      expect(url.searchParams.has('sampai')).toBe(false);
      expect(screen.queryByRole('link', { name: 'Cari di 12 bulan terakhir' })).toBeNull();
    });

    it('rentang tanpa hasil tetap punya jalan kembali', () => {
      render(<TransaksiReal {...base} filter={{ q: 'zzz', from: '2025-12-01' }} data={empty} />);
      expect(screen.getByText('Tidak ada yang cocok dengan “zzz”.')).toBeVisible();
      expect(screen.getByRole('link', { name: 'Kembali ke November 2026' })).toBeVisible();
    });

    it('tanpa kata kunci tidak ada keterangan lingkup', () => {
      render(
        <TransaksiReal
          {...base}
          filter={{ categoryId: CAT }}
          data={{ ...empty, entries: [entry('e1')] }}
        />,
      );
      expect(screen.queryByTestId('cari-lingkup')).toBeNull();
    });

    it('hasil terpotong di batas dikatakan terus terang', () => {
      render(
        <TransaksiReal
          {...base}
          filter={{ q: 'a' }}
          data={{ ...empty, entries: [entry('e1')], truncated: true }}
        />,
      );
      expect(screen.getByTestId('cari-terpotong')).toHaveTextContent('1.000 transaksi terbaru');
    });

    it('pilihan kategori: rincian di bawah induk, "langsung ke induk saja", arsip bertanda', () => {
      const P = '22222222-2222-4222-8222-222222222222';
      const S = '33333333-3333-4333-8333-333333333333';
      const A = '44444444-4444-4444-8444-444444444444';
      const mk = (id: string, parentId: string | null, name: string, archived = false) => ({
        id,
        parentId,
        name,
        type: 'expense' as const,
        icon: 'x',
        archived,
      });
      render(
        <TransaksiReal
          {...base}
          filter={{ categoryId: P, directOnly: true }}
          categories={[mk(P, null, 'Makan'), mk(S, P, 'Kopi'), mk(A, P, 'Jajan', true)]}
          data={empty}
        />,
      );
      const select = screen.getByLabelText('Kategori');
      const options = within(select)
        .getAllByRole('option')
        .map((o) => o.textContent);
      expect(options).toEqual([
        'Semua kategori',
        'Makan (dengan rincian)',
        'Makan (langsung ke induk saja)',
        '– Kopi',
        '– Jajan (diarsipkan)',
      ]);
      expect(select).toHaveValue(`${P}:langsung`);
    });
  });
});
