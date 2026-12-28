import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const popListeners: EventListener[] = [];
let addSpy: { mockRestore: () => void };
let useBackClose: typeof import('./use-back-close').useBackClose;

function Layer({ open, onBack }: { open: boolean; onBack: () => void }) {
  useBackClose(open, onBack);
  return null;
}

// eslint-disable-next-line @typescript-eslint/unbound-method -- dipanggil dengan `.call(window.history, ...)`
const protoReplace = History.prototype.replaceState;

function popTo(state: Record<string, unknown> | null) {
  protoReplace.call(window.history, state, '');
  window.dispatchEvent(new PopStateEvent('popstate', { state }));
}

const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 800));
  });

describe('useBackClose', () => {
  let back: { mockRestore: () => void } & ReturnType<typeof vi.fn>;
  beforeEach(async () => {
    vi.resetModules();
    // Pendengar popstate modul sebelumnya dicabut supaya tiap tes memakai modul yang baru.
    const add = window.addEventListener.bind(window);
    addSpy = vi.spyOn(window, 'addEventListener').mockImplementation(((
      t: string,
      l: EventListener,
    ) => {
      if (t === 'popstate') popListeners.push(l);
      add(t, l);
    }) as typeof window.addEventListener);
    ({ useBackClose } = await import('./use-back-close'));
    protoReplace.call(window.history, { __NA: true, tree: 'x' }, '');
    back = vi.spyOn(window.history, 'back').mockImplementation(() => undefined) as never;
  });
  afterEach(async () => {
    cleanup();
    // Tambalan milik modul dilepas: tiap tes memasangnya sendiri.
    Reflect.deleteProperty(window.history, 'replaceState');
    Reflect.deleteProperty(window.history, 'pushState');
    await flush();
    back.mockRestore();
    for (const l of popListeners.splice(0)) window.removeEventListener('popstate', l);
    addSpy.mockRestore();
  });

  it('membuka lapisan mendorong satu entri dengan state Next tetap utuh', () => {
    const before = window.history.length;
    const view = render(<Layer open onBack={() => undefined} />);
    expect(window.history.length).toBe(before + 1);
    expect(window.history.state).toEqual({ __NA: true, tree: 'x', __dkLayer: 1 });
    view.unmount();
  });

  it('kembali menutup lapisan teratas saja', () => {
    const bawah = vi.fn();
    const atas = vi.fn();
    const a = render(<Layer open onBack={bawah} />);
    const b = render(<Layer open onBack={atas} />);
    expect(window.history.state).toMatchObject({ __dkLayer: 2 });
    act(() => {
      popTo({ __NA: true, tree: 'x', __dkLayer: 1 });
    });
    expect(atas).toHaveBeenCalledTimes(1);
    expect(bawah).not.toHaveBeenCalled();
    act(() => {
      popTo({ __NA: true, tree: 'x' });
    });
    expect(bawah).toHaveBeenCalledTimes(1);
    expect(back).not.toHaveBeenCalled();
    a.unmount();
    b.unmount();
  });

  it('ditutup cara lain: tidak pernah memanggil history.back (tidak membatalkan navigasi tertunda)', async () => {
    const view = render(<Layer open onBack={() => undefined} />);
    view.rerender(<Layer open={false} onBack={() => undefined} />);
    await new Promise((r) => setTimeout(r, 3000));
    expect(back).not.toHaveBeenCalled();
  });

  it('dibuka lagi sesudah ditutup cara lain: memakai entri mati, tidak menambah entri', () => {
    const push = vi.spyOn(window.history, 'pushState');
    const view = render(<Layer open onBack={() => undefined} />);
    const pushed = push.mock.calls.length;
    view.rerender(<Layer open={false} onBack={() => undefined} />);
    view.rerender(<Layer open onBack={() => undefined} />);
    expect(push.mock.calls.length).toBe(pushed);
  });

  it('ditutup oleh tombol kembali: tidak ada history.back tambahan', async () => {
    const onBack = vi.fn();
    const view = render(<Layer open onBack={onBack} />);
    act(() => {
      popTo({ __NA: true, tree: 'x' });
    });
    view.rerender(<Layer open={false} onBack={onBack} />);
    await flush();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(back).not.toHaveBeenCalled();
  });

  it('navigasi lain sudah mendorong entri: tidak ada history.back yang membatalkannya', async () => {
    const view = render(<Layer open onBack={() => undefined} />);
    view.rerender(<Layer open={false} onBack={() => undefined} />);
    window.history.pushState({ __NA: true, tree: 'halaman-lain' }, '');
    await flush();
    expect(back).not.toHaveBeenCalled();
  });

  it('kembali ke entri sisa tanpa lapisan hidup dilewati', () => {
    render(<Layer open={false} onBack={() => undefined} />);
    act(() => {
      popTo({ __NA: true, tree: 'x', __dkLayer: 1 });
    });
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('penutupan ditahan: entri dipasang lagi supaya kembali berikutnya tetap tertahan', async () => {
    const tahan = vi.fn();
    const view = render(<Layer open onBack={tahan} />);
    const panjang = window.history.length;
    act(() => {
      popTo({ __NA: true, tree: 'x' });
    });
    await flush();
    expect(tahan).toHaveBeenCalledTimes(1);
    expect(window.history.state).toMatchObject({ __dkLayer: 1 });
    expect(window.history.length).toBeGreaterThanOrEqual(panjang);
    view.unmount();
  });

  it('Next menyetel ulang state di entri lapisan: penanda lapisan dipertahankan', () => {
    const view = render(<Layer open onBack={() => undefined} />);
    window.history.replaceState({ __NA: true, tree: 'baru' }, '');
    expect(window.history.state).toEqual({ __NA: true, tree: 'baru', __dkLayer: 1 });
    view.unmount();
  });

  it('kembali dari entri lapisan yang sudah ditutup melompati satu entri lagi', async () => {
    const view = render(<Layer open onBack={() => undefined} />);
    view.rerender(<Layer open={false} onBack={() => undefined} />);
    act(() => {
      popTo({ __NA: true, tree: 'x' });
    });
    expect(back).toHaveBeenCalledTimes(1);
    await flush();
    // Hanya satu history.back: entri mati dilewati, tidak ada pembuangan dari timer.
    expect(back).toHaveBeenCalledTimes(1);
  });

  function Stack({
    dialog,
    onSheet,
    onDialog,
  }: {
    dialog: boolean;
    onSheet: () => void;
    onDialog: () => void;
  }) {
    return (
      <>
        <Layer open onBack={onSheet} />
        <Layer open={dialog} onBack={onDialog} />
      </>
    );
  }

  it('dialog di atas sheet ditutup cara lain, lalu kembali: sheet tertutup, bukan halaman ditinggalkan', () => {
    const onSheet = vi.fn();
    const onDialog = vi.fn();
    const view = render(<Stack dialog onSheet={onSheet} onDialog={onDialog} />);
    view.rerender(<Stack dialog={false} onSheet={onSheet} onDialog={onDialog} />);
    // Kembali dari entri mati (kedalaman 2) mendarat di entri sheet (kedalaman 1).
    act(() => {
      popTo({ __NA: true, tree: 'x', __dkLayer: 1 });
    });
    expect(onSheet).not.toHaveBeenCalled();
    expect(back).toHaveBeenCalledTimes(1); // melompati entri sheet menuju entri halaman
    act(() => {
      popTo({ __NA: true, tree: 'x' });
    });
    expect(onSheet).toHaveBeenCalledTimes(1);
    expect(back).toHaveBeenCalledTimes(1); // halaman tidak ditinggalkan
  });

  it('dialog dibuka lagi sesudah ditutup lalu kembali dua kali: dialog, lalu sheet', () => {
    const onSheet = vi.fn();
    const onDialog = vi.fn();
    const view = render(<Stack dialog onSheet={onSheet} onDialog={onDialog} />);
    view.rerender(<Stack dialog={false} onSheet={onSheet} onDialog={onDialog} />);
    view.rerender(<Stack dialog onSheet={onSheet} onDialog={onDialog} />);
    act(() => {
      popTo({ __NA: true, tree: 'x', __dkLayer: 1 });
    });
    expect(onDialog).toHaveBeenCalledTimes(1);
    expect(onSheet).not.toHaveBeenCalled();
    act(() => {
      popTo({ __NA: true, tree: 'x' });
    });
    expect(onSheet).toHaveBeenCalledTimes(1);
    expect(back).not.toHaveBeenCalled();
  });
});
