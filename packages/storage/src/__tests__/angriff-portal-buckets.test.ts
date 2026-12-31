// Was der S3-Zugang des Portals erreicht (infra/scripts/seaweedfs-s3.template.json).
// ADR 0005 und ADR 0027 sagen zu, dass ein übernommenes Portal keine internen Dokumente des
// Personals erreicht und nichts überschreibt oder löscht. Das hängt allein daran, in welchem
// Bucket sie liegen. Dass SeaweedFS die Regeln so durchsetzt, belegt scripts/s3-zugaenge.ts.
// Fachkatalog: DOC-OBJECT-LOCK-001, ACCESS-TENANT-RLS-001
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getBucketForTier } from '../client';
import { classificationToTier } from '../tiers';

interface Regel {
  Effect: string;
  Action: string[];
  Resource: string[];
}
const vorlage = JSON.parse(
  readFileSync(
    new URL('../../../../infra/scripts/seaweedfs-s3.template.json', import.meta.url),
    'utf8',
  ),
) as {
  identities: { name: string; actions: string[]; policyNames?: string[] }[];
  policies: { name: string; content: string }[];
};

const zugang = vorlage.identities.find(({ name }) => name === 'portal')!;
const regeln = vorlage.policies
  .filter(({ name }) => zugang.policyNames?.includes(name))
  .flatMap(({ content }) => (JSON.parse(content) as { Statement: Regel[] }).Statement);
const erlaubt = regeln.filter(({ Effect }) => Effect === 'Allow');
/** Rechte des Portals an einem Bucket. */
const rechte = (bucket: string) =>
  erlaubt
    .filter(({ Resource }) =>
      Resource.some((ziel) => ziel.replace('arn:aws:s3:::', '').split('/')[0] === bucket),
    )
    .flatMap(({ Action }) => Action);

describe('Buckets, die ein übernommenes Portal erreicht', () => {
  it('nennt jedes Recht in einer Regel mit Schlüsselbereich', () => {
    expect(zugang.actions).toEqual([]);
    expect(erlaubt).not.toHaveLength(0);
    for (const { Resource } of erlaubt) {
      for (const ziel of Resource) expect(ziel).toMatch(/^arn:aws:s3:::[a-z]+\/tenants\//);
    }
  });

  it.each([
    ['STAFF_PRIVATE', 'Intern'],
    ['PERSONNEL', 'Personal'],
  ])('%s („%s“) liegt in keinem davon', (klassifikation) => {
    const bucket = getBucketForTier(classificationToTier(klassifikation), klassifikation);
    expect(rechte(bucket)).toEqual([]);
  });

  it.each(['NONE', 'GOBD', 'GWG'] as const)(
    'liest Dokumente der Stufe %s nur, überschreibt und löscht sie nicht',
    (stufe) => {
      expect(rechte(getBucketForTier(stufe)).sort()).toEqual([
        's3:GetObject',
        's3:GetObjectVersion',
      ]);
    },
  );

  it('legt nur im Eingang ab und liest dort nichts zurück', () => {
    expect(rechte('eingang')).toEqual(['s3:PutObject']);
    expect(rechte('backups')).toEqual([]);
  });

  it('legt im Eingang nichts ab, was in keiner Liste steht', () => {
    expect(regeln.filter(({ Effect }) => Effect === 'Deny')).toEqual([
      {
        Effect: 'Deny',
        Action: ['s3:PutObject'],
        Resource: ['arn:aws:s3:::eingang/*/.*', 'arn:aws:s3:::eingang/*.versions/*'],
      },
      {
        Effect: 'Deny',
        Action: ['s3:CreateMultipartUpload'],
        Resource: ['arn:aws:s3:::eingang/*'],
      },
    ]);
  });
});
