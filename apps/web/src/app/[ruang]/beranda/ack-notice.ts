'use server';

import { ackSeparationNoticeAction } from '../_actions/keluar';

/** Tutup kartu pemberitahuan pisah dari form (tanpa JS klien); `id` divalidasi Zod di action. */
export async function ackNoticeForm(formData: FormData): Promise<void> {
  const id = formData.get('id');
  await ackSeparationNoticeAction({ id: typeof id === 'string' ? id : '' });
}
