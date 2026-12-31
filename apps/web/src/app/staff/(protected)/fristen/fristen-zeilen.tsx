'use client';

// Zeilen des Fristenkontrollbuchs. Als Client-Komponente gehen je Zeile nur ihre Texte an den
// Browser; aus der Server-Komponente ginge jede Zelle samt Klassen und Symbol zusätzlich zum HTML.

import Link from 'next/link';
import { ExternalLink } from 'lucide-react';

/** Fertig formatierte Angaben einer Zeile. */
export interface FristZeile {
  key: string;
  faellig: string;
  art: string;
  titel: string;
  hinweis: string | null;
  clientId: string;
  clientName: string;
  verantwortlich: string;
  erledigt: string;
  href: string;
}

export function FristenZeilen({ zeilen }: { zeilen: readonly FristZeile[] }) {
  return (
    <>
      {zeilen.map((z) => (
        <tr key={z.key} className="hover:bg-gray-50">
          <td className="px-6 py-2.5 whitespace-nowrap font-medium text-primary">{z.faellig}</td>
          <td className="px-4 py-2.5">
            <span className="badge-gray text-[10px]">{z.art}</span>
          </td>
          <td className="px-4 py-2.5 text-secondary max-w-[26rem]">
            <span className="block truncate" title={z.titel}>
              {z.titel}
            </span>
            {z.hinweis && <span className="block text-xs text-amber-700 mt-0.5">{z.hinweis}</span>}
          </td>
          <td className="px-4 py-2.5 text-secondary whitespace-nowrap">
            <Link href={`/staff/clients/${z.clientId}`} className="hover:underline">
              {z.clientName}
            </Link>
          </td>
          <td className="px-4 py-2.5 text-muted whitespace-nowrap">{z.verantwortlich}</td>
          <td className="px-4 py-2.5 text-muted whitespace-nowrap">{z.erledigt}</td>
          <td className="px-4 py-2.5 text-right">
            <Link href={z.href} className="text-disabled hover:text-brand-700" title="Zum Vorgang">
              <ExternalLink className="h-4 w-4 inline" />
            </Link>
          </td>
        </tr>
      ))}
    </>
  );
}
