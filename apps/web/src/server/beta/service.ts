import 'server-only';
import { createHmac, randomBytes } from 'node:crypto';
import type { Mailer } from '../auth/mailer';
import { withAnon, type Pools } from '../db';
import { jumlahTempat, type Pilihan, type Sumber } from './config';

export type Tujuan = 'join' | 'leave';
export interface LayananBeta {
  pools: Pools;
  mailer: Mailer;
  secret: string;
  origin: string;
}

export interface Permintaan {
  email: string;
  tujuan: Tujuan;
  sumber: Sumber;
  // Wajib untuk 'join', tidak dipakai untuk 'leave'.
  pilihan?: Pilihan;
}

export function emailNormal(input: string): string | null {
  const asal = input.trim();
  if (asal.length > 254 || !/^[!-~]+$/.test(asal)) return null;
  const email = asal.toLowerCase();
  const [nama, domain, lebih] = email.split('@');
  if (!nama || !domain || lebih !== undefined || nama.length > 64) return null;
  if (
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(nama) ||
    nama.startsWith('.') ||
    nama.endsWith('.') ||
    nama.includes('..')
  )
    return null;
  const bagian = domain.split('.');
  if (bagian.length < 2 || bagian.some((s) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)))
    return null;
  return email;
}

function kunci(secret: string, nilai: string) {
  return createHmac('sha256', secret).update('sakuvo:beta:v1:').update(nilai).digest('hex');
}

// Hanya sidik email dan kode di tahap permintaan. Alamat baru masuk daftar
// sesudah pemilik membuktikan akses kotak masuk, tanpa tautan berisi rahasia.
function sidik(secret: string, email: string, tujuan: Tujuan, kode: string) {
  return [kunci(secret, email), kunci(secret, [tujuan, email, kode].join(':'))];
}

export async function mintaKode(layanan: LayananBeta, permintaan: Permintaan) {
  const { email, tujuan, sumber, pilihan } = permintaan;
  if (tujuan === 'join' && !pilihan) return false;
  const tempat = tujuan === 'join' && pilihan ? jumlahTempat(pilihan) : null;
  const kode = randomBytes(10).toString('hex');
  const boleh = await withAnon(layanan.pools.app, async (c) => {
    const { rows } = await c.query<{ ok: boolean }>(
      'select beta.request_code($1,$2,$3,$4,$5::smallint) as ok',
      [...sidik(layanan.secret, email, tujuan, kode), tujuan, sumber, tempat],
    );
    return rows[0]?.ok;
  });
  if (!boleh) return false;
  const daftar = tujuan === 'join';
  const tautan = layanan.origin + '/beta?aksi=' + (daftar ? 'daftar' : 'keluar') + '&tahap=kode';
  await layanan.mailer.send({
    to: email,
    subject: daftar
      ? 'Konfirmasi daftar tunggu beta Sakuvo'
      : 'Konfirmasi berhenti dari daftar tunggu Sakuvo',
    text: [
      daftar
        ? 'Untuk menerima kabar dan undangan beta Sakuvo, konfirmasi alamat emailmu.'
        : 'Konfirmasikan permintaan untuk menghapus alamatmu dari daftar tunggu beta Sakuvo.',
      'Masukkan alamat email yang sama dan kode sekali pakai ini dalam 30 menit.',
      kode,
      tautan,
      'Jangan bagikan kode ini. Kalau kamu tidak meminta kode, abaikan email ini. Tidak ada perubahan tanpa konfirmasi.',
      'Untuk berhenti, buka ' + layanan.origin + '/beta?aksi=keluar',
    ].join('\n\n'),
  });
  return true;
}

export async function konfirmasi(
  layanan: LayananBeta,
  email: string,
  tujuan: Tujuan,
  kode: string,
) {
  return withAnon(layanan.pools.app, async (c) => {
    const { rows } = await c.query<{ ok: boolean }>('select beta.confirm_code($1,$2,$3,$4) as ok', [
      ...sidik(layanan.secret, email, tujuan, kode),
      tujuan,
      email,
    ]);
    return rows[0]?.ok === true;
  });
}
