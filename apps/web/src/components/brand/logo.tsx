import s from './logo.module.css';

/**
 * Logo mendatar: S dua bagian + tulisan "sakuvo", dimuat dari sprite `public/brand/sakuvo.svg`
 * (dibuat scripts/gen-brand.mjs) supaya path tidak ikut bundel JS. Latar terang: S di dalam kotak
 * bulat gelap; latar gelap: tanpa kotak (CSS mengikuti tema). Nama bacaan layar "Sakuvo".
 */
export function Logo({ height }: { height: number }) {
  return (
    <svg role="img" aria-label="Sakuvo" height={height} className={s.logo}>
      <use href="/brand/sakuvo.svg#lockup" />
    </svg>
  );
}
