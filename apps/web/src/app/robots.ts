import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';

const ORIGIN_PUBLIK = 'https://sakuvo.id';
const HOST_PUBLIK = new Set(['sakuvo.id', 'www.sakuvo.id']);

/**
 * Hanya halaman depan di domain publik yang boleh dirayapi (RFC 9309: aturan terpanjang menang,
 * `$` menutup jalur). Selain itu, termasuk alamat aplikasi lama dan prototipe, tidak ditawarkan ke
 * mesin pencari. `/beta` sengaja boleh dirayapi supaya `noindex`-nya terbaca.
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = ((await headers()).get('host') ?? '').toLowerCase().split(':')[0] ?? '';
  if (!HOST_PUBLIK.has(host)) return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: {
      userAgent: '*',
      allow: [
        '/$',
        '/berdua$',
        '/beta$',
        '/privasi$',
        '/syarat$',
        // Aset halaman: tanpa ini mesin pencari tidak bisa memuat gaya dan gambar.
        '/_next/',
        '/meong/',
        '/brand/',
        '/icons/',
      ],
      disallow: '/',
    },
    sitemap: `${ORIGIN_PUBLIK}/sitemap.xml`,
  };
}
