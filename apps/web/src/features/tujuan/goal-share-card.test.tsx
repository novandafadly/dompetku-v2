import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { goal, PARTNER, person, share } from './__fixtures__/goal';
import { GoalCardView, type GoalCardSlots, type GoalShareState } from './goal-card-view';
import type { GoalShareVM, GoalVM } from './types';

afterEach(cleanup);

const SLOTS: GoalCardSlots = {
  complete: () => null,
  edit: (g) => <button type="button">{`Ubah tujuan ${g.name}`}</button>,
  archive: (g) => <button type="button">{`Arsipkan tujuan ${g.name}`}</button>,
  share: (g) => <button type="button">{`Atur porsi tujuan ${g.name}`}</button>,
};

function card(g: GoalVM, state: GoalShareState | null) {
  render(
    <GoalCardView goal={g} ruang="bersama" slots={SLOTS} walletHref={null} shareState={state} />,
  );
  return screen.getByRole('region', { name: g.name });
}
const withShare = (s: GoalShareVM = share()): GoalShareState => ({ share: s, stopped: false });
const people = (s: GoalShareVM) => s.people;

describe('Kartu Tujuan Bersama dengan porsi (0164, PR 2)', () => {
  it('porsi biasa: Kamu, setoran dari porsi, bulan ini, uang bersama, keterangan versi; Perlu/bulan diganti', () => {
    const el = card(goal(), withShare());
    expect(el).toHaveTextContent('Kamu · porsi 40%');
    expect(el).toHaveTextContent(/Rp\s600\.000 dari Rp\s8\.000\.000/);
    expect(el).toHaveTextContent(
      /Januari \(23 Des sampai 24 Jan\): sudah Rp\s600\.000, sisa Rp\s400\.000/,
    );
    expect(el).toHaveTextContent('Sisa ini belum dikurangi dari Aman dipakai.');
    expect(el).toHaveTextContent('Nadia · porsi 60%');
    expect(el).toHaveTextContent(/Rp\s4\.000\.000 dari Rp\s12\.000\.000/);
    expect(el).toHaveTextContent('Uang bersama');
    expect(el).toHaveTextContent('Porsi diatur Nadia, 10 Jan 2027.');
    expect(el).not.toHaveTextContent(/Perlu Rp/);
    expect(el).not.toHaveTextContent('Dihitung per periode gajian');
    expect(screen.getByRole('button', { name: 'Atur porsi tujuan Dana darurat' })).toBeTruthy();
  });

  it('pasangan: porsi dan setoran saja, tanpa angka bulanan', () => {
    const el = card(goal(), withShare());
    const text = el.textContent;
    // Hanya satu kalimat bulanan (milik pemanggil).
    expect(text.match(/sampai 24 Jan/g)).toHaveLength(1);
    expect(text.indexOf('Nadia · porsi 60%')).toBeGreaterThan(text.indexOf('Januari ('));
  });

  it('bulan ini sudah terpenuhi: tanpa sisa dan tanpa catatan Aman dipakai', () => {
    const s = share();
    const [you, other] = people(s);
    const el = card(
      goal(),
      withShare({
        ...s,
        people: [person({ ...you, periodNet: 1_000_000, periodRemaining: 0 }), other],
      }),
    );
    expect(el).toHaveTextContent('Januari (23 Des sampai 24 Jan): sudah terpenuhi');
    expect(el).not.toHaveTextContent('Aman dipakai');
  });

  it('versi kedua: siapa yang mengubah, tanggal, dan persen sebelumnya', () => {
    const el = card(
      goal(),
      withShare(
        share({
          versionNo: 2,
          previous: [
            { name: 'Raka', percent: 60 },
            { name: 'Nadia', percent: 40 },
          ],
        }),
      ),
    );
    expect(el).toHaveTextContent(
      'Porsi diubah Nadia, 10 Jan 2027. Sebelumnya Raka 60%, Nadia 40%.',
    );
  });

  it('di atas porsi dan diambil: kalimat khusus, tanpa kata penagih atau merah', () => {
    const s = share();
    const [you, other] = people(s);
    const el = card(
      goal(),
      withShare({
        ...s,
        people: [
          person({
            ...you,
            netDeposit: 8_500_000,
            totalIn: 8_700_000,
            totalOut: 200_000,
            overAmount: 500_000,
            remainingShare: 0,
            needThisMonth: 0,
            periodRemaining: 0,
          }),
          other,
        ],
      }),
    );
    expect(el).toHaveTextContent(/Rp\s500\.000 di atas porsi/);
    expect(el).toHaveTextContent(/Setor Rp\s8\.700\.000, diambil Rp\s200\.000/);
    expect(el.textContent).not.toMatch(/belum setor|telat|kurang setor|menunggak|peringkat/i);
    expect(el.innerHTML).not.toMatch(/text-danger|bg-danger/);
  });

  it('porsi 0% = Tanpa porsi (tanpa "dari Rp 0")', () => {
    const s = share();
    const [you, other] = people(s);
    const el = card(
      goal(),
      withShare({
        ...s,
        people: [
          person({ ...you, percent: 0, shareAmount: 0, remainingShare: 0, netDeposit: 0 }),
          person({ ...other, percent: 100, shareAmount: 20_000_000 }),
        ],
      }),
    );
    expect(el).toHaveTextContent('Kamu · Tanpa porsi');
    expect(el).not.toHaveTextContent(/dari Rp\s0(?!\.)/);
  });

  it('tujuan tercapai atau tanpa tanggal target: tanpa kalimat bulan ini', () => {
    const reached = goal({ reached: true, pct: 100, saved: 10_000_000, remaining: 0 });
    const a = card(reached, withShare());
    expect(a).not.toHaveTextContent(/Januari \(/);
    cleanup();
    const s = share();
    const [you, other] = people(s);
    const b = card(
      goal({ targetOn: null, periodsLeft: null, perPeriod: null }),
      withShare({
        ...s,
        people: [
          person({ ...you, needThisMonth: null, periodNet: 600_000, periodRemaining: null }),
          other,
        ],
      }),
    );
    expect(b).not.toHaveTextContent(/Januari \(/);
    expect(b).toHaveTextContent('Kamu · porsi 40%');
  });

  it('porsi dihentikan: kalimat khusus, Perlu/bulan kembali, tombol Atur porsi tetap', () => {
    const el = card(goal(), { share: null, stopped: true });
    expect(el).toHaveTextContent('Porsi dihentikan');
    expect(el).toHaveTextContent(/Perlu Rp\s1\.375\.000\/bulan/);
    expect(screen.getByRole('button', { name: 'Atur porsi tujuan Dana darurat' })).toBeTruthy();
  });

  it('tanpa porsi (Bersama dua anggota): kartu tetap, hanya ditambah tombol Atur porsi', () => {
    const el = card(goal(), { share: null, stopped: false });
    expect(el).toHaveTextContent(/Perlu Rp\s1\.375\.000\/bulan/);
    expect(el).not.toHaveTextContent('Porsi dihentikan');
    expect(screen.getByRole('button', { name: 'Atur porsi tujuan Dana darurat' })).toBeTruthy();
  });

  it('Pribadi/solo (shareState null): tanpa tombol dan tanpa blok porsi', () => {
    const el = card(goal(), null);
    expect(screen.queryByRole('button', { name: /Atur porsi/ })).toBeNull();
    expect(el).toHaveTextContent(/Perlu Rp\s1\.375\.000\/bulan/);
  });

  it('nominal sangat besar tidak dipotong: tanpa truncate/line-clamp pada blok porsi, boleh membungkus', () => {
    const s = share();
    const [you, other] = people(s);
    card(
      goal(),
      withShare({
        ...s,
        sharedMoney: 12_345_678_900,
        people: [
          person({
            ...you,
            netDeposit: 12_345_678_900,
            shareAmount: 12_345_678_900,
            totalIn: 12_345_678_900,
          }),
          other,
        ],
      }),
    );
    const block = screen.getByTestId('goal-share');
    expect(block.textContent).toMatch(/Rp\s12\.345\.678\.900/);
    expect(block.innerHTML).not.toMatch(/truncate|line-clamp|text-ellipsis|overflow-hidden/);
    expect(block.innerHTML).toMatch(/break-words/);
  });

  it('nama pasangan memakai data (PARTNER), pemanggil lebih dulu', () => {
    const el = card(goal(), withShare());
    const t = el.textContent;
    expect(t.indexOf('Kamu')).toBeLessThan(t.indexOf('Nadia'));
    expect(PARTNER).toBeTruthy();
  });

  it('setoran bersih minus: hanya "Setor Rp 0, diambil Rp ...", tanpa nominal minus', () => {
    const s = share();
    const [you, other] = people(s);
    const el = card(
      goal(),
      withShare({
        ...s,
        people: [
          person({
            ...you,
            netDeposit: -200_000,
            totalIn: 0,
            totalOut: 200_000,
            remainingShare: 8_000_000,
          }),
          other,
        ],
      }),
    );
    expect(el).toHaveTextContent(/Setor Rp\s0, diambil Rp\s200\.000/);
    expect(el.textContent).not.toMatch(/[−-]\s?Rp/);
    expect(el).not.toHaveTextContent(/Rp\s200\.000 dari Rp\s8\.000\.000/);
  });

  it('porsi 0% dengan setoran: Tanpa porsi, setoran tetap ditulis, tanpa "di atas porsi" dan tanpa kalimat bulan', () => {
    const s = share();
    const [you, other] = people(s);
    const el = card(
      goal(),
      withShare({
        ...s,
        people: [
          person({
            ...you,
            percent: 0,
            shareAmount: 0,
            netDeposit: 500_000,
            totalIn: 500_000,
            overAmount: 500_000,
            remainingShare: 0,
            needThisMonth: 0,
            periodRemaining: 0,
          }),
          other,
        ],
      }),
    );
    expect(el).toHaveTextContent('Kamu · Tanpa porsi');
    expect(el).toHaveTextContent(/Setor Rp\s500\.000/);
    expect(el).not.toHaveTextContent('di atas porsi');
    expect(el).not.toHaveTextContent('sudah terpenuhi');
    expect(el).not.toHaveTextContent(/Januari \(/);
  });

  it('tanggal target tetap tampil di kartu berporsi; tanpa tanggal cukup "Sisa Rp X"', () => {
    const el = card(goal(), withShare());
    expect(el).toHaveTextContent(/Sisa Rp\s5\.500\.000 sampai 25 Mar 2027/);
    cleanup();
    const b = card(goal({ targetOn: null, periodsLeft: null, perPeriod: null }), withShare());
    expect(b).toHaveTextContent(/Sisa Rp\s5\.500\.000/);
    expect(b.textContent).not.toMatch(/Sisa Rp\s5\.500\.000 sampai/);
  });

  it('asal uang bersama: "Saldo awal, Kas Rumah, dan lainnya"; tanpa uang bersama tidak tampil', () => {
    const a = card(
      goal(),
      withShare(share({ sharedSources: { names: ['Saldo awal', 'Kas Rumah'], other: true } })),
    );
    expect(a).toHaveTextContent('Saldo awal, Kas Rumah, dan lainnya');
    cleanup();
    const b = card(
      goal(),
      withShare(share({ sharedSources: { names: ['Saldo awal', 'Kas Rumah'], other: false } })),
    );
    expect(b).toHaveTextContent('Saldo awal dan Kas Rumah');
    cleanup();
    const c = card(
      goal(),
      withShare(share({ sharedMoney: 0, sharedSources: { names: ['Saldo awal'], other: false } })),
    );
    expect(c).not.toHaveTextContent('Saldo awal');
  });

  it('porsi berakhir tanpa Bersama dua anggota: "Porsi dihentikan" tanpa tombol Atur porsi', () => {
    const el = card(goal(), { share: null, stopped: true, canEdit: false });
    expect(el).toHaveTextContent('Porsi dihentikan');
    expect(screen.queryByRole('button', { name: /Atur porsi/ })).toBeNull();
  });
});
