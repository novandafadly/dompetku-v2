import { buttonClass } from './button';
import { WarningCircleIcon } from './icons/warning-circle';
import { heroCard } from './styles';

/**
 * Layar galat berbahasa Indonesia (BE-05): satu bentuk untuk batas galat, global-error, dan
 * halaman tidak ditemukan. Server Component aman: tombol "Muat ulang" hanya muncul bila ada
 * `onRetry`. `reference` = digest galat server (hash tanpa isi), bantu mencari log.
 */
export function ErrorView({
  title,
  description,
  reference,
  onRetry,
  home,
}: {
  title: string;
  description: string;
  reference?: string | undefined;
  onRetry?: (() => void) | undefined;
  home?: { href: string; label: string } | undefined;
}) {
  return (
    <section
      role="alert"
      className={`mx-auto flex max-w-120 flex-col items-start gap-3 p-5 ${heroCard}`}
    >
      <span
        aria-hidden="true"
        className="flex size-12 items-center justify-center rounded-toast bg-danger-tint text-danger"
      >
        <WarningCircleIcon size={26} />
      </span>
      <h1 className="text-headline font-extrabold text-text">{title}</h1>
      <p className="text-label font-medium text-pretty text-text-soft">{description}</p>
      {reference === undefined || reference === '' ? null : (
        <p className="text-caption font-medium text-text-muted">Kode: {reference}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {onRetry === undefined ? null : (
          <button type="button" onClick={onRetry} className={buttonClass('primary')}>
            Muat ulang
          </button>
        )}
        {home === undefined ? null : (
          <a href={home.href} className={buttonClass('secondary')}>
            {home.label}
          </a>
        )}
      </div>
    </section>
  );
}

export const ERROR_COPY = {
  title: 'Ada yang tidak beres',
  description:
    'Halaman ini belum bisa dibuka. Catatanmu aman. Coba muat ulang; kalau masih begitu, coba lagi beberapa saat lagi.',
  notFoundTitle: 'Halaman tidak ditemukan',
  notFoundDescription:
    'Alamat ini tidak ada, atau datanya sudah dihapus. Kembali ke beranda untuk melanjutkan.',
} as const;
