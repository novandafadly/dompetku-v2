/**
 * Menyiapkan foto struk di browser sebelum dikirim: digambar ulang ke kanvas lalu dikodekan JPEG.
 *
 * Gambar ulang membuang semua metadata (EXIF: lokasi GPS, jenis HP, waktu) karena kanvas hanya
 * membawa piksel, memutar foto sesuai orientasi EXIF (dekoder browser), meratakan transparansi ke
 * latar putih (kalau tidak, PNG/WebP transparan jadi hitam di JPEG), dan menolak berkas rusak
 * yang hanya berawalan byte JPEG (dekoder gagal).
 *
 * Ruling ukuran (S-foto-struk):
 * - Sisi TERPENDEK <= 1600 px (menjaga lebar struk), sisi terpanjang <= 6000 px, luas <= 16 Mpx
 *   (batas kanvas iOS). Struk panjang 1080x6000 tidak diperkecil sama sekali; batas "sisi terpanjang
 *   1600 px" membuat struk panjang buram.
 * - Hasil harus <= 1,8 MB (RECEIPT_TARGET_BYTES): nginx membatasi SELURUH body multipart di 2 MiB
 *   (batas yang sama dengan DB dan server), jadi ada jarak untuk batas multipart.
 * - Kualitas turun 0,85 -> 0,55 dulu; masih besar, baru diperkecil 15% per langkah sampai sisi
 *   terpendek 800 px. Lewat itu: ditolak, tidak pernah mengirim foto asli.
 */
export const RECEIPT_TARGET_BYTES = 1_800_000;
export const MAX_SHORT_SIDE = 1600;
export const MAX_LONG_SIDE = 6000;
export const MAX_PIXELS = 16_000_000;
export const MIN_SHORT_SIDE = 800;
export const MAX_INPUT_BYTES = 30 * 1024 * 1024;
const QUALITIES = [0.85, 0.75, 0.65, 0.55] as const;
const SHRINK = 0.85;
const ACCEPTED = new Set(['image/jpeg', 'image/png', 'image/webp']);

export type SiapkanError = 'type' | 'unreadable' | 'too_large' | 'unsupported';
export type SiapkanResult =
  { ok: true; blob: Blob; width: number; height: number } | { ok: false; error: SiapkanError };

export interface DecodedImage {
  width: number;
  height: number;
  close(): void;
}

/** Pintu ke browser; diganti di tes unit. */
export interface SiapkanEnv {
  decode(file: Blob): Promise<DecodedImage | null>;
  encode(img: DecodedImage, width: number, height: number, quality: number): Promise<Blob | null>;
}

/** Ukuran awal: tidak pernah membesarkan, menjaga lebar, membatasi sisi panjang dan luas. */
export function planSize(width: number, height: number): { width: number; height: number } {
  const short = Math.min(width, height);
  const long = Math.max(width, height);
  const scale = Math.min(
    1,
    MAX_SHORT_SIDE / short,
    MAX_LONG_SIDE / long,
    Math.sqrt(MAX_PIXELS / (width * height)),
  );
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export async function siapkanStruk(file: File, env: SiapkanEnv): Promise<SiapkanResult> {
  if (!ACCEPTED.has(file.type)) return { ok: false, error: 'type' };
  if (file.size < 1) return { ok: false, error: 'unreadable' };
  if (file.size > MAX_INPUT_BYTES) return { ok: false, error: 'too_large' };

  let img: DecodedImage | null = null;
  try {
    img = await env.decode(file);
    if (img === null || img.width < 1 || img.height < 1) return { ok: false, error: 'unreadable' };

    let { width, height } = planSize(img.width, img.height);
    // Foto asli sudah di bawah batas bawah: jangan dipaksa lewat batas bawah, cukup kecilkan kualitas.
    const floor = Math.min(MIN_SHORT_SIDE, Math.min(width, height));
    for (;;) {
      for (const q of QUALITIES) {
        const blob = await env.encode(img, width, height, q);
        if (blob?.type !== 'image/jpeg') return { ok: false, error: 'unreadable' };
        if (blob.size >= 1 && blob.size <= RECEIPT_TARGET_BYTES) {
          return { ok: true, blob, width, height };
        }
      }
      const nextW = Math.round(width * SHRINK);
      const nextH = Math.round(height * SHRINK);
      if (Math.min(nextW, nextH) < floor) return { ok: false, error: 'too_large' };
      width = nextW;
      height = nextH;
    }
  } catch {
    return { ok: false, error: 'unreadable' };
  } finally {
    img?.close();
  }
}

/** Pintu nyata: `createImageBitmap` (orientasi EXIF diterapkan) dan kanvas. null = browser terlalu tua. */
export function browserEnv(): SiapkanEnv | null {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null;
  return {
    async decode(file) {
      try {
        return await createImageBitmap(file, { imageOrientation: 'from-image' });
      } catch {
        return null;
      }
    },
    async encode(img, width, height, quality) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx === null) return null;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, width, height);
      return await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, 'image/jpeg', quality);
      });
    },
  };
}
