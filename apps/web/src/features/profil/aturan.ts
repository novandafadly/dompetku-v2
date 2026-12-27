import { z } from 'zod';

/**
 * Aturan nama panggilan (halaman Profil), dipakai server dan klien. SQL (`api.update_profile_name`,
 * 0165) menjaga ulang aturan yang sama; di sini hanya supaya salah ketik tidak perlu ke DB.
 * Hitungan per karakter Unicode (seperti `length` Postgres), bukan unit UTF-16.
 */

/** Profil sendiri: nama panggilan dan huruf awal avatar. */
export interface ProfileVM {
  displayName: string;
  initial: string;
}

/** Batas panjang: sama dengan CHECK `app.profiles`. */
export const DISPLAY_NAME_MAX = 40;

const CONTROL = /\p{Cc}/u;

/** Masalah pada nama (teks untuk pengguna), atau `null` bila boleh disimpan. */
export function nameProblem(raw: string): string | null {
  const name = raw.trim();
  if (name === '') return 'Isi nama panggilanmu.';
  if (Array.from(name).length > DISPLAY_NAME_MAX)
    return `Nama panggilan paling panjang ${String(DISPLAY_NAME_MAX)} karakter.`;
  if (CONTROL.test(name)) return 'Nama panggilan tidak boleh memuat baris baru atau tab.';
  return null;
}

/** Huruf awal avatar: karakter pertama nama, kapital (sama dengan `upper(left(nama, 1))` di SQL). */
export function initialOfName(raw: string): string {
  return (Array.from(raw.trim())[0] ?? '').toUpperCase();
}

export const profileNameSchema = z.object({
  name: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => nameProblem(s) === null),
});
