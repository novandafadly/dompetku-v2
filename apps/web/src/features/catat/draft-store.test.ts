import { beforeEach, describe, expect, it } from 'vitest';
import { clearDraft, DRAFT_KEY_PREFIX, loadDraft, parseDraft, storeDraft } from './draft-store';
import type { CatatDraft } from './source';

const draft = {
  type: 'expense',
  amount: 25000,
  accountId: 'a1',
  categoryId: 'c1',
  date: '2026-12-25',
  dateChosen: false,
  description: 'makan siang',
  ruang: 'pribadi',
  clientId: 'cid-1',
} as CatatDraft;

describe('draft-store (FE-01)', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });
  it('simpan lalu muat per akun, akun lain tidak melihatnya', () => {
    storeDraft('u1', draft);
    expect(loadDraft('u1')).toEqual(draft);
    expect(loadDraft('u2')).toBeNull();
  });
  it('hapus', () => {
    storeDraft('u1', draft);
    clearDraft('u1');
    expect(loadDraft('u1')).toBeNull();
  });
  it('menolak bentuk rusak atau asing', () => {
    window.sessionStorage.setItem(`${DRAFT_KEY_PREFIX}u1`, '{"type":"x"}');
    expect(loadDraft('u1')).toBeNull();
    window.sessionStorage.setItem(`${DRAFT_KEY_PREFIX}u1`, 'bukan json');
    expect(loadDraft('u1')).toBeNull();
    expect(parseDraft({ ...draft, amount: -5 })).toBeNull();
    expect(parseDraft({ ...draft, date: 'kemarin' })).toBeNull();
  });
  it('membuang kolom yang tidak dikenal', () => {
    expect(parseDraft({ ...draft, token: 'rahasia' })).toEqual(draft);
  });
});
