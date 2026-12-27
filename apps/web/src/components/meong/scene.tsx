import { Meong, TINTA, type Pose } from './cat';

/**
 * Adegan kartu "Aman dipakai": Meong di atap, gedung di belakang. Satu jendela = satu hari
 * periode; menyala = hari yang tersisa. Server Component, nol JS rute: SATU SVG memuat keempat
 * waktu (pagi, siang, sore, malam) dan CSS (`.mw-*`, html[data-waktu]) menampilkan satu. Server
 * tidak pernah menghitung waktu: jam ada di HP (WITA/WIT berbeda dari WIB server).
 */

export type { Pose };

interface Slot {
  x: number;
  y: number;
}

const GEDUNG = [
  { xs: [18, 36, 54, 72], y0: 53, rows: 4 },
  { xs: [108, 126, 144], y0: 83, rows: 3 },
  { xs: [176, 194], y0: 89, rows: 3 },
] as const;

/** Paling banyak tiga kali lipat baris per gedung (93 hari); lebih dari itu dibatasi. */
export const MAKS_JENDELA = 93;

/**
 * Posisi jendela untuk `total` hari. Sampai 31 hari satu jendela per hari (jarak 19, tinggi 12);
 * lebih panjang dari itu baris digandakan (`k` kali) dan jendela mengecil. Gedung diisi bergiliran
 * agar kekurangan hari (bulan 28-30 hari) tersebar, bukan memenggal satu gedung.
 */
export function jendelaSlots(total: number): Slot[] {
  const n = Math.max(1, Math.min(MAKS_JENDELA, Math.round(total)));
  const k = Math.max(1, Math.ceil(n / 31));
  const pitch = 19 / k;
  const perGedung = GEDUNG.map((g) => {
    const out: Slot[] = [];
    for (let r = 0; r < g.rows * k; r += 1) {
      for (const x of g.xs) out.push({ x, y: g.y0 + r * pitch });
    }
    return out;
  });
  // Gilir per baris gedung: ambil satu baris penuh dari tiap gedung bergantian.
  const rows = perGedung.map((list, gi) => {
    const width = GEDUNG[gi]?.xs.length ?? 1;
    const chunks: Slot[][] = [];
    for (let i = 0; i < list.length; i += width) chunks.push(list.slice(i, i + width));
    return chunks;
  });
  const slots: Slot[] = [];
  const longest = Math.max(...rows.map((r) => r.length));
  for (let i = 0; i < longest; i += 1) {
    for (const g of rows) {
      const chunk = g[i];
      if (chunk) slots.push(...chunk);
    }
  }
  return slots.slice(0, n);
}

/** Urutan menyala tetap untuk `n` jendela: pengacak berbenih (mulberry32), bukan Math.random. */
export function urutanNyala(n: number): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  let a = 0x9e3779b9 ^ n;
  const rand = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = n - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const vi = order[i] ?? i;
    order[i] = order[j] ?? j;
    order[j] = vi;
  }
  return order;
}

function Jendela({ total, sisa }: { total: number; sisa: number }) {
  const slots = jendelaSlots(total);
  const k = Math.max(1, Math.ceil(slots.length / 31));
  const h = 12 / k;
  const nyala = new Set(
    urutanNyala(slots.length).slice(0, Math.max(0, Math.min(sisa, slots.length))),
  );
  return (
    <>
      {slots.map((s, i) => (
        <rect
          key={`${String(s.x)}-${String(s.y)}`}
          x={s.x}
          y={s.y}
          width={10}
          height={h}
          rx={2}
          fill={nyala.has(i) ? 'var(--nyala)' : 'var(--padam)'}
        />
      ))}
    </>
  );
}

function Genteng({ x, y, ulang }: { x: number; y: number; ulang: number }) {
  return (
    <path
      d={`M${String(x)},${String(y)} ${'q7,7 14,0 '.repeat(ulang)}`}
      fill="none"
      stroke="var(--genting2)"
      strokeWidth={2.2}
    />
  );
}

const BURUNG = 'M-10,-4 Q-5,-7 0,0 Q5,-7 10,-4';
const AWAN =
  'M0,18 Q-9,18 -9,10.5 Q-9,3.5 -1,3.5 Q2,-6 12,-6 Q21,-6 24,2 Q35,1 35,10 Q35,18 26,18 Z';
const BINTANG = (x: number, y: number) =>
  `M${String(x)},${String(y - 6)} Q${String(x)},${String(y)} ${String(x + 6)},${String(y)} Q${String(x)},${String(y)} ${String(x)},${String(y + 6)} Q${String(x)},${String(y)} ${String(x - 6)},${String(y)} Q${String(x)},${String(y)} ${String(x)},${String(y - 6)} Z`;

function Layang({
  x,
  y,
  rot,
  scale,
  badan,
  ekor,
}: {
  x: number;
  y: number;
  rot: number;
  scale: number;
  badan: string;
  ekor: string;
}) {
  return (
    <g
      transform={`translate(${String(x)} ${String(y)}) rotate(${String(rot)}) scale(${String(scale)})`}
    >
      <path
        d="M0,18 q7,7 0,13 q-7,6 0,13"
        fill="none"
        stroke={badan}
        strokeWidth={2.6}
        strokeLinecap="round"
      />
      <path
        d="M0,-18 L13,-3 L0,18 L-13,-3 Z"
        fill={badan}
        stroke={TINTA}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M0,-18 L13,-3 L0,-3 Z M0,18 L-13,-3 L0,-3 Z" fill={ekor} />
      <path
        d="M0,-18 L13,-3 L0,18 L-13,-3 Z M0,-18 V18 M-13,-3 H13"
        fill="none"
        stroke={TINTA}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  );
}

const HUJAN =
  'M88,18 l-5,13 M150,8 l-5,13 M206,30 l-5,13 M236,70 l-5,13 M346,20 l-5,13 M66,34 l-5,13 M128,40 l-5,13 M186,52 l-5,13 M348,84 l-5,13 M226,6 l-5,13';

const NAMA_POSE: Record<Pose, string> = {
  tidur: 'tidur nyenyak di atap',
  bangun: 'terjaga di atap',
  kaget: 'kaget kehujanan di atap',
};

export function MeongScene({
  ruang,
  pose,
  total,
  sisa,
}: {
  ruang: 'pribadi' | 'bersama';
  pose: Pose;
  total: number;
  sisa: number;
}) {
  const jendela = jendelaSlots(total).length;
  const nyala = Math.max(0, Math.min(sisa, jendela));
  const redup = pose === 'kaget' ? 0.4 : 1;
  const bersama = ruang === 'bersama';
  const label = `${bersama ? 'Dua Meong' : 'Meong'} ${NAMA_POSE[pose]}. ${String(nyala)} dari ${String(jendela)} jendela menyala, tanda sisa ${String(sisa)} hari.`;
  return (
    <svg viewBox="0 0 358 174" role="img" aria-label={label} className="block h-auto w-full">
      <g data-w="pagi" opacity={redup}>
        <circle cx={228} cy={100} r={33} fill="var(--surya)" opacity={0.28} />
        <circle cx={228} cy={100} r={22} fill="var(--surya)" />
      </g>
      <g data-w="siang" opacity={redup}>
        <circle cx={326} cy={30} r={17} fill="var(--surya)" />
        <path
          d="M326,4 v5 M326,51 v5 M300,30 h5 M347,30 h5 M307.6,11.6 l3.6,3.6 M340.8,44.8 l3.6,3.6 M307.6,48.4 l3.6,-3.6 M340.8,15.2 l3.6,-3.6"
          stroke="var(--surya)"
          strokeWidth={3.2}
          strokeLinecap="round"
        />
      </g>
      <g data-w="malam" opacity={redup}>
        <circle cx={322} cy={30} r={21} fill="var(--bulan)" />
      </g>
      <path
        d="M0,174 V116 h26 v-14 h34 v22 h40 v-30 h22 v18 h46 v-26 h30 v34 h36 v-18 h28 v-16 h30 v28 h44 v-12 h22 V174 Z"
        fill="var(--jauh)"
      />
      <path d="M12,176 V44 H92 V176 Z" fill="var(--gedung)" />
      <path d="M84,176 V44 H92 V176 Z" fill="var(--gedung2)" />
      <rect x={9} y={39} width={86} height={6} rx={2} fill="var(--gedung2)" />
      <path d="M26,39 V27 M44,39 V27" stroke="var(--gedung2)" strokeWidth={3} />
      <rect x={21} y={8} width={28} height={21} rx={5} fill="var(--toren)" />
      <path d="M21,15 h28 M21,21 h28" stroke="var(--gedung2)" strokeWidth={1.6} opacity={0.6} />
      <path d="M102,176 V74 H164 V176 Z" fill="var(--gedung)" />
      <path d="M156,176 V74 H164 V176 Z" fill="var(--gedung2)" />
      <rect x={99} y={69} width={68} height={6} rx={2} fill="var(--gedung2)" />
      <path
        d="M124,69 V48 M115,54 h18 M118,60 h12"
        stroke="var(--gedung2)"
        strokeWidth={2.4}
        strokeLinecap="round"
      />
      <path d="M170,176 V80 H214 V176 Z" fill="var(--gedung)" />
      <path d="M206,176 V80 H214 V176 Z" fill="var(--gedung2)" />
      <rect x={167} y={75} width={50} height={6} rx={2} fill="var(--gedung2)" />
      <Jendela total={total} sisa={sisa} />
      <g data-w="pagi">
        <path
          transform="translate(120 28)"
          d={BURUNG}
          fill="none"
          stroke="var(--burung)"
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          transform="translate(146 16) scale(0.8)"
          d={BURUNG}
          fill="none"
          stroke="var(--burung)"
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          transform="translate(170 34) scale(0.7)"
          d={BURUNG}
          fill="none"
          stroke="var(--burung)"
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <g data-w="siang">
        <path transform="translate(118 20) scale(1.15)" d={AWAN} fill="var(--awan)" />
        <path transform="translate(208 48) scale(0.8)" d={AWAN} fill="var(--awan)" opacity={0.85} />
      </g>
      <g data-w="sore">
        <path
          d="M126,50 Q150,46 171,26 M150,72 Q196,68 226,44"
          fill="none"
          stroke="var(--burung)"
          strokeWidth={1.3}
        />
        <Layang x={178} y={22} rot={24} scale={0.84} badan="#e5604d" ekor="#ffd25e" />
        <Layang x={230} y={40} rot={16} scale={0.62} badan="#3f8f8a" ekor="#f6e3c4" />
      </g>
      <g data-w="malam">
        <path d={BINTANG(222, 40)} fill="var(--bintang)" />
        <path d={BINTANG(196, 74)} fill="var(--bintang)" />
        <path d={BINTANG(92, 20)} fill="var(--bintang)" />
      </g>
      {pose === 'kaget' ? (
        <path d={HUJAN} stroke="var(--hujan)" strokeWidth={2.6} strokeLinecap="round" />
      ) : null}
      <path d="M-6,174 L-6,160 L52,140 L118,168 L118,174 Z" fill="var(--genting4)" />
      <path
        d="M-8,161 L52,140 L122,170"
        fill="none"
        stroke="var(--genting2)"
        strokeWidth={5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M212,134 L366,134 L366,178 L172.4,178 Z" fill="var(--genting)" />
      <Genteng x={203.2} y={146} ulang={12} />
      <Genteng x={191.5} y={159} ulang={14} />
      <Genteng x={179.8} y={172} ulang={14} />
      <path d="M208,134 H366" stroke="var(--genting2)" strokeWidth={7} strokeLinecap="round" />
      <path d="M209,132.4 H366" stroke="var(--genting3)" strokeWidth={2.4} strokeLinecap="round" />
      {bersama ? (
        pose === 'tidur' ? (
          <>
            <Meong x={256} y={131} scale={0.74} pose={pose} partner syal />
            <Meong x={326} y={131} scale={0.74} pose={pose} syal />
          </>
        ) : (
          <>
            <Meong x={258} y={131} scale={0.82} flip pose={pose} partner syal />
            <Meong x={317} y={131} scale={0.82} pose={pose} syal />
          </>
        )
      ) : (
        <Meong x={288} y={131} pose={pose} />
      )}
      {pose === 'tidur' ? (
        <path
          d={
            bersama
              ? 'M284,76 h9 l-9,10 h9 M298,62 h6 l-6,7 h6'
              : 'M238,70 h9 l-9,10 h9 M252,56 h6 l-6,7 h6'
          }
          fill="none"
          stroke="var(--lt)"
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
    </svg>
  );
}
