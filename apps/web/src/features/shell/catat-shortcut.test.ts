import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { isTextField, shouldOpenCatat } from './catat-shortcut';
import { SHORTCUT_KEY, setShortcutEnabled, shortcutEnabled } from './shortcut-pref';
import { themeBootScript } from './theme';

function pressC(target: HTMLElement): KeyboardEvent {
  document.body.append(target);
  let seen!: KeyboardEvent;
  const on = (e: Event) => {
    seen = e as KeyboardEvent;
  };
  document.addEventListener('keydown', on, { once: true });
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
  target.remove();
  return seen;
}

describe('pintasan c', () => {
  it('input dan textarea dianggap field teks', () => {
    expect(isTextField(document.createElement('input'))).toBe(true);
    expect(isTextField(document.createElement('textarea'))).toBe(true);
    expect(isTextField(document.createElement('select'))).toBe(true);
  });

  it('contenteditable dianggap field teks', () => {
    const div = document.createElement('div');
    div.contentEditable = 'true';
    // happy-dom tidak selalu menghitung isContentEditable dari atribut
    Object.defineProperty(div, 'isContentEditable', { value: true });
    expect(isTextField(div)).toBe(true);
  });

  it('tombol dan tubuh halaman bukan field teks', () => {
    expect(isTextField(document.createElement('button'))).toBe(false);
    expect(isTextField(document.body)).toBe(false);
    expect(isTextField(null)).toBe(false);
  });

  it('c di dalam input tidak membuka Catat', () => {
    expect(shouldOpenCatat(pressC(document.createElement('input')))).toBe(false);
    expect(shouldOpenCatat(pressC(document.createElement('textarea')))).toBe(false);
  });

  it('c di tombol membuka Catat; dengan modifier atau dialog terbuka tidak', () => {
    expect(shouldOpenCatat(pressC(document.createElement('button')))).toBe(true);
    expect(shouldOpenCatat(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }))).toBe(false);
    const dlg = document.createElement('div');
    dlg.setAttribute('role', 'dialog');
    document.body.append(dlg);
    expect(shouldOpenCatat(pressC(document.createElement('button')))).toBe(false);
    dlg.remove();
  });

  afterEach(() => {
    localStorage.removeItem(SHORTCUT_KEY);
    delete document.documentElement.dataset.pintasan;
    document.querySelectorAll('[role]').forEach((n) => {
      n.remove();
    });
  });

  it('diam saat ada alertdialog terbuka', () => {
    const d = document.createElement('div');
    d.setAttribute('role', 'alertdialog');
    document.body.append(d);
    const btn = document.createElement('button');
    expect(shouldOpenCatat(pressC(btn))).toBe(false);
  });

  it('sakelar Pengaturan mematikan dan menyalakan pintasan', () => {
    expect(shouldOpenCatat(pressC(document.createElement('button')))).toBe(true);
    setShortcutEnabled(false);
    expect(localStorage.getItem(SHORTCUT_KEY)).toBe('off');
    expect(shortcutEnabled()).toBe(false);
    expect(shouldOpenCatat(pressC(document.createElement('button')))).toBe(false);
    setShortcutEnabled(true);
    expect(localStorage.getItem(SHORTCUT_KEY)).toBeNull();
    expect(shouldOpenCatat(pressC(document.createElement('button')))).toBe(true);
  });

  it('kunci di skrip kepala sama dengan SHORTCUT_KEY', () => {
    expect(themeBootScript).toContain(`'${SHORTCUT_KEY}'`);
  });

  it('skrip kepala membaca pilihan tersimpan ke <html data-pintasan>', () => {
    localStorage.setItem(SHORTCUT_KEY, 'off');
    const html = { dataset: {} as Record<string, string> };
    runInNewContext(themeBootScript, {
      document: { documentElement: html },
      location: { search: '' },
      URLSearchParams,
      localStorage: { getItem: (k: string) => (k === SHORTCUT_KEY ? 'off' : null) },
    });
    expect(html.dataset.pintasan).toBe('off');
    document.documentElement.dataset.pintasan = 'off';
    expect(shouldOpenCatat(pressC(document.createElement('button')))).toBe(false);
  });
});
