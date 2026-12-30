import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PeriodVM } from '@/features/ledger/types';
import type { BudgetOverviewVM, KalenderData, RencanaData } from '@/features/rencana/types';
import { RencanaFailed, RencanaReal } from './rencana';

afterEach(cleanup);

const host = vi.hoisted(() => vi.fn());
vi.mock('./rencana-islands', () => ({
  RencanaHostIsland: (props: { children: ReactNode }) => {
    host({ ...props, children: undefined });
    return <div data-testid="host">{props.children}</div>;
  },
  BudgetRowIsland: ({
    categoryId,
    className,
    children,
  }: {
    categoryId: string;
    className: string;
    children: ReactNode;
  }) => (
    <button type="button" data-budget-row={categoryId} className={className}>
      {children}
    </button>
  ),
  SetBudgetIsland: ({ label, className }: { label: string; className?: string }) => (
    <button type="button" className={className}>
      {label}
    </button>
  ),
  AddSubIsland: ({
    parentId,
    parentName,
    className,
  }: {
    parentId: string;
    parentName: string;
    className: string;
  }) => (
    <button type="button" data-add-sub={parentId} className={className}>
      Tambah rincian untuk {parentName}
    </button>
  ),
  BagiPendapatanIsland: () => <button type="button">Bagi pendapatan</button>,
  SimulasiAnggaranIsland: ({ categoryName }: { categoryName: string }) => (
    <button type="button">{`Lihat simulasi ${categoryName}`}</button>
  ),
  CopyBudgetsIsland: () => <button type="button">Salin anggaran periode lalu</button>,
  CopyConflictIsland: () => null,
  BillBodyIsland: ({
    billId,
    className,
    children,
  }: {
    billId: string;
    className: string;
    children: ReactNode;
  }) => (
    <button type="button" data-bill-row={billId} className={className}>
      {children}
    </button>
  ),
  AddBillIsland: ({ label, className }: { label: string; className?: string }) => (
    <button type="button" className={className}>
      {label}
    </button>
  ),
  PayIsland: ({ billName, amountText }: { billName: string; amountText: string }) => (
    <button type="button" aria-label={`Bayar ${billName}, ${amountText}`}>
      Bayar
    </button>
  ),
  UnskipIsland: ({ billName }: { billName: string }) => (
    <button type="button" aria-label={`Batalkan lewati ${billName}`}>
      Batalkan lewati
    </button>
  ),
  PromoteSubscriptionIsland: ({
    prefill,
  }: {
    prefill: {
      name: string;
      repeatValue?: string | undefined;
      startsOn?: string | null | undefined;
    };
  }) => (
    <button
      type="button"
      data-repeat={prefill.repeatValue}
      data-starts-on={prefill.startsOn ?? ''}
      aria-label={`Jadikan tagihan ${prefill.name}`}
    >
      Jadikan tagihan
    </button>
  ),
  DismissSubscriptionIsland: ({ name }: { name: string }) => (
    <button type="button" aria-label={`Abaikan ${name}`}>
      Abaikan
    </button>
  ),
}));
vi.mock('./transaksi-islands', () => ({
  RetryIsland: () => <button type="button">Coba lagi</button>,
}));
vi.mock('@/features/shell/page-header', () => ({
  PageHeader: ({ title, action }: { title: string; action?: ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {action}
    </header>
  ),
}));

const PERIOD: PeriodVM = {
  label: 'November 2026 · 23 Okt – 24 Nov',
  from: '2026-10-23',
  to: '2026-11-24',
  labelMonth: '2026-11-01',
  daysLeft: 20,
  holidaysKnown: true,
  basis: 'gajian',
};

const row = (over: Partial<BudgetOverviewVM> & Pick<BudgetOverviewVM, 'categoryId' | 'name'>) =>
  ({
    icon: 'Tag',
    budget: null,
    wajib: false,
    spent: 0,
    pct: null,
    remaining: null,
    archived: false,
    parentId: null,
    subAllocated: null,
    maxAmount: null,
    ...over,
  }) satisfies BudgetOverviewVM;

const data = (over: Partial<RencanaData> = {}): RencanaData => ({
  period: PERIOD,
  previous: { labelMonth: '2026-10-01', budgetCount: 0, wajibCount: 0, amounts: {} },
  budgets: [],
  subBudgets: [],
  totals: { budget: 0, spent: 0, remaining: 0, pct: 0 },
  bills: [],
  due: [],
  upcoming: [],
  subscriptions: [],
  today: '2026-11-05',
  accounts: [],
  categories: [],
  ...over,
});

const BUDGETS = [
  row({
    categoryId: 'k-makan',
    name: 'Makan Siang & Minum',
    budget: 1_000_000,
    spent: 850_000,
    pct: 85,
    remaining: 150_000,
    wajib: true,
  }),
  row({
    categoryId: 'k-motor',
    name: 'Transportasi',
    budget: 500_000,
    spent: 100_000,
    pct: 20,
    remaining: 400_000,
  }),
  row({ categoryId: 'k-hiburan', name: 'Hiburan', spent: 75_000 }),
];

const bill = (over: Partial<RencanaData['bills'][number]> = {}): RencanaData['bills'][number] => ({
  billId: 'b1',
  name: 'Listrik PLN',
  amount: 485_000,
  categoryId: 'k-listrik-air',
  categoryName: 'Listrik & Air',
  rootCategoryId: 'k-listrik',
  accountId: null,
  accountName: null,
  dayOfMonth: 5,
  startsOn: '2026-01-01',
  endsOn: null,
  archived: false,
  nextDueOn: '2026-12-05',
  nextOccurrenceId: 'o1',
  repeatUnit: 'month',
  repeatEvery: 1,
  ...over,
});

/** Teks dengan spasi (termasuk NBSP dari format Rupiah) dirapatkan. */
const flat = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ');

const view = (
  d: RencanaData,
  over: {
    ruang?: 'pribadi' | 'bersama';
    bagian?: 'anggaran' | 'tagihan';
    kalender?: KalenderData | null;
  } = {},
) =>
  render(
    <RencanaReal
      ruang={over.ruang ?? 'pribadi'}
      bagian={over.bagian ?? 'anggaran'}
      query=""
      data={d}
      kalender={over.kalender ?? null}
    />,
  );

describe('RencanaReal: anggaran rincian (S10-SB1)', () => {
  const subs = [
    row({
      categoryId: 'k-ojek',
      name: 'Ojek',
      parentId: 'k-motor',
      budget: 200_000,
      spent: 190_000,
      pct: 95,
      remaining: 10_000,
      maxAmount: 500_000,
    }),
    row({ categoryId: 'k-parkir', name: 'Parkir', parentId: 'k-motor', maxAmount: 300_000 }),
  ];
  const parents = BUDGETS.map((b) =>
    b.categoryId === 'k-motor' ? { ...b, subAllocated: 200_000 } : b,
  );

  it('rincian bersarang di bawah induknya: daftar berlabel, baris membuka sheet, tanpa Wajib, baris ringkasan induk', () => {
    view(data({ budgets: parents, subBudgets: subs }));
    const list = screen.getByRole('list', { name: 'Rincian Transportasi' });
    const rows = within(list).getAllByRole('button');
    expect(rows.map((r) => r.getAttribute('data-budget-row'))).toEqual(['k-ojek']);
    expect(rows[0]?.textContent).toContain('95% terpakai');
    expect(rows[0]?.textContent).not.toContain('Wajib');
    const induk = screen
      .getAllByRole('button')
      .find((b) => b.getAttribute('data-budget-row') === 'k-motor');
    // Toples induk: jumlah rincian; ringkasan alokasinya di kartu Rincian anggaran.
    expect(flat(induk)).toContain('1 rincian');
    const ringkas = screen.getByRole('region', { name: 'Rincian anggaran' });
    expect(flat(ringkas)).toContain('Dibagi ke 1 rincian · Rp 200.000');
    // Induk tanpa rincian tidak membawa daftar maupun ringkasan.
    expect(screen.queryByRole('list', { name: 'Rincian Makan Siang & Minum' })).toBeNull();
  });

  it('header induk: terpakai dari anggaran induk (sama dengan toples) + Di luar rincian bertaut ke Transaksi tersaring', () => {
    const parentsFull = BUDGETS.map((b) =>
      b.categoryId === 'k-motor'
        ? { ...b, spent: 300_000, pct: 60, remaining: 200_000, subAllocated: 200_000 }
        : b,
    );
    view(data({ budgets: parentsFull, subBudgets: subs }));
    const ringkas = screen.getByRole('region', { name: 'Rincian anggaran' });
    const text = flat(ringkas);
    expect(text).toMatch(/Terpakai Rp 300\.000\s*Rp 300\.000 dari Rp 500\.000/);
    expect(text).toMatch(/Dibagi ke 1 rincian · Rp 200\.000\s*Rp 200\.000 dianggarkan/);
    const link = within(ringkas).getByRole('link', { name: /Di luar rincian/ });
    expect(flat(link)).toMatch(/^Di luar rincian: Rp 110\.000/);
    const url = new URL(link.getAttribute('href') ?? '', 'http://x');
    expect(url.pathname).toBe('/pribadi/transaksi');
    expect(url.searchParams.get('kategori')).toBe('k-motor');
    expect(url.searchParams.get('kecuali')).toBe('k-ojek');
    expect(url.searchParams.get('dari')).toBe('2026-10-23');
    expect(url.searchParams.get('sampai')).toBe('2026-11-24');
  });

  it('tidak ada pengeluaran di luar rincian: baris tidak tampil', () => {
    const parentsFull = BUDGETS.map((b) =>
      b.categoryId === 'k-motor' ? { ...b, spent: 190_000, subAllocated: 200_000 } : b,
    );
    view(data({ budgets: parentsFull, subBudgets: subs }));
    expect(screen.queryByRole('link', { name: /Di luar rincian/ })).toBeNull();
  });

  it('Tambah rincian hanya untuk induk yang masih punya subkategori aktif tanpa anggaran', () => {
    view(data({ budgets: parents, subBudgets: subs }));
    expect(screen.getByRole('button', { name: 'Tambah rincian untuk Transportasi' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Tambah rincian untuk/ })).toHaveLength(1);
  });

  it('semua rincian sudah beranggaran: tanpa Tambah rincian', () => {
    view(data({ budgets: parents, subBudgets: subs.slice(0, 1) }));
    expect(screen.queryByRole('button', { name: /^Tambah rincian untuk/ })).toBeNull();
  });

  it('pulau Host menerima subRows', () => {
    view(data({ budgets: parents, subBudgets: subs }));
    expect(host).toHaveBeenLastCalledWith(expect.objectContaining({ subRows: subs }));
  });
});

describe('RencanaReal: daftar Anggaran (S9-AN1)', () => {
  it('perkiraan, batas harian, dan tombol saudara Lihat simulasi hanya di toples hampir habis tanpa tombol bersarang', () => {
    view(
      data({
        budgets: BUDGETS.map((b) => ({
          ...b,
          perkiraanLewat: 45_000,
          batasHarian: 15_000,
          sisaHari: 10,
        })),
      }),
    );
    const bagian = screen.getByRole('region', { name: 'Dianggarkan' });
    const tombol = within(bagian).getAllByRole('button');
    // 2 tombol Atur anggaran (k-makan & k-motor) + 1 tombol saudara Lihat simulasi untuk k-makan saja.
    expect(tombol).toHaveLength(3);
    expect(tombol[0]).toHaveTextContent(/85% terpakai/);
    expect(tombol[0]).toHaveTextContent(/Perkiraan lewat batas Rp 45\.000/);
    expect(tombol[0]).toHaveTextContent(/Batas belanja Rp 15\.000.*\/hari/);
    expect(tombol[0]).toHaveTextContent(/10 hari termasuk hari ini/);
    expect(tombol[1]).toHaveTextContent(/Lihat simulasi/);
    // Pastikan tidak ada tombol bersarang.
    expect(tombol[0]?.contains(tombol[1] ?? null)).toBe(false);
    expect(tombol[2]).not.toHaveTextContent(/perkiraan/i);
    expect(screen.queryByRole('region', { name: /perkiraan/i })).toBeNull();
  });
  it('tanpa risiko tambahan, toples tetap seperti semula', () => {
    view(data({ budgets: BUDGETS }));
    expect(screen.queryByText(/Perkiraan lewat batas/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Lihat simulasi/ })).toBeNull();
  });

  it('judul periode, kartu total, Dianggarkan (urut persen), Belum dianggarkan, tombol Atur anggaran', () => {
    view(
      data({
        budgets: BUDGETS,
        totals: { budget: 1_500_000, spent: 950_000, remaining: 550_000, pct: 63 },
      }),
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Rencana' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'November 2026' })).toBeTruthy();
    expect(screen.getByText('23 Okt – 24 Nov · berjalan, 20 hari lagi')).toBeTruthy();
    const total = screen.getByRole('region', { name: /Terpakai/ });
    expect(flat(total)).toContain('dari Rp 1.500.000');
    const dianggarkan = screen.getByRole('region', { name: 'Dianggarkan' });
    const rows = within(dianggarkan).getAllByRole('button');
    expect(rows.map((r) => r.getAttribute('data-budget-row'))).toEqual(['k-makan', 'k-motor']);
    // Toples: sisa tertulis sebagai angka (85% terpakai dari Rp 1.000.000 = sisa Rp 150.000).
    expect(rows[0]?.textContent).toContain('Rp 150.000');
    expect(rows[0]?.textContent).toContain('sisa dari');
    expect(rows[0]?.textContent).toContain('Wajib');
    const belum = screen.getByRole('region', { name: 'Belum dianggarkan' });
    expect(within(belum).getAllByRole('button')).toHaveLength(1);
    expect(belum.textContent).toContain('Hiburan');
    expect(flat(belum)).toContain('Rp 75.000 periode ini');
    // Header laptop + dasar daftar (hidden/laptop:block diatur CSS).
    expect(screen.getAllByRole('button', { name: 'Atur anggaran' })).toHaveLength(2);
  });

  it('pulau mendapat bulan label, rentang, anggaran periode lalu, dan nama tagihan aktif per induk', () => {
    view(
      data({
        budgets: BUDGETS,
        previous: {
          labelMonth: '2026-10-01',
          budgetCount: 1,
          wajibCount: 0,
          amounts: { 'k-hiburan': 90_000 },
        },
        bills: [
          bill(),
          bill({ billId: 'b2', name: 'Lama', rootCategoryId: 'k-x', archived: true }),
        ],
      }),
    );
    expect(host).toHaveBeenLastCalledWith(
      expect.objectContaining({
        ruang: 'pribadi',
        month: '2026-11',
        range: '23 Okt – 24 Nov',
        previous: { 'k-hiburan': 90_000 },
        billNameByRoot: { 'k-listrik': 'Listrik PLN' },
        rows: BUDGETS,
      }),
    );
  });

  it('semua kategori sudah dianggarkan: Belum dianggarkan memberi tahu, tanpa daftar', () => {
    view(data({ budgets: BUDGETS.filter((b) => b.budget !== null) }));
    const belum = screen.getByRole('region', { name: 'Belum dianggarkan' });
    expect(belum.textContent).toContain('Semua kategori sudah punya anggaran.');
    expect(within(belum).queryAllByRole('button')).toHaveLength(0);
  });

  it('kategori terarsip yang masih beranggaran tetap di Dianggarkan, tidak di Belum dianggarkan', () => {
    view(
      data({
        budgets: [
          ...BUDGETS,
          row({
            categoryId: 'k-lama',
            name: 'Lama',
            budget: 50_000,
            pct: 0,
            remaining: 50_000,
            archived: true,
          }),
        ],
      }),
    );
    const ids = within(screen.getByRole('region', { name: 'Dianggarkan' }))
      .getAllByRole('button')
      .map((r) => r.getAttribute('data-budget-row'));
    expect(ids).toContain('k-lama');
    expect(
      within(screen.getByRole('region', { name: 'Belum dianggarkan' })).queryByText('Lama'),
    ).toBeNull();
  });
});

describe('RencanaReal: tombol Atur anggaran (D4, M1)', () => {
  it('bawah daftar disembunyikan di laptop (header membawa aksi); keduanya hilang bila semua dianggarkan', () => {
    view(data({ budgets: BUDGETS }));
    const [header, bottom] = screen.getAllByRole('button', { name: 'Atur anggaran' });
    expect(header?.closest('header')).toBeTruthy();
    expect(bottom?.className).toContain('laptop:hidden');
    cleanup();
    view(data({ budgets: BUDGETS.filter((b) => b.budget !== null) }));
    expect(screen.queryByRole('button', { name: 'Atur anggaran' })).toBeNull();
  });

  it('periode baru: judul periode tampil di atas kartu catatan, satu tombol Atur anggaran', () => {
    view(
      data({
        budgets: BUDGETS.slice(2),
        previous: { labelMonth: '2026-10-01', budgetCount: 3, wajibCount: 1, amounts: { x: 1 } },
      }),
    );
    expect(screen.getByRole('heading', { level: 2, name: 'November 2026' })).toBeTruthy();
    expect(screen.getByText('23 Okt – 24 Nov · berjalan, 20 hari lagi')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Atur anggaran' })).toHaveLength(1);
  });
});

describe('RencanaReal: kosong = ajakan (S9-RC0)', () => {
  it('ruang tanpa anggaran dan tagihan: judul menyebut ruang, satu ajakan, tanpa Rp 0', () => {
    view(data({ budgets: [row({ categoryId: 'k1', name: 'Makan' })] }), { ruang: 'bersama' });
    expect(
      screen.getByRole('heading', { level: 2, name: 'Belum ada rencana di Bersama.' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Atur anggaran pertama' })).toBeTruthy();
    expect(document.body.textContent).not.toContain('Rp 0');
    expect(screen.queryByRole('region', { name: 'Dianggarkan' })).toBeNull();
  });

  it('punya tagihan tetapi belum anggaran: ajakan kecil bagian Anggaran + daftar kategori', () => {
    view(data({ budgets: BUDGETS.slice(2), bills: [bill()] }));
    expect(screen.getByRole('heading', { level: 2, name: 'Belum ada anggaran.' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Atur anggaran pertama' })).toBeTruthy();
    expect(
      within(screen.getByRole('region', { name: 'Belum dianggarkan' })).getAllByRole('button'),
    ).toHaveLength(1);
  });

  it('tautan Review bulanan: ada bila ada pengeluaran tanpa anggaran, tidak ada bila kosong sama sekali (JS-13)', () => {
    const { unmount } = view(
      data({ budgets: [row({ categoryId: 'k1', name: 'Makan', spent: 25_000 })], bills: [bill()] }),
    );
    expect(screen.getByRole('link', { name: 'Review bulanan' })).toBeTruthy();
    unmount();
    view(data({ budgets: [row({ categoryId: 'k1', name: 'Makan', spent: 0 })], bills: [bill()] }));
    expect(screen.queryByRole('link', { name: 'Review bulanan' })).toBeNull();
  });

  it('periode baru kosong dengan anggaran periode lalu: kartu catatan + Salin + Atur anggaran', () => {
    view(
      data({
        budgets: BUDGETS.slice(2),
        previous: { labelMonth: '2026-10-01', budgetCount: 3, wajibCount: 1, amounts: { x: 1 } },
      }),
    );
    const note = screen.getByRole('region', { name: 'Anggaran periode lalu' });
    expect(note.textContent).toContain(
      'Periode ini belum punya anggaran. Periode lalu ada 3 anggaran.',
    );
    expect(note.textContent).toContain(
      'Anggaran wajib periode lalu belum ikut menghitung aman dipakai sampai diatur lagi.',
    );
    expect(within(note).getByRole('button', { name: 'Salin anggaran periode lalu' })).toBeTruthy();
    expect(within(note).getByRole('button', { name: 'Atur anggaran' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Atur anggaran pertama' })).toBeNull();
  });

  it('kalimat wajib hanya bila periode lalu punya anggaran wajib', () => {
    view(
      data({
        budgets: BUDGETS.slice(2),
        previous: { labelMonth: '2026-10-01', budgetCount: 2, wajibCount: 0, amounts: {} },
      }),
    );
    expect(document.body.textContent).not.toContain('Anggaran wajib periode lalu');
  });

  it('tombol Salin tidak tampil bila periode ini sudah punya anggaran, atau periode lalu kosong', () => {
    view(
      data({
        budgets: BUDGETS,
        previous: { labelMonth: '2026-10-01', budgetCount: 4, wajibCount: 0, amounts: {} },
      }),
    );
    expect(screen.queryByRole('button', { name: 'Salin anggaran periode lalu' })).toBeNull();
    cleanup();
    view(data({ budgets: BUDGETS.slice(2), bills: [bill()] }));
    expect(screen.queryByRole('button', { name: 'Salin anggaran periode lalu' })).toBeNull();
  });
});

describe('RencanaReal: segmen dan bagian Tagihan', () => {
  it('segmen tautan dengan aria-current pada bagian aktif; Tagihan membawa ?bagian=tagihan', () => {
    view(data({ budgets: BUDGETS }));
    expect(screen.getByRole('button', { name: 'Bagi pendapatan' })).toBeVisible();
    const nav = screen.getByRole('navigation', { name: 'Bagian Rencana' });
    const [anggaran, tagihan] = within(nav).getAllByRole('link');
    expect(anggaran).toHaveAttribute('aria-current', 'page');
    expect(anggaran).toHaveAttribute('href', '/pribadi/rencana');
    expect(tagihan).not.toHaveAttribute('aria-current');
    expect(tagihan).toHaveAttribute('href', '/pribadi/rencana?bagian=tagihan');
    expect(nav.querySelector('[role="tablist"]')).toBeNull();
  });

  it('bagian Tagihan menandai Tagihan dan mempertahankan tema di tautan', () => {
    render(
      <RencanaReal
        ruang="bersama"
        bagian="tagihan"
        query="?theme=dark"
        data={data({ budgets: BUDGETS })}
      />,
    );
    const nav = screen.getByRole('navigation', { name: 'Bagian Rencana' });
    const [anggaran, tagihan] = within(nav).getAllByRole('link');
    expect(screen.queryByRole('button', { name: 'Bagi pendapatan' })).toBeNull();
    expect(tagihan).toHaveAttribute('aria-current', 'page');
    expect(anggaran).toHaveAttribute('href', '/bersama/rencana?theme=dark');
    expect(tagihan).toHaveAttribute('href', '/bersama/rencana?theme=dark&bagian=tagihan');
    expect(screen.queryByRole('region', { name: 'Dianggarkan' })).toBeNull();
  });
});

describe('RencanaFailed', () => {
  it('salinan tetap + Coba lagi, tanpa data', () => {
    render(<RencanaFailed />);
    expect(screen.getByRole('alert')).toHaveTextContent('Rencana belum bisa dimuat.');
    expect(screen.getByRole('button', { name: 'Coba lagi' })).toBeTruthy();
  });
});

const occ = (over: Partial<RencanaData['due'][number]> = {}): RencanaData['due'][number] => ({
  occurrenceId: 'o1',
  billId: 'b1',
  name: 'Listrik PLN',
  amount: 485_000,
  dueOn: '2026-11-10',
  daysUntil: 4,
  overdue: false,
  posted: false,
  skipped: false,
  entryId: null,
  paidOn: null,
  ...over,
});

describe('RencanaReal: Tagihan (S9-TG1)', () => {
  const tagihan = (over: Partial<RencanaData> = {}) => view(data(over), { bagian: 'tagihan' });

  it('kelompok Lewat jatuh tempo / Periode ini / Berikutnya, kelompok kosong tidak dirender', () => {
    tagihan({
      bills: [
        bill(),
        bill({ billId: 'b2', name: 'Internet' }),
        bill({ billId: 'b3', name: 'Kartu' }),
      ],
      due: [
        occ({
          occurrenceId: 'o0',
          billId: 'b2',
          name: 'Internet',
          dueOn: '2026-11-01',
          daysUntil: -5,
          overdue: true,
          amount: 300_000,
        }),
        occ(),
      ],
      upcoming: [
        occ({
          occurrenceId: 'o9',
          billId: 'b3',
          name: 'Kartu',
          dueOn: '2026-12-20',
          daysUntil: 44,
          amount: 1_200_000,
        }),
      ],
    });
    const lewat = screen.getByRole('region', { name: 'Lewat jatuh tempo' });
    expect(flat(lewat)).toContain('Internet');
    expect(flat(lewat)).toContain('Lewat 5 hari');
    const periode = screen.getByRole('region', { name: 'Periode ini' });
    expect(flat(periode)).toContain('Listrik PLN');
    expect(flat(periode)).toContain('4 hari lagi');
    expect(flat(periode)).toContain('Rp 485.000');
    const next = screen.getByRole('region', { name: 'Berikutnya' });
    expect(flat(next)).toContain('20 Des');
    expect(screen.queryByText(/Tagihan diarsipkan/)).toBeNull();
  });

  it('Bayar bernama dengan nominal; Lunas tanpa Bayar; Dilewati punya Batalkan lewati', () => {
    tagihan({
      bills: [
        bill(),
        bill({ billId: 'b2', name: 'Internet' }),
        bill({ billId: 'b3', name: 'Kartu' }),
      ],
      due: [
        occ(),
        occ({
          occurrenceId: 'o2',
          billId: 'b2',
          name: 'Internet',
          posted: true,
          paidOn: '2026-10-21',
          amount: 310_000,
          daysUntil: -16,
        }),
        occ({ occurrenceId: 'o3', billId: 'b3', name: 'Kartu', skipped: true }),
      ],
    });
    expect(screen.getAllByRole('button', { name: /^Bayar / })).toHaveLength(1);
    expect(screen.getByRole('button', { name: /^Bayar Listrik PLN, Rp\s485\.000$/ })).toBeTruthy();
    expect(screen.getByText('Lunas · 21 Okt')).toBeTruthy();
    expect(screen.getByText('Dilewati')).toBeTruthy();
    expect(flat(document.querySelector('[data-bill-row="b3"]'))).toMatch(/Dilewati·Rp\s485\.000/);
    expect(screen.getByRole('button', { name: 'Batalkan lewati Kartu' })).toBeTruthy();
  });

  it('badan baris menyebut Ubah tagihan; arsip terlipat dan baca-saja', () => {
    tagihan({
      bills: [bill(), bill({ billId: 'b9', name: 'Lama', archived: true })],
      due: [occ()],
    });
    const body = document.querySelector('[data-bill-row="b1"]');
    expect(body?.textContent).toContain('Ubah tagihan Listrik PLN');
    const details = document.querySelector('details');
    expect(details?.hasAttribute('open')).toBe(false);
    expect(details?.textContent).toContain('Tagihan diarsipkan (1)');
    expect(details?.querySelector('button')).toBeNull();
  });

  it('ada anggaran tetapi tanpa tagihan: ajakan bagian Tagihan dengan Tambah tagihan', () => {
    tagihan({ budgets: BUDGETS });
    expect(screen.getByRole('heading', { level: 2, name: 'Belum ada tagihan.' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tambah tagihan' })).toBeTruthy();
  });

  it('RC0 punya dua aksi: Atur anggaran pertama dan Tambah tagihan', () => {
    view(data());
    expect(screen.getByRole('button', { name: 'Atur anggaran pertama' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tambah tagihan' })).toBeTruthy();
  });

  it('pulau mendapat data tagihan (tanpa kategori/dompet lain) dan wajibRoots', () => {
    view(
      data({
        budgets: [
          row({
            categoryId: 'k-listrik',
            name: 'Listrik & Air',
            budget: 1,
            wajib: true,
            pct: 0,
            remaining: 1,
          }),
        ],
        bills: [bill()],
        due: [occ()],
        upcoming: [occ({ occurrenceId: 'o9', dueOn: '2026-12-10', daysUntil: 34 })],
      }),
    );
    const props = host.mock.calls.at(-1)?.[0] as {
      bill: { occurrences: unknown[]; wajibRoots: unknown; today: string };
    };
    expect(props.bill.occurrences).toHaveLength(2);
    expect(props.bill.wajibRoots).toEqual({ 'k-listrik': true });
    expect(props.bill.today).toBe('2026-11-05');
  });
});

describe('RencanaReal: toples anggaran (redesign Meong)', () => {
  it('satu tombol per anggaran dalam rak toples, caption ikan, status lewat ikon + teks', () => {
    view(
      data({
        budgets: [
          row({
            categoryId: 'k-makan',
            name: 'Makan Siang & Minum',
            budget: 100_000,
            spent: 224_000,
            pct: 224,
            remaining: -124_000,
            wajib: true,
          }),
          ...BUDGETS.slice(1),
        ],
        totals: { budget: 1_500_000, spent: 950_000, remaining: 550_000, pct: 63 },
      }),
    );
    expect(
      screen.getByText('Satu ikan = 10% anggaran. Ikannya habis, anggarannya habis.'),
    ).toBeTruthy();
    const lewat = screen
      .getAllByRole('button')
      .find((b) => b.getAttribute('data-budget-row') === 'k-makan');
    expect(flat(lewat)).toContain('Lewat');
    // Lewat batas: toples memakai tulang, bukan ikan (gambar dekoratif, aria-hidden).
    expect(lewat?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(lewat?.querySelector('[data-ikan]')).toBeNull();
    // Toples sehat: ikan ada (85% terpakai = sisa 15% = satu setengah ikan).
    const sehat = screen
      .getAllByRole('button')
      .find((b) => b.getAttribute('data-budget-row') === 'k-motor');
    expect(sehat?.querySelectorAll('[data-ikan]').length).toBeGreaterThan(0);
  });
});

describe('RencanaReal: jalur tagihan (redesign Meong)', () => {
  const kb = (billId: string, name: string, dueOn: string, over = {}) => ({
    billId,
    name,
    amount: 485_000,
    dueOn,
    overdue: false,
    projected: false,
    ...over,
  });
  const dayVM = (day: string, over = {}) => ({
    day,
    opening: 1_000_000,
    billsAmount: 0,
    billsCount: 0,
    overdueCount: 0,
    closing: 1_000_000,
    short: false,
    bills: [],
    ...over,
  });
  const kal = (over: Partial<KalenderData> = {}): KalenderData => ({
    daysWindow: 30,
    today: '2026-11-05',
    startBalance: 1_000_000,
    lowestBalance: -200_000,
    lowestDay: '2026-11-20',
    firstShortDay: '2026-11-20',
    totalBillsCount: 3,
    totalBillsAmount: 1_270_000,
    days: [
      dayVM('2026-11-05', {
        overdueCount: 1,
        closing: 700_000,
        bills: [kb('b2', 'Internet', '2026-11-01', { overdue: true, amount: 300_000 })],
      }),
      dayVM('2026-11-10', {
        closing: 215_000,
        bills: [kb('b1', 'Listrik PLN', '2026-11-10')],
      }),
      dayVM('2026-11-20', {
        closing: -200_000,
        short: true,
        bills: [kb('b1', 'Listrik PLN', '2026-11-20', { projected: true, amount: 485_000 })],
      }),
    ],
    ...over,
  });
  const base = (): Partial<RencanaData> => ({
    bills: [
      bill(),
      bill({ billId: 'b2', name: 'Internet' }),
      bill({ billId: 'b4', name: 'Arisan' }),
    ],
    due: [
      occ({
        occurrenceId: 'o0',
        billId: 'b2',
        name: 'Internet',
        dueOn: '2026-11-01',
        daysUntil: -4,
        overdue: true,
        amount: 300_000,
      }),
      occ(),
      occ({
        occurrenceId: 'o5',
        billId: 'b4',
        name: 'Arisan',
        dueOn: '2026-11-03',
        daysUntil: -2,
        posted: true,
        paidOn: '2026-11-03',
        amount: 100_000,
      }),
    ],
  });
  const jalur = (k: KalenderData = kal()) => view(data(base()), { bagian: 'tagihan', kalender: k });

  it('titik berurutan: lewat jatuh tempo, hari ini, tanggal bertagihan, dengan saldo jadi', () => {
    jalur();
    const stops = [...document.querySelectorAll('[data-stop]')].map((e) =>
      e.getAttribute('data-stop'),
    );
    expect(stops).toEqual(['lewat', 'hari-ini', 'hari', 'hari']);
    const lewat = document.querySelector('[data-stop="lewat"]');
    expect(flat(lewat)).toContain('Lewat jatuh tempo · 1 tagihan');
    expect(flat(lewat)).toContain('Internet');
    const hariIni = document.querySelector('[data-stop="hari-ini"]');
    expect(flat(hariIni)).toContain('Rp 700.000');
    expect(flat(hariIni)).toContain('setelah tagihan yang lewat dibayar');
    const t10 = document.querySelectorAll('[data-stop="hari"]')[0];
    expect(flat(t10)).toContain('5 hari lagi · 10 Nov');
    expect(flat(t10)).toContain('Saldo jadi');
    expect(flat(t10)).toContain('Rp 215.000');
  });

  it('Bayar ada di tagihan yang lewat dan yang terjadwal; perkiraan memakai lencana tanpa Bayar', () => {
    jalur();
    expect(screen.getByRole('button', { name: /^Bayar Internet/ })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Bayar Listrik PLN/ })).toHaveLength(1);
    const perkiraan = document.querySelectorAll('[data-stop="hari"]')[1];
    expect(flat(perkiraan)).toContain('Perkiraan');
    expect(within(perkiraan as HTMLElement).queryByRole('button', { name: /^Bayar/ })).toBeNull();
  });

  it('saldo kurang: ikon + teks Kurang di titik dan ringkasan, pesan mulai tanggal', () => {
    jalur();
    const kurang = document.querySelectorAll('[data-stop="hari"]')[1];
    expect(flat(kurang)).toContain('Kurang');
    expect(screen.getByRole('status')).toHaveTextContent(
      'Saldo diperkirakan kurang mulai 20 Nov 2026.',
    );
  });

  it('pemilih 30/60/90 hari: tautan ke ?bagian=tagihan&hari=, aria-current pada rentang aktif', () => {
    jalur();
    const nav = screen.getByRole('navigation', { name: 'Rentang kalender arus kas' });
    expect(within(nav).getByRole('link', { name: '30 hari' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(nav).getByRole('link', { name: '60 hari' })).toHaveAttribute(
      'href',
      '/pribadi/rencana?bagian=tagihan&hari=60',
    );
    expect(within(nav).getByRole('link', { name: '90 hari' })).toHaveAttribute(
      'href',
      '/pribadi/rencana?bagian=tagihan&hari=90',
    );
  });

  it('Lunas tetap punya tempat di kartu terpisah; tidak dobel di jalur', () => {
    jalur();
    const sisa = screen.getByRole('region', { name: 'Lunas, dilewati, dan lebih jauh' });
    expect(flat(sisa)).toContain('Arisan');
    expect(flat(sisa)).toContain('Lunas');
    expect(flat(document.querySelector('ol[aria-label="Jalur tagihan"]'))).not.toContain('Arisan');
  });

  it('tanpa data kalender (galat muat) jatuh ke kelompok lama', () => {
    view(data(base()), { bagian: 'tagihan', kalender: null });
    expect(screen.getByRole('region', { name: 'Lewat jatuh tempo' })).toBeTruthy();
    expect(document.querySelector('ol[aria-label="Jalur tagihan"]')).toBeNull();
  });
});

describe('RencanaReal: Saran langganan (0171)', () => {
  it('menampilkan total perkiraan bulanan dan tahunan, catatan tagihan tercatat tidak termasuk, harga naik, dan tahunan', () => {
    view(
      data({
        subscriptions: [
          {
            name: 'Streaming Biru',
            amount: 65_000,
            months: 3,
            lastOn: '2026-11-05',
            dayOfMonth: 5,
            categoryId: 'k-hiburan',
            accountId: 'a1',
            cadence: 'monthly',
            previousAmount: 54_000,
            priceDiff: 11_000,
            startsOn: null,
          },
          {
            name: 'Domain Fiktif 2026',
            amount: 240_000,
            months: 2,
            lastOn: '2026-11-02',
            dayOfMonth: 2,
            categoryId: 'k-hiburan',
            accountId: 'a1',
            cadence: 'yearly',
            previousAmount: null,
            priceDiff: null,
            startsOn: '2027-11-02',
          },
        ],
        subscriptionTotals: { monthly: 85_000, yearly: 1_020_000 },
      }),
      { bagian: 'tagihan' },
    );
    const card = screen.getByRole('region', { name: 'Saran langganan' });
    const text = flat(card);
    expect(text).toContain('Pengeluaran rutinmu yang belum masuk daftar tagihan.');
    expect(text).toContain('Perkiraan per bulan');
    expect(text).toContain('Rp 85.000');
    expect(text).toContain('Perkiraan per tahun');
    expect(text).toContain('Rp 1.020.000');
    expect(text).toContain('Tagihan yang sudah kamu catat tidak termasuk.');
    expect(text).toContain('Harga naik');
    expect(text).toContain('Dari Rp 54.000 jadi Rp 65.000 (+Rp 11.000)');
    expect(text).toContain('Tahunan');
    expect(text).toContain('Tahunan · 2 kali · sekitar 2 Nov');
    expect(
      within(card).getByRole('button', { name: 'Jadikan tagihan Streaming Biru' }),
    ).toHaveAttribute('data-repeat', 'month:1');
    expect(within(card).getByRole('button', { name: 'Abaikan Streaming Biru' })).toBeTruthy();
    expect(
      within(card).getByRole('button', { name: 'Jadikan tagihan Domain Fiktif 2026' }),
    ).toHaveAttribute('data-repeat', 'month:12');
    expect(
      within(card).getByRole('button', { name: 'Jadikan tagihan Domain Fiktif 2026' }),
    ).toHaveAttribute('data-starts-on', '2027-11-02');
    expect(
      within(card).getByRole('button', { name: 'Jadikan tagihan Streaming Biru' }),
    ).toHaveAttribute('data-starts-on', '');
  });

  it('tidak menampilkan kartu Saran langganan bila daftar kosong', () => {
    view(data({ subscriptions: [], subscriptionTotals: null }), { bagian: 'tagihan' });
    expect(screen.queryByRole('region', { name: 'Saran langganan' })).toBeNull();
  });
});
