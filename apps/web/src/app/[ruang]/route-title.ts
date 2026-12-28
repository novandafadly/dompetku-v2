import type { Metadata } from 'next';

const SPACE_NAME: Record<string, string> = { pribadi: 'Pribadi', bersama: 'Bersama' };

/** Judul dokumen: "Transaksi · Pribadi · DompetKu". Rute berisi nama cukup jenisnya, tanpa data. */
export function routeTitle(label: string, ruang: string): string {
  return `${label} · ${SPACE_NAME[ruang] ?? 'DompetKu'} · DompetKu`;
}

/** `generateMetadata` untuk page `[ruang]/...`: judul berbeda per rute (WCAG 2.4.2). */
export function titleFor(label: string) {
  return async ({ params }: { params: Promise<{ ruang: string }> }): Promise<Metadata> => {
    const { ruang } = await params;
    return { title: routeTitle(label, ruang) };
  };
}
