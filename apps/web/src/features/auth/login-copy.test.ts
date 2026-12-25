import { describe, expect, it } from 'vitest';
import { LOGIN_FAILED, RESET_FACTOR_NOTE, TOTP_ALREADY } from './login-copy';

describe('salinan masuk (JS-04, CY-02)', () => {
  it('galat masuk menyebut passkey dan kode pemulihan, tanpa membedakan jenis akun', () => {
    expect(LOGIN_FAILED).toContain('passkey');
    expect(LOGIN_FAILED).toContain('kode pemulihan');
    expect(LOGIN_FAILED).not.toMatch(
      /tidak ada akun|belum terdaftar|email salah|kata sandi salah/i,
    );
  });
  it('lupa kata sandi menjelaskan kata sandi baru saja tidak cukup untuk akun dengan faktor kedua', () => {
    expect(RESET_FACTOR_NOTE).toMatch(/passkey/);
    expect(RESET_FACTOR_NOTE).toMatch(/kode pemulihan/);
  });
  it('autentikator yang sudah ada tidak diganti, dan jalan keluarnya disebut', () => {
    expect(TOTP_ALREADY).toContain('yang lama tetap berlaku'.replace('yang', 'Yang'));
    expect(TOTP_ALREADY).toContain('kode pemulihan');
  });
});
