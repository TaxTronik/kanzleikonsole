// =============================================================================
// Typen des gemeinsamen Dienst-Clients. Die Verträge beschreiben ihre Endpunkte
// mit zod; hier steht nur, was der Client davon braucht, damit http-utils weder
// zod noch einen Vertrag kennt.
// =============================================================================

export interface Abweichung {
  readonly path: readonly PropertyKey[];
  readonly message: string;
}

/** Ein zod-Schema, soweit der Client es nutzt (Typen nach „Standard Schema“). */
export interface Schema {
  safeParse(
    wert: unknown,
  ): { success: true; data: unknown } | { success: false; error: { issues: Abweichung[] } };
  readonly '~standard': { readonly types?: { input: unknown; output: unknown } | undefined };
}

export type Eingang<S extends Schema> = NonNullable<S['~standard']['types']>['input'];
export type Ausgang<S extends Schema> = NonNullable<S['~standard']['types']>['output'];

export type DienstMethode = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type DienstQuery = Readonly<Record<string, string | undefined>>;

/** Eintrag eines Endpunktregisters. */
export interface DienstEndpunkt {
  readonly methode: DienstMethode;
  /** Muster unter `/v1/`, z. B. `/v1/mandanten/:mandantId/stapel/:stapelId`. */
  readonly pfad: string;
  /** Akteursbestätigung verlangt; `false` nur für `health`. */
  readonly akteur: boolean;
  /** Zugelassene Akteursarten (`knd`). */
  readonly akteure: readonly string[];
  readonly paramsSchema: Schema;
  readonly querySchema: Schema | null;
  readonly bodySchema: Schema | null;
  readonly antwortSchema: Schema;
  readonly erfolgStatus: number;
  /** Ohne Angabe (Register des Tax-CMS): JSON, sobald es ein `bodySchema` gibt. */
  readonly bodyArt?: 'json' | 'datei' | null;
  readonly antwortArt?: 'json' | 'datei';
  /** Ohne Angabe gelten die Grenzen des Profils bzw. des Clients. */
  readonly maxBodyBytes?: number;
  readonly antwortMaxBytes?: number | null;
  readonly zeitlimitMs?: number | null;
}

/** Was der Client an einem Akteur liest; alles Weitere prüft das Claims-Schema des Vertrags. */
export interface DienstAkteur {
  tnt: string;
  knd: string;
  cli?: { id: string } | undefined;
  pfg?: string | undefined;
}

/** `body` ist genau dann Pflicht, wenn der Endpunkt ein `bodySchema` hat. */
export type DienstBody<S extends Schema | null> = S extends Schema
  ? { body: Eingang<S> }
  : { body?: never };

/** Eingaben eines Aufrufs; Pfadparameter, Query und Body tragen die Typen ihrer Schemas. */
export type DienstEingabe<E extends DienstEndpunkt, A extends DienstAkteur> = DienstBody<
  E['bodySchema']
> & {
  params: Eingang<E['paramsSchema']>;
  query?: E['querySchema'] extends Schema ? Eingang<E['querySchema']> : never;
  /** Rohe Bytes (`bodyArt: 'datei'`), gesendet als `application/octet-stream`. */
  datei?: Uint8Array;
  akteur: A;
  /** Für alle Versuche zusammen; vor dem Zeitlimit des Endpunkts und der Vorgabe des Clients. */
  zeitlimitMs?: number;
  /** Vor der Antwortgröße des Endpunkts und dem Standard der Antwortart. */
  maxAntwortBytes?: number;
};

export interface DienstErgebnis<T> {
  daten: T;
  status: number;
  /** `x-request-id` der Antwort (vom Dienst erzeugt). */
  requestId: string | null;
}

/** Vertragsstand der Kopie und frühere Stände der Quelle (`vertragsstand.json`). */
export interface Vertragsstand {
  readonly stand: string;
  readonly fruehere: readonly string[];
}

export type Vertragsabgleich = 'GLEICH' | 'DIENST_AELTER' | 'KONSOLE_AELTER';
