/**
 * Sapaan Beranda ("Pagi, Novan"). Server Component; kata waktunya ikut `html[data-waktu]`
 * (jam HP, lihat features/shell/waktu.ts), jadi satu markup benar di WIB, WITA, dan WIT.
 * Bukan judul halaman: H1 tetap "Beranda".
 */
const WAKTU = [
  ['pagi', 'Pagi'],
  ['siang', 'Siang'],
  ['sore', 'Sore'],
  ['malam', 'Malam'],
] as const;

function Kata() {
  return (
    <>
      {WAKTU.map(([w, kata]) => (
        <span key={w} data-w={w}>
          {kata}
        </span>
      ))}
    </>
  );
}

/** Header HP: dua baris, "Pagi," kecil di atas nama tebal. Hanya tampil di Beranda (CSS :has). */
export function SapaHeader({ name }: { name: string }) {
  return (
    <span className="meong-sapa leading-tight max-narrow:sr-only" data-sapa>
      <span className="block text-meta font-semibold text-text-soft">
        <Kata />,
      </span>
      <span className="block truncate text-header/tight font-extrabold tracking-tight">{name}</span>
    </span>
  );
}

/** Laptop: satu baris di slot tanggal PageHeader. */
export function SapaInline({ name }: { name: string }) {
  return (
    <span className="text-label font-semibold text-text-soft" data-sapa>
      <Kata />, <strong className="font-extrabold text-text">{name}</strong>
    </span>
  );
}
