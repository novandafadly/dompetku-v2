import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { categoryItems } from '@/features/catat/category-items';
import { Combobox, matchLabel } from './combobox';

afterEach(cleanup);

const ID_A = '3f2a9c1e-aaaa-4bbb-8ccc-1234567890ab';
const ID_B = '9d8e7f6a-bbbb-4ccc-9ddd-abcdefabcdef';

describe('matchLabel (AX-03)', () => {
  it('hanya menilai nama (keywords), id tidak pernah cocok', () => {
    expect(matchLabel(ID_A, '3f2a', ['Makanan'])).toBe(0);
    expect(matchLabel(ID_A, 'maka', ['Makanan'])).toBe(1);
    expect(matchLabel(ID_A, '', ['Makanan'])).toBe(1);
    expect(matchLabel(ID_A, 'MAKAN', ['Makanan'])).toBe(1);
  });
});

describe('Combobox', () => {
  function setup(onSelect = vi.fn()) {
    const items = categoryItems([
      { id: ID_A, name: 'Lainnya', parentId: null },
      { id: ID_B, name: 'Lainnya', parentId: 'induk-makan' },
      { id: 'induk-makan', name: 'Makanan', parentId: null },
    ]);
    render(
      <Combobox
        label="Cari kategori"
        placeholder="Ketik"
        emptyText="Kosong"
        items={items}
        onSelect={onSelect}
        onCancel={() => undefined}
      />,
    );
    return onSelect;
  }

  it('mengetik potongan UUID tidak memunculkan hasil', async () => {
    const user = userEvent.setup();
    setup();
    await user.type(screen.getByPlaceholderText('Ketik'), '3f2a9c1e');
    expect(screen.getByText('Kosong')).toBeTruthy();
  });

  it('dua nama sama dibedakan oleh induknya dan memilih mengirim id yang tepat', async () => {
    const user = userEvent.setup();
    const onSelect = setup();
    expect(screen.getByText('Kategori utama')).toBeTruthy();
    expect(screen.getByText('Makanan', { selector: 'span span' })).toBeTruthy();
    await user.type(screen.getByPlaceholderText('Ketik'), 'lain');
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(2);
    const second = options[1];
    if (second === undefined) throw new Error('opsi kedua tidak ada');
    await user.click(second);
    expect(onSelect).toHaveBeenCalledWith(ID_B);
  });
});
