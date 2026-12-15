import { MeongTile } from '@/components/ui/category-icon';
import type { AssetKind } from '@/features/ledger/types';

/** Ubin jenis aset (S14-AS1): `aset-<jenis>`, mis. `reksa_dana` → `aset-reksa-dana`. */
export function AssetKindIcon({ kind, size = 40 }: { kind: AssetKind; size?: number }) {
  return <MeongTile tile={`aset-${kind.replace('_', '-')}`} size={size} />;
}
