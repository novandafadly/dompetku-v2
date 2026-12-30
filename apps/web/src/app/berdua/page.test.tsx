import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import Berdua from './page';

it('klaim privasi ruang Pribadi menyebut pasangan, bukan "hanya kamu"', () => {
  const { container } = render(<Berdua />);
  const text = container.textContent;
  expect(text).toContain('Pasanganmu tidak bisa melihat saldo dompet, gaji, dan belanja pribadimu');
  expect(text).not.toContain('Hanya kamu yang bisa melihat');
});
