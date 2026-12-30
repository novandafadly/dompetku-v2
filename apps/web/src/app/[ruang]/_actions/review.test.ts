import { redirect } from 'next/navigation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Server Action kesepakatan setoran (0170): endpoint publik, gerbang `requireDataUser()` → Zod →
 * wrapper DB (pola `tujuan.test.ts`). SQL dan aturan persetujuan diuji di pgTAP 70 dan
 * `server/ledger/__int__/review-berdua.int.test.ts`.
 */
const POOLS = { auth: {}, app: {} };
const USER_ID = '11111111-1111-4111-8111-111111111111';
const SPACE_ID = '22222222-2222-4222-8222-222222222222';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const m = vi.hoisted(() => ({
  requireDataUser: vi.fn(),
  resolveSpace: vi.fn(),
  refresh: vi.fn(),
  proposeAgreement: vi.fn(),
  approveAgreement: vi.fn(),
}));

vi.mock('@/server/auth/next', () => ({
  requireDataUser: m.requireDataUser,
  authService: () => ({ pools: POOLS }),
}));
vi.mock('next/cache', () => ({ refresh: m.refresh, revalidatePath: vi.fn() }));
vi.mock('@/server/ledger/space', async (orig) => ({
  ...(await orig<typeof import('@/server/ledger/space')>()),
  resolveSpace: m.resolveSpace,
}));
vi.mock('@/server/ledger/review-berdua', async (orig) => ({
  ...(await orig<typeof import('@/server/ledger/review-berdua')>()),
  proposeAgreement: m.proposeAgreement,
  approveAgreement: m.approveAgreement,
}));

const review = await import('./review');

type AnyAction = (ruang: unknown, input?: unknown) => Promise<unknown>;
const ACTIONS = review as unknown as Record<string, AnyAction>;

const proposal = {
  labelMonth: '2027-01-01',
  parts: [
    { userId: A, amount: 3_000_000 },
    { userId: B, amount: null },
  ],
  note: '',
  expectedOpen: null,
  expectedAgreed: null,
};
const CASES: Record<string, { input: unknown; wrapper: 'proposeAgreement' | 'approveAgreement' }> =
  {
    proposeAgreementAction: { input: proposal, wrapper: 'proposeAgreement' },
    approveAgreementAction: { input: { agreementId: A }, wrapper: 'approveAgreement' },
  };
const NAMES = Object.keys(CASES);

function call(name: string, input?: unknown): Promise<unknown> {
  const action = ACTIONS[name];
  const c = CASES[name];
  if (!action || !c) throw new Error(name);
  return action('bersama', input ?? c.input);
}

beforeEach(() => {
  m.requireDataUser.mockResolvedValue({ userId: USER_ID });
  m.resolveSpace.mockResolvedValue({ spaceId: SPACE_ID, kind: 'shared' });
  m.proposeAgreement.mockResolvedValue({ changed: true });
  m.approveAgreement.mockResolvedValue({ changed: true });
});
afterEach(() => {
  vi.clearAllMocks();
});

describe('action kesepakatan setoran', () => {
  it('setiap action exported punya kasus uji', () => {
    expect(Object.keys(ACTIONS).sort()).toEqual([...NAMES].sort());
  });

  it.each(NAMES)('%s: ditolak di mode prototipe', async (name) => {
    m.requireDataUser.mockResolvedValue(null);
    await expect(call(name)).rejects.toThrow('prototipe');
    expect(m.proposeAgreement).not.toHaveBeenCalled();
    expect(m.approveAgreement).not.toHaveBeenCalled();
  });

  it.each(NAMES)('%s: belum masuk = redirect, tidak menyentuh DB', async (name) => {
    m.requireDataUser.mockImplementation(() => redirect('/masuk'));
    await expect(call(name)).rejects.toMatchObject({
      digest: expect.stringContaining('NEXT_REDIRECT') as unknown,
    });
    expect(m.proposeAgreement).not.toHaveBeenCalled();
    expect(m.approveAgreement).not.toHaveBeenCalled();
  });

  it.each(NAMES)('%s: sukses menyegarkan layar, konteks ruang dari server', async (name) => {
    await expect(call(name)).resolves.toMatchObject({ ok: true });
    const wrapper = m[CASES[name]?.wrapper ?? 'proposeAgreement'];
    expect(wrapper).toHaveBeenCalledWith(
      { pools: POOLS, userId: USER_ID, spaceId: SPACE_ID },
      expect.anything(),
    );
    expect(m.refresh).toHaveBeenCalledOnce();
  });

  it.each([
    ['tiga orang', { parts: [...proposal.parts, { userId: A, amount: 1 }] }],
    ['nominal negatif', { parts: [{ userId: A, amount: -1 }, proposal.parts[1]] }],
    ['catatan 201 huruf', { note: 'a'.repeat(201) }],
    ['bulan bukan tanggal', { labelMonth: '2027-01' }],
  ])('usulan tidak sah (%s) tidak sampai ke DB', async (_nama, over) => {
    await expect(call('proposeAgreementAction', { ...proposal, ...over })).resolves.toMatchObject({
      ok: false,
      error: { code: 'invalid' },
    });
    expect(m.proposeAgreement).not.toHaveBeenCalled();
  });
});
