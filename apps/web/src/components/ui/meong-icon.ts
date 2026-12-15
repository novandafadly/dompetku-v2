import { categoryTileKey } from './meong';

/**
 * Nama ikon Phosphor yang tersimpan di kolom `category.icon` (pilihan lama dan kategori awal)
 * → ubin. `Meong<Nama>` (mis. `MeongBoba`) dipetakan langsung ke berkas `boba`.
 */
const BY_ICON: Record<string, string> = {
  Tag: 'label',
  BowlFood: 'makan-siang-minum',
  ForkKnife: 'makan-di-luar',
  Coffee: 'kopi-camilan',
  CarSimple: 'transportasi',
  Motorcycle: 'transportasi',
  GasPump: 'bensin-parkir',
  Bag: 'belanja',
  ShoppingBag: 'belanja',
  ShoppingCart: 'belanja-dapur',
  Carrot: 'sayur-buah',
  FilmSlate: 'hiburan',
  FirstAidKit: 'kesehatan',
  Heartbeat: 'kesehatan',
  Repeat: 'langganan',
  Receipt: 'cicilan-tagihan',
  Briefcase: 'perjalanan-dinas',
  Money: 'gaji',
  HandCoins: 'kontribusi-farida',
  HouseLine: 'sewa-rumah',
  House: 'sewa-rumah',
  Lightning: 'listrik-air',
  WifiHigh: 'internet',
  UsersThree: 'iuran-lingkungan',
  AirplaneTilt: 'perjalanan',
  DeviceMobile: 'dompet-ewallet',
};

const MEONG_NAME = /^Meong([A-Z][A-Za-z0-9]*)$/;

function kebab(s: string): string {
  return s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

/** Kunci ubin untuk nilai kolom `icon` kategori; cadangan: nama kategori, lalu `label`. */
export function iconTileKey(icon: string, categoryName: string | undefined): string {
  const byIcon = BY_ICON[icon];
  if (byIcon !== undefined) return byIcon;
  const m = MEONG_NAME.exec(icon);
  if (m?.[1] !== undefined) return kebab(m[1]);
  return categoryTileKey(categoryName, undefined);
}
