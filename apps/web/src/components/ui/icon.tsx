import type { ComponentType, CSSProperties } from 'react';

export type IconWeight = 'regular' | 'bold' | 'fill';

export interface IconProps {
  size?: number;
  weight?: IconWeight;
  className?: string;
}

export type Icon = ComponentType<IconProps>;

const SUFFIX: Record<IconWeight, string> = { regular: '', bold: '-bold', fill: '-fill' };

/**
 * Ikon garis kucing (revamp Meong): berkas SVG statis `public/meong/glyph/<kunci>[-bold|-fill].svg`
 * dipakai sebagai mask CSS (`.meong-glyph` di globals.css), jadi warna mengikuti `currentColor` dan
 * kode JS hanya memuat kunci. `fill` mengisi badan 22 % (tab aktif, status); dekoratif.
 */
export function makeIcon(key: string): Icon {
  function MeongGlyph({ size = 20, weight = 'regular', className = '' }: IconProps) {
    const style = {
      width: size,
      height: size,
      '--g': `url(/meong/glyph/${key}${SUFFIX[weight]}.svg)`,
    } as CSSProperties;
    return <span aria-hidden="true" className={`meong-glyph ${className}`} style={style} />;
  }
  return MeongGlyph;
}
