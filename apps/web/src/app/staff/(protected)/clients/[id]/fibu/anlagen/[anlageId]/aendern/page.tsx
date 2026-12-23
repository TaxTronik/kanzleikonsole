// =============================================================================
// Anlagegut ändern (C2, C4, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001, FIBU-DIENST-001 (Konsole); im Dienst FIBU-AFA-001
// (ungeprüfte Entwürfe)
//
// Das Formular zeigt alle gespeicherten Angaben, denn `anlageAendern` ersetzt sie
// zusammen. Nach einem Abgang und nach der Stilllegung nimmt fibu keine Änderung an;
// die Seite sagt dann, was zuerst zu tun ist.
// =============================================================================

import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { berlinerKalendertag } from '@taxtronik/fibu-contract/anzeige';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { notFoundUnlessUuid } from '@/lib/page-uuid';
import { fibuLesen, fibuMandantSeite } from '@/server/fibu/seite';
import {
  FibuDraftNotice,
  FibuFrame,
  FibuMandantZustand,
  FibuNoPermission,
  fibuHref,
  fibuRechte,
} from '../../../_components/fibu-frame';
import { AnlageAendernForm } from '../../anlage-form';
import { belegvorratLesen } from '../../belegvorrat';

const TITEL = 'Anlagegut ändern';

export default async function FibuEditAssetPage({
  params,
}: {
  params: Promise<{ id: string; anlageId: string }>;
}) {
  const { id, anlageId } = await params;
  const seite = await fibuMandantSeite(id);
  notFoundUnlessUuid(anlageId);
  if (!seite.ok) {
    return (
      <FibuMandantZustand clientId={id} section="anlagen" title={TITEL} zustand={seite.zustand} />
    );
  }
  const { mandant } = seite;
  const rechte = fibuRechte(seite.akteur);
  const zurueck = fibuHref(id, `anlagen/${anlageId.toLowerCase()}`);
  const rahmen = (inhalt: ReactNode, titel = TITEL) => (
    <FibuFrame
      clientId={id}
      clientName={mandant.name}
      section="anlagen"
      title={titel}
      actions={
        <Link className="btn-secondary" href={zurueck}>
          Zurück zum Anlagegut
        </Link>
      }
    >
      {inhalt}
    </FibuFrame>
  );
  if (!rechte.any) return rahmen(<FibuNoPermission />);
  if (!rechte.book) {
    return rahmen(<p className="alert-info">Anlagegüter ändern kann, wer buchen darf.</p>);
  }
  const antwort = await fibuLesen(seite, ENDPUNKTE.anlageLesen, {
    params: { anlageId: anlageId.toLowerCase() },
  });
  if (!antwort.ok) {
    return (
      <FibuMandantZustand
        clientId={id}
        clientName={mandant.name}
        section="anlagen"
        title={TITEL}
        zustand={antwort.zustand}
      />
    );
  }
  const { lines: _plan, ...anlage } = antwort.daten;
  const titel = `${anlage.inventoryNumber} ${anlage.name} ändern`;
  if (anlage.retiredAt !== null || anlage.disposal !== null) {
    return rahmen(
      <p className="alert-info" role="status">
        {anlage.retiredAt !== null
          ? 'Dieses Anlagegut ist stillgelegt und lässt sich nicht mehr ändern.'
          : 'Für dieses Anlagegut ist ein Abgang erfasst. War er ein Irrtum, widerrufen Sie ihn zuerst; danach lassen sich die Angaben ändern.'}
      </p>,
      titel,
    );
  }
  return rahmen(
    <>
      <p className="alert-info-sm">
        Beim Speichern wird der AfA-Plan neu berechnet. Ist AfA schon gebucht, die sich dadurch
        ändern würde, löschen Sie zuerst den Entwurf oder stornieren Sie die Buchung.
      </p>
      <AnlageAendernForm
        clientId={id}
        anlage={anlage}
        belege={await belegvorratLesen(seite, anlage.sourceDocumentId)}
        heute={berlinerKalendertag()}
        leitung={rechte.lead}
      />
      <FibuDraftNotice />
    </>,
    titel,
  );
}
