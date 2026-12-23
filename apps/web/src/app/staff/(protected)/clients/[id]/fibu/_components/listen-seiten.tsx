// =============================================================================
// Umfang und Blättern langer Listen (FP-A9-09, ADR 0016)
// Fachkatalog: FIBU-DIENST-001 (Konsole, ungeprüfter Entwurf)
//
// Eine Liste, die nicht alles zeigt, sagt es oben und bietet unten das Blättern an.
// Beides entfällt, wenn alles auf eine Seite passt.
// =============================================================================

import { OffsetPagination } from '@/components/offset-pagination';
import { fmtNumber } from '@/lib/fmt';
import { listPageCount } from '@/lib/list-page';
import type { Listenumfang } from '@/server/fibu/blaettern';

/** Seite, Umfang und Gesamtzahl; `null`, wenn alles auf eine Seite passt. */
function mehrseitig({ page = 1, pageSize = 0, total = 0 }: Listenumfang) {
  return listPageCount(total, pageSize) > 1 ? { page, pageSize, total } : null;
}

/** Kürzungshinweis über der Liste; `einheit` im Dativ Plural („Belegen“). */
export function Kuerzungshinweis({ umfang, einheit }: { umfang: Listenumfang; einheit: string }) {
  const liste = mehrseitig(umfang);
  if (!liste) return null;
  const von = (liste.page - 1) * liste.pageSize + 1;
  const bis = Math.min(liste.page * liste.pageSize, liste.total);
  return (
    <p className="alert-info-sm">
      Angezeigt werden {fmtNumber(von)} bis {fmtNumber(bis)} von {fmtNumber(liste.total)} {einheit}.
      Weitere Seiten finden Sie unter der Liste.
    </p>
  );
}

/** Blättern unter der Liste; `abfrage` trägt Filter und Auswahl der Adresse weiter. */
export function ListenSeiten({
  umfang,
  basis,
  abfrage = {},
  param = 'seite',
}: {
  umfang: Listenumfang;
  basis: string;
  abfrage?: Readonly<Record<string, string | undefined>>;
  /** Name der Seitenzahl in der Adresse, wenn die Seite zwei Listen zeigt. */
  param?: string;
}) {
  const liste = mehrseitig(umfang);
  if (!liste) return null;
  const baseQs = new URLSearchParams();
  for (const [name, wert] of Object.entries(abfrage)) if (wert) baseQs.set(name, wert);
  return (
    <OffsetPagination
      basePath={basis}
      baseQs={baseQs}
      page={liste.page}
      pageSize={liste.pageSize}
      totalCount={liste.total}
      pageParam={param}
    />
  );
}
