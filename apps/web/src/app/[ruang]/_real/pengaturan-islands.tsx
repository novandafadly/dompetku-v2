'use client';

import { lazy, Suspense, type ComponentProps } from 'react';
import type {
  DeleteAccountForm as DeleteAccountFormType,
  LeaveSharedForm as LeaveSharedFormType,
  PaydayForm as PaydayFormType,
  PengaturanBack,
  ReminderSettingsForm as ReminderSettingsFormType,
  RuangSettingsForm as RuangSettingsFormType,
  SecurityPanel as SecurityPanelType,
} from './pengaturan-client';

/** Pulau klien Pengaturan, dimuat malas: tidak ikut JS muat awal rute lain (ADR 0002). */

const load = () => import('./pengaturan-client');
const Back = lazy(() => load().then((m) => ({ default: m.PengaturanBack })));
const Ruang = lazy(() => load().then((m) => ({ default: m.RuangSettingsForm })));
const Pengingat = lazy(() => load().then((m) => ({ default: m.ReminderSettingsForm })));
const Shortcut = lazy(() => load().then((m) => ({ default: m.ShortcutSwitch })));
const Delete = lazy(() => load().then((m) => ({ default: m.DeleteAccountForm })));
const Leave = lazy(() => load().then((m) => ({ default: m.LeaveSharedForm })));
const Payday = lazy(() => load().then((m) => ({ default: m.PaydayForm })));
const Security = lazy(() => load().then((m) => ({ default: m.SecurityPanel })));
const Password = lazy(() => load().then((m) => ({ default: m.PasswordForm })));

export function PengaturanBackIsland(props: ComponentProps<typeof PengaturanBack>) {
  return (
    <Suspense fallback={null}>
      <Back {...props} />
    </Suspense>
  );
}

export function PengaturanPasswordIsland() {
  return (
    <Suspense fallback={null}>
      <Password />
    </Suspense>
  );
}

export function PengaturanRuangIsland(props: ComponentProps<typeof RuangSettingsFormType>) {
  return (
    <Suspense fallback={null}>
      <Ruang {...props} />
    </Suspense>
  );
}

export function PengaturanPengingatIsland(props: ComponentProps<typeof ReminderSettingsFormType>) {
  return (
    <Suspense fallback={null}>
      <Pengingat {...props} />
    </Suspense>
  );
}

export function PengaturanDeleteIsland(props: ComponentProps<typeof DeleteAccountFormType>) {
  return (
    <Suspense fallback={null}>
      <Delete {...props} />
    </Suspense>
  );
}

export function PengaturanShortcutIsland() {
  return (
    <Suspense fallback={null}>
      <Shortcut />
    </Suspense>
  );
}

export function PengaturanPaydayIsland(props: ComponentProps<typeof PaydayFormType>) {
  return (
    <Suspense fallback={null}>
      <Payday {...props} />
    </Suspense>
  );
}

export function PengaturanLeaveIsland(props: ComponentProps<typeof LeaveSharedFormType>) {
  return (
    <Suspense fallback={null}>
      <Leave {...props} />
    </Suspense>
  );
}

export function PengaturanSecurityIsland(props: ComponentProps<typeof SecurityPanelType>) {
  return (
    <Suspense fallback={null}>
      <Security {...props} />
    </Suspense>
  );
}
