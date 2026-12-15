import { categoryTileKey } from './meong';
import { iconTileKey } from './meong-icon';
// Pilihan ikon di formulir Kategori saja (tidak ikut muat awal rute lain).

/**
 * Pilihan ikon kategori (Menu → Kategori). `name` = nilai yang disimpan di kolom `icon` (nama
 * Phosphor, `^[A-Z][A-Za-z0-9]{0,39}$`, tanpa migrasi); `label` = nama untuk pembaca layar.
 */
export const ICON_CHOICES: readonly { name: string; label: string }[] = [
  { name: 'Tag', label: 'Label' },
  { name: 'BowlFood', label: 'Makanan' },
  { name: 'ForkKnife', label: 'Restoran' },
  { name: 'Coffee', label: 'Kopi' },
  { name: 'CarSimple', label: 'Kendaraan' },
  { name: 'GasPump', label: 'Bensin' },
  { name: 'Bag', label: 'Belanja' },
  { name: 'ShoppingCart', label: 'Keranjang' },
  { name: 'Carrot', label: 'Sayur' },
  { name: 'FilmSlate', label: 'Hiburan' },
  { name: 'FirstAidKit', label: 'Kesehatan' },
  { name: 'Repeat', label: 'Langganan' },
  { name: 'Receipt', label: 'Tagihan' },
  { name: 'Briefcase', label: 'Kerja' },
  { name: 'Money', label: 'Uang' },
  { name: 'HandCoins', label: 'Setoran' },
  { name: 'HouseLine', label: 'Rumah' },
  { name: 'Lightning', label: 'Listrik' },
  { name: 'WifiHigh', label: 'Internet' },
  { name: 'UsersThree', label: 'Kelompok' },
  { name: 'AirplaneTilt', label: 'Perjalanan' },
  { name: 'DeviceMobile', label: 'Ponsel' },
];

/** Ikon kategori awal ruang yang namanya Phosphor lain dari pilihan di atas → pilihan terdekat. */
const ICON_ALIAS: Record<string, string> = {
  Motorcycle: 'CarSimple',
  ShoppingBag: 'Bag',
  Heartbeat: 'FirstAidKit',
  House: 'HouseLine',
};

/**
 * Nama pilihan untuk kategori: nilai `icon` tersimpan lebih dulu (alias dipetakan), lalu pilihan
 * yang ubinnya sama dengan ubin nama kategori (kategori awal ruang), selain itu null → Label.
 */
export function iconChoiceName(icon: string, categoryName?: string): string | null {
  const name = ICON_ALIAS[icon] ?? icon;
  if (ICON_CHOICES.some((c) => c.name === name)) return name;
  const byName = categoryTileKey(categoryName, undefined);
  if (byName === 'label') return null;
  return ICON_CHOICES.find((c) => iconTileKey(c.name, undefined) === byName)?.name ?? null;
}
