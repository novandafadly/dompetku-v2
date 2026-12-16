import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FUR_CHOICES } from './meong-fur';

const root = path.join(__dirname, '../../..');

describe('bulu kucing Pribadi (0156)', () => {
  it('setiap pilihan punya ubin SVG di public/meong', () => {
    for (const f of FUR_CHOICES)
      expect(fs.existsSync(path.join(root, 'public/meong', `${f.tile}.svg`)), f.id).toBe(true);
  });

  it('jahe = ubin bawaan; selain jahe punya aturan CSS data-fur ke ubinnya', () => {
    expect(FUR_CHOICES[0]).toMatchObject({ id: 'jahe', tile: 'ruang-pribadi' });
    const css = fs.readFileSync(path.join(root, 'src/styles/globals.css'), 'utf8');
    for (const f of FUR_CHOICES.slice(1))
      expect(css, f.id).toContain(`[data-fur='${f.id}']) .meong-cat-pribadi`);
  });

  it('daftar pilihan sama dengan CHECK di migrasi 0156', () => {
    const sql = fs.readFileSync(
      path.join(root, '../../packages/db/migrations/0156_bulu_kucing.sql'),
      'utf8',
    );
    for (const f of FUR_CHOICES) expect(sql, f.id).toContain(`'${f.id}'`);
  });
});
