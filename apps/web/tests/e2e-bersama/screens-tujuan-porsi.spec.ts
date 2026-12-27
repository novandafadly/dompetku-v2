import { randomUUID } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import type { Browser, Locator, Page } from '@playwright/test';
import { asUser, spaceOf } from '../e2e-auth/helpers';
import { adminQuery } from '../e2e-ledger/fixtures';
import { expect, test } from './fixtures';
import { OWNER, PARTNER } from './global-setup';

/**
 * Screenshot Tujuan Bersama dengan porsi (0164, PR 2) untuk Delivery Gate / critique
 * (`docs/design/tujuan-porsi-critique.md`). Bukan tes regresi: dilewati kecuali `SHOTS_DIR` diisi;
 * `SCREENS=1 SHOTS_DIR=... playwright test -c playwright.bersama.config.ts screens-tujuan-porsi`.
 */
const DIR = process.env.SHOTS_DIR;
test.skip(DIR === undefined, 'screenshot hanya dengan SHOTS_DIR');
test.describe.configure({ mode: 'serial' });
test.setTimeout(900_000);

const OUT = DIR ?? '';
const BASE = 'http://localhost:3302';
const WIDTHS = [320, 390, 1280] as const;
const THEMES = ['dark', 'light'] as const;
const BIG = 12_345_678_900;
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

interface Who {
  uid: string;
  sid: string;
  psid: string;
}
let n: Who;
let f: Who;
const ids: Record<string, string> = {};

async function who(email: string): Promise<Who> {
  const p = await spaceOf(email, 'personal');
  const s = await spaceOf(email, 'shared');
  return { uid: p.uid, psid: p.sid, sid: s.sid };
}

async function savings(name: string, opening = 0) {
  await asUser(
    n.uid,
    `select api.create_account(p_client_id => $1, p_space_id => $2, p_name => $3,
       p_pocket => 'tabungan', p_wallet_type => 'bank', p_opening_balance => $4::bigint)`,
    [randomUUID(), n.sid, name, opening],
  );
  const [a] = await adminQuery<{ id: string }>(
    'select id::text from app.accounts where space_id = $1 and name = $2',
    [n.sid, name],
  );
  if (!a) throw new Error(name);
  return a.id;
}

async function wallet(who: Who, space: string, name: string, pocket: string, opening: number) {
  await asUser(
    who.uid,
    `select api.create_account(p_client_id => $1, p_space_id => $2, p_name => $3,
       p_pocket => $4::app.pocket, p_wallet_type => 'bank', p_opening_balance => $5::bigint)`,
    [randomUUID(), space, name, pocket, opening],
  );
  const [a] = await adminQuery<{ id: string }>(
    'select id::text from app.accounts where space_id = $1 and name = $2',
    [space, name],
  );
  if (!a) throw new Error(name);
  return a.id;
}

async function transfer(who: Who, space: string, from: string, to: string, amount: number) {
  await asUser(
    who.uid,
    `select api.create_transfer(p_client_id => $1, p_space_id => $2, p_from_account => $3,
       p_to_account => $4, p_amount => $5::bigint, p_fee => 0::bigint, p_occurred_on => null,
       p_description => null, p_shared_note => null, p_allow_negative => false)`,
    [randomUUID(), space, from, to, amount],
  );
}

async function goal(account: string, name: string, target: number, targetOn: string | null) {
  await asUser(
    n.uid,
    `select api.create_goal(p_client_id => $1, p_space_id => $2, p_account_id => $3,
       p_name => $4, p_target_amount => $5::bigint, p_target_on => $6::date)`,
    [randomUUID(), n.sid, account, name, target, targetOn],
  );
  const [g] = await adminQuery<{ id: string }>(
    'select id::text from app.goals where space_id = $1 and name = $2',
    [n.sid, name],
  );
  if (!g) throw new Error(name);
  ids[name] = g.id;
  return g.id;
}

async function setShares(
  who: Who,
  goalId: string,
  a: number,
  b: number,
  plan: string | null,
  start = 'goal',
) {
  const parts = JSON.stringify([
    { user_id: n.uid, percent: a },
    { user_id: f.uid, percent: b },
  ]);
  await asUser(
    who.uid,
    `select api.set_goal_shares(p_goal_id => $1, p_parts => $2::jsonb, p_expected_plan => $3, p_start => $4)`,
    [goalId, parts, plan, start],
  );
  const [r] = await adminQuery<{ id: string }>(
    `select id::text from app.goal_share_plans where goal_id = $1 and ended_at is null`,
    [goalId],
  );
  return r?.id ?? null;
}

interface Audit {
  name: string;
  who: string;
  w: number;
  theme: string;
  overflow: number;
  banned: string[];
  rpZero: string[];
  coloredNumbers: string[];
}

async function auditPage(page: Page, name: string, w: number, theme: string, user: string) {
  const r = await page.evaluate(() => {
    const probe = (v: string) => {
      const el = document.createElement('span');
      el.style.color = `var(${v})`;
      document.body.appendChild(el);
      const c = getComputedStyle(el).color;
      el.remove();
      return c;
    };
    const flagged: Record<string, string> = {
      [probe('--danger')]: 'danger',
      [probe('--warning')]: 'warning',
      [probe('--income')]: 'income',
    };
    const root = document.querySelector('main') ?? document.body;
    const text = root.innerText;
    const banned = [
      ...text.matchAll(/Hutang|hutang|rumah tangga|Goal|goal|!|\p{Extended_Pictographic}/gu),
    ].map((m) => m[0]);
    const rpZero = [...text.matchAll(/.{0,30}Rp\s?0(?![\d.])(?!\s?\/).{0,20}/g)].map((m) => m[0]);
    const colored: string[] = [];
    root.querySelectorAll<HTMLElement>('*').forEach((el) => {
      const own = [...el.childNodes]
        .filter((x) => x.nodeType === 3)
        .map((x) => x.textContent ?? '')
        .join('')
        .trim();
      if (!own || !/(Rp\s?\d|\d+\s?%|Kurang|berutang|Piutang)/.test(own)) return;
      const tag = flagged[getComputedStyle(el).color];
      if (tag) colored.push(`${tag}: ${own.slice(0, 60)}`);
    });
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      banned,
      rpZero,
      colored,
    };
  });
  const a: Audit = {
    name,
    who: user,
    w,
    theme,
    overflow: r.overflow,
    banned: r.banned,
    rpZero: r.rpZero,
    coloredNumbers: r.colored,
  };
  return a;
}

async function fail(name: string, e: unknown) {
  await appendFile(`${OUT}/_failures.txt`, `${name}: ${String(e).split('\n')[0] ?? ''}\n`);
}

type Act = (p: Page) => Promise<void>;
interface Opts {
  viewport?: boolean;
  widths?: readonly number[];
  themes?: readonly ('dark' | 'light')[];
}

async function shoot(
  browser: Browser,
  state: string,
  user: 'N' | 'F',
  name: string,
  path: string,
  act?: Act,
  opts: Opts = {},
) {
  for (const theme of opts.themes ?? THEMES) {
    for (const w of opts.widths ?? WIDTHS) {
      const h = w === 1280 ? 800 : w === 320 ? 640 : 844;
      const context = await browser.newContext({
        storageState: state,
        viewport: { width: w, height: h },
        reducedMotion: 'reduce',
        baseURL: BASE,
      });
      const page = await context.newPage();
      try {
        await page.goto(`${path}${path.includes('?') ? '&' : '?'}theme=${theme}`);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        if (act) await act(page);
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(350);
        await appendFile(
          `${OUT}/_audit.jsonl`,
          `${JSON.stringify(await auditPage(page, name, w, theme, user))}\n`,
        );
        if (opts.viewport !== true) {
          await page.evaluate(() => {
            document.querySelectorAll<HTMLElement>('nav[aria-label="Tab utama"]').forEach((el) => {
              el.style.display = 'none';
            });
          });
          if (w === 1280) {
            const dh = await page.evaluate(() => document.documentElement.scrollHeight);
            await page.setViewportSize({ width: w, height: Math.min(Math.max(h, dh), 3000) });
            await page.waitForTimeout(250);
          }
        }
        await page.screenshot({
          path: `${OUT}/${name}-${user}-${String(w)}-${theme}.png`,
          fullPage: opts.viewport !== true,
          animations: 'disabled',
        });
      } catch (e) {
        await fail(`${name}-${user}-${String(w)}-${theme}`, e);
      } finally {
        await context.close();
      }
    }
  }
}

async function openUntil(open: () => Locator, dialog: Locator, field?: Locator) {
  await expect(async () => {
    if ((await dialog.count()) === 0) await open().click();
    await expect(field ?? dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

const rencana = '/bersama/rencana?bagian=tujuan';
const GOAL_A = 'Rumah impian';
const GOAL_B = 'Liburan keluarga besar';
const GOAL_C = 'Dana darurat besar';
const GOAL_D = 'Renovasi dapur';
const GOAL_E = 'Hadiah anniversary';

test(
  'tanpa porsi, porsi 40:60, versi kedua, dihentikan',
  { tag: '@screens' },
  async ({ browser, ownerState, partnerState }) => {
    await mkdir(OUT, { recursive: true });
    n = await who(OWNER);
    f = await who(PARTNER);
    const a = await goal(await savings('Tabungan Rumah'), GOAL_A, 800_000_000, inDays(900));
    const b = await goal(await savings('Tabungan Liburan'), GOAL_B, 20_000_000, inDays(300));
    const c = await goal(await savings('Tabungan Darurat'), GOAL_C, BIG * 2, null);
    // Keadaan khusus: asal uang bersama (saldo awal + transfer dari Kas Rumah), pengambilan melebihi
    // setoran, dan porsi 0% dengan setoran.
    const tabD = await savings('Tabungan Dapur', 4_000_000);
    const d = await goal(tabD, GOAL_D, 24_000_000, inDays(400));
    const kasRumah = await wallet(n, n.sid, 'Kas Rumah', 'operasional', 5_000_000);
    await transfer(n, n.sid, kasRumah, tabD, 1_000_000);
    const nWallet = await wallet(n, n.psid, 'Dompet N Layar', 'operasional', 3_000_000);
    await transfer(n, n.sid, tabD, nWallet, 200_000);
    const tabE = await savings('Tabungan Hadiah');
    const e = await goal(tabE, GOAL_E, 6_000_000, inDays(200));
    const fWallet = await wallet(f, f.psid, 'Dompet F Layar', 'operasional', 4_000_000);
    await transfer(f, f.psid, fWallet, tabE, 500_000);
    ids.tabA =
      (
        await adminQuery<{ id: string }>(
          'select id::text from app.accounts where space_id = $1 and name = $2',
          [n.sid, 'Tabungan Rumah'],
        )
      )[0]?.id ?? '';
    for (const user of ['N', 'F'] as const) {
      await shoot(
        browser,
        user === 'N' ? ownerState : partnerState,
        user,
        'tp-tanpa-porsi',
        rencana,
      );
    }
    const planA = await setShares(n, a, 40, 60, null);
    const planB = await setShares(n, b, 50, 50, null);
    await setShares(n, c, 60, 40, null);
    await setShares(n, d, 50, 50, null);
    await setShares(n, e, 100, 0, null);
    for (const user of ['N', 'F'] as const) {
      await shoot(
        browser,
        user === 'N' ? ownerState : partnerState,
        user,
        'tp-dengan-porsi',
        rencana,
      );
    }
    // Versi kedua oleh F (Sebelumnya ...), dihentikan oleh N untuk Liburan.
    await setShares(f, a, 30, 70, planA);
    await asUser(n.uid, `select api.stop_goal_shares(p_goal_id => $1, p_expected_plan => $2)`, [
      b,
      planB,
    ]);
    for (const user of ['N', 'F'] as const) {
      await shoot(
        browser,
        user === 'N' ? ownerState : partnerState,
        user,
        'tp-versi-dua-dihentikan',
        rencana,
      );
    }
  },
);

test(
  'Detail dompet dengan porsi',
  { tag: '@screens' },
  async ({ browser, ownerState, partnerState }) => {
    for (const user of ['N', 'F'] as const) {
      await shoot(
        browser,
        user === 'N' ? ownerState : partnerState,
        user,
        'tp-detail-dompet',
        `/bersama/dompet/${ids.tabA ?? ''}`,
      );
    }
  },
);

test(
  'lembar Atur porsi: baru, ubah, Atur sendiri, konfirmasi hentikan',
  { tag: '@screens' },
  async ({ browser, ownerState }) => {
    const open = (name: string) => async (p: Page) => {
      const card = p.getByRole('main').getByRole('region', { name, exact: true });
      const dlg = p.getByRole('dialog', { name: 'Atur porsi' });
      await openUntil(
        () => card.getByRole('button', { name: /Atur porsi/ }),
        dlg,
        dlg.getByRole('textbox', { name: 'Porsi Kamu (%)' }),
      );
      await expect(dlg.getByText('Uang bersama')).toBeVisible();
    };
    await shoot(browser, ownerState, 'N', 'tp-lembar-ubah', rencana, open(GOAL_A), {
      viewport: true,
    });
    await shoot(browser, ownerState, 'N', 'tp-lembar-baru', rencana, open(GOAL_B), {
      viewport: true,
    });
    await shoot(
      browser,
      ownerState,
      'N',
      'tp-lembar-sendiri',
      rencana,
      async (p) => {
        await open(GOAL_A)(p);
        const dlg = p.getByRole('dialog', { name: 'Atur porsi' });
        await dlg.getByRole('radio', { name: 'Atur sendiri' }).click();
        await dlg.getByRole('textbox', { name: 'Porsi Kamu (%)' }).fill('73');
        await expect(dlg.getByRole('textbox', { name: 'Porsi Farida (%)' })).toHaveValue('27');
      },
      { viewport: true },
    );
    await shoot(
      browser,
      ownerState,
      'N',
      'tp-lembar-hentikan',
      rencana,
      async (p) => {
        await open(GOAL_A)(p);
        const dlg = p.getByRole('dialog', { name: 'Atur porsi' });
        await dlg.getByRole('button', { name: 'Hentikan porsi' }).click();
        await expect(dlg.getByText('Hentikan porsi?')).toBeVisible();
      },
      { viewport: true },
    );
  },
);

test(
  'Setor: baris tombol kartu, sheet kosong, nominal besar, teks 200%',
  { tag: '@screens' },
  async ({ browser, ownerState }) => {
    const sheetOf = (p: Page) => p.getByRole('dialog', { name: 'Transfer · Pribadi → Bersama' });
    const openSetor = (name: string) => async (p: Page) => {
      const card = p.getByRole('main').getByRole('region', { name, exact: true });
      const dlg = sheetOf(p);
      await openUntil(
        () => card.getByRole('button', { name: /^Setor/ }),
        dlg,
        dlg.getByRole('textbox', { name: 'Nominal' }),
      );
      await expect(dlg.getByText(/Bersama$/).first()).toBeVisible();
    };
    await shoot(browser, ownerState, 'N', 'tp-setor-sheet', rencana, openSetor(GOAL_D), {
      viewport: true,
    });
    await shoot(
      browser,
      ownerState,
      'N',
      'tp-setor-nominal-besar',
      rencana,
      async (p) => {
        await openSetor(GOAL_D)(p);
        await sheetOf(p).getByRole('textbox', { name: 'Nominal' }).fill('12345678900');
      },
      { viewport: true },
    );
    await shoot(
      browser,
      ownerState,
      'N',
      'tp-setor-teks-200',
      rencana,
      async (p) => {
        await p.evaluate(() => {
          document.documentElement.style.fontSize = '200%';
        });
        await p
          .getByRole('main')
          .getByRole('region', { name: GOAL_D, exact: true })
          .scrollIntoViewIfNeeded();
      },
      { widths: [320, 390], themes: ['dark'] },
    );
  },
);

test(
  'Ubah tujuan: layar konflik (target baru Rp 12.345.678.900) dan tujuan diarsipkan pasangan',
  { tag: '@screens' },
  async ({ browser, partnerState }) => {
    const dlg = (p: Page) => p.getByRole('dialog', { name: /^Ubah tujuan/ });
    const open = (name: string) => async (p: Page) => {
      const card = p.getByRole('main').getByRole('region', { name, exact: true });
      await openUntil(
        () => card.getByRole('button', { name: `Ubah tujuan ${name}` }),
        dlg(p),
        dlg(p).getByRole('textbox', { name: /Nama tujuan/ }),
      );
    };
    // F membuka Ubah; N (lewat SQL) mengubah target sesudahnya; F mengganti nama lalu Simpan.
    await shoot(
      browser,
      partnerState,
      'F',
      'tp-ubah-konflik',
      rencana,
      async (p) => {
        await open(GOAL_B)(p);
        await asUser(
          n.uid,
          `select api.update_goal(p_goal_id => $1, p_name => $2, p_target_amount => $3::bigint,
             p_target_on => $4::date)`,
          [ids[GOAL_B], GOAL_B, 12_345_678_900, inDays(300)],
        );
        await dlg(p)
          .getByRole('textbox', { name: /Nama tujuan/ })
          .fill('Liburan keluarga besar sekali');
        await dlg(p).getByRole('button', { name: 'Simpan perubahan' }).click();
        await expect(dlg(p).getByRole('alert')).toContainText('baru mengubah tujuan ini');
      },
      { viewport: true },
    );
    await shoot(
      browser,
      partnerState,
      'F',
      'tp-ubah-konflik-200',
      rencana,
      async (p) => {
        await open(GOAL_B)(p);
        await asUser(
          n.uid,
          `select api.update_goal(p_goal_id => $1, p_name => $2, p_target_amount => $3::bigint,
             p_target_on => $4::date)`,
          [ids[GOAL_B], GOAL_B, 12_345_678_900, inDays(300)],
        );
        await dlg(p)
          .getByRole('textbox', { name: /Nama tujuan/ })
          .fill('Liburan baru');
        await dlg(p).getByRole('button', { name: 'Simpan perubahan' }).click();
        await expect(dlg(p).getByRole('alert')).toContainText('baru mengubah tujuan ini');
        await p.evaluate(() => {
          document.documentElement.style.fontSize = '200%';
        });
      },
      { viewport: true, widths: [320, 390], themes: ['dark'] },
    );
    await shoot(
      browser,
      partnerState,
      'F',
      'tp-ubah-diarsipkan',
      rencana,
      async (p) => {
        await open(GOAL_E)(p);
        await asUser(n.uid, 'select api.archive_goal(p_goal_id => $1)', [ids[GOAL_E]]);
        await dlg(p)
          .getByRole('textbox', { name: /Nama tujuan/ })
          .fill('Hadiah baru');
        await dlg(p).getByRole('button', { name: 'Simpan perubahan' }).click();
        await expect(dlg(p).getByRole('alert')).toContainText('baru mengarsipkan tujuan ini');
        await asUser(n.uid, 'select api.restore_goal(p_goal_id => $1)', [ids[GOAL_E]]);
      },
      { viewport: true },
    );
  },
);
