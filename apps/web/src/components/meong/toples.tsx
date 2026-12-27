import { TINTA } from './cat';

/**
 * Toples ikan teri (anggaran). Satu ikan = 10% sisa anggaran, setengah ikan = 5%; lewat batas =
 * tulang ikan dan cakar yang mengambil, tutup miring. Tutup bertuliskan "Wajib" untuk anggaran
 * wajib. Server Component murni; angka sisa tetap ditulis sebagai teks oleh pemanggil.
 */
export type TingkatToples = 'ok' | 'near' | 'over';

const IKAN = 'M7,0 Q0,-8.4 -7,-6 Q-13,-3.8 -13,0 Q-13,3.8 -7,6 Q0,8.4 7,0 L13,-5.4 Q11,0 13,5.4 Z';
const SETENGAH =
  'M2,-5.4 Q-11,-8 -13,0 Q-11,8 2,5.4 Q-1,3.4 1.6,1.8 Q-1,0 1.8,-1.8 Q-.6,-3.6 2,-5.4 Z';
const KACA = 'M28,34 H84 Q100,38 100,54 V96 Q100,110 86,110 H26 Q12,110 12,96 V54 Q12,38 28,34 Z';

/** Tempat ikan, urut dari dasar: [x, y, putar]. */
const TEMPAT: [number, number, number][] = [
  [30, 97, 6],
  [57, 98, -8],
  [82, 96, 170],
  [40, 82, 176],
  [70, 82, 4],
  [28, 67, -10],
  [55, 67, 172],
  [83, 68, 8],
  [42, 52, 6],
  [70, 52, 174],
];

/** `pct` = persen terpakai (boleh > 100). Mengembalikan jumlah ikan penuh dan apakah ada setengah. */
export function isiToples(pct: number): { penuh: number; setengah: boolean } {
  const sisa = Math.max(0, 100 - pct);
  if (sisa <= 0) return { penuh: 0, setengah: false };
  const n = Math.max(5, Math.round(sisa / 5) * 5);
  return { penuh: Math.floor(n / 10), setengah: n % 10 === 5 };
}

function Ikan({
  x,
  y,
  putar,
  setengah,
}: {
  x: number;
  y: number;
  putar: number;
  setengah: boolean;
}) {
  return (
    <g data-ikan transform={`translate(${String(x)} ${String(y)}) rotate(${String(putar)})`}>
      <path
        d={setengah ? SETENGAH : IKAN}
        fill="var(--ikan)"
        stroke={TINTA}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={-8.4} cy={-1.4} r={1.3} fill={TINTA} />
      <path
        d="M-4,-3 q2,3 0,6"
        stroke="var(--ikan2)"
        strokeWidth={1.6}
        fill="none"
        strokeLinecap="round"
      />
    </g>
  );
}

export function Toples({
  pct,
  wajib,
  level,
  className,
}: {
  pct: number;
  wajib: boolean;
  level: TingkatToples;
  className?: string;
}) {
  const over = level === 'over' || pct > 100;
  const { penuh, setengah } = over ? { penuh: 0, setengah: false } : isiToples(pct);
  const ikan: { i: number; setengah: boolean }[] = [];
  for (let i = 0; i < penuh; i += 1) ikan.push({ i, setengah: false });
  if (setengah) ikan.push({ i: penuh, setengah: true });
  return (
    <svg viewBox="0 0 112 116" aria-hidden="true" className={className ?? 'block h-auto w-full'}>
      <ellipse cx={56} cy={111} rx={44} ry={4} fill="var(--bayang)" />
      <path d={KACA} fill="var(--kaca)" />
      {over ? (
        <>
          <g
            transform="translate(60 97) rotate(-6)"
            fill="none"
            stroke="var(--tulang)"
            strokeWidth={2.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M-10,0 H14 M-3,-5 V5 M3,-4.6 V4.6 M9,-4 V4 M14,0 l6,-5 M14,0 l6,5" />
            <path d="M-10,0 l-5,-5.4 q-7,1.4 -7,5.4 q0,4 7,5.4 Z" />
          </g>
          <path
            d="M92,-6 Q84,14 66,34"
            fill="none"
            stroke={TINTA}
            strokeWidth={21}
            strokeLinecap="round"
          />
          <path
            d="M92,-6 Q84,14 66,34"
            fill="none"
            stroke="var(--bulu)"
            strokeWidth={15.4}
            strokeLinecap="round"
          />
          <path
            d="M86,1 l8,5 M80,11 l8,6"
            stroke="var(--bulu2)"
            strokeWidth={2.8}
            strokeLinecap="round"
          />
          <circle
            cx={63}
            cy={38}
            r={11.5}
            fill="var(--bulu3)"
            stroke={TINTA}
            strokeWidth={2.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M58,43 v5 M64.5,45 v5" stroke={TINTA} strokeWidth={2} strokeLinecap="round" />
        </>
      ) : (
        ikan.map((f) => {
          const t = TEMPAT[f.i];
          return t ? <Ikan key={f.i} x={t[0]} y={t[1]} putar={t[2]} setengah={f.setengah} /> : null;
        })
      )}
      <path d={KACA} fill="none" stroke="var(--kaca-garis)" strokeWidth={3} />
      <path d="M20,56 V88" stroke="#fff" strokeWidth={4} strokeLinecap="round" opacity={0.55} />
      {over ? (
        <g transform="translate(20 21) rotate(-24)">
          <rect
            x={-16}
            y={-7}
            width={50}
            height={14}
            rx={4}
            fill="var(--tutup)"
            stroke={TINTA}
            strokeWidth={2.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {wajib ? (
            <text
              x={9}
              y={4}
              textAnchor="middle"
              fontSize={11}
              fontWeight={800}
              fill="var(--tutup-teks)"
            >
              Wajib
            </text>
          ) : null}
        </g>
      ) : (
        <>
          <rect
            x={24}
            y={14}
            width={64}
            height={18}
            rx={5}
            fill="var(--tutup)"
            stroke={TINTA}
            strokeWidth={2.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {wajib ? (
            <text
              x={56}
              y={27.6}
              textAnchor="middle"
              fontSize={12}
              fontWeight={800}
              fill="var(--tutup-teks)"
            >
              Wajib
            </text>
          ) : null}
        </>
      )}
    </svg>
  );
}
