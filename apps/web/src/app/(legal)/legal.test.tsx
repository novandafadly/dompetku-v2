import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import Privasi from './privasi/page';
import Syarat from './syarat/page';

describe('halaman hukum', () => {
  it('tidak ada penanda [ISI PEMILIK] tersisa di Privasi maupun Syarat', () => {
    for (const Halaman of [Privasi, Syarat]) {
      const { container, unmount } = render(<Halaman />);
      expect(container.textContent).not.toMatch(/ISI PEMILIK/);
      expect(container.querySelector('mark')).toBeNull();
      expect(container.querySelector('[role="note"]')).toBeNull();
      unmount();
    }
  });

  it('Kebijakan Privasi: judul, pengelola Sakuvo, kontak, batas respons, dan hak subjek data', () => {
    const { container } = render(<Privasi />);
    expect(screen.getByRole('heading', { level: 1, name: 'Kebijakan Privasi' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /Penghapusan akun/ })).toBeTruthy();
    const text = container.textContent;
    expect(text).toContain('pengelola Sakuvo');
    expect(text).toContain('hello@sakuvo.id');
    expect(text).toContain('kami menanggapi dalam 3x24 jam');
    expect(text).not.toMatch(/Draf ini disusun/);
  });

  it('Kebijakan Privasi: isi pesan WhatsApp disimpan OpenWA 7 hari, sama dengan konfigurasi compose', () => {
    const compose = readFileSync(
      resolve(__dirname, '../../../../../infra/db-vm/compose.yml'),
      'utf8',
    );
    const days = /MESSAGE_RETENTION_DAYS: '(\d+)'/.exec(compose)?.[1];
    expect(days).toBe('7');
    const { container } = render(<Privasi />);
    const text = container.textContent;
    expect(text).not.toMatch(/Isi pesan tidak disimpan/);
    expect(text).toContain('Database Sakuvo tidak menyimpan isi pesan');
    expect(text).toContain(`OpenWA di server yang sama`);
    expect(text).toContain(`selama ${days ?? '?'} hari`);
    expect(text).toMatch(/perintah saldo dan aman[^.]*ikut tersimpan 7 hari/);
  });

  it('Kebijakan Privasi dan Syarat: pengingat WhatsApp dijelaskan (opt-in, isi, OpenWA 7 hari, cara mematikan)', () => {
    const { container } = render(<Privasi />);
    const text = container.textContent;
    expect(text).toContain(
      'Pengingat tagihan lewat WhatsApp, hanya bila kamu menyalakannya sendiri',
    );
    expect(text).toContain('nama tagihan tetap terlihat walau nominal disembunyikan');
    expect(text).toContain('perangkat lunak tidak resmi yang menyimpan teks pesan 7 hari');
    expect(text).toContain('membalas stop');
    expect(text).toContain('Ajakan mencatat, juga hanya bila kamu menyalakannya sendiri');
    const terms = render(<Syarat />).container.textContent;
    expect(terms).toContain(
      'Pengingat tagihan dan ajakan mencatat lewat WhatsApp hanya dikirim bila kamu menyalakannya',
    );
  });

  it('Syarat Layanan: pengelola, beta gratis tanpa refund, tanpa jaminan, musyawarah lalu hukum Indonesia', () => {
    const { container } = render(<Syarat />);
    expect(screen.getByRole('heading', { level: 1, name: 'Syarat Layanan' })).toBeTruthy();
    const text = container.textContent;
    expect(text).toContain('pengelola Sakuvo');
    expect(text).toContain('Selama beta, Sakuvo gratis dan tidak ada pengembalian dana');
    expect(text).toContain('tidak menjamin layanan selalu aktif');
    expect(text).toContain('bukan nasihat keuangan, pajak, atau hukum');
    expect(text).toContain('musyawarah');
    expect(text).toContain('hukum Republik Indonesia');
    expect(text).toContain('hello@sakuvo.id');
    expect(text).toContain('3x24 jam');
  });

  it('Privasi menyebut daftar tunggu beta: pilihan Sendiri/Berdua dan retensi 6 bulan', () => {
    const { container } = render(<Privasi />);
    const text = container.textContent;
    expect(text).toContain('pilihan Sendiri atau Berdua');
    expect(text).toContain('paling lambat 6 bulan sesudah konfirmasi terakhir');
    expect(text).toContain('sudah dipakai membuat akun');
  });

  it('Privasi menyebut retensi email undangan: 30 hari sesudah kedaluwarsa atau dicabut, dan saat akun dihapus', () => {
    const { container } = render(<Privasi />);
    const text = container.textContent;
    expect(text).toContain('kehilangan alamat emailnya 30 hari sesudahnya');
    expect(text).toContain('ikut diganti saat akunmu dihapus');
  });
});
