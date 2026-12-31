// Fachkatalog: DOC-OBJECT-LOCK-001, ACCESS-TENANT-RLS-001
//
// Der S3-Zugang des Portals gilt je Bucket und Schlüsselbereich
// (infra/scripts/seaweedfs-s3.template.json). ADR 0005 und ADR 0027 sagen zu, dass ein
// übernommenes Portal keine internen Dokumente des Personals erreicht. Das hängt allein
// daran, in welchem Bucket sie liegen.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getBucketForTier } from '../client';
import { classificationToTier } from '../tiers';

const vorlage = readFileSync(
  new URL('../../../../infra/scripts/seaweedfs-s3.template.json', import.meta.url),
  'utf8',
);
const { identities, policies } = JSON.parse(vorlage) as {
  identities: { name: string; actions: string[]; policyNames?: string[] }[];
  policies: { name: string; content: string }[];
};
const portal = identities.find(({ name }) => name === 'portal')!;
/** Rechte des Portals an einem Bucket, ob als Aktion oder als Regel vergeben. */
const rechteAn = (bucket: string) => [
  ...portal.actions.filter((recht) => recht.endsWith(`:${bucket}`)),
  ...policies
    .filter(({ name }) => portal.policyNames?.includes(name))
    .flatMap(
      ({ content }) =>
        (JSON.parse(content) as { Statement: { Action: string[]; Resource: string[] }[] })
          .Statement,
    )
    .filter(({ Resource }) => Resource.some((ziel) => ziel.startsWith(`arn:aws:s3:::${bucket}/`)))
    .flatMap(({ Action }) => Action),
];

describe('Buckets, die ein übernommenes Portal erreicht', () => {
  it.each([
    ['STAFF_PRIVATE', 'Intern'],
    ['PERSONNEL', 'Personal'],
  ])('%s („%s“) liegt in keinem davon', (klassifikation) => {
    const bucket = getBucketForTier(classificationToTier(klassifikation), klassifikation);
    expect(rechteAn(bucket)).toEqual([]);
  });

  it.each(['NONE', 'GWG', 'GOBD'] as const)('sind für Dateien der Stufe %s nur lesbar', (tier) => {
    expect(rechteAn(getBucketForTier(tier))).toEqual(['s3:GetObject', 's3:GetObjectVersion']);
  });
});
