import { ArrowRightIcon } from '@/components/ui/icons/arrow-right';
import { konfigurasiBeta, type Sumber } from '@/server/beta/config';
import s from './ajakan.module.css';

export function AjakanBeta({ sumber }: { sumber: Exclude<Sumber, 'langsung'> }) {
  const config = konfigurasiBeta();
  if (!config || config.jeda) return null;
  return (
    <aside aria-label="Undangan beta" data-theme="dark" className={s.pita}>
      <a href={`${config.origin}/beta?dari=${sumber}`}>
        <span>Beta gratis</span> Ikut daftar tunggu <ArrowRightIcon size={18} weight="bold" />
      </a>
    </aside>
  );
}
