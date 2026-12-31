import type { MetadataRoute } from 'next';

/**
 * Manifest PWA (IPD S3). Syarat instal Chrome: name/short_name, start_url, display standalone,
 * ikon 192 dan 512, HTTPS; service worker tidak wajib (Chrome 108+ mobile, 112+ desktop).
 *
 * Ikon: logo Sakuvo (docs/design/logo.md), dibuat scripts/gen-brand.mjs. icon.svg, favicon.ico,
 * apple-icon.png ada di src/app; PNG PWA di public/icons. Nama berkas tetap; ?v=sakuvo memaksa unduh ulang.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Sakuvo',
    short_name: 'Sakuvo',
    description: 'Catatan keuangan Pribadi dan Bersama.',
    lang: 'id',
    dir: 'ltr',
    // Langsung ke Beranda: `/` hanya dialihkan (next.config) dan tak punya salinan luring.
    start_url: '/pribadi/beranda',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    // Token --bg tema gelap (bawaan) di src/styles/tokens.css.
    background_color: '#0F1211',
    theme_color: '#0F1211',
    icons: [
      { src: '/icon.svg?v=sakuvo', sizes: 'any', type: 'image/svg+xml' },
      { src: '/icons/icon-192.png?v=sakuvo', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png?v=sakuvo', sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: '/icons/icon-maskable-512.png?v=sakuvo',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
