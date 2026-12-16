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

/**
 * 45 ikon generik tambahan untuk kategori kustom. Nilai tersimpan `Meong<Nama>` (cocok
 * `^[A-Z][A-Za-z0-9]{0,39}$`, tanpa migrasi); `iconTileKey` memetakannya ke berkas `<nama-kebab>.svg`.
 */
const EXTRA: readonly [string, string][] = [
  ['Pendidikan', 'Pendidikan'],
  ['Buku', 'Buku'],
  ['Gim', 'Gim'],
  ['MakananKucing', 'Makanan kucing'],
  ['Olahraga', 'Olahraga'],
  ['Pakaian', 'Pakaian'],
  ['Hadiah', 'Hadiah'],
  ['Donasi', 'Donasi'],
  ['AnakBayi', 'Anak dan bayi'],
  ['Salon', 'Salon'],
  ['Kosmetik', 'Kosmetik'],
  ['Elektronik', 'Elektronik'],
  ['LaptopKerja', 'Laptop kerja'],
  ['Musik', 'Musik'],
  ['AlatTulis', 'Alat tulis'],
  ['Pulsa', 'Pulsa'],
  ['Laundry', 'Laundry'],
  ['Bengkel', 'Bengkel'],
  ['Tol', 'Tol'],
  ['Ojek', 'Ojek'],
  ['BusKereta', 'Bus dan kereta'],
  ['Pajak', 'Pajak'],
  ['Asuransi', 'Asuransi'],
  ['UlangTahun', 'Ulang tahun'],
  ['Pernikahan', 'Pernikahan'],
  ['Apotek', 'Apotek'],
  ['Dokter', 'Dokter'],
  ['LiburanPantai', 'Liburan pantai'],
  ['Hotel', 'Hotel'],
  ['EsKrim', 'Es krim'],
  ['Boba', 'Boba'],
  ['BelanjaOnline', 'Belanja online'],
  ['Furnitur', 'Furnitur'],
  ['PerbaikanRumah', 'Perbaikan rumah'],
  ['Tanaman', 'Tanaman'],
  ['GasLpg', 'Gas LPG'],
  ['AirGalon', 'Air galon'],
  ['Investasi', 'Investasi'],
  ['DanaDarurat', 'Dana darurat'],
  ['Kebersihan', 'Kebersihan'],
  ['Tiket', 'Tiket'],
  ['Kamera', 'Kamera'],
  ['Burger', 'Burger'],
  ['Sarapan', 'Sarapan'],
  ['Camilan', 'Camilan'],
];

export const ICON_CHOICES_MORE: readonly { name: string; label: string }[] = EXTRA.map(
  ([n, label]) => ({ name: `Meong${n}`, label }),
);

/** Semua pilihan: 22 awal lalu 45 tambahan. */
export const ALL_ICON_CHOICES: readonly { name: string; label: string }[] = [
  ...ICON_CHOICES,
  ...ICON_CHOICES_MORE,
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
  if (ALL_ICON_CHOICES.some((c) => c.name === name)) return name;
  const byName = categoryTileKey(categoryName, undefined);
  if (byName === 'label') return null;
  return ICON_CHOICES.find((c) => iconTileKey(c.name, undefined) === byName)?.name ?? null;
}
