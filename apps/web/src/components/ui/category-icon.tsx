import { categoryTileKey, walletTileKey } from './meong';

export interface TileProps {
  size?: number | undefined;
}

/** Ubin ilustrasi dari `public/meong` (dekoratif; teks baris yang dibaca pembaca layar). */
export function MeongTile({ tile, size = 40 }: TileProps & { tile: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- SVG statis kecil; <Image> tak perlu dan menambah JS
    <img src={`/meong/${tile}.svg`} width={size} height={size} alt="" />
  );
}

/** Ubin kategori; entri tanpa kategori memakai ubin jenisnya. */
export function CategoryIcon({
  name,
  kind,
  ...props
}: TileProps & { name?: string | undefined; kind?: string }) {
  return <MeongTile tile={categoryTileKey(name, kind)} {...props} />;
}

/** Ubin tipe dompet: bank, tunai, e-wallet. */
export function WalletTypeIcon({
  type,
  pocket,
  ...props
}: TileProps & { type: 'bank' | 'cash' | 'ewallet'; pocket?: string }) {
  return <MeongTile tile={walletTileKey(type, pocket)} {...props} />;
}
