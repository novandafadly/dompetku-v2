import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Jejak, MAKS_TELAPAK } from './jejak';
import { SapaHeader } from './sapa';
import { MAKS_JENDELA, MeongScene, jendelaSlots, urutanNyala } from './scene';
import { Toples, isiToples } from './toples';

afterEach(cleanup);

describe('jendelaSlots', () => {
  it.each([1, 7, 28, 30, 31, 32, 45, 62, 63, 93])('%i hari = %i jendela, semua unik', (n) => {
    const slots = jendelaSlots(n);
    expect(slots).toHaveLength(n);
    expect(new Set(slots.map((s) => `${String(s.x)},${String(s.y)}`)).size).toBe(n);
  });
  it('periode lebih dari 93 hari dibatasi', () => {
    expect(jendelaSlots(200)).toHaveLength(MAKS_JENDELA);
  });
  it('jendela tidak keluar dari gedung (y < 176)', () => {
    for (const n of [31, 62, 93]) {
      for (const s of jendelaSlots(n)) expect(s.y + 12).toBeLessThan(176);
    }
  });
});

describe('urutanNyala', () => {
  it.each([1, 14, 31, 45, 93])('permutasi 0..%i-1 dan stabil', (n) => {
    const a = urutanNyala(n);
    expect([...a].sort((x, y) => x - y)).toEqual(Array.from({ length: n }, (_, i) => i));
    expect(urutanNyala(n)).toEqual(a);
  });
});

describe('MeongScene', () => {
  const nyala = (c: HTMLElement) => c.querySelectorAll('rect[fill="var(--nyala)"]').length;
  const jendela = (c: HTMLElement) =>
    c.querySelectorAll('rect[fill="var(--nyala)"], rect[fill="var(--padam)"]').length;

  it('jumlah jendela menyala = hari tersisa, total = panjang periode', () => {
    const { container } = render(<MeongScene ruang="pribadi" pose="tidur" total={31} sisa={14} />);
    expect(jendela(container)).toBe(31);
    expect(nyala(container)).toBe(14);
  });
  it('periode 45 hari memakai 45 jendela', () => {
    const { container } = render(<MeongScene ruang="pribadi" pose="bangun" total={45} sisa={20} />);
    expect(jendela(container)).toBe(45);
    expect(nyala(container)).toBe(20);
  });
  it('sisa 0 = tidak ada yang menyala; sisa melebihi total dibatasi', () => {
    const a = render(<MeongScene ruang="pribadi" pose="kaget" total={30} sisa={0} />);
    expect(nyala(a.container)).toBe(0);
    a.unmount();
    const b = render(<MeongScene ruang="pribadi" pose="tidur" total={30} sisa={99} />);
    expect(nyala(b.container)).toBe(30);
  });
  it('label gambar menyebut pose, jendela, dan hari', () => {
    const { getByRole } = render(<MeongScene ruang="pribadi" pose="kaget" total={31} sisa={14} />);
    expect(getByRole('img').getAttribute('aria-label')).toBe(
      'Meong kaget kehujanan di atap. 14 dari 31 jendela menyala, tanda sisa 14 hari.',
    );
  });
  it('Bersama = dua Meong dengan syal; Pribadi = satu tanpa syal', () => {
    const b = render(<MeongScene ruang="bersama" pose="bangun" total={31} sisa={14} />);
    expect(b.container.querySelectorAll('path[stroke="#8f7af0"]')).toHaveLength(2);
    expect(b.getByRole('img').getAttribute('aria-label')).toMatch(/^Dua Meong/);
    b.unmount();
    const p = render(<MeongScene ruang="pribadi" pose="bangun" total={31} sisa={14} />);
    expect(p.container.querySelectorAll('path[stroke="#8f7af0"]')).toHaveLength(0);
  });
  it('keempat waktu ada di satu SVG; hujan hanya saat kaget; zzz hanya saat tidur', () => {
    const k = render(<MeongScene ruang="pribadi" pose="kaget" total={31} sisa={14} />);
    for (const w of ['pagi', 'siang', 'sore', 'malam']) {
      expect(k.container.querySelector(`[data-w="${w}"]`)).not.toBeNull();
    }
    expect(k.container.querySelector('path[stroke="var(--hujan)"]')).not.toBeNull();
    expect(k.container.querySelector('path[stroke="var(--lt)"]')).toBeNull();
    k.unmount();
    const t = render(<MeongScene ruang="pribadi" pose="tidur" total={31} sisa={14} />);
    expect(t.container.querySelector('path[stroke="var(--hujan)"]')).toBeNull();
    expect(t.container.querySelector('path[stroke="var(--lt)"]')).not.toBeNull();
  });
  it('tanpa JS klien: tidak ada penangan atau skrip', () => {
    const { container } = render(<MeongScene ruang="pribadi" pose="tidur" total={31} sisa={14} />);
    expect(container.querySelector('script')).toBeNull();
  });
});

describe('isiToples', () => {
  it.each([
    [0, 10, false],
    [38, 6, false],
    [62, 4, false],
    [78, 2, false],
    [94, 0, true],
    [100, 0, false],
    [124, 0, false],
    [97.5, 0, true],
    [45, 5, true],
  ] as const)('terpakai %i%% = %i ikan penuh, setengah %s', (pct, penuh, setengah) => {
    expect(isiToples(pct)).toEqual({ penuh, setengah });
  });
});

describe('Toples', () => {
  const ikan = (c: HTMLElement) => c.querySelectorAll('circle[r="1.3"]').length;
  it('jumlah ikan mengikuti sisa; lewat batas = tulang, tanpa ikan', () => {
    const a = render(<Toples pct={62} wajib={false} level="ok" />);
    expect(ikan(a.container)).toBe(4);
    a.unmount();
    const b = render(<Toples pct={124} wajib={false} level="over" />);
    expect(ikan(b.container)).toBe(0);
    expect(
      b.container.querySelector('path[stroke="var(--tulang)"], g[stroke="var(--tulang)"]'),
    ).not.toBeNull();
  });
  it('tutup bertuliskan Wajib hanya untuk anggaran wajib', () => {
    const a = render(<Toples pct={10} wajib level="ok" />);
    expect(a.container.textContent).toBe('Wajib');
    a.unmount();
    const b = render(<Toples pct={10} wajib={false} level="ok" />);
    expect(b.container.textContent).toBe('');
  });
});

describe('Jejak', () => {
  it('satu telapak per hari', () => {
    const { container } = render(<Jejak hari={3} />);
    expect(container.querySelectorAll('g')).toHaveLength(3);
  });
  it('celah panjang dibatasi agar tinggi tidak melar', () => {
    const { container } = render(<Jejak hari={60} />);
    expect(container.querySelectorAll('g')).toHaveLength(MAKS_TELAPAK);
    expect(Number(container.querySelector('svg')?.getAttribute('height'))).toBeLessThan(140);
  });
  it('nol hari tidak menggambar apa pun', () => {
    const { container } = render(<Jejak hari={0} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('SapaHeader', () => {
  it('dua baris: kata waktu kecil di atas, nama tebal terpotong; bukan judul halaman', () => {
    const { container } = render(<SapaHeader name={'N'.repeat(40)} />);
    const sapa = container.querySelector('.meong-sapa');
    expect(sapa?.textContent).toContain('N'.repeat(40));
    expect(sapa?.querySelector('.truncate')).not.toBeNull();
    expect(container.querySelector('h1')).toBeNull();
  });

  it('di bawah 360 px hanya untuk pembaca layar', () => {
    const { container } = render(<SapaHeader name="Novan" />);
    expect(container.querySelector('.meong-sapa')?.className).toContain('max-narrow:sr-only');
  });
});
