// =============================================================================
// Mini-CA für RFC-3161-Tests: Zertifikate und TimeStampResp-Tokens mit frei
// wählbarer genTime, Gültigkeit, EKU und ESS-Bindung.
//
// Genutzt vom Fixture-Generator (scripts/gen-tsa-fixtures.ts) und von Tests, die
// ein Token zur Laufzeit an einen erst dort bekannten Payload binden müssen.
// =============================================================================

import { webcrypto, createHash } from 'node:crypto';
import * as asn1js from 'asn1js';
import {
  Certificate,
  AttributeTypeAndValue,
  Extension,
  BasicConstraints,
  ExtKeyUsage,
  AlgorithmIdentifier,
  TSTInfo,
  MessageImprint,
  SignedData,
  SignerInfo,
  IssuerAndSerialNumber,
  EncapsulatedContentInfo,
  ContentInfo,
  TimeStampResp,
  PKIStatusInfo,
  Attribute,
  SignedAndUnsignedAttributes,
  CryptoEngine,
  setEngine,
} from 'pkijs';

const crypto = webcrypto;
type CryptoKey = webcrypto.CryptoKey;
type CryptoKeyPair = webcrypto.CryptoKeyPair;
setEngine(
  'gen',
  new CryptoEngine({ name: 'gen', crypto }) as unknown as Parameters<typeof setEngine>[1],
);

const SHA256_OID = '2.16.840.1.101.3.4.2.1';
export const EKU_TIMESTAMPING = '1.3.6.1.5.5.7.3.8';
export const EKU_CODESIGNING = '1.3.6.1.5.5.7.3.3';

function ab(u: Uint8Array): ArrayBuffer {
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
}

export async function genRsa(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  ) as Promise<CryptoKeyPair>;
}

export interface CertOpts {
  subjectCN: string;
  issuerCN: string;
  subjectPublicKey: CryptoKey;
  issuerPrivateKey: CryptoKey;
  isCa: boolean;
  eku?: string[];
  ekuCritical?: boolean;
  notBefore: Date;
  notAfter: Date;
  serial: number;
}

export async function makeCert(o: CertOpts): Promise<Certificate> {
  const cert = new Certificate();
  cert.version = 2;
  cert.serialNumber = new asn1js.Integer({ value: o.serial });
  cert.issuer.typesAndValues.push(
    new AttributeTypeAndValue({
      type: '2.5.4.3',
      value: new asn1js.Utf8String({ value: o.issuerCN }),
    }),
  );
  cert.subject.typesAndValues.push(
    new AttributeTypeAndValue({
      type: '2.5.4.3',
      value: new asn1js.Utf8String({ value: o.subjectCN }),
    }),
  );
  cert.notBefore.value = o.notBefore;
  cert.notAfter.value = o.notAfter;
  await cert.subjectPublicKeyInfo.importKey(o.subjectPublicKey);
  cert.extensions = [];
  const bc = new BasicConstraints({ cA: o.isCa });
  cert.extensions.push(
    new Extension({
      extnID: '2.5.29.19',
      critical: true,
      extnValue: bc.toSchema().toBER(false),
      parsedValue: bc,
    }),
  );
  if (o.eku) {
    const eku = new ExtKeyUsage({ keyPurposes: o.eku });
    cert.extensions.push(
      new Extension({
        extnID: '2.5.29.37',
        critical: !!o.ekuCritical,
        extnValue: eku.toSchema().toBER(false),
        parsedValue: eku,
      }),
    );
  }
  await cert.sign(o.issuerPrivateKey, 'SHA-256');
  return cert;
}

/** ESS-Bindung signingCertificateV2 (RFC 5035) eines Tokens. */
export interface EssOptions {
  /** hashAlgorithm der ESSCertIDv2; ohne Angabe gilt der DER-DEFAULT SHA-256. */
  hash?: { oid: string; digest: string };
  /** Abweichender certHash, z. B. für ein ausgetauschtes Zertifikat. */
  certHash?: Uint8Array;
}

/** `ess: null` lässt die signierten Attribute samt ESS-Bindung weg. */
export async function makeToken(
  leafCert: Certificate,
  leafKey: CryptoKey,
  payload: Uint8Array,
  genTime: Date,
  serial: number,
  ess: EssOptions | null = {},
): Promise<Uint8Array> {
  const imprint = new Uint8Array(createHash('sha256').update(payload).digest());
  const tstInfo = new TSTInfo({
    version: 1,
    policy: '1.2.3.4.1',
    messageImprint: new MessageImprint({
      hashAlgorithm: new AlgorithmIdentifier({
        algorithmId: SHA256_OID,
        algorithmParams: new asn1js.Null(),
      }),
      hashedMessage: new asn1js.OctetString({ valueHex: ab(imprint) }),
    }),
    serialNumber: new asn1js.Integer({ value: serial }),
    genTime,
  });
  const tstDer = tstInfo.toSchema().toBER(false);

  // Signierte Attribute wie ein echtes TSA-Token: content-type, signing-time,
  // message-digest (über den eContent-Wert) UND die ESS-Bindung signingCertificateV2.
  const messageDigest = await crypto.subtle.digest('SHA-256', tstDer);
  const certDer = leafCert.toSchema().toBER(false);
  const certHash =
    ess?.certHash ??
    createHash(ess?.hash?.digest ?? 'sha256')
      .update(Buffer.from(certDer))
      .digest();
  const essCertIdV2 = new asn1js.Sequence({
    value: [
      ...(ess?.hash
        ? [
            new asn1js.Sequence({
              value: [new asn1js.ObjectIdentifier({ value: ess.hash.oid })],
            }),
          ]
        : []),
      new asn1js.OctetString({ valueHex: ab(new Uint8Array(certHash)) }),
    ],
  });
  const signingCertV2 = new asn1js.Sequence({
    value: [new asn1js.Sequence({ value: [essCertIdV2] })],
  });

  const signedAttrs = ess
    ? new SignedAndUnsignedAttributes({
        type: 0,
        attributes: [
          new Attribute({
            type: '1.2.840.113549.1.9.3',
            values: [new asn1js.ObjectIdentifier({ value: '1.2.840.113549.1.9.16.1.4' })],
          }),
          new Attribute({
            type: '1.2.840.113549.1.9.5',
            values: [new asn1js.UTCTime({ valueDate: genTime })],
          }),
          new Attribute({
            type: '1.2.840.113549.1.9.4',
            values: [new asn1js.OctetString({ valueHex: messageDigest })],
          }),
          new Attribute({ type: '1.2.840.113549.1.9.16.2.47', values: [signingCertV2] }),
        ],
      })
    : undefined;

  const signerInfo = signedAttrs
    ? new SignerInfo({
        version: 1,
        sid: new IssuerAndSerialNumber({
          issuer: leafCert.issuer,
          serialNumber: leafCert.serialNumber,
        }),
        signedAttrs,
      })
    : new SignerInfo({
        version: 1,
        sid: new IssuerAndSerialNumber({
          issuer: leafCert.issuer,
          serialNumber: leafCert.serialNumber,
        }),
      });

  const signedData = new SignedData({
    version: 3,
    encapContentInfo: new EncapsulatedContentInfo({
      eContentType: '1.2.840.113549.1.9.16.1.4', // id-ct-TSTInfo
      eContent: new asn1js.OctetString({ valueHex: tstDer }),
    }),
    signerInfos: [signerInfo],
    certificates: [leafCert],
  });
  await signedData.sign(leafKey, 0, 'SHA-256');
  // pkijs' EncapsulatedContentInfo chunkt eContent IMMER zu einer konstruierten
  // OCTET STRING (kein disableSplit) — und scheitert dann an seinem eigenen
  // verify(). Echte TSAs liefern primitiv. Nach dem Signieren (Signatur ist über
  // den eContent-WERT, nicht die Hülle) auf primitiv zurücksetzen.
  (signedData.encapContentInfo as unknown as { eContent: asn1js.OctetString }).eContent =
    new asn1js.OctetString({ valueHex: tstDer });

  const cms = new ContentInfo({
    contentType: '1.2.840.113549.1.7.2',
    content: signedData.toSchema(true),
  });
  const resp = new TimeStampResp({ status: new PKIStatusInfo({ status: 0 }), timeStampToken: cms });
  return new Uint8Array(resp.toSchema().toBER(false));
}

export function toPem(cert: Certificate): string {
  const der = Buffer.from(cert.toSchema(true).toBER(false));
  const b64 = (der.toString('base64').match(/.{1,64}/g) ?? []).join('\n');
  return `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;
}

export interface MiniTsa {
  /** Trust-Root der Mini-CA (PEM). */
  rootPem: string;
  /** Gültiges TimeStampResp-Token über `payload`. */
  token(payload: Uint8Array, ess?: EssOptions): Promise<Uint8Array>;
}

/** Eigene Mini-CA mit einem gültigen TSA-Zertifikat. */
export async function createMiniTsa(): Promise<MiniTsa> {
  const wide = {
    notBefore: new Date('2015-01-01T00:00:00Z'),
    notAfter: new Date('2045-01-01T00:00:00Z'),
  };
  const root = await genRsa();
  const rootCert = await makeCert({
    subjectCN: 'taxtronik Test Root CA',
    issuerCN: 'taxtronik Test Root CA',
    subjectPublicKey: root.publicKey,
    issuerPrivateKey: root.privateKey,
    isCa: true,
    serial: 1,
    ...wide,
  });
  const leaf = await genRsa();
  const leafCert = await makeCert({
    subjectCN: 'taxtronik Test TSA',
    issuerCN: 'taxtronik Test Root CA',
    subjectPublicKey: leaf.publicKey,
    issuerPrivateKey: root.privateKey,
    isCa: false,
    eku: [EKU_TIMESTAMPING],
    ekuCritical: true,
    serial: 2,
    ...wide,
  });
  let serial = 1000;
  return {
    rootPem: toPem(rootCert),
    token: (payload, ess) =>
      makeToken(leafCert, leaf.privateKey, payload, new Date(), ++serial, ess),
  };
}
