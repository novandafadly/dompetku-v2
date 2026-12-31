import { LOGO_BOTTOM, LOGO_LIME, LOGO_TOP, LOGO_VIOLET, LOGO_WORDMARK } from './paths';
import s from './logo.module.css';

/** S dua bagian. Latar terang: di dalam kotak bulat gelap; latar gelap: tanpa kotak (CSS mengikuti tema). */
export function LogoMark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 512 512"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <rect width="512" height="512" rx="113" className={s.box} />
      <g transform="translate(111.14 97.28) scale(1.3862)">
        <path d={LOGO_TOP} fill={LOGO_VIOLET} />
        <path d={LOGO_BOTTOM} fill={LOGO_LIME} />
      </g>
    </svg>
  );
}

/** Tulisan "sakuvo" (garis luar Plus Jakarta Sans 600), warna mengikuti teks tema. */
export function LogoWordmark({ height = 18, className }: { height?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 879.3 200"
      height={height}
      width={(height * 879.3) / 200}
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d={LOGO_WORDMARK} className={s.word} />
    </svg>
  );
}

/** Logo mendatar: tanda + tulisan. Nama bacaan layar "Sakuvo" ada di pembungkus. */
export function Logo({
  markSize = 36,
  wordHeight = 18,
  className,
}: {
  markSize?: number;
  wordHeight?: number;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label="Sakuvo"
      className={[s.lockup, className].filter(Boolean).join(' ')}
    >
      <LogoMark size={markSize} />
      <LogoWordmark height={wordHeight} />
    </span>
  );
}
