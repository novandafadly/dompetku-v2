import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { routeTitle, titleFor } from './route-title';

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return pages(p);
    return name === 'page.tsx' ? [p] : [];
  });
}

describe('judul per rute (AX-02)', () => {
  it('judul memuat rute, ruang, dan nama aplikasi', async () => {
    expect(routeTitle('Transaksi', 'pribadi')).toBe('Transaksi · Pribadi · DompetKu');
    const meta = await titleFor('Detail dompet')({ params: Promise.resolve({ ruang: 'bersama' }) });
    expect(meta.title).toBe('Detail dompet · Bersama · DompetKu');
  });

  it('setiap page ruang punya judul sendiri, tanpa dobel', () => {
    const labels = pages(__dirname).map((file) => {
      const m = /generateMetadata = titleFor\('([^']+)'\)/.exec(readFileSync(file, 'utf8'));
      expect(m, `${file} belum punya generateMetadata`).not.toBeNull();
      return m?.[1] ?? '';
    });
    expect(labels.length).toBeGreaterThanOrEqual(22);
    expect(new Set(labels).size).toBe(labels.length);
  });
});
