'use client';

// =============================================================================
// Gesellschafter bzw. Inhaber und Anlagegut einer Buchungszeile (FP-A4-03)
// Fachkatalog: FIBU-EUER-001, FIBU-AFA-001 (ungeprüfte Entwürfe)
//
// fibu weist eine Zeile auf einem Privatkonto ohne Person und auf einem
// Anlagekonto ohne Anlagegut ab. Welches Konto was braucht, sagt
// `noetigeZuordnung` aus @taxtronik/fibu-contract/anzeige (Merkmale im
// Buchungskatalog); auf anderen Konten gibt es kein Feld. Die Listen lädt die
// Seite; ob Person und Anlagegut am Buchungstag gelten, prüft fibu. Fehlt etwas,
// führt das Feld zum Anlegen (C5).
// =============================================================================

import { noetigeZuordnung } from '@taxtronik/fibu-contract/anzeige';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import type { Buchungskatalog, Zuordnungen } from './typen';

interface Zeile {
  readonly accountCode: string;
  readonly shareholderId?: string;
  readonly assetId?: string;
}

/** Zeile mit neuer oder ohne Zuordnung (leer: keine). */
function mitZuordnung<Z extends Zeile>(zeile: Z, feld: 'shareholderId' | 'assetId', id: string): Z {
  const next = { ...zeile } as { -readonly [K in keyof Z]: Z[K] };
  if (id === '') delete next[feld];
  else Object.assign(next, { [feld]: id });
  return next;
}

/**
 * Ist nur eine Person angelegt, etwa der Inhaber eines Einzelunternehmens, steht sie
 * auf Privatkonten schon in der Zeile (C5). Eine getroffene Wahl bleibt.
 */
export function mitEinzigerPerson<Z extends Zeile>(
  zeile: Z,
  catalog: Buchungskatalog,
  { gesellschafter }: Zuordnungen,
): Z {
  if (zeile.shareholderId || gesellschafter?.length !== 1) return zeile;
  return noetigeZuordnung(catalog, zeile.accountCode) === 'GESELLSCHAFTER'
    ? mitZuordnung(zeile, 'shareholderId', gesellschafter[0]!.id)
    : zeile;
}

/** Anderes Konto: Die Zuordnung galt nur für das bisherige. */
export function mitKonto<Z extends Zeile>(
  zeile: Z,
  accountCode: string,
  catalog: Buchungskatalog,
  zuordnungen: Zuordnungen,
): Z {
  const ohne = mitZuordnung({ ...zeile, accountCode }, 'shareholderId', '');
  return mitEinzigerPerson(mitZuordnung(ohne, 'assetId', ''), catalog, zuordnungen);
}

const FELDER = {
  GESELLSCHAFTER: {
    feld: 'shareholderId',
    liste: 'gesellschafter',
    label: 'Gesellschafter bzw. Inhaber',
    leer: 'Für diesen Mandanten ist noch kein Gesellschafter bzw. Inhaber erfasst.',
    ohneRecht: 'Erfassen kann ihn, wer die Buchhaltung verwalten darf.',
    anlegen: 'Gesellschafter bzw. Inhaber erfassen',
    // Eine Person wird einmal erfasst; der Weg steht nur an der leeren Liste.
    immer: false,
  },
  ANLAGEGUT: {
    feld: 'assetId',
    liste: 'anlagen',
    label: 'Anlagegut',
    leer: 'Für diesen Betrieb ist noch kein Anlagegut angelegt.',
    ohneRecht: 'Anlegen kann es, wer buchen darf.',
    anlegen: 'Anlagegut anlegen',
    // Jeder Kauf braucht sein eigenes Anlagegut.
    immer: true,
  },
} as const;

/** Hilfe neben der Auswahl: wenn sie leer ist oder der nächste Kauf ein Anlagegut braucht. */
function brauchtHilfe(noetig: keyof typeof FELDER, { wege, ...listen }: Zuordnungen): boolean {
  const { liste, immer } = FELDER[noetig];
  return !listen[liste]?.length || (immer && wege[liste] !== null);
}

/**
 * Was neben der Auswahl steht: warum sie leer ist, der Weg zum Anlegen und das
 * Nachladen. Der Link öffnet einen neuen Tab, damit die Eingaben der Buchung stehen
 * bleiben; „Liste neu laden“ holt das Angelegte, ohne sie zu verwerfen (FP-L1-N06).
 */
function ZuordnungHilfe({
  id,
  noetig,
  zuordnungen,
}: {
  id: string;
  noetig: keyof typeof FELDER;
  zuordnungen: Zuordnungen;
}) {
  const router = useRouter();
  const [laedt, startTransition] = useTransition();
  const { liste, leer, ohneRecht, anlegen } = FELDER[noetig];
  const auswahl = zuordnungen[liste];
  const weg = zuordnungen.wege[liste];
  return (
    <div id={id} className="mt-1 space-y-1 text-xs text-muted">
      {auswahl === null ? <p>Die Liste konnte nicht geladen werden.</p> : null}
      {auswahl?.length === 0 ? <p>{weg ? leer : `${leer} ${ohneRecht}`}</p> : null}
      <p className="flex flex-wrap gap-x-3 gap-y-1">
        {auswahl !== null && weg ? (
          <Link className="underline" href={weg} target="_blank">
            {anlegen} (neuer Tab)
          </Link>
        ) : null}
        <button
          type="button"
          className="underline"
          disabled={laedt}
          onClick={() => startTransition(() => router.refresh())}
        >
          {laedt ? 'Liste wird geladen …' : 'Liste neu laden'}
        </button>
      </p>
    </div>
  );
}

export function ZuordnungFeld<Z extends Zeile>({
  id,
  zeile,
  catalog,
  zuordnungen,
  disabled,
  zusatz = '',
  onChange,
}: {
  id: string;
  zeile: Z;
  catalog: Buchungskatalog;
  zuordnungen: Zuordnungen;
  disabled: boolean;
  /** Zusatz der Beschriftung, z. B. „Zeile 2“. */
  zusatz?: string;
  onChange: (next: Z) => void;
}) {
  const noetig = noetigeZuordnung(catalog, zeile.accountCode);
  if (noetig === null) return null;
  const { feld, liste, label } = FELDER[noetig];
  const auswahl = zuordnungen[liste];
  const wert = zeile[feld] ?? '';
  const hilfe = !disabled && brauchtHilfe(noetig, zuordnungen) ? `${id}-hilfe` : null;
  return (
    <div className="min-w-0">
      <label className="label-sm" htmlFor={id}>
        {label}
        {zusatz}
        <select
          id={id}
          className="input mt-1"
          required
          disabled={disabled}
          aria-describedby={hilfe ?? undefined}
          value={wert}
          onChange={(event) => onChange(mitZuordnung(zeile, feld, event.target.value))}
        >
          <option value="">bitte wählen</option>
          {wert !== '' && !auswahl?.some((eintrag) => eintrag.id === wert) ? (
            <option value={wert}>bisherige Zuordnung</option>
          ) : null}
          {auswahl?.map((eintrag) => (
            <option key={eintrag.id} value={eintrag.id}>
              {eintrag.name}
            </option>
          ))}
        </select>
      </label>
      {hilfe ? <ZuordnungHilfe id={hilfe} noetig={noetig} zuordnungen={zuordnungen} /> : null}
    </div>
  );
}
