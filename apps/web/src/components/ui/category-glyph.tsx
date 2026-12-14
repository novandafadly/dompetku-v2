import { MeongTile, type TileProps } from './category-icon';
import { iconTileKey } from './meong-icon';

/** Ubin dari kolom `icon` kategori (daftar Kategori); cadangan: nama kategori, lalu Label. */
export function CategoryGlyph({
  icon,
  name,
  ...props
}: TileProps & { icon: string; name?: string | undefined }) {
  return <MeongTile tile={iconTileKey(icon, name)} {...props} />;
}
