/**
 * Gambar Meong (docs/design/meong-redesign). Server Component murni, tanpa `'use client'`:
 * semua warna lewat CSS variable (`--bulu*` mengikuti Warna profil, `data-fur`), bentuk tetap.
 * `partner` memakai bulu kedua (`--bulu-p*`) untuk kucing pasangan di ruang Bersama.
 */
export type Pose = 'tidur' | 'bangun' | 'kaget';

export const TINTA = '#3b2a24';
const garis = { stroke: TINTA, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

interface Bulu {
  a: string;
  b: string;
  c: string;
}
const BULU: Bulu = { a: 'var(--bulu)', b: 'var(--bulu2)', c: 'var(--bulu3)' };
const BULU_P: Bulu = { a: 'var(--bulu-p)', b: 'var(--bulu-p2)', c: 'var(--bulu-p3)' };

/** Kepala menghadap depan; titik pusat (0,0), lebar sekitar 50. */
function Kepala({ pose, syal, bulu }: { pose: Pose; syal: boolean; bulu: Bulu }) {
  return (
    <>
      <path
        d="M-23,-5 L-21,-27 Q-20.5,-29 -19,-28 L-3,-17 Z M23,-5 L21,-27 Q20.5,-29 19,-28 L3,-17 Z"
        fill={bulu.a}
        strokeWidth={3}
        {...garis}
      />
      <path d="M-19.5,-9 L-18.6,-22 L-9.5,-16 Z M19.5,-9 L18.6,-22 L9.5,-16 Z" fill="#f9b9b0" />
      <ellipse rx={25} ry={20} fill={bulu.a} strokeWidth={3} {...garis} />
      <path
        d="M0,-18 V-13.5 M-6,-17.4 L-5,-14 M6,-17.4 L5,-14"
        stroke={bulu.b}
        strokeWidth={2.6}
        strokeLinecap="round"
        fill="none"
      />
      {pose === 'tidur' ? (
        <path
          d="M-13.5,0 Q-9,4.5 -4.5,0 M4.5,0 Q9,4.5 13.5,0"
          stroke={TINTA}
          strokeWidth={2.6}
          strokeLinecap="round"
          fill="none"
        />
      ) : null}
      {pose === 'bangun' ? (
        <>
          <ellipse cx={-9} cy={0} rx={3.6} ry={4.4} fill={TINTA} />
          <circle cx={-7.8} cy={-1.6} r={1.3} fill="#fff" />
          <ellipse cx={9} cy={0} rx={3.6} ry={4.4} fill={TINTA} />
          <circle cx={10.2} cy={-1.6} r={1.3} fill="#fff" />
        </>
      ) : null}
      {pose === 'kaget' ? (
        <>
          <ellipse cx={-9.5} cy={0} rx={4.6} ry={5.4} fill="#fff" strokeWidth={1.8} {...garis} />
          <circle cx={-9.5} cy={0.6} r={2} fill={TINTA} />
          <ellipse cx={9.5} cy={0} rx={4.6} ry={5.4} fill="#fff" strokeWidth={1.8} {...garis} />
          <circle cx={9.5} cy={0.6} r={2} fill={TINTA} />
          <ellipse cx={0} cy={12} rx={2.6} ry={3.4} fill="#7a2f2f" strokeWidth={1.6} {...garis} />
        </>
      ) : null}
      <ellipse cx={-16.5} cy={7.5} rx={4.2} ry={2.6} fill="#f7a1a8" />
      <ellipse cx={16.5} cy={7.5} rx={4.2} ry={2.6} fill="#f7a1a8" />
      <path
        d="M-2.6,4.6 H2.6 L0,7.6 Z"
        fill="#ee7f94"
        stroke="#ee7f94"
        strokeWidth={1.4}
        strokeLinejoin="round"
      />
      {pose === 'kaget' ? null : (
        <path
          d="M0,7.8 Q-3.2,11.6 -6,9 M0,7.8 Q3.2,11.6 6,9"
          stroke={TINTA}
          strokeWidth={1.9}
          strokeLinecap="round"
          fill="none"
        />
      )}
      <path
        d="M-21,6 L-31,4 M-21,9.5 L-30,11 M21,6 L31,4 M21,9.5 L30,11"
        stroke={TINTA}
        strokeWidth={1.6}
        strokeLinecap="round"
        opacity={0.75}
        fill="none"
      />
      {syal ? (
        <>
          <path
            d="M-15,15.5 Q0,25 15,15.5"
            fill="none"
            stroke={TINTA}
            strokeWidth={7.5}
            strokeLinecap="round"
          />
          <path
            d="M-15,15.5 Q0,25 15,15.5"
            fill="none"
            stroke="#8f7af0"
            strokeWidth={4}
            strokeLinecap="round"
          />
          <circle cy={23} r={3.6} fill="#ffd25e" strokeWidth={1.8} {...garis} />
        </>
      ) : null}
    </>
  );
}

/**
 * Meong utuh, titik pijak (0,0) di tempatnya: `tidur` melingkar, `bangun` dan `kaget` duduk.
 * `flip` membalik ke kiri (kucing pasangan di Bersama menghadap kucing akun).
 */
export function Meong({
  x,
  y,
  scale = 1,
  flip = false,
  pose,
  partner = false,
  syal = false,
}: {
  x: number;
  y: number;
  scale?: number;
  flip?: boolean;
  pose: Pose;
  partner?: boolean;
  syal?: boolean;
}) {
  const bulu = partner ? BULU_P : BULU;
  const transform = `translate(${String(x)} ${String(y)}) scale(${String(flip ? -scale : scale)} ${String(scale)})`;
  if (pose === 'tidur') {
    return (
      <g transform={transform}>
        <path
          d="M34,-9 Q54,-4 50,-22"
          fill="none"
          stroke={TINTA}
          strokeWidth={10}
          strokeLinecap="round"
        />
        <path
          d="M34,-9 Q54,-4 50,-22"
          fill="none"
          stroke={bulu.a}
          strokeWidth={5}
          strokeLinecap="round"
        />
        <path
          d="M-36,0 Q-40,-32 2,-33 Q40,-32 40,-8 Q40,0 32,0 Z"
          fill={bulu.a}
          strokeWidth={3}
          {...garis}
        />
        <path
          d="M12,-31 v7 M20,-29 v7 M28,-25 v6"
          stroke={bulu.b}
          strokeWidth={2.8}
          strokeLinecap="round"
        />
        <path d="M-8,0 q0,-8 9,-8 q9,0 9,8 Z" fill={bulu.c} strokeWidth={2.4} {...garis} />
        <g transform="translate(-20 -22) rotate(-7) scale(0.92)">
          <Kepala pose="tidur" syal={syal} bulu={bulu} />
        </g>
      </g>
    );
  }
  return (
    <g transform={transform}>
      <path
        d="M20,-7 Q48,-4 42,-30 Q39,-42 46,-46"
        fill="none"
        stroke={TINTA}
        strokeWidth={10.5}
        strokeLinecap="round"
      />
      <path
        d="M20,-7 Q48,-4 42,-30 Q39,-42 46,-46"
        fill="none"
        stroke={bulu.a}
        strokeWidth={5.5}
        strokeLinecap="round"
      />
      <path d="M-25,0 Q-29,-44 0,-46 Q29,-44 25,0 Z" fill={bulu.a} strokeWidth={3} {...garis} />
      <path d="M-11,-1 Q-14,-32 0,-34 Q14,-32 11,-1 Z" fill={bulu.c} />
      <path
        d="M-21,-24 h6 M-22,-16 h6 M21,-24 h-6 M22,-16 h-6"
        stroke={bulu.b}
        strokeWidth={2.6}
        strokeLinecap="round"
      />
      <path
        d="M-17,1 q0,-9 8,-9 q8,0 8,9 Z M1,1 q0,-9 8,-9 q8,0 8,9 Z"
        fill={bulu.c}
        strokeWidth={2.4}
        {...garis}
      />
      <g transform={`translate(0 -56) rotate(${pose === 'bangun' ? '4' : '0'}) scale(1.02)`}>
        <Kepala pose={pose} syal={syal} bulu={bulu} />
      </g>
    </g>
  );
}
