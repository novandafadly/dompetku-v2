import type { Metadata } from 'next';

/** Gambar pratinjau tautan 1200x630 untuk halaman publik; dibuat scripts/gen-brand.mjs. */
export const OG_IMAGE = {
  url: 'https://sakuvo.id/og-sakuvo.png',
  width: 1200,
  height: 630,
  alt: 'Sakuvo',
} as const;
export const TWITTER_CARD: NonNullable<Metadata['twitter']> = {
  card: 'summary_large_image',
  images: [OG_IMAGE.url],
};
