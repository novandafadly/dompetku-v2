import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import { staticSecurityHeaders } from './src/lib/security-headers';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

// Hanya beranda pada domain publik. Alamat aplikasi dan prototipe tetap membuka ruang Pribadi.
const domainPublik = { type: 'host' as const, value: '(?:www\\.)?sakuvo\\.id' };

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: root,
  poweredByHeader: false,
  reactStrictMode: true,
  // Sidik rilis (FE-01): klien rilis lama yang memanggil Server Action rilis baru dikenali dan
  // diminta memuat ulang. Kosong di dev dan CI tanpa BUILD_SHA.
  ...(process.env.BUILD_SHA ? { deploymentId: process.env.BUILD_SHA } : {}),
  typedRoutes: true,
  images: { unoptimized: true },
  transpilePackages: ['@dompetku/domain', '@dompetku/demo-data'],
  // Ubin Meong dinamai menurut slug nama kategori (src/components/ui/meong.ts). Nama kategori
  // buatan pengguna tidak punya berkas: sesudah cek berkas statis, permintaan jatuh ke ubin Label.
  rewrites() {
    return Promise.resolve({
      beforeFiles: [{ source: '/', has: [domainPublik], destination: '/sakuvo' }],
      afterFiles: [],
      fallback: [{ source: '/meong/:key.svg', destination: '/meong/label.svg' }],
    });
  },
  redirects() {
    return Promise.resolve([
      { source: '/', missing: [domainPublik], destination: '/pribadi/beranda', permanent: false },
    ]);
  },
  // CSP bernonce dipasang src/proxy.ts per request; di sini header yang sama untuk semua respons.
  headers() {
    return Promise.resolve([
      { source: '/:path*', headers: [...staticSecurityHeaders] },
      {
        source: '/meong/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' },
        ],
      },
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
    ]);
  },
};

export default config;
