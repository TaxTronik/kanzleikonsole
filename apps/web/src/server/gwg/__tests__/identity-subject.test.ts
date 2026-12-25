import { describe, expect, it } from 'vitest';
import {
  displaySubjectKeyForAssignment,
  followSubjectKey,
  identityAssignmentForSubject,
  identityPersonState,
  identitySubjectRoleLabel,
  identitySubjectOptions,
  resolveIdentitySubject,
  selectableIdentitySubjectOptions,
  selectableSubjectKey,
  subjectKeyForAssignment,
  type IdentitySubjectSource,
} from '../identity-subject';

const source = {
  clientId: '22222222-2222-4222-8222-222222222222',
  clientName: 'Muster GbR',
  clientKind: 'PERSGES' as const,
  representatives: [
    { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', fullName: ' Anna   Muster ', position: 0 },
    { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', fullName: 'Anna Muster', position: 1 },
  ],
  beneficialOwners: [
    {
      id: '33333333-3333-4333-8333-333333333333',
      fullName: 'Anna Muster',
      birthDate: new Date('1988-05-06T00:00:00.000Z'),
    },
    {
      id: '44444444-4444-4444-8444-444444444444',
      fullName: 'Anna Muster',
      birthDate: new Date('1992-07-08T00:00:00.000Z'),
    },
  ],
};

describe('GwG-Identitaetspersonen', () => {
  it('behaelt gleichnamige Personen und Rollen als getrennte UUID-Auswahlen', () => {
    const options = identitySubjectOptions(source);

    expect(options).toHaveLength(4);
    expect(options.map((option) => option.key)).toEqual([
      'representative:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'representative:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'owner:33333333-3333-4333-8333-333333333333',
      'owner:44444444-4444-4444-8444-444444444444',
    ]);
    expect(options.slice(2).map((option) => identitySubjectRoleLabel(option))).toEqual([
      'wirtschaftlich berechtigt · geb. 06.05.1988 · Eintrag 1',
      'wirtschaftlich berechtigt · geb. 08.07.1992 · Eintrag 2',
    ]);
  });

  it('akzeptiert keinen frei erfundenen oder veralteten Browserwert', () => {
    expect(resolveIdentitySubject(source, 'owner:55555555-5555-4555-8555-555555555555')).toBeNull();
  });

  it('bildet eine ausdrücklich verknüpfte Doppelrolle als genau eine auswählbare Identität ab', () => {
    const linkedSource = {
      ...source,
      representatives: [
        {
          ...source.representatives[0]!,
          linkedBeneficialOwnerId: source.beneficialOwners[0]!.id,
        },
        source.representatives[1]!,
      ],
    };
    const allOptions = identitySubjectOptions(linkedSource);
    const selectable = selectableIdentitySubjectOptions(allOptions);
    const linkedRepresentative = selectable.find(
      (option) => option.key === `representative:${source.representatives[0]!.id}`,
    );

    expect(allOptions).toHaveLength(4);
    expect(selectable).toHaveLength(3);
    expect(linkedRepresentative).toMatchObject({
      name: 'Anna Muster',
      roles: ['VERTRETUNGSBERECHTIGT', 'WIRTSCHAFTLICH_BERECHTIGT'],
      linkedBeneficialOwnerId: source.beneficialOwners[0]!.id,
      birthDateLabel: '06.05.1988',
    });
    expect(
      resolveIdentitySubject(linkedSource, `owner:${source.beneficialOwners[0]!.id}`),
    ).toBeNull();
    expect(
      resolveIdentitySubject(linkedSource, `representative:${source.representatives[0]!.id}`),
    ).toMatchObject({ linkedBeneficialOwnerId: source.beneficialOwners[0]!.id });
    expect(
      displaySubjectKeyForAssignment(
        {
          naturalClientSubjectId: null,
          beneficialOwnerSubjectId: source.beneficialOwners[0]!.id,
          representativeSubjectId: null,
        },
        allOptions,
      ),
    ).toBe(`representative:${source.representatives[0]!.id}`);
    expect(
      displaySubjectKeyForAssignment(
        {
          naturalClientSubjectId: null,
          beneficialOwnerSubjectId: source.beneficialOwners[1]!.id,
          representativeSubjectId: null,
        },
        allOptions,
      ),
    ).toBe(`owner:${source.beneficialOwners[1]!.id}`);
  });

  // Fachkatalog: GWG-REPRESENTATIVE-AUTHORITY-001
  it('führt die Kennung einer Person nur über ihre gespeicherte Verknüpfung mit', () => {
    const [berechtigt, zweite] = source.beneficialOwners;
    const [vertretung, gleichnamig] = source.representatives;
    const ohne = identitySubjectOptions(source);
    const verknuepft = identitySubjectOptions({
      ...source,
      representatives: [{ ...vertretung!, linkedBeneficialOwnerId: berechtigt!.id }, gleichnamig!],
    });
    const nurBerechtigt = identitySubjectOptions({ ...source, representatives: [] });
    const vertreterKey = `representative:${vertretung!.id}`;
    const ownerKey = `owner:${berechtigt!.id}`;

    expect(selectableSubjectKey(ownerKey, verknuepft)).toBe(vertreterKey);
    expect(selectableSubjectKey(ownerKey, ohne)).toBe(ownerKey);
    expect(selectableSubjectKey(ownerKey, [])).toBeNull();

    expect(followSubjectKey(ownerKey, ohne, verknuepft)).toBe(vertreterKey);
    expect(followSubjectKey(vertreterKey, verknuepft, nurBerechtigt)).toBe(ownerKey);
    // Gleicher Name ohne Verknüpfung ist nicht dieselbe Person.
    expect(followSubjectKey(vertreterKey, ohne, nurBerechtigt)).toBeNull();
    expect(followSubjectKey(`representative:${gleichnamig!.id}`, verknuepft, nurBerechtigt)).toBe(
      null,
    );
    expect(followSubjectKey(`owner:${zweite!.id}`, ohne, verknuepft)).toBe(`owner:${zweite!.id}`);
  });

  it('bietet bei natuerlichen Personen ausschliesslich den Mandanten selbst an', () => {
    expect(
      identitySubjectOptions({
        ...source,
        clientName: 'Anna Muster',
        clientKind: 'NATPERS',
      }),
    ).toEqual([
      {
        key: 'client:22222222-2222-4222-8222-222222222222',
        id: '22222222-2222-4222-8222-222222222222',
        kind: 'NATURAL_CLIENT',
        name: 'Anna Muster',
        roles: ['MANDANT'],
        personState: expect.any(String),
      },
    ]);
  });

  // GWG-IDENTIFICATION-EVIDENCE-001: Die Seite zeigt beim Mandanten alle erfassten Personen.
  it('nennt im Personenstand natuerlicher Mandanten die erfassten Personenangaben', () => {
    const [erste, zweite] = source.beneficialOwners;
    const personState = (beneficialOwners: IdentitySubjectSource['beneficialOwners']) =>
      identitySubjectOptions({
        ...source,
        clientName: 'Anna Muster',
        clientKind: 'NATPERS',
        beneficialOwners,
      })[0]!.personState;

    const ohne = personState([]);
    const beide = personState([erste!, zweite!]);
    expect(ohne).toBe(identityPersonState({ fullName: 'Anna Muster' }));
    expect(beide).not.toBe(ohne);
    expect(personState([zweite!, erste!])).toBe(beide);
    expect(personState([{ ...erste!, birthPlace: 'Hamburg' }, zweite!])).not.toBe(beide);
    // Browser senden einen Zeilenumbruch in versteckten Feldern als CRLF.
    expect(beide).not.toMatch(/[\r\n]/);
  });

  it('uebersetzt die Auswahl in genau einen persistierten Fremdschluessel', () => {
    const representative = resolveIdentitySubject(
      source,
      'representative:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    )!;
    const assignment = identityAssignmentForSubject(representative);

    expect(assignment).toEqual({
      naturalClientSubjectId: null,
      beneficialOwnerSubjectId: null,
      representativeSubjectId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    });
    expect(subjectKeyForAssignment(assignment)).toBe(
      'representative:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    );
  });
});
