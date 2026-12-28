import { createElement } from 'react';
import type { ComboboxItem } from '@/components/ui/combobox';
import { CategoryIcon } from '@/components/ui/category-icon';
import type { CategoryVM } from '@/features/ledger/types';

type Cat = Pick<CategoryVM, 'id' | 'name' | 'parentId'>;

/**
 * Item pencarian kategori. Nama kembar (rincian di induk berbeda, atau rincian bernama sama dengan
 * kategori lain) diberi nama induknya supaya bisa dibedakan; yang unik tampil seperti biasa.
 */
export function categoryItems(pool: readonly Cat[], all: readonly Cat[] = pool): ComboboxItem[] {
  return pool.map((c) => ({
    value: c.id,
    label: c.name,
    icon: createElement(CategoryIcon, { name: c.name, size: 32 }),
    parent: pool.some((o) => o !== c && o.name === c.name)
      ? c.parentId === null
        ? 'Kategori utama'
        : (all.find((o) => o.id === c.parentId)?.name ?? 'Rincian')
      : undefined,
  }));
}
