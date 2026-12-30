import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { createHarness } from '../auth/__int__/harness';
import { konfirmasi, mintaKode } from './service';

it('satu kode untuk permintaan paralel, terikat ke alamat dan tujuan, konfirmasi hanya sekali', async () => {
  const h = createHarness();
  const layanan = {
    pools: h.pools,
    mailer: h.mailer,
    secret: h.service.env.authSecret,
    origin: 'https://sakuvo.id',
  };
  const email = `beta-${randomUUID()}@example.test`;
  const permintaan = { email, tujuan: 'join', sumber: 'sakuvo', pilihan: 'berdua' } as const;
  try {
    const hasil = await Promise.all([
      mintaKode(layanan, permintaan),
      mintaKode(layanan, permintaan),
    ]);
    expect(hasil.sort()).toEqual([false, true]);
    expect(h.mailer.sent).toHaveLength(1);
    const surat = h.mailer.sent[0]?.text ?? '';
    const kode = /^[0-9a-f]{20}$/m.exec(surat)?.[0];
    if (!kode) throw new Error('Tidak ada kode di surat tes');
    expect(surat).toContain('https://sakuvo.id/beta?aksi=keluar');
    expect(surat).not.toMatch(/https:\/\/[^\s]*[a-f0-9]{20}/);
    const daftar = async () =>
      (
        await h.admin.query<{ source: string; seats: number }>(
          'select source, seats from beta.waitlist where email = $1',
          [email],
        )
      ).rows;
    expect(await daftar()).toEqual([]);
    expect(await konfirmasi(layanan, 'lain@example.test', 'join', kode)).toBe(false);
    expect(await konfirmasi(layanan, email, 'leave', kode)).toBe(false);
    const cek = () => konfirmasi(layanan, email, 'join', kode);
    expect((await Promise.all([cek(), cek()])).sort()).toEqual([false, true]);
    expect(await daftar()).toEqual([{ source: 'sakuvo', seats: 2 }]);
    // Tanpa pilihan, permintaan gabung ditolak dan tidak mengirim email.
    const terkirim = h.mailer.sent.length;
    expect(await mintaKode(layanan, { email, tujuan: 'join', sumber: 'sakuvo' })).toBe(false);
    expect(h.mailer.sent).toHaveLength(terkirim);
    expect(await mintaKode(layanan, { ...permintaan, tujuan: 'leave' })).toBe(true);
    const keluar = /^[0-9a-f]{20}$/m.exec(h.mailer.sent[1]?.text ?? '')?.[0] ?? '';
    expect(await konfirmasi(layanan, email, 'leave', keluar)).toBe(true);
    expect(await daftar()).toEqual([]);
  } finally {
    await h.admin.query('delete from beta.waitlist where email = $1', [email]);
    await h.close();
  }
});
