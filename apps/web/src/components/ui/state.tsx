import type { ReactNode } from 'react';
import { MeongTile } from './category-icon';
import { heroCard } from './styles';

/** Ilustrasi Meong (ubin dari public/meong) + satu kalimat + satu tindakan (Spesifikasi: EmptyState). */
export function EmptyState({
  art,
  title,
  description,
  action,
  headingLevel,
}: {
  /** Kunci ubin di public/meong (maskot `meong-*`, ubin fitur, atau ubin kategori). */
  art?: string;
  title: string;
  description?: string;
  action?: ReactNode;
  /** Bila diisi, judul menjadi heading level ini (mis. 1 untuk layar yang hanya berisi keadaan ini). */
  headingLevel?: 1 | 2;
}) {
  const Title = headingLevel === 1 ? 'h1' : headingLevel === 2 ? 'h2' : 'p';
  return (
    <div className={`flex flex-col items-start gap-3 p-5 ${heroCard}`}>
      {art ? <MeongTile tile={art} size={72} /> : null}
      <Title
        className={
          headingLevel === undefined
            ? 'text-body font-bold text-text'
            : 'text-headline font-extrabold text-text'
        }
      >
        {title}
      </Title>
      {description ? (
        <p className="text-label font-medium text-text-soft text-pretty">{description}</p>
      ) : null}
      {action}
    </div>
  );
}

/** Galat pemuatan: sebab + tindakan (B5). Isi tindakan diberikan pemanggil. */
export function ErrorState({
  title,
  description,
  actions,
  headingLevel = 2,
}: {
  title: string;
  description: string;
  actions: ReactNode;
  headingLevel?: 1 | 2;
}) {
  const Title = headingLevel === 1 ? 'h1' : 'h2';
  return (
    <section role="alert" className={`flex flex-col items-start gap-3 p-5 ${heroCard}`}>
      <MeongTile tile="meong-kaget" size={72} />
      <Title className="text-headline font-extrabold text-text">{title}</Title>
      <p className="text-label font-medium text-text-soft text-pretty">{description}</p>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </section>
  );
}

/** Bentuk isi akhir tanpa denyut; teks "Memuat…" ada di pembungkus `LoadingRegion`. */
export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div aria-hidden="true" data-skeleton="" className={`rounded-md bg-surface-2 ${className}`} />
  );
}

/** Wilayah memuat: teks terlihat + role=status, lalu kerangka berbentuk isi akhir. */
export function LoadingRegion({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3" aria-busy="true">
      <p role="status" className="text-label font-semibold text-text-muted">
        {label}
      </p>
      {children}
    </div>
  );
}
