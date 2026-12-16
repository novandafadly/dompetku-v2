import Link from 'next/link';
import type { ReactNode } from 'react';

/** Kerangka halaman hukum publik (Kebijakan Privasi, Syarat Layanan): Server Component, tanpa JS klien. */
export function LegalPage({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto flex w-full max-w-180 flex-col gap-5 px-6 pt-8 pb-16">
      <Link
        href="/masuk"
        className="self-start text-body font-bold text-accent-text hover-pointer:underline"
      >
        Kembali
      </Link>
      <h1 className="text-headline font-extrabold text-text">{title}</h1>
      <p className="text-caption font-medium text-text-soft">Terakhir diperbarui: {updated}</p>
      <p
        role="note"
        className="rounded-xl border border-hairline bg-warning-tint p-3 text-body font-medium text-warning"
      >
        Draf ini disusun untuk membantu pemilik aplikasi dan bukan nasihat hukum. Bagian bertanda
        <Todo>ISI PEMILIK</Todo> harus diisi atau diputuskan pemilik, dan seluruh dokumen sebaiknya
        ditinjau konsultan hukum sebelum aplikasi dibuka untuk umum.
      </p>
      <div className="flex flex-col gap-5">{children}</div>
      <nav aria-label="Dokumen hukum" className="flex gap-4 text-body font-bold text-accent-text">
        <Link href="/privasi" className="hover-pointer:underline">
          Kebijakan Privasi
        </Link>
        <Link href="/syarat" className="hover-pointer:underline">
          Syarat Layanan
        </Link>
      </nav>
    </main>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-title font-bold text-text">{title}</h2>
      {children}
    </section>
  );
}

export function P({ children }: { children: ReactNode }) {
  return <p className="text-body text-pretty text-text-soft">{children}</p>;
}

export function List({ items }: { items: ReactNode[] }) {
  return (
    <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body text-text-soft">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}

/** Penanda isian yang harus diputuskan pemilik; tidak diisi dengan karangan. */
export function Todo({ children }: { children: ReactNode }) {
  return (
    <mark className="mx-0.5 rounded-md bg-warning-tint px-1 font-bold text-warning">
      [{children}]
    </mark>
  );
}
