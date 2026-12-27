import type { GoalSharePerson, GoalShareContext, GoalShareVM, GoalVM } from '../types';

/** Tujuan aktif berjalan (45%, tanggal target, 4 periode): dasar semua tes S13. */
export function goal(over: Partial<GoalVM> = {}): GoalVM {
  return {
    goalId: 'g1',
    name: 'Dana darurat',
    accountId: 'a1',
    accountName: 'Tabungan BCA',
    accountArchived: false,
    status: 'active',
    target: 10_000_000,
    targetOn: '2027-03-25',
    completedOn: null,
    archivedOn: null,
    createdOn: '2026-12-01',
    createdByName: null,
    balance: 4_500_000,
    saved: 4_500_000,
    remaining: 5_500_000,
    pct: 45,
    reached: false,
    periodsLeft: 4,
    perPeriod: 1_375_000,
    accountHasOtherActive: false,
    version: 1,
    ...over,
  };
}

/** Tanpa fitur porsi (Pribadi dan Bersama solo). */
export const NO_SHARE: GoalShareContext = {
  canShare: false,
  shares: {},
  stoppedShares: [],
  members: [],
};

export const ME = '11111111-1111-4111-8111-111111111111';
export const PARTNER = '22222222-2222-4222-8222-222222222222';

export function person(over: Partial<GoalSharePerson> = {}): GoalSharePerson {
  return {
    userId: ME,
    name: 'Raka',
    isYou: true,
    percent: 40,
    netDeposit: 600_000,
    totalIn: 600_000,
    totalOut: 0,
    shareAmount: 8_000_000,
    remainingShare: 7_400_000,
    overAmount: 0,
    needThisMonth: 1_000_000,
    periodNet: 600_000,
    periodRemaining: 400_000,
    ...over,
  };
}

/** Porsi 40:60 (Raka kamu, Nadia pasangan): angka bulanan pasangan `null` seperti dari server. */
export function share(over: Partial<GoalShareVM> = {}): GoalShareVM {
  return {
    goalId: 'g1',
    planId: 'p1',
    versionNo: 1,
    setByName: 'Nadia',
    setByYou: false,
    setOn: '2027-01-10',
    startsOn: '2026-12-01',
    sharedMoney: 180_000,
    sharedSources: { names: [], other: false },
    periodStartsOn: '2026-12-23',
    periodEndsOn: '2027-01-24',
    people: [
      person(),
      person({
        userId: PARTNER,
        name: 'Nadia',
        isYou: false,
        percent: 60,
        netDeposit: 4_000_000,
        totalIn: 4_000_000,
        shareAmount: 12_000_000,
        remainingShare: 8_000_000,
        needThisMonth: null,
        periodNet: null,
        periodRemaining: null,
      }),
    ],
    previous: null,
    ...over,
  };
}

export function shared(over: Partial<GoalShareContext> = {}): GoalShareContext {
  return {
    canShare: true,
    shares: { g1: share() },
    stoppedShares: [],
    members: [
      { userId: ME, name: 'Raka' },
      { userId: PARTNER, name: 'Nadia' },
    ],
    ...over,
  };
}
