import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Chip, ChipGroup } from './chip';

function Harness() {
  const [v, setV] = useState('a');
  return (
    <ChipGroup label="Filter">
      {['a', 'b', 'c'].map((x) => (
        <Chip
          key={x}
          selected={v === x}
          onSelect={() => {
            setV(x);
          }}
        >
          {x.toUpperCase()}
        </Chip>
      ))}
    </ChipGroup>
  );
}

describe('ChipGroup', () => {
  it('panah kiri/kanan memindah pilihan', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.getByRole('radiogroup', { name: 'Filter' })).toBeInTheDocument();
    await user.tab();
    expect(screen.getByRole('radio', { name: 'A' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'B' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'B' })).toHaveFocus();
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(screen.getByRole('radio', { name: 'C' })).toBeChecked();
  });
});

describe('Chip: lebar tetap saat dipilih (BUG-08)', () => {
  const fontOf = (el: HTMLElement) => el.className.match(/font-(?:semibold|bold|extrabold)/)?.[0];

  for (const variant of ['category', 'filter'] as const) {
    it(`${variant}: tanpa ikon centang dan bobot huruf sama di kedua keadaan`, () => {
      render(
        <ChipGroup label="Pilih">
          <Chip variant={variant} selected onSelect={() => undefined}>
            Makan
          </Chip>
          <Chip variant={variant} selected={false} onSelect={() => undefined}>
            Minum
          </Chip>
        </ChipGroup>,
      );
      const on = screen.getByRole('radio', { name: 'Makan' });
      const off = screen.getByRole('radio', { name: 'Minum' });
      expect(on.querySelector('svg')).toBeNull();
      expect(fontOf(on)).toBe(fontOf(off));
    });
  }

  it('ikon kiri tetap tampil saat terpilih', () => {
    render(
      <ChipGroup label="Pilih">
        <Chip selected onSelect={() => undefined} icon={<svg data-testid="ikon" />}>
          Makan
        </Chip>
      </ChipGroup>,
    );
    expect(screen.getByTestId('ikon')).toBeInTheDocument();
  });
});
