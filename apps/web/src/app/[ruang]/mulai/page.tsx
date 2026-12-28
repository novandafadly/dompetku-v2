import { notFound } from 'next/navigation';
import { isPrototype } from '@/server/env';
import { ruangContext } from '../_real/context';
import { MulaiReal } from '../_real/mulai';
import { titleFor } from '../route-title';

export const generateMetadata = titleFor('Mulai');

/**
 * Menu → Panduan hanya ada di mode nyata (prototipe: 404). Isinya statis; gerbang tetap di page
 * (`ruangContext` = `requireDataUser()` → `resolveSpace`) seperti semua page `[ruang]`.
 */
export default async function Page({ params }: { params: Promise<{ ruang: string }> }) {
  if (isPrototype()) notFound();
  const ctx = await ruangContext(params);
  return <MulaiReal ruang={ctx.ruang} />;
}
