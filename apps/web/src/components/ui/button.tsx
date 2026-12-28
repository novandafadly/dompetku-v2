import type { ComponentPropsWithRef } from 'react';
import { focusRing } from './styles';

export type ButtonVariant = 'primary' | 'secondary' | 'text' | 'danger' | 'danger-fill';

/**
 * Keadaan: hover (pointer saja) dan tekan memakai token tersendiri, nonaktif = surface-2 + text-muted.
 * Primer di tema terang diberi garis accent-edge karena lime tidak cukup kontras dengan latar terang.
 */
export const buttonVariants: Record<ButtonVariant, string> = {
  primary:
    'border border-accent-edge bg-accent text-on-accent hover-pointer:bg-accent-hover active:bg-accent-press',
  secondary: 'border border-border bg-surface text-text hover-pointer:bg-hover active:bg-surface-2',
  text: 'border border-transparent text-accent-text hover-pointer:bg-hover active:bg-surface-2',
  danger:
    'border border-danger bg-transparent text-danger hover-pointer:bg-danger-tint active:bg-danger-tint',
  'danger-fill':
    'border border-danger bg-danger text-on-danger hover-pointer:brightness-110 active:brightness-95',
};

export type ButtonSize = 'md' | 'sm' | 'lg';

const sizes: Record<ButtonSize, string> = {
  /** 48 px: tombol umum. */
  md: 'min-h-12 px-4.5 text-body',
  /** 44 px: toolbar, kaki sheet. */
  sm: 'min-h-11 px-3 text-label',
  /** 52 px: tombol utama layar auth. */
  lg: 'min-h-13 px-4.5 text-body',
};

export function buttonClass(
  variant: ButtonVariant = 'primary',
  size: ButtonSize = 'md',
  extra = '',
): string {
  return `inline-flex min-w-11 items-center justify-center gap-2 rounded-lg font-bold whitespace-nowrap ${sizes[size]} ${focusRing} ${buttonVariants[variant]} btn-off ${extra}`;
}

export type ButtonProps = ComponentPropsWithRef<'button'> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading,
  className = '',
  type = 'button',
  children,
  onClick,
  ...rest
}: ButtonProps) {
  return (
    // Sedang memuat: `aria-disabled`, bukan `disabled`, supaya fokus papan ketik tetap di tombol
    // (tombol `disabled` melepas fokus ke body). Tipe tidak diubah: Enter di form satu kolom
    // memicu klik tombol kirim bawaan, dan `preventDefault` di sini membatalkan kirimnya.
    <button
      type={type}
      // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- `false` harus hilang, bukan jadi "false"
      aria-disabled={loading || undefined}
      onClick={
        loading
          ? (e) => {
              e.preventDefault();
            }
          : onClick
      }
      className={buttonClass(variant, size, className)}
      {...rest}
    >
      {loading ? <span aria-hidden className="btn-spin" /> : null}
      {children}
    </button>
  );
}
