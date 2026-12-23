import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DateMetaSelect, OTHER_DATE_LABEL } from './wallet-picker';

function setup(over: Partial<Parameters<typeof DateMetaSelect>[0]> = {}) {
  const onChange = vi.fn();
  render(
    <DateMetaSelect
      label="Tanggal"
      icon={<span />}
      value="2026-12-23"
      min="2026-12-01"
      max="2026-12-23"
      options={[
        { value: '2026-12-23', label: 'Hari ini' },
        { value: '2026-12-22', label: 'Kemarin' },
      ]}
      onChange={onChange}
      {...over}
    />,
  );
  return onChange;
}

describe('DateMetaSelect', () => {
  it('opsi terakhir Tanggal lain… membuka kolom tanggal berbatas min..max', () => {
    const onChange = setup();
    const select = screen.getByLabelText('Tanggal');
    const options = [...(select as HTMLSelectElement).options].map((o) => o.text);
    expect(options.at(-1)).toBe(OTHER_DATE_LABEL);
    fireEvent.change(select, { target: { value: '__tanggal-lain__' } });
    expect(onChange).not.toHaveBeenCalled();
    const input = screen.getByLabelText('Tanggal: pilih tanggal');
    expect(input).toHaveAttribute('type', 'date');
    expect(input).toHaveAttribute('min', '2026-12-01');
    expect(input).toHaveAttribute('max', '2026-12-23');
    expect(input).toHaveFocus();
  });

  it('memilih tanggal memanggil onChange dan kembali ke daftar; di luar batas diabaikan', () => {
    const onChange = setup();
    fireEvent.change(screen.getByLabelText('Tanggal'), { target: { value: '__tanggal-lain__' } });
    const input = screen.getByLabelText('Tanggal: pilih tanggal');
    fireEvent.change(input, { target: { value: '2026-11-30' } });
    fireEvent.change(input, { target: { value: '2026-12-24' } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '2026-12-10' } });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-12-10');
    expect(screen.getByLabelText('Tanggal')).toBeInstanceOf(HTMLSelectElement);
  });

  it('fokus pergi tanpa perubahan menutup kolom; pilihan biasa tetap lewat daftar', () => {
    const onChange = setup();
    fireEvent.change(screen.getByLabelText('Tanggal'), { target: { value: '2026-12-22' } });
    expect(onChange).toHaveBeenCalledWith('2026-12-22');
    fireEvent.change(screen.getByLabelText('Tanggal'), { target: { value: '__tanggal-lain__' } });
    fireEvent.blur(screen.getByLabelText('Tanggal: pilih tanggal'));
    expect(screen.getByLabelText('Tanggal')).toBeInstanceOf(HTMLSelectElement);
  });
});
