import { UnrecognizedActionError } from 'next/dist/client/components/unrecognized-action-error';
import { redirect } from 'next/navigation';
import { describe, expect, it } from 'vitest';
import {
  ACTION_NETWORK_MESSAGE,
  ACTION_STALE_MESSAGE,
  errorState,
  guardAction,
} from './safe-action';

type S = { kind: 'idle' } | { kind: 'error'; message: string } | { kind: 'done'; message: string };
const form = new FormData();
const idle: S = { kind: 'idle' };

describe('guardAction (BE-05, FE-02)', () => {
  it('hasil sukses diteruskan apa adanya', async () => {
    const ok: S = { kind: 'done', message: 'ok' };
    await expect(guardAction<S>(() => Promise.resolve(ok), errorState)(idle, form)).resolves.toBe(
      ok,
    );
  });

  it('jaringan putus menjadi pesan di form, bukan lemparan ke batas galat', async () => {
    const run = guardAction<S>(() => Promise.reject(new TypeError('fetch failed')), errorState);
    await expect(run(idle, form)).resolves.toEqual({
      kind: 'error',
      message: ACTION_NETWORK_MESSAGE,
    });
  });

  it('klien rilis lama: pesan muat ulang', async () => {
    const run = guardAction<S>(
      () => Promise.reject(new UnrecognizedActionError('Server Action "x" was not found')),
      errorState,
    );
    await expect(run(idle, form)).resolves.toEqual({
      kind: 'error',
      message: ACTION_STALE_MESSAGE,
    });
  });

  it('redirect Next dilempar ulang (unstable_rethrow)', async () => {
    const run = guardAction<S>(() => {
      redirect('/masuk');
    }, errorState);
    const err: unknown = await run(idle, form).catch((e: unknown) => e);
    expect(String((err as { digest?: unknown }).digest)).toContain('NEXT_REDIRECT');
  });

  it('satu penerbangan: panggilan kedua selagi berjalan tidak dikirim, mengembalikan keadaan sebelumnya', async () => {
    let calls = 0;
    let release: (s: S) => void = () => undefined;
    const run = guardAction<S>(
      () =>
        new Promise<S>((resolve) => {
          calls += 1;
          release = resolve;
        }),
      errorState,
    );
    const first = run(idle, form);
    await expect(run(idle, form)).resolves.toBe(idle);
    expect(calls).toBe(1);
    release({ kind: 'done', message: 'ok' });
    await first;
    // Sesudah selesai, panggilan berikutnya jalan lagi.
    const again = run(idle, form);
    expect(calls).toBe(2);
    release({ kind: 'done', message: 'ok' });
    await again;
  });
});
