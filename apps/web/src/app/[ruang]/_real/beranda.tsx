import { dayLabel, daysInclusive, fullDateLabel, type IsoDate } from '@dompetku/domain';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { SapaHeader, SapaInline } from '@/components/meong/sapa';
import { buttonClass } from '@/components/ui/button';
import { PlusIcon } from '@/components/ui/icons/plus';
import {
  BERSAMA_SOLO_INTRO,
  BersamaAktivitasKosong,
  BersamaInviteCard,
  BersamaKosongCard,
} from '@/features/beranda/bersama-views';
import {
  OnboardingChecklistView,
  type ChecklistStep,
} from '@/features/beranda/onboarding-checklist-view';
import { ActivityCardError, ActivityCardView } from '@/features/bersama/activity-card-view';
import {
  ContributionCardError,
  ContributionCardView,
} from '@/features/bersama/contribution-card-view';
import { ReviewPromptCard, ReviewPromptLine } from '@/features/review-berdua/prompt-card';
import { RecentEntriesView, type RecentRow } from '@/features/beranda/recent-entries-view';
import { AmanCardView } from '@/features/beranda/aman-card-view';
import { AMAN_HINT } from '@/features/beranda/aman-hints';
import { SafeToSpendEmptyView } from '@/features/beranda/safe-to-spend-view';
import {
  entryMetaKindVM,
  entryTitleVM,
  feeNoteVM,
  signedAmountVM,
} from '@/features/ledger/present';
import type { Ruang } from '@/features/ledger/types';
import { buildAuthHref, buildEntryHref, buildHref } from '@/features/shell/hrefs';
import { buildAddWalletHref, buildAktivitasHref } from '@/features/shell/hrefs-real';
import { PageHeader } from '@/features/shell/page-header';
import type { BerandaData } from '@/server/ledger/beranda';
import { markNoSpendDayAction, simulasiBeliAction } from '../_actions/beranda';
import { BillsDueCard } from './bills-due-view';
import { BudgetsNearCard } from './budgets-near-view';
import { DebtsCard } from './debts-card-view';
import { PengingatTagihanCard } from './pengingat-tagihan-view';
import { SplitCard, SplitCardError } from './split-card-view';
import { berandaSteps, bersamaView, type BerandaStepState } from './beranda-steps';
import {
  BisaBeliIsland,
  CatatIncomeIsland,
  CatatStepIsland,
  NoSpendIsland,
} from './beranda-islands';

/**
 * Beranda mode nyata (Server Component): kartu utama (`SafeToSpendVM`), S6-B1, checklist,
 * Terakhir; Bersama dua anggota juga Kontribusi dan Aktivitas (S8). S9: kartu Aman lengkap
 * (`AmanCardView`: periode gajian, status, tagihan + wajib), Tagihan 7 hari, Anggaran hampir habis
 * (Server Component murni, tanpa JS baru). Dirangkai di
 * server dari data ruang ini saja; klien hanya menerima props tampilan, pulau klien = tombol
 * S6-B1 dan langkah Catat. Tanpa store demo.
 */
export function BerandaReal({
  ruang,
  today,
  query,
  data,
  userName = null,
}: {
  ruang: Ruang;
  today: IsoDate;
  /** Query yang dibawa tautan (mode nyata: hanya `theme`), '' atau '?a=b'. */
  query: string;
  data: BerandaData;
  /** Nama tampilan akun untuk sapaan (laptop di PageHeader; HP lewat layout); kosong = tanpa sapaan. */
  userName?: string | null | undefined;
}) {
  // Tambah dompet = Dompet ruang ini dengan sheet Tambah dompet terbuka (`?tambah=1`).
  const dompetHref = buildAddWalletHref(ruang, query);

  const toStep = (s: BerandaStepState): ChecklistStep => {
    switch (s.key) {
      case 'aman':
        return { key: s.key, done: s.done, label: 'Akun aman' };
      case 'dompet':
        return {
          key: s.key,
          done: s.done,
          label: ruang === 'bersama' ? 'Buat dompet bersama' : 'Tambah dompet sehari-hari',
          action: { kind: 'link', href: dompetHref },
        };
      case 'catat':
        return {
          key: s.key,
          done: s.done,
          label: 'Catat satu pengeluaran',
          action: { kind: 'element', element: <CatatStepIsland label="Catat satu pengeluaran" /> },
        };
      case 'undang':
        return {
          key: s.key,
          done: s.done,
          label: 'Undang pasangan',
          action: { kind: 'link', href: buildAuthHref('undang', query) },
        };
    }
  };
  const view = bersamaView(ruang, data.bersama);
  const steps = berandaSteps({
    ruang,
    hasOperasional: data.hasOperasional,
    hasExpense: data.hasExpense,
    invite: data.invite,
  });
  // Checklist hilang sesudah semua langkah selesai.
  const checklist = steps.every((s) => s.done) ? null : (
    <OnboardingChecklistView
      ruang={ruang}
      steps={steps.map(toStep)}
      {...(view.solo ? { intro: BERSAMA_SOLO_INTRO } : {})}
      {...(data.bersama?.partner ? { partnerName: data.bersama.partner.name } : {})}
    />
  );
  // Ajakan hanya untuk pemilik: bukan pemilik tidak menerima data undangan sama sekali.
  const invite =
    view.invite === 'none' ? null : (
      <BersamaInviteCard
        href={buildAuthHref('undang', query)}
        pending={view.invite === 'menunggu' ? (data.bersama?.pendingInvite ?? null) : null}
      />
    );
  // Bersama dua anggota (S8): kartu Aktivitas dari feed dan Kontribusi bulan ini. Solo tetap S7-B1.
  const b = ruang === 'bersama' && !view.solo ? data.bersama : null;
  const retryHref = buildHref(ruang, 'beranda', query);
  let aktivitas: ReactNode = null;
  if (view.solo) aktivitas = <BersamaAktivitasKosong />;
  else if (b?.activity === 'error') aktivitas = <ActivityCardError retryHref={retryHref} />;
  else if (b?.activity != null) {
    aktivitas = (
      <ActivityCardView
        items={b.activity}
        listHref={b.activity.length === 0 ? null : buildAktivitasHref(query)}
        emptyNames={b.partner?.name ?? null}
        today={today}
        query={query}
      />
    );
  }
  // S12-PT1: Saldo patungan (Bersama dua anggota); kartu tidak dirender bila belum pernah ada patungan.
  let patungan: ReactNode = null;
  if (b?.split === 'error') patungan = <SplitCardError retryHref={retryHref} />;
  else if (b?.split != null) patungan = <SplitCard vm={b.split} query={query} />;
  let kontribusi: ReactNode = null;
  if (b?.contributions === 'error') kontribusi = <ContributionCardError retryHref={retryHref} />;
  else if (b?.contributions != null)
    kontribusi = <ContributionCardView vm={b.contributions} agreement={b.agreement} />;
  // 0170: ajakan Review berdua. Bersama = kartu; Pribadi = satu baris tanpa angka.
  const ajakan = b?.review?.ready ? (
    <ReviewPromptCard
      query={query}
      labelMonth={b.review.labelMonth}
      from={b.review.from}
      to={b.review.to}
    />
  ) : ruang === 'pribadi' && data.reviewReady ? (
    <ReviewPromptLine query={query} labelMonth={data.reviewReady} />
  ) : null;

  const rows: RecentRow[] = data.recent.map((e) => {
    const { value, kind } = signedAmountVM(e);
    const note = feeNoteVM(e);
    return {
      id: e.id,
      href: buildEntryHref(ruang, e.id, query),
      iconName: e.categoryName,
      entryKind: e.kind,
      label: entryTitleVM(e),
      meta: `${entryMetaKindVM(e)} · ${e.accountName} · ${dayLabel(e.occurredOn, today)}`,
      ...(note === undefined ? {} : { note }),
      value,
      kind,
    };
  });
  const recent = <RecentEntriesView rows={rows} listHref={buildHref(ruang, 'transaksi', query)} />;

  // S12-UT1: hanya Pribadi dengan utang berjalan (loader: `null` selain itu).
  const utang = data.debts ? <DebtsCard ruang={ruang} query={query} data={data.debts} /> : null;

  const header = (
    <>
      {/* Penanda: header HP menyembunyikan judul ruang selama Beranda terbuka (CSS :has); sapaan
          HP dipasang tetap di atas header lewat CSS, tanpa melewati JS cangkang. */}
      <i hidden data-beranda />
      {userName === null ? null : <SapaHeader name={userName} />}
      <PageHeader
        title="Beranda"
        action={
          <span className="flex items-center gap-2 text-label font-semibold text-text-muted">
            {userName === null ? null : (
              <>
                <SapaInline name={userName} />
                <span aria-hidden="true">·</span>
              </>
            )}
            {fullDateLabel(today)}
          </span>
        }
      />
    </>
  );

  // S7-B2: Bersama tanpa dompet operasional dan tanpa entri. Kosong, ajakan, checklist, Aktivitas.
  if (view.empty) {
    return (
      <>
        {header}
        <div className="flex flex-col gap-3 laptop:max-w-180 laptop:gap-4">
          <BersamaKosongCard addWalletHref={dompetHref} />
          {invite}
          {checklist}
          {aktivitas}
        </div>
      </>
    );
  }

  if (!data.hasOperasional) {
    return (
      <>
        {header}
        <div className="flex flex-col gap-3 laptop:max-w-180 laptop:gap-4">
          <SafeToSpendEmptyView
            ruang={ruang}
            today={today}
            action={
              <Link href={dompetHref} className={buttonClass('primary', 'md', 'self-start')}>
                <PlusIcon size={18} weight="bold" />
                Tambah dompet
              </Link>
            }
          />
          {invite}
          {ajakan}
          {checklist}
          {patungan}
          {utang}
          {recent}
          {aktivitas}
        </div>
      </>
    );
  }

  // HP: Aman → S6-B1 → Tagihan 7 hari → Anggaran hampir habis → (Pribadi) Utang → checklist → (Bersama) Kontribusi →
  // Aktivitas → Terakhir, satu kolom. Checklist sesudah dua kartu S9 (critique S9-C2): kartu yang
  // bisa ditindak tidak terdorong ke bawah oleh checklist yang hampir selesai. Laptop (S9-C10):
  // kolom kiri = Aman + S6-B1 + checklist + Kontribusi; kolom kanan = Tagihan 7 hari + Anggaran
  // hampir habis + Aktivitas + Terakhir (urutan DOM tetap, lewat penempatan kolom grid).
  const leftBottom = checklist !== null || kontribusi !== null || patungan !== null;
  const pengingat =
    (data.reminders && data.reminders.length > 0) || (data.remindersHidden ?? 0) > 0 ? (
      <div className="mb-3 tablet:mb-4 laptop:max-w-250">
        <PengingatTagihanCard
          ruang={ruang}
          query={query}
          items={data.reminders ?? []}
          hidden={data.remindersHidden ?? 0}
        />
      </div>
    ) : null;
  return (
    <>
      {header}
      {pengingat}
      {ajakan === null ? null : <div className="mb-3 tablet:mb-4 laptop:max-w-250">{ajakan}</div>}
      <div className="grid grid-cols-1 gap-3 tablet:gap-4 laptop:max-w-250 laptop:grid-cols-beranda laptop:items-start laptop:gap-x-5 laptop:gap-y-4">
        <div
          className={`flex flex-col gap-3 tablet:gap-4 laptop:col-start-1 laptop:row-start-1 ${leftBottom ? '' : 'laptop:row-span-2'}`}
        >
          <AmanCardView
            ruang={ruang}
            vm={data.safe}
            periodDays={daysInclusive(data.period.from, data.period.to)}
            holidayNote={!data.period.holidaysKnown && data.period.basis === 'gajian'}
            simulasi={
              <BisaBeliIsland
                key={JSON.stringify([
                  ruang,
                  data.safe.until,
                  data.safe.daysLeft,
                  data.safe.aman,
                  data.safe.reason,
                ])}
                onSimulasi={simulasiBeliAction.bind(null, ruang)}
              />
            }
            incomeAction={<CatatIncomeIsland label={AMAN_HINT.noIncomeLink} />}
          />
          {invite}
          <NoSpendIsland
            hasExpense={data.today.hasExpense}
            noSpendMarked={data.today.noSpendMarked}
            onMark={markNoSpendDayAction.bind(null, ruang)}
          />
        </div>
        {/* S9-BR2 + S9-C10: HP satu kolom, tablet berdampingan, laptop di kolom kanan. */}
        <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2 tablet:items-start tablet:gap-4 laptop:col-start-2 laptop:row-start-1 laptop:grid-cols-1">
          <BillsDueCard ruang={ruang} query={query} data={data.billsDue} />
          <BudgetsNearCard ruang={ruang} query={query} data={data.budgetsNear} />
          {utang}
        </div>
        {leftBottom ? (
          <div className="flex flex-col gap-3 tablet:gap-4 laptop:col-start-1 laptop:row-start-2">
            {checklist}
            {patungan}
            {kontribusi}
          </div>
        ) : null}
        <div className="flex flex-col gap-3 tablet:gap-4 laptop:col-start-2 laptop:row-start-2">
          {/* Dua anggota: Aktivitas di atas Terakhir (sama dengan prototipe); solo tetap di bawah. */}
          {view.solo ? null : aktivitas}
          {recent}
          {view.solo ? aktivitas : null}
        </div>
      </div>
    </>
  );
}
