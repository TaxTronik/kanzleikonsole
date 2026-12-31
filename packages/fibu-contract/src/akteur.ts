// =============================================================================
// Akteursbestätigung der Kanzleikonsole für fibu (ADR 0001 §3.1, §3.2)
// Fachkatalog: FIBU-POST-STEPUP-001, FIBU-POST-FOUREYES-001,
// FIBU-AUDITOR-ACCESS-001, FIBU-PORTAL-001 (ungeprüfte Entwürfe)
//
// Wie beim Tax-CMS signiert die Konsole je Anfrage ein kurzlebiges
// Ed25519-Token (kompakte JWS, `typ fibu-akteur+jwt`, `kid`), fibu prüft es und
// leitet daraus den Akteur ab. Dieses Modul ist der fibu-eigene Teil:
// Claims-Schema (strikt), Grenzen, Akteurstypen und das Profil
// `AKTEUR_PROFIL`. Header, Anfragebindung, Signieren und Prüfen kommen
// unverändert aus dem Tax-CMS (vendort, `basis/akteur-jws.ts`); `signatur.ts`
// bindet sie an dieses Profil. Die Grenzen für Lebensdauer, Vorlauf und Größe
// sind dieselben wie im Tax-CMS.
// =============================================================================

import { z } from 'zod';
import {
  AnfrageBindungSchema,
  KidSchema,
  akteurHeaderSchema,
  akteurProfil,
  base64urlSchema,
} from './basis/akteur-jws';
import { einzeilig } from './basis/zeichen';
import { STP_AKTION_SCHLUESSEL, STP_MAX_ALTER_S, type StpAktion } from './erneute-anmeldung';

export const AKTEUR_HEADER = 'x-fibu-akteur';
export const AKTEUR_TYP = 'fibu-akteur+jwt';
export const AKTEUR_ISSUER = 'kanzleikonsole';
export const AKTEUR_AUDIENCE = 'fibu';
/** Höchste Lebensdauer einer Bestätigung (exp - iat) in Sekunden (wie Tax-CMS). */
export const AKTEUR_MAX_LEBENSDAUER_S = 120;
/** Erlaubte Abweichung von iat in die Zukunft, in Sekunden (wie Tax-CMS). */
export const AKTEUR_MAX_VORLAUF_S = 30;
/** Höchste Größe des kompakten Tokens in Bytes (wie Tax-CMS). */
export const AKTEUR_MAX_BYTES = 4096;

/**
 * Akteursarten (ADR 0001 §3.1):
 *
 *   KANZLEI  Person der Kanzlei (StaffUser der Konsole) mit fibu-Rechten
 *   MANDANT  Kontakt des Mandanten im Portal (taxone)
 *   PRUEFER  Prüferkonto der Konsole (`account_kind` Prüfer); was es sehen
 *            darf, bestimmt allein die Prüferfreigabe in fibu
 *   SYSTEM   Dienstnutzer der Konsole je Tenant (Worker: Abholung, Belege);
 *            keine Person, keine Rechte, kein Mandantenbezug
 */
export const AKTEUR_ARTEN = ['KANZLEI', 'MANDANT', 'PRUEFER', 'SYSTEM'] as const;
export type AkteurArt = (typeof AKTEUR_ARTEN)[number];

/**
 * Akteursarten, die ein Schlüssel nur allein bestätigen darf (ADR 0001, Nachtrag
 * vom 29. Dezember 2026): Der Schlüssel des Portals bestätigt Kontakte des
 * Mandanten und sonst niemanden.
 */
export const ARTEN_NUR_ALLEIN = ['MANDANT'] as const satisfies readonly AkteurArt[];

/**
 * Endpunkte ohne Akteursbestätigung (`health`) stehen nur Aufrufern offen, deren
 * Schlüssel eine dieser Arten bestätigen darf, also nicht dem Portal.
 */
export const ARTEN_OHNE_BESTAETIGUNG = [
  'KANZLEI',
  'SYSTEM',
] as const satisfies readonly AkteurArt[];

/**
 * fibu-Rechte einer Kanzleiperson, abgeleitet aus den Berechtigungen der
 * Konsole. Reihenfolge ist zugleich die kanonische Reihenfolge im Claim.
 */
export const RECHTE = ['buchen', 'festschreiben', 'verwalten'] as const;
export type Recht = (typeof RECHTE)[number];

/** Abbildung der Konsole-Berechtigungen auf `rechte` (ADR 0001 §3.1). */
export const RECHT_AUS_BERECHTIGUNG = Object.freeze({
  FIBU_BOOK: 'buchen',
  FIBU_POST: 'festschreiben',
  FIBU_ADMIN: 'verwalten',
} as const satisfies Record<string, Recht>);

const uuid = z.uuid();
/** Nil-UUID: als Tenant nie gültig (wie im Tax-CMS). */
const NIL_UUID = '00000000-0000-0000-0000-000000000000';
const TenantSchema = uuid.refine((s) => s !== NIL_UUID, 'Nil-UUID ist kein Tenant');

/**
 * Anzeigename (`nam`): einzeilig nach der Zeichenregel des Tax-CMS-Vertrags
 * (vendort, `basis/zeichen.ts`). Er steht im Prüfpfad von fibu und muss dort
 * byte-gleich bleiben.
 */
export const AkteurNameSchema = einzeilig(1, 200);

/** Header der fibu-Bestätigung: `alg EdDSA`, `typ fibu-akteur+jwt`, `kid`. */
export const AkteurHeaderSchema = akteurHeaderSchema(AKTEUR_TYP);

/** Kid und Bindung an genau eine Anfrage: unverändert aus dem Tax-CMS. */
export { AnfrageBindungSchema, KidSchema };

/**
 * Erneute Anmeldung (`stp`), von der Konsole geprüft und verbraucht:
 * Aktion, ID der verbrauchten Freigabe und Zeitpunkt der erneuten Anmeldung
 * (Unix-Sekunden). fibu nimmt jede `gid` nur einmal an.
 */
export const ErneuteAnmeldungClaimSchema = z
  .object({
    akt: z.enum(STP_AKTION_SCHLUESSEL as [StpAktion, ...StpAktion[]]),
    gid: uuid,
    zt: z.number().int().positive(),
  })
  .strict();

export const AkteurClaimsSchema = z
  .object({
    iss: z.literal(AKTEUR_ISSUER),
    aud: z.literal(AKTEUR_AUDIENCE),
    iat: z.number().int().positive(),
    exp: z.number().int().positive(),
    jti: base64urlSchema(22, 64),
    tnt: TenantSchema,
    sub: uuid,
    knd: z.enum(AKTEUR_ARTEN),
    nam: AkteurNameSchema,
    /** Mandant, auf den die Konsole den Zugriff bestätigt hat (`canStaffAccessClientTx`). */
    cli: z.object({ id: uuid }).strict().optional(),
    /** fibu-Rechte (nur KANZLEI), eindeutig und in der Reihenfolge von `RECHTE`. */
    rechte: z.array(z.enum(RECHTE)).max(RECHTE.length).optional(),
    /** Leitung (ADMIN oder PARTNER der Konsole): Ausnahme im Vier-Augen-Prinzip. */
    ltg: z.boolean().optional(),
    stp: ErneuteAnmeldungClaimSchema.optional(),
    /** Prüferfreigabe, an die diese Anfrage gebunden ist (nur PRUEFER). */
    pfg: uuid.optional(),
    req: AnfrageBindungSchema,
  })
  .strict()
  .superRefine((c, ctx) => {
    const fehler = (pfad: string, meldung: string) =>
      ctx.addIssue({ code: 'custom', path: [pfad], message: meldung });

    if (c.knd === 'KANZLEI') {
      if (!c.rechte) fehler('rechte', 'rechte ist für KANZLEI Pflicht');
      if (c.ltg === undefined) fehler('ltg', 'ltg ist für KANZLEI Pflicht');
    } else {
      if (c.rechte) fehler('rechte', 'rechte nur für KANZLEI');
      if (c.ltg !== undefined) fehler('ltg', 'ltg nur für KANZLEI');
      if (c.stp) fehler('stp', 'stp nur für KANZLEI');
    }
    if (c.knd === 'MANDANT' && !c.cli) fehler('cli', 'cli ist für MANDANT Pflicht');
    // Prüfer und Systemakteur haben keinen bestätigten Mandantenbezug: Den
    // Mandanten eines Prüfers bestimmt die Freigabe in fibu, der Systemakteur
    // erreicht keine Mandantenpfade (fail closed).
    if ((c.knd === 'PRUEFER' || c.knd === 'SYSTEM') && c.cli) {
      fehler('cli', `cli nicht für ${c.knd}`);
    }
    if (c.pfg !== undefined && c.knd !== 'PRUEFER') fehler('pfg', 'pfg nur für PRUEFER');

    if (c.rechte) {
      const kanonisch = RECHTE.filter((r) => c.rechte!.includes(r));
      if (kanonisch.length !== c.rechte.length || kanonisch.some((r, i) => r !== c.rechte![i])) {
        fehler('rechte', 'rechte eindeutig und in kanonischer Reihenfolge');
      }
    }
    if (c.stp) {
      if (c.stp.zt > c.iat) fehler('stp', 'erneute Anmeldung nach Ausstellung');
      else if (c.iat - c.stp.zt > STP_MAX_ALTER_S) fehler('stp', 'erneute Anmeldung zu alt');
    }
    if (c.exp <= c.iat) fehler('exp', 'exp ≤ iat');
    if (c.exp - c.iat > AKTEUR_MAX_LEBENSDAUER_S) fehler('exp', 'Lebensdauer zu lang');
  });

export type AkteurClaims = z.infer<typeof AkteurClaimsSchema>;

/**
 * Profil der fibu-Bestätigung für `signiereMitProfil` und `pruefeMitProfil`
 * (`basis/akteur-jws.ts`): `typ`, strenges Claims-Schema (mit Issuer,
 * Audience und Lebensdauer), die Akteursarten für die Schlüsselliste und die
 * Grenzen für Größe und Vorlauf.
 */
export const AKTEUR_PROFIL = akteurProfil<AkteurClaims>({
  typ: AKTEUR_TYP,
  claimsSchema: AkteurClaimsSchema,
  arten: AKTEUR_ARTEN,
  artenNurAllein: ARTEN_NUR_ALLEIN,
  maxBytes: AKTEUR_MAX_BYTES,
  maxVorlaufS: AKTEUR_MAX_VORLAUF_S,
});

/** Erneute Anmeldung, wie fibu sie aus `stp` übernimmt. */
export interface ErneuteAnmeldung {
  aktion: StpAktion;
  freigabeId: string;
  /** Zeitpunkt der erneuten Anmeldung in Unix-Sekunden. */
  zeitpunktS: number;
}

export interface KanzleiAkteur {
  art: 'KANZLEI';
  tenantId: string;
  id: string;
  name: string;
  rechte: readonly Recht[];
  leitung: boolean;
  /** Bestätigter Mandantenbezug oder `null` (mandantenübergreifende Pfade). */
  mandantId: string | null;
  erneuteAnmeldung: ErneuteAnmeldung | null;
}

export interface MandantAkteur {
  art: 'MANDANT';
  tenantId: string;
  id: string;
  name: string;
  mandantId: string;
}

export interface PrueferAkteur {
  art: 'PRUEFER';
  tenantId: string;
  id: string;
  name: string;
  /** Freigabe dieser Anfrage oder `null` (nur Liste der eigenen Freigaben). */
  freigabeId: string | null;
}

export interface SystemAkteur {
  art: 'SYSTEM';
  tenantId: string;
  id: string;
  name: string;
}

export type Akteur = KanzleiAkteur | MandantAkteur | PrueferAkteur | SystemAkteur;

export function akteurAusClaims(c: AkteurClaims): Akteur {
  switch (c.knd) {
    case 'KANZLEI':
      return {
        art: 'KANZLEI',
        tenantId: c.tnt,
        id: c.sub,
        name: c.nam,
        rechte: Object.freeze([...c.rechte!]),
        leitung: c.ltg!,
        mandantId: c.cli?.id ?? null,
        erneuteAnmeldung: c.stp
          ? { aktion: c.stp.akt, freigabeId: c.stp.gid, zeitpunktS: c.stp.zt }
          : null,
      };
    case 'MANDANT':
      return { art: 'MANDANT', tenantId: c.tnt, id: c.sub, name: c.nam, mandantId: c.cli!.id };
    case 'PRUEFER':
      return { art: 'PRUEFER', tenantId: c.tnt, id: c.sub, name: c.nam, freigabeId: c.pfg ?? null };
    case 'SYSTEM':
      return { art: 'SYSTEM', tenantId: c.tnt, id: c.sub, name: c.nam };
    default:
      // Unerreichbar mit geprüften Claims; fail closed statt einer Standardart.
      throw new Error('Akteursbestätigung: unbekannte Akteursart');
  }
}
