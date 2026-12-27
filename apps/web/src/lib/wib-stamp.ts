const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * Cap waktu render untuk banner luring: "25 Des 10.32" dalam WIB (UTC+7, tanpa DST), dari jam
 * server. Halaman yang dibuka dari cache membawa cap ini, jadi jam perangkat tidak ikut menentukan.
 */
export function wibStamp(at: Date): string {
  const w = new Date(at.getTime() + WIB_OFFSET_MS);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${String(w.getUTCDate())} ${MONTHS[w.getUTCMonth()] ?? ''} ${two(w.getUTCHours())}.${two(w.getUTCMinutes())}`;
}
