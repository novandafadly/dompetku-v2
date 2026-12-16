/** Warna bulu kucing ruang Pribadi (0156): disimpan per akun, dipakai lewat penanda CSS `data-fur`. */
export const FUR_CHOICES = [
  { id: 'jahe', label: 'Jahe', tile: 'ruang-pribadi' },
  { id: 'abu', label: 'Abu', tile: 'ruang-pribadi-abu' },
  { id: 'krem', label: 'Krem', tile: 'ruang-pribadi-krem' },
  { id: 'cokelat', label: 'Cokelat', tile: 'ruang-pribadi-cokelat' },
] as const;

export type Fur = (typeof FUR_CHOICES)[number]['id'];

export const FUR_IDS = FUR_CHOICES.map((f) => f.id) as [Fur, ...Fur[]];
