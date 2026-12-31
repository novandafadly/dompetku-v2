// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PETUNJUK_ENTRI_AUTENTIKATOR } from './nama-lama';

const WEB = join(__dirname, '..', '..', '..');
const TEST_FILE = /\.(test|spec)\.tsx?$/;

/** Berkas yang SENGAJA memuat nama lama "DompetKu", beserta alasannya. */
const DIIZINKAN: Record<string, string> = {
  'src/server/auth/config.ts':
    'issuer autentikator, rpName passkey, appName: diubah = passkey dan kode 6 digit lama tidak cocok',
  'src/server/env.ts':
    'bawaan pengirim email (AUTH_EMAIL_FROM di VM tidak diubah agen; DKIM/SPF ada di domain pengirim)',
  'src/components/brand/nama-lama.ts': 'petunjuk ke pengguna lama soal nama entri autentikator',
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

describe('nama lama tidak kembali ke tampilan', () => {
  const files = [
    ...walk(join(WEB, 'src')).filter(
      (f) => /\.(ts|tsx|css|svg|json)$/.test(f) && !TEST_FILE.test(f) && !f.includes('__int__'),
    ),
    ...walk(join(WEB, 'public')).filter((f) => /\.(js|json|svg|webmanifest)$/.test(f)),
  ];

  it('"DompetKu" hanya ada di berkas teknis yang terdaftar', () => {
    const pelanggar = files
      .filter((f) => /Dompetku|DompetKu/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(WEB, f))
      .filter((f) => !(f in DIIZINKAN));
    expect(pelanggar).toEqual([]);
  });

  it('daftar izin tidak berisi berkas mati', () => {
    for (const f of Object.keys(DIIZINKAN)) {
      expect(/Dompetku|DompetKu/.test(readFileSync(join(WEB, f), 'utf8')), f).toBe(true);
    }
  });

  it('nama berkas unduhan memakai awalan sakuvo-', () => {
    const href = readFileSync(join(WEB, 'src/features/laporan/href.ts'), 'utf8');
    expect(href).toContain('`sakuvo-${ruang}-');
    expect(href).not.toContain('`dompetku-${ruang}-');
  });

  it('petunjuk entri autentikator menyebut nama lama dan nama baru', () => {
    expect(PETUNJUK_ENTRI_AUTENTIKATOR).toContain('DompetKu');
    expect(PETUNJUK_ENTRI_AUTENTIKATOR).toContain('Sakuvo');
  });

  it('nama teknis yang tidak boleh berubah tetap sama (sesi, tema, draf, cache)', () => {
    const baca = (p: string) => readFileSync(join(WEB, p), 'utf8');
    expect(baca('src/features/shell/theme.ts')).toContain("'dompetku-theme'");
    expect(baca('src/features/shell/shortcut-pref.ts')).toContain("'dompetku-pintasan'");
    expect(baca('src/lib/draft-key.ts')).toContain("'dompetku-catat-draft:'");
    expect(baca('src/features/shell/pwa-cache.ts')).toContain("'dompetku-pages-'");
    expect(baca('src/server/auth/config.ts')).toContain("issuer: 'DompetKu'");
    expect(baca('src/server/auth/config.ts')).toContain("rpName: 'DompetKu'");
    expect(baca('src/proxy.ts')).toContain('dompetku.session_token');
  });
});
