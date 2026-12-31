// Fachkatalog: GWG-PERSON-LINKS-001, GWG-REPRESENTATIVE-AUTHORITY-001, GWG-IDENTIFICATION-EVIDENCE-001
import { describe, expect, it } from 'vitest';
import type { IdentitySubjectOption } from '@/server/gwg/identity-subject';
import {
  followIdentityReviewSubjects,
  identityReviewHasUnsavedChanges,
  identityReviewSubjects,
  openIdentityReview,
  selectIdentityReviewSubject,
} from '../identity-review-state';

const berechtigt = (id: string, linkedRepresentativeId?: string): IdentitySubjectOption => ({
  key: `owner:${id}`,
  id,
  kind: 'BENEFICIAL_OWNER',
  name: 'Max Mustermann',
  roles: ['WIRTSCHAFTLICH_BERECHTIGT'],
  linkedRepresentativeId,
  personState: '',
});
const vertretung = (id: string, linkedBeneficialOwnerId?: string): IdentitySubjectOption => ({
  key: `representative:${id}`,
  id,
  kind: 'REPRESENTATIVE',
  name: 'Max Mustermann',
  roles: ['VERTRETUNGSBERECHTIGT'],
  linkedBeneficialOwnerId,
  personState: '',
});
const mandant: IdentitySubjectOption = {
  key: 'client:m',
  id: 'm',
  kind: 'NATURAL_CLIENT',
  name: 'Max Mustermann',
  roles: ['MANDANT'],
  personState: '',
};

const NUR_BERECHTIGT = [berechtigt('o'), berechtigt('x')];
const DOPPELROLLE = [vertretung('r', 'o'), berechtigt('o', 'r'), berechtigt('x')];

const satz = (assignedKey: string | null) =>
  openIdentityReview({
    revision: 'r1',
    value: {
      type: 'PERSONALAUSWEIS',
      number: '',
      issuedBy: '',
      issueDate: '',
      expiryDate: '',
      assignedKey,
      ownerName: 'Max Mustermann',
    },
  });

/** Auswahl nach einem Rollenwechsel; `chosen` ist vorher eigens gewählt. */
function nach(
  vorher: { assignedKey: string | null; chosen?: string; subjects: IdentitySubjectOption[] },
  subjects: IdentitySubjectOption[],
) {
  const offen = satz(vorher.assignedKey);
  const gewaehlt = vorher.chosen
    ? selectIdentityReviewSubject(offen, vorher.chosen, vorher.subjects)
    : offen;
  const state = followIdentityReviewSubjects(gewaehlt, vorher.subjects, subjects);
  return {
    auswahl: identityReviewSubjects(state, subjects).selectedKey,
    ungespeichert: identityReviewHasUnsavedChanges(state, subjects),
  };
}

describe('Zuordnung eines Ausweises beim Rollenwechsel', () => {
  // Der Ausweis bleibt auf der Owner-ID gespeichert; auswählbar ist die Vertretung.
  it('folgt der gespeicherten Person in ihre neue Rolle und zurück', () => {
    const gespeichert = { auswahl: 'representative:r', ungespeichert: false };
    expect(nach({ assignedKey: 'owner:o', subjects: NUR_BERECHTIGT }, DOPPELROLLE)).toEqual(
      gespeichert,
    );
    expect(nach({ assignedKey: 'owner:o', subjects: DOPPELROLLE }, NUR_BERECHTIGT)).toEqual({
      auswahl: 'owner:o',
      ungespeichert: false,
    });
  });

  it('verliert eine auf der Vertretung gespeicherte Zuordnung mit dieser Rolle', () => {
    const vorher = { assignedKey: 'representative:r', subjects: DOPPELROLLE };
    expect(nach(vorher, NUR_BERECHTIGT).auswahl).toBe('');
  });

  it('behält eine eigene Auswahl und führt sie beim Rollenwechsel mit', () => {
    const andere = { assignedKey: 'owner:o', chosen: 'owner:x', subjects: NUR_BERECHTIGT };
    expect(nach(andere, DOPPELROLLE)).toEqual({ auswahl: 'owner:x', ungespeichert: true });

    const gewaehlt = { assignedKey: 'owner:x', chosen: 'owner:o', subjects: NUR_BERECHTIGT };
    expect(nach(gewaehlt, DOPPELROLLE).auswahl).toBe('representative:r');
    const zurueck = { assignedKey: 'owner:x', chosen: 'representative:r', subjects: DOPPELROLLE };
    expect(nach(zurueck, NUR_BERECHTIGT).auswahl).toBe('owner:o');
  });

  it('nennt die gespeicherte Person nicht ungespeichert, wenn sie wieder gewählt wird', () => {
    const hin = selectIdentityReviewSubject(satz('owner:o'), 'owner:x', DOPPELROLLE);
    const zurueck = selectIdentityReviewSubject(hin, 'representative:r', DOPPELROLLE);
    expect(identityReviewHasUnsavedChanges(hin, DOPPELROLLE)).toBe(true);
    expect(identityReviewHasUnsavedChanges(zurueck, DOPPELROLLE)).toBe(false);
  });

  it('springt auf keine andere Person, wenn die gewählte nicht mehr erfasst ist', () => {
    const vorher = { assignedKey: 'owner:x', chosen: 'owner:o', subjects: NUR_BERECHTIGT };
    // Auch nicht auf die gespeicherte und einzige verbliebene.
    expect(nach(vorher, [berechtigt('x')])).toEqual({ auswahl: '', ungespeichert: true });
  });

  it('wählt bei einem nicht zugeordneten Satz nur den Mandanten selbst vor', () => {
    const einzige = [berechtigt('o')];
    expect(nach({ assignedKey: null, subjects: einzige }, einzige).auswahl).toBe('');
    expect(nach({ assignedKey: null, subjects: [mandant] }, [mandant])).toEqual({
      auswahl: 'client:m',
      ungespeichert: true,
    });
  });
});
