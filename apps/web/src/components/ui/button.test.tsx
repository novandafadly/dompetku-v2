import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from './button';

afterEach(cleanup);

describe('Button memuat (AX-04)', () => {
  it('aria-disabled, bukan disabled: fokus tetap di tombol', async () => {
    const user = userEvent.setup();
    render(<Button loading>Masuk</Button>);
    const btn = screen.getByRole('button', { name: 'Masuk' });
    expect(btn.hasAttribute('disabled')).toBe(false);
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    await user.tab();
    expect(document.activeElement).toBe(btn);
  });

  it('klik dibatalkan selagi memuat; normal bila tidak', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const view = render(
      <Button loading onClick={onClick}>
        Masuk
      </Button>,
    );
    await user.click(screen.getByRole('button', { name: 'Masuk' }));
    expect(onClick).not.toHaveBeenCalled();
    view.rerender(<Button onClick={onClick}>Masuk</Button>);
    await user.click(screen.getByRole('button', { name: 'Masuk' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('Enter di kolom tidak mengirim form selagi tombol kirim memuat', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => {
      e.preventDefault();
    });
    render(
      <form onSubmit={onSubmit}>
        <input aria-label="Email" />
        <input aria-label="Kode" />
        <Button type="submit" loading>
          Kirim
        </Button>
      </form>,
    );
    await user.type(screen.getByLabelText('Kode'), '123{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('disabled sungguhan tetap disabled', () => {
    render(<Button disabled>Simpan</Button>);
    expect(screen.getByRole('button', { name: 'Simpan' }).hasAttribute('disabled')).toBe(true);
  });
});
