import { describe, expect, it } from 'vitest';
import {
  CSV_IMPORT_MAX_BYTES,
  CSV_IMPORT_MAX_ROWS,
  SAMPLE_CSV_CONTENT,
  computeCsvHash,
  detectTransferHint,
  parseSyntheticCsv,
  splitRowsByWallet,
} from './parser';
import type { ParsedValidRow } from './types';

describe('parseSyntheticCsv (Issue #136)', () => {
  it('membaca contoh CSV fiktif dengan benar tanpa baris gagal', () => {
    const res = parseSyntheticCsv(SAMPLE_CSV_CONTENT, { maxDate: '2026-12-31' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.invalidCount).toBe(0);
    expect(res.validCount).toBeGreaterThanOrEqual(5);
    expect(res.rows.some((r) => r.status === 'valid' && r.kind === 'expense')).toBe(true);
    expect(res.rows.some((r) => r.status === 'valid' && r.kind === 'income')).toBe(true);
  });

  it('menangani UTF-8 BOM, CRLF, tanda kutip RFC 4180, koma di dalam kutip, dan pemisah titik koma', () => {
    const csv =
      '\uFEFFTanggal;Keterangan;Debit;Kredit\r\n' +
      '2026-05-01;"Kopi Susu; Roti, Coklat ""Spesial""";25.000;0\r\n' +
      '02/05/2026;Gaji Bulanan;;Rp 5.500.000,00\r\n' +
      '03-05-2026;Parkir Motor;5,000;\r\n';
    const res = parseSyntheticCsv(csv, { maxDate: '2026-05-31' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.delimiter).toBe(';');
    expect(res.validCount).toBe(3);
    expect(res.invalidCount).toBe(0);
    expect(res.rows[0]).toMatchObject({
      rowNumber: 2,
      status: 'valid',
      occurredOn: '2026-05-01',
      description: 'Kopi Susu; Roti, Coklat "Spesial"',
      kind: 'expense',
      amount: 25_000,
    });
    expect(res.rows[1]).toMatchObject({
      rowNumber: 3,
      status: 'valid',
      occurredOn: '2026-05-02',
      description: 'Gaji Bulanan',
      kind: 'income',
      amount: 5_500_000,
    });
    expect(res.rows[2]).toMatchObject({
      rowNumber: 4,
      status: 'valid',
      occurredOn: '2026-05-03',
      description: 'Parkir Motor',
      kind: 'expense',
      amount: 5_000,
    });
  });

  it('melaporkan alasan per baris gagal: kolom kosong, tanggal tidak valid, nominal desimal/negatif, debit & kredit terisi bersamaan', () => {
    const csv = [
      'tanggal,keterangan,debit,kredit',
      '2026-05-01,,25000,',
      '2026-02-30,Tanggal palsu,15000,',
      '2026-05-02,Kopi,25000,10000',
      '2026-05-03,Tanpa nominal,,0',
      '2026-05-04,Ada sen,25.000,50,',
      '2026-05-05,Nominal negatif,-10000,',
      '2026-06-15,Masa depan,20000,',
      '2026-05-06,Sah normal,45.000,',
    ].join('\n');
    const res = parseSyntheticCsv(csv, { maxDate: '2026-05-31' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.validCount).toBe(1);
    expect(res.invalidCount).toBe(7);

    const byRow = new Map(res.rows.map((r) => [r.rowNumber, r]));
    const errOf = (n: number) => {
      const r = byRow.get(n);
      return r?.status === 'invalid' ? r.errors.join(' ') : '';
    };
    expect(errOf(2)).toMatch(/Keterangan kosong/i);
    expect(errOf(3)).toMatch(/Tanggal tidak valid/i);
    expect(errOf(4)).toMatch(/Debit dan kredit terisi bersamaan/i);
    expect(errOf(5)).toMatch(/Debit dan kredit kosong/i);
    expect(errOf(6)).toMatch(/Jumlah kolom/i);
    expect(errOf(7)).toMatch(/Nominal.*positif|tidak valid/i);
    expect(errOf(8)).toMatch(/masa depan/i);
    expect(byRow.get(9)).toMatchObject({ status: 'valid', amount: 45_000, kind: 'expense' });
  });

  it('menolak nominal dengan sen non-nol dalam kutip', () => {
    const csv = 'tanggal,keterangan,debit,kredit\n2026-05-04,Belanja,"25.000,50",\n';
    const res = parseSyntheticCsv(csv, { maxDate: '2026-05-31' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.invalidCount).toBe(1);
    const first = res.rows[0];
    expect(first?.status).toBe('invalid');
    if (first?.status === 'invalid') {
      expect(first.errors.join(' ')).toMatch(/rupiah bulat/i);
    }
  });

  it('menolak berkas melampaui batas ukuran, batas jumlah baris, header salah, atau kutip tidak tertutup', () => {
    const huge = 'tanggal,keterangan,debit,kredit\n' + 'a'.repeat(CSV_IMPORT_MAX_BYTES + 10);
    expect(parseSyntheticCsv(huge)).toMatchObject({ ok: false, code: 'file_too_large' });

    const lines = ['tanggal,keterangan,debit,kredit'];
    for (let i = 0; i < CSV_IMPORT_MAX_ROWS + 1; i++) {
      lines.push(`2026-05-01,Item ${String(i)},1000,`);
    }
    expect(parseSyntheticCsv(lines.join('\n'), { maxDate: '2026-05-31' })).toMatchObject({
      ok: false,
      code: 'too_many_rows',
    });

    const badHeader = parseSyntheticCsv('tgl_tx,memo_bank,keluar_rp,masuk_rp\n2026-05-01,A,1000,');
    expect(badHeader).toMatchObject({
      ok: false,
      code: 'invalid_header',
      headers: ['tgl_tx', 'memo_bank', 'keluar_rp', 'masuk_rp'],
      delimiter: ',',
    });

    expect(
      parseSyntheticCsv('tanggal,keterangan,debit,kredit\n2026-05-01,"Kutip putus,1000,'),
    ).toMatchObject({
      ok: false,
      code: 'malformed_quotes',
    });
  });

  it('mendukung pemetaan kolom manual dan satu kolom nominal bertanda (+/-)', () => {
    const csv = [
      'col_a,col_b,col_c,col_ref',
      '2026-05-01,Belanja Bulanan,-125.000,REF-01',
      '2026-05-02,Bonus Proyek,+500.000,REF-02',
    ].join('\n');
    const res = parseSyntheticCsv(csv, {
      maxDate: '2026-05-31',
      mapping: {
        dateCol: 0,
        descriptionCol: 1,
        debitCol: null,
        creditCol: null,
        amountCol: 2,
        referenceCol: 3,
      },
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.validCount).toBe(2);
    expect(res.rows[0]).toMatchObject({
      status: 'valid',
      kind: 'expense',
      amount: 125_000,
      reference: 'REF-01',
    });
    expect(res.rows[1]).toMatchObject({
      status: 'valid',
      kind: 'income',
      amount: 500_000,
      reference: 'REF-02',
    });
  });

  it('mendeteksi tanggal ambigu (03/04/2026) dan menghormati pilihan DMY vs MDY', () => {
    const csv = 'tanggal,keterangan,debit,kredit\n03/04/2026,Makan Siang,35000,\n';
    const dmy = parseSyntheticCsv(csv, { maxDate: '2026-12-31', dateOrder: 'dmy' });
    expect(dmy.ok).toBe(true);
    if (!dmy.ok) return;
    expect(dmy.hasAmbiguousDates).toBe(true);
    expect(dmy.rows[0]).toMatchObject({
      status: 'valid',
      occurredOn: '2026-04-03',
      dateAmbiguous: true,
    });

    const mdy = parseSyntheticCsv(csv, { maxDate: '2026-12-31', dateOrder: 'mdy' });
    expect(mdy.ok).toBe(true);
    if (!mdy.ok) return;
    expect(mdy.rows[0]).toMatchObject({
      status: 'valid',
      occurredOn: '2026-03-04',
      dateAmbiguous: true,
    });
  });

  it('mengenali Ekspor Sakuvo 11 kolom, menandai transfer, dan menahan kaki lawan/utang/saham/saldo awal', () => {
    const csv = [
      '\uFEFFTanggal,Jenis,Peran,Kelas laporan,Dompet,Kategori,Subkategori,Nominal,Catatan,Pencatat,Trip',
      '2026-05-01,expense,main,expense,BCA,Makan,Kopi,-25000,Kopi pagi,Novanda,',
      '2026-05-02,income,main,income,BCA,Gaji,,100000,Bonus,Novanda,',
      '2026-05-03,transfer,main,x_transfer,BCA,,,-500000,Pindah tabungan,Novanda,',
      '2026-05-03,transfer,counter,x_transfer,Tabungan,,,500000,Pindah tabungan,Novanda,',
      '2026-05-03,transfer,fee,expense_fee,BCA,,,-2500,Pindah tabungan,Novanda,',
      '2026-05-04,debt_principal,main,x_pokok_utang,BCA,,,200000,Pinjaman,Novanda,',
      '2026-05-05,opening_balance,main,x_koreksi,BCA,,,1000000,Saldo awal,Novanda,',
      '2026-05-06,transfer,main,x_transfer,BCA,,,-950000,Beli BBCA 100 lembar @ 9.500,Novanda,',
    ].join('\r\n');
    const res = parseSyntheticCsv(csv, { maxDate: '2026-05-31' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.sourceFormat).toBe('sakuvo_export');
    expect(res.validCount).toBe(3);
    expect(res.heldCount).toBe(5);
    expect(res.invalidCount).toBe(0);
    expect(res.rows[0]).toMatchObject({
      status: 'valid',
      kind: 'expense',
      amount: 25_000,
      sourceCategoryName: 'Kopi',
      sourceIsTransfer: false,
    });
    expect(res.rows[1]).toMatchObject({
      status: 'valid',
      kind: 'income',
      amount: 100_000,
      sourceCategoryName: 'Gaji',
    });
    expect(res.rows[2]).toMatchObject({
      status: 'valid',
      kind: 'expense',
      amount: 500_000,
      sourceIsTransfer: true,
    });
    expect(res.rows.slice(3).every((r) => r.status === 'held')).toBe(true);
  });

  it('Ekspor Sakuvo multi-dompet: baris dompet lain ditahan, bukan masuk ke dompet tujuan', () => {
    const csv = [
      '\uFEFFTanggal,Jenis,Peran,Kelas laporan,Dompet,Kategori,Subkategori,Nominal,Catatan,Pencatat,Trip',
      '2026-05-01,expense,main,expense,BCA,Makan,,-25000,Kopi,Novanda,',
      '2026-05-02,expense,main,expense,Tabungan,Makan,,-10000,Jajan,Novanda,',
      '2026-05-03,income,main,income,bca,Gaji,,100000,Bonus,Novanda,',
    ].join('\r\n');
    const res = parseSyntheticCsv(csv, { maxDate: '2026-05-31' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const valid = res.rows.filter((r): r is ParsedValidRow => r.status === 'valid');
    expect(valid.map((r) => r.sourceWalletName)).toEqual(['BCA', 'Tabungan', 'bca']);
    const split = splitRowsByWallet(valid, 'BCA');
    expect(split.valid.map((r) => r.rowNumber)).toEqual([valid[0]?.rowNumber, valid[2]?.rowNumber]);
    expect(split.held).toHaveLength(1);
    expect(split.held[0]?.reason).toContain('Tabungan');
    // Berkas satu dompet saja tetap masuk utuh ke dompet apa pun yang dipilih.
    const one = splitRowsByWallet(valid.slice(0, 1), 'Dompet Lain');
    expect(one.valid).toHaveLength(1);
    expect(one.held).toHaveLength(0);
    // Dompet tujuan yang tidak ada di berkas: semuanya ditahan.
    expect(splitRowsByWallet(valid, 'Dompet Lain').valid).toHaveLength(0);
  });

  it('tidak menolak otomatis dua pembelian sah dengan nominal dan tanggal sama di satu berkas', () => {
    const csv = [
      'tanggal,keterangan,debit,kredit',
      '2026-05-10,Kopi Susu,25000,',
      '2026-05-10,Kopi Susu,25000,',
    ].join('\n');
    const res = parseSyntheticCsv(csv, { maxDate: '2026-05-31' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.validCount).toBe(2);
    expect(res.invalidCount).toBe(0);
    expect(res.rows.every((r) => r.status === 'valid')).toBe(true);
  });

  it('mendeteksi kandidat transfer antar-dompet dari kata kunci atau nama dompet lain', () => {
    const others = [
      { id: 'w-tab', name: 'Tabungan Mandiri' },
      { id: 'w-gopay', name: 'GoPay' },
    ];
    expect(detectTransferHint('Transfer ke Tabungan Mandiri', others)).toMatchObject({
      matchedWalletId: 'w-tab',
      matchedWalletName: 'Tabungan Mandiri',
    });
    expect(detectTransferHint('Top up GoPay', others)).toMatchObject({
      matchedWalletId: 'w-gopay',
      matchedWalletName: 'GoPay',
    });
    expect(detectTransferHint('TRF antar rekening', others)).not.toBeNull();
    expect(detectTransferHint('Makan siang warteg', others)).toBeNull();
  });

  it('menghitung sidik SHA-256 yang stabil terhadap BOM dan CRLF/LF', async () => {
    const a = await computeCsvHash(
      '\uFEFFtanggal,keterangan,debit,kredit\r\n2026-05-01,Kopi,25000,\r\n',
    );
    const b = await computeCsvHash('tanggal,keterangan,debit,kredit\n2026-05-01,Kopi,25000,');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(b);
  });

  it('menolak tanggal kalender yang tidak ada (31 Feb, 30 Feb, 29 Feb tahun biasa, bulan 13, hari 0)', () => {
    for (const d of [
      '2026-02-31',
      '2026-02-30',
      '2026-02-29',
      '2026-13-01',
      '2026-04-00',
      '2026-04-31',
    ]) {
      const res = parseSyntheticCsv(`Tanggal,Keterangan,Debit,Kredit\n${d},Kopi,10000,0\n`, {
        maxDate: '2026-12-31',
      });
      expect(res.ok, d).toBe(true);
      if (!res.ok) continue;
      expect(res.validCount, d).toBe(0);
      expect(res.rows[0]).toMatchObject({ status: 'invalid' });
    }
    // Format harian-bulan-tahun juga diperiksa; 29 Feb tahun kabisat sah.
    const dmy = parseSyntheticCsv(
      'Tanggal,Keterangan,Debit,Kredit\n31/02/2026,Kopi,10000,0\n29/02/2028,Roti,5000,0\n',
      { maxDate: '2028-12-31' },
    );
    expect(dmy.ok).toBe(true);
    if (!dmy.ok) return;
    expect(dmy.rows[0]).toMatchObject({ status: 'invalid' });
    expect(dmy.rows[1]).toMatchObject({ status: 'valid', occurredOn: '2028-02-29' });
  });
});
