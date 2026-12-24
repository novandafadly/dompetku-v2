/**
 * Dipanggil Next sekali saat server Node menyala. Menyalakan pengirim pengingat WhatsApp bila
 * variabel WhatsApp terisi (server/wa/reminder-sender.ts); di build, prototipe, dan runtime edge tidak.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  const { startReminderSender } = await import('./server/wa/reminder-sender');
  startReminderSender();
}
