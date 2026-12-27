// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waktuBootScript, waktuDariJam } from './waktu';

const html = () => document.documentElement.dataset.waktu;

function boot(): void {
  // Skrip inline layout: dijalankan apa adanya.
  // Sama seperti peramban menjalankan <script> inline layout.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call
  new Function(waktuBootScript)();
}

describe('waktuDariJam', () => {
  it.each([
    [3, 'malam'],
    [4, 'pagi'],
    [10, 'pagi'],
    [11, 'siang'],
    [14, 'siang'],
    [15, 'sore'],
    [17, 'sore'],
    [18, 'malam'],
    [0, 'malam'],
    [23, 'malam'],
  ] as const)('jam %i = %s', (jam, waktu) => {
    expect(waktuDariJam(jam)).toBe(waktu);
  });
});

describe('waktuBootScript', () => {
  const tz = process.env.TZ;
  beforeEach(() => {
    // HP di WITA (UTC+8): server WIB (UTC+7) salah satu jam; skrip harus memakai jam HP.
    process.env.TZ = 'Asia/Makassar';
    vi.useFakeTimers();
    delete document.documentElement.dataset.waktu;
  });
  afterEach(() => {
    vi.useRealTimers();
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  });

  // Setiap instan UTC di bawah = jam WITA di kolom kiri; WIB-nya satu jam lebih awal.
  it.each([
    ['2026-12-26T19:30:00Z', 'malam'], // 03.30 WITA (02.30 WIB)
    ['2026-12-26T20:00:00Z', 'pagi'], // 04.00 WITA (03.00 WIB masih malam)
    ['2026-12-27T02:59:00Z', 'pagi'], // 10.59 WITA
    ['2026-12-27T03:00:00Z', 'siang'], // 11.00 WITA (10.00 WIB masih pagi)
    ['2026-12-27T06:59:00Z', 'siang'], // 14.59 WITA
    ['2026-12-27T07:00:00Z', 'sore'], // 15.00 WITA
    ['2026-12-27T09:59:00Z', 'sore'], // 17.59 WITA
    ['2026-12-27T10:00:00Z', 'malam'], // 18.00 WITA
  ] as const)('%s = %s menurut jam HP', (instan, waktu) => {
    vi.setSystemTime(new Date(instan));
    boot();
    expect(html()).toBe(waktu);
  });

  it('pindah ke batas berikutnya lewat timer tanpa interaksi', () => {
    vi.setSystemTime(new Date('2026-12-27T02:59:30Z')); // 10.59.30 WITA
    boot();
    expect(html()).toBe('pagi');
    vi.advanceTimersByTime(31_000);
    expect(html()).toBe('siang');
  });

  it('kembali dari latar belakang sesudah melewati batas jam menulis ulang atribut', () => {
    vi.setSystemTime(new Date('2026-12-27T06:30:00Z')); // 14.30 WITA
    boot();
    expect(html()).toBe('siang');
    // Timer tertunda di latar belakang; jam sudah lewat 15.00 saat tab dibuka kembali.
    vi.setSystemTime(new Date('2026-12-27T07:30:00Z'));
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(html()).toBe('sore');
  });

  it('halaman dipulihkan dari cache (pageshow) menulis ulang atribut', () => {
    vi.setSystemTime(new Date('2026-12-27T09:30:00Z')); // 17.30 WITA
    boot();
    expect(html()).toBe('sore');
    vi.setSystemTime(new Date('2026-12-27T10:30:00Z'));
    window.dispatchEvent(new Event('pageshow'));
    expect(html()).toBe('malam');
  });

  it('tetap malam sesudah tengah malam sampai 03.59, lalu pagi pukul 04.00', () => {
    vi.setSystemTime(new Date('2026-12-26T16:30:00Z')); // 00.30 WITA
    boot();
    expect(html()).toBe('malam');
    vi.advanceTimersByTime(3 * 3600_000 + 29 * 60_000);
    expect(html()).toBe('malam');
    vi.advanceTimersByTime(60_000);
    expect(html()).toBe('pagi');
  });
});
