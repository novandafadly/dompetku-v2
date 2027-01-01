import type { MetadataRoute } from 'next';

/** Halaman publik Sakuvo. `/beta` noindex dan halaman hukum tidak dicantumkan; aplikasi tidak pernah. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: 'https://sakuvo.id/' }, { url: 'https://sakuvo.id/berdua' }];
}
