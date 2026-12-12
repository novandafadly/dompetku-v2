'use client';

import { createContext, useContext, type ReactNode } from 'react';

/** Pengaturan pengguna yang mengubah tampilan shell (0154). Bawaan = prototipe: semua tampil. */
export interface ShellSettings {
  spaceMode: 'sendiri' | 'berdua';
  kasAktif: boolean;
}

const DEFAULT: ShellSettings = { spaceMode: 'berdua', kasAktif: true };

const Ctx = createContext<ShellSettings>(DEFAULT);

export function SettingsProvider({
  value,
  children,
}: {
  value: ShellSettings;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useShellSettings(): ShellSettings {
  return useContext(Ctx);
}
