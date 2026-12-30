import { authService } from '@/server/auth/next';
import { konfigurasiBeta, pilihanDaftar, sumberMinat } from '@/server/beta/config';
import { emailNormal, konfirmasi, mintaKode } from '@/server/beta/service';
import { createRateLimiter } from '@/server/wa/ratelimit';

// Jaga koneksi DB per proses. Kuota pengiriman lintas proses ada di SQL.
const batas = createRateLimiter(60, 60_000);
const MAKS = 2048;
const tanpaCache = { 'Cache-Control': 'private, no-store' };

async function baca(req: Request) {
  if (Number(req.headers.get('content-length')) > MAKS) return null;
  const reader = req.body?.getReader();
  if (!reader) return null;
  let ukuran = 0;
  const decoder = new TextDecoder();
  let isi = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    ukuran += value.byteLength;
    if (ukuran > MAKS) {
      await reader.cancel();
      return null;
    }
    isi += decoder.decode(value, { stream: true });
  }
  const data = new URLSearchParams(isi + decoder.decode());
  for (const key of data.keys()) if (data.getAll(key).length !== 1) return null;
  return data;
}

export async function POST(req: Request) {
  const config = konfigurasiBeta();
  if (!config) return new Response(null, { status: 503, headers: tanpaCache });
  if (
    req.headers.get('origin') !== config.origin ||
    req.headers.get('host') !== new URL(config.origin).host
  ) {
    return new Response(null, { status: 403, headers: tanpaCache });
  }
  if (req.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded')
    return new Response(null, { status: 415, headers: tanpaCache });
  const data = await baca(req).catch(() => null);
  const aksi = data?.get('aksi');
  const langkah = data?.get('langkah');
  if (
    !data ||
    (aksi !== 'daftar' && aksi !== 'keluar') ||
    (langkah !== 'minta' && langkah !== 'cek')
  ) {
    return new Response(null, { status: 400, headers: tanpaCache });
  }
  const aman = config.origin.startsWith('https:');
  const tujuan = aksi === 'daftar' ? 'join' : 'leave';
  const sumber = sumberMinat(data.get('dari'));
  const tahap = langkah === 'cek' ? 'kode' : 'awal';
  // Hanya nilai dari daftar tetap yang boleh kembali lewat URL.
  function kembali(ke: string, pesan = '') {
    const params = new URLSearchParams({
      aksi: tujuan === 'join' ? 'daftar' : 'keluar',
      dari: sumber,
      tahap: ke,
    });
    if (pesan) params.set('pesan', pesan);
    const headers = new Headers({ ...tanpaCache, Location: `/beta?${params.toString()}` });
    // Status sukses hanya ditampilkan sebentar di browser yang mengonfirmasi.
    if (ke === 'selesai')
      headers.set(
        'Set-Cookie',
        `sakuvo-hasil=${tujuan}; Path=/beta; HttpOnly; SameSite=Lax; Max-Age=180${aman ? '; Secure' : ''}`,
      );
    return new Response(null, { status: 303, headers });
  }
  if (config.jeda && tujuan === 'join' && langkah === 'minta') return kembali('awal');
  const email = emailNormal(data.get('email') ?? '');
  if (!email) return kembali(tahap, 'email');
  if (langkah === 'minta' && tujuan === 'join' && data.get('setuju') !== 'ya')
    return kembali('awal', 'izin');
  const pilihan = pilihanDaftar(data.get('pilihan'));
  if (langkah === 'minta' && tujuan === 'join' && !pilihan) return kembali('awal', 'pilihan');
  const kode = data.get('kode')?.trim().toLowerCase() ?? '';
  if (langkah === 'cek' && !/^[a-f0-9]{20}$/.test(kode)) return kembali('kode', 'kode');
  if (!batas.allow(tujuan + ':' + langkah)) return kembali(tahap, 'sibuk');
  try {
    const { pools, mailer, env } = authService();
    const layanan = { pools, mailer, secret: env.authSecret, origin: config.origin };
    if (langkah === 'minta') {
      await mintaKode(layanan, {
        email,
        tujuan,
        sumber,
        ...(tujuan === 'join' && pilihan ? { pilihan } : {}),
      });
      return kembali('kode');
    }
    return (await konfirmasi(layanan, email, tujuan, kode))
      ? kembali('selesai')
      : kembali('kode', 'kode');
  } catch {
    // Objek galat DB/penyedia bisa memuat data pribadi.
    return kembali(tahap, 'gagal');
  }
}
