// @vitest-environment node
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { emailNormal } from '@/server/beta/service';
import { POST } from './route';

const { kirim, cek } = vi.hoisted(() => ({ kirim: vi.fn(), cek: vi.fn() }));
vi.mock('@/server/auth/next', () => ({ authService: () => ({ env: { authSecret: 'tes' } }) }));
vi.mock('@/server/beta/service', async (asli) => ({
  ...(await asli<typeof import('@/server/beta/service')>()),
  mintaKode: kirim,
  konfirmasi: cek,
}));

const origin = 'https://sakuvo.id';
const email = 'orang@example.test';
const form = {
  email,
  langkah: 'minta',
  aksi: 'daftar',
  setuju: 'ya',
  dari: 'sakuvo',
  pilihan: 'berdua',
};
function minta(
  data: Record<string, string> = {},
  headers: Record<string, string> = {},
  tambahan = '',
) {
  return POST(
    new Request(origin + '/api/beta', {
      method: 'POST',
      headers: {
        origin,
        host: 'sakuvo.id',
        'content-type': 'application/x-www-form-urlencoded',
        ...headers,
      },
      body: new URLSearchParams({ ...form, ...data }).toString() + tambahan,
    }),
  );
}
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_PROTOTYPE', '');
  vi.stubEnv('DATABASE_URL', 'tes');
  vi.stubEnv('BETTER_AUTH_URL', 'https://sakuvo.id');
  vi.stubEnv('SAKUVO_BETA_URL', origin);
  vi.stubEnv('SAKUVO_BETA_PAUSED', '');
  vi.stubEnv('RESEND_API_KEY', 'tes');
  vi.stubEnv('BETTER_AUTH_SECRET', 'x'.repeat(32));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it('normalisasi email, batasi panjang dan tolak karakter kontrol', () => {
  expect(emailNormal(' Kamu+Tes@Contoh.ID ')).toBe('kamu+tes@contoh.id');
  for (const nilai of [
    'x@localhost',
    ';@contoh.id',
    'a..b@contoh.id',
    'x@a-.id',
    'a\nb@c.id',
    'x'.repeat(65) + '@contoh.id',
    'a@contoh.é',
  ])
    expect(emailNormal(nilai)).toBeNull();
});
it('menolak asal lain, konten selain formulir, parameter ganda, dan isi besar', async () => {
  expect((await minta({}, { origin: 'https://lain.test' })).status).toBe(403);
  expect((await minta({}, { host: 'lain.test' })).status).toBe(403);
  expect((await minta({}, { 'content-type': 'application/json' })).status).toBe(415);
  expect((await minta({}, {}, '&aksi=keluar')).status).toBe(400);
  expect((await minta({ email: 'x'.repeat(2050) })).status).toBe(400);
  expect(kirim).not.toHaveBeenCalled();
});
it('izin wajib dan email hanya lewat POST, tidak menerima sumber bebas', async () => {
  expect((await minta({ setuju: '' })).headers.get('location')).toContain('pesan=izin');
  expect((await minta({ email: 'invalid' })).headers.get('location')).toContain('pesan=email');
  expect(kirim).not.toHaveBeenCalled();
  kirim.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  const res = await minta({ dari: email });
  expect(kirim).toHaveBeenCalledWith(expect.anything(), {
    tujuan: 'join',
    sumber: 'langsung',
    email,
    pilihan: 'berdua',
  });
  expect(res.status).toBe(303);
  expect(res.headers.get('location')).toBe('/beta?aksi=daftar&dari=langsung&tahap=kode');
  expect((await minta({ dari: email })).headers.get('location')).toBe(res.headers.get('location'));
});
it('pilihan Sendiri atau Berdua wajib, tanpa nilai bawaan dan tanpa nilai lain', async () => {
  for (const pilihan of ['', 'bertiga', 'SENDIRI', ' berdua']) {
    const res = await minta({ pilihan });
    expect(res.headers.get('location')).toBe(
      '/beta?aksi=daftar&dari=sakuvo&tahap=awal&pesan=pilihan',
    );
  }
  expect(kirim).not.toHaveBeenCalled();
  kirim.mockResolvedValue(true);
  await minta({ pilihan: 'sendiri' });
  expect(kirim).toHaveBeenCalledWith(expect.anything(), {
    tujuan: 'join',
    email,
    sumber: 'sakuvo',
    pilihan: 'sendiri',
  });
  // Berhenti tidak memerlukan pilihan dan tidak meneruskannya.
  kirim.mockClear();
  await minta({ aksi: 'keluar', setuju: '', pilihan: '' });
  expect(kirim).toHaveBeenCalledWith(expect.anything(), {
    tujuan: 'leave',
    email,
    sumber: 'sakuvo',
  });
});
it('mode demo, origin tak dikenal dan konfigurasi kosong tidak menerima data', async () => {
  vi.stubEnv('NEXT_PUBLIC_PROTOTYPE', '1');
  expect((await minta()).status).toBe(503);
  vi.stubEnv('NEXT_PUBLIC_PROTOTYPE', '');
  for (const url of ['', 'https://sakuvo.id.lain.test', 'http://sakuvo.id']) {
    vi.stubEnv('SAKUVO_BETA_URL', url);
    expect((await minta()).status).toBe(503);
  }
  expect(kirim).not.toHaveBeenCalled();
});
it('jeda menutup permintaan gabung baru dan tetap melayani berhenti', async () => {
  vi.stubEnv('SAKUVO_BETA_PAUSED', '1');
  await minta();
  expect(kirim).not.toHaveBeenCalled();
  await minta({ aksi: 'keluar', setuju: '' });
  expect(kirim).toHaveBeenCalledWith(expect.anything(), {
    tujuan: 'leave',
    email,
    sumber: 'sakuvo',
  });
});
it('kode salah tidak memberi tanda sukses dan galat penyedia tidak membocorkan isi', async () => {
  const kode = 'a'.repeat(20);
  cek.mockResolvedValueOnce(false);
  const res = await minta({ langkah: 'cek', kode });
  expect(res.headers.get('location')).toContain('pesan=kode');
  expect(res.headers.get('set-cookie')).toBeNull();
  kirim.mockRejectedValueOnce(new Error(email + kode));
  const gagal = await minta();
  expect(gagal.headers.get('location')).toBe(
    '/beta?aksi=daftar&dari=sakuvo&tahap=awal&pesan=gagal',
  );
  expect(await gagal.text()).toBe('');
});
