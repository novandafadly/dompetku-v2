/**
 * Jejak kaki di antara dua titik tagihan: satu telapak = satu hari. Dekorasi (aria-hidden);
 * jarak hari selalu tertulis sebagai teks di titiknya. Jejak dibatasi `MAKS_TELAPAK` agar
 * celah panjang (berminggu-minggu) tidak memanjangkan layar.
 */
export const MAKS_TELAPAK = 8;

const TELAPAK = 'M0,-1 Q6.2,2 4.6,5.8 Q3,7.6 0,6.4 Q-3,7.6 -4.6,5.8 Q-6.2,2 0,-1 Z';

/** Posisi telapak ke-i: kiri dan kanan bergantian, sedikit bergoyang. */
export function posisiTelapak(i: number, langkah: number): { x: number; y: number; putar: number } {
  const kiri = i % 2 === 0;
  return {
    x: Math.round((kiri ? 16 + 2.5 * Math.sin(i * 1.7) : 34 + 3 * Math.cos(i * 1.3)) * 100) / 100,
    y: 11 + i * langkah,
    putar: kiri ? 166 : 194,
  };
}

export function Jejak({ hari }: { hari: number }) {
  const n = Math.max(0, Math.min(MAKS_TELAPAK, Math.round(hari)));
  if (n === 0) return null;
  const langkah = n > 7 ? 15 : 21;
  const tinggi = 11 + (n - 1) * langkah + 12;
  return (
    <svg
      width={48}
      height={tinggi}
      viewBox={`0 0 48 ${String(tinggi)}`}
      aria-hidden="true"
      className="block shrink-0"
    >
      {Array.from({ length: n }, (_, i) => {
        const p = posisiTelapak(i, langkah);
        return (
          <g
            key={i}
            transform={`translate(${String(p.x)} ${String(p.y)}) rotate(${String(p.putar)})`}
            fill="var(--jejak)"
          >
            <path d={TELAPAK} />
            <circle cx={-6} cy={-1} r={2} />
            <circle cx={-2.5} cy={-4.4} r={2.2} />
            <circle cx={2.5} cy={-4.4} r={2.2} />
            <circle cx={6} cy={-1} r={2} />
          </g>
        );
      })}
    </svg>
  );
}
