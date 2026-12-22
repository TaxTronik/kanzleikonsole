'use client';

import {
  ArrowLeft,
  Check,
  FileCheck2,
  Lock,
  MessageSquareText,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  UserPlus,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState, useTransition } from 'react';
import type { DraftInput, EditorData } from '@taxone/core';
import {
  UNITS,
  UNIT_SHORT,
  addDays,
  catalogItemBlocker,
  checkDocument,
  computeTotals,
  defaultPriceMode,
  describeVat,
  draftLineInput,
  editorLineInput,
  editorLineOut,
  eInvoiceObligation,
  effectiveServiceDate,
  fmtDate,
  fmtEUR,
  fmtQuantity,
  isIsoDate,
  lineDay,
  lineToIncrease,
  linesInPriceMode,
  parseEuro,
  parseQuantity,
  priceInMode,
  quantityOfItem,
  type CatalogItem,
  type Customer,
  type Document,
  type DocumentLine,
  type Finding,
  type IsoDate,
  type PriceMode,
} from '@taxone/core/client';
import { useActions } from './action-call';
import type { TaxoneActions } from './actions';
import { Dialog, ErrorNote, Field, FindingRow, Segmented, Stage, UnitBadge } from './bits';
import { useTaxone } from './config';
import { CustomerFields } from './customer-form';
import { CustomerSearchField, customerNote } from './customer-search';
import { useEditorCustomers } from './editor-customers';
import {
  dropStash,
  onStashesCleared,
  readStash,
  stashKey,
  writeStash,
  type EditorStash,
} from './editor-stash';
import { PaperPreview, type PaperData } from './paper-preview';

interface LineState {
  key: string;
  id?: string;
  catalogItemId: string;
  quantity: number;
  /** Nur gesetzt, wenn der Preis vom Katalog abweicht. */
  customPriceCents?: number;
  description: string;
  noteOpen: boolean;
  /** Tag der Leistung dieser Position, etwa aus der Tagesfrage (TX1-PRJ-003). */
  date?: string;
}

const STAGE_ID = {
  customer: 'tx1-stage-customer',
  lines: 'tx1-stage-lines',
  dates: 'tx1-stage-dates',
} as const;

/**
 * Die Prüfkarte mit der Meldung darüber. Am Handy steht sie unter der Vorschau;
 * Meldungen ohne eigenen Schritt (Einstellungen, Katalog, Server) führen hierhin.
 */
const CHECKS_ID = 'tx1-editor-checks';

/** So lange wartet der Editor nach einer Eingabe, bevor er seinen Stand ablegt. */
const STASH_DELAY_MS = 400;

/** Das Feld für das Belegdatum in der Zusatzbox. */
const ISSUE_DATE_ID = 'tx1-issue-date';

/** Das Feld für den Text unter dem Beleg in der Zusatzbox. */
const NOTES_ID = 'tx1-notes';

/** Eine Position in „Ihre Auswahl", zum Hinspringen aus der Prüfung. */
const lineAnchor = (key: string) => `tx1-line-${key}`;

/** Ein eigener Preis, der beim Wechsel des Preismodus umgerechnet wurde (TX1-KAT-003). */
interface PriceHint {
  cents: number;
  to: PriceMode;
  /** Für wen der Preis jetzt gilt, in der Mehrzahl: „Firmen", „Behörden", „Privatleute". */
  who: string;
}

const PRICE_WHO: Record<Customer['kind'], string> = {
  private: 'Privatleute',
  business: 'Firmen',
  public: 'Behörden',
};

/** Der Hinweis zu einem umgerechneten eigenen Preis, zum Prüfen (TX1-KAT-003). */
function priceHintText(name: string, hint: PriceHint): string {
  return hint.to === 'net'
    ? `Ihr Preis für ${name} galt mit Steuer. Für ${hint.who} steht er jetzt ohne Steuer: ${fmtEUR(hint.cents)}. Bitte prüfen.`
    : `Ihr Preis für ${name} galt ohne Steuer. Für ${hint.who} steht er jetzt mit Steuer: ${fmtEUR(hint.cents)}. Bitte prüfen.`;
}

/** Ein Hinweis je umgerechneter Position (`linesInPriceMode`), für wen der Preis jetzt gilt. */
const hintsOf = (
  converted: Record<string, number>,
  to: PriceMode,
  customer: Pick<Customer, 'kind'>,
): Record<string, PriceHint> =>
  Object.fromEntries(
    Object.entries(converted).map(([key, cents]) => [
      key,
      { cents, to, who: PRICE_WHO[customer.kind] },
    ]),
  );

/** Der Preismodus des Editors: nach dem Kunden, ohne Kunden der des gespeicherten Belegs. */
const modeFor = (
  customer: Customer | null,
  existing: Pick<Document, 'priceMode'> | null | undefined,
): PriceMode => (customer ? defaultPriceMode(customer) : (existing?.priceMode ?? 'gross'));

/** Früher ist eine Jahreszahl fast sicher vertippt (TX1-PFL-003); nur eine Hilfe für den Kalender. */
const FIRST_DAY = '2000-01-01';

/** Meldungen zum Belegdatum; sie führen zum Feld in der Zusatzbox. */
const ISSUE_DATE_RULES = new Set([
  'TX1-PFL-001-NR3-DATUM',
  'TX1-PFL-003-ZUKUNFT',
  'TX1-PFL-003-RUECKDATIERT',
]);

function concernsIssueDate(finding: Finding): boolean {
  // TX1-PFL-003-JAHR gilt auch der Leistung und dem Tag einer Position; zum
  // Belegdatum nennt die Meldung „…datum".
  return (
    ISSUE_DATE_RULES.has(finding.ruleId) ||
    (finding.ruleId === 'TX1-PFL-003-JAHR' &&
      finding.target === 'dates' &&
      /datum/i.test(finding.message))
  );
}

function unitPhrase(item: CatalogItem): string {
  return item.unit === 'LS' ? 'pauschal' : `je ${UNITS[item.unit]}`;
}

/** Menge und Einzelpreis einer freien Position, zum Lesen. */
function freeLineText(line: DocumentLine, net: boolean): string {
  const price = `${fmtEUR(line.unitPriceCents)} ${line.unit === 'LS' ? 'pauschal' : `je ${UNITS[line.unit]}`}${net ? ', netto' : ''}`;
  return line.unit === 'LS' && line.quantity === 1
    ? price
    : `${fmtQuantity(line.quantity)} ${UNIT_SHORT[line.unit]} · ${price}`;
}

function monthRange(day: IsoDate, offset: number): { start: IsoDate; end: IsoDate } {
  const date = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  const start = date.toISOString().slice(0, 10);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return { start, end: addDays(date.toISOString().slice(0, 10), -1) };
}

function QuantityStepper({
  value,
  onChange,
  onRemove,
  label,
}: {
  value: number;
  onChange: (value: number) => void;
  onRemove: () => void;
  label: string;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <div className="tx1-stepper">
      <button
        type="button"
        aria-label={value <= 1 ? `${label} entfernen` : `${label}: eins weniger`}
        onClick={() => (value <= 1 ? onRemove() : onChange(Math.round((value - 1) * 1000) / 1000))}
      >
        {value <= 1 ? <Trash2 className="h-4 w-4" /> : <Minus className="h-4 w-4" />}
      </button>
      <input
        aria-label={`Menge für ${label}`}
        inputMode="decimal"
        value={text ?? fmtQuantity(value)}
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          setText(event.target.value);
          // „1.000" ist tausend, „1,5" anderthalb; was keine Menge über null ist, ändert nichts.
          const parsed = parseQuantity(event.target.value);
          if (parsed !== null) onChange(parsed);
        }}
        onBlur={() => setText(null)}
      />
      <button
        type="button"
        aria-label={`${label}: eins mehr`}
        onClick={() => onChange(Math.round((value + 1) * 1000) / 1000)}
      >
        <Plus className="h-4 w-4" />
      </button>
    </div>
  );
}

function PriceInput({
  cents,
  onChange,
  onInvalid,
  label,
}: {
  cents: number;
  onChange: (cents: number) => void;
  /**
   * Ob im Feld ein Text steht, der sich nicht als Betrag lesen lässt. Er zählt
   * nicht; der Editor lässt deshalb nicht mit dem alten Preis speichern oder ausstellen.
   */
  onInvalid?: (invalid: boolean) => void;
  label: string;
}) {
  const [text, setText] = useState<string | null>(null);
  // Was sich nicht als Betrag lesen lässt, bleibt stehen und wird angemerkt,
  // statt still auf den alten Preis zurückzuspringen.
  const [invalid, setInvalid] = useState(false);
  const hintId = useId();
  return (
    <>
      <input
        aria-label={label}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? hintId : undefined}
        className="input w-28 text-right tabular-nums"
        inputMode="decimal"
        value={text ?? fmtEUR(cents)}
        onFocus={(event) => {
          if (text === null) setText((cents / 100).toFixed(2).replace('.', ','));
          requestAnimationFrame(() => event.target.select());
        }}
        onChange={(event) => {
          setText(event.target.value);
          setInvalid(false);
        }}
        onBlur={() => {
          if (text === null) return;
          const parsed = parseEuro(text);
          if (parsed === null || parsed < 0) {
            setInvalid(true);
            onInvalid?.(true);
            return;
          }
          onChange(parsed);
          setText(null);
          onInvalid?.(false);
        }}
      />
      {invalid ? (
        <span id={hintId} role="alert" className="tx1-btn-danger block max-w-48 text-right text-xs">
          Bitte als Betrag eingeben, zum Beispiel 1500,00.
        </span>
      ) : null}
    </>
  );
}

/**
 * Projekte eines Kunden, die noch zur Wahl stehen. `kept` ist das Projekt, das
 * der Entwurf schon trägt: Das bleibt wählbar, auch wenn es abgeschlossen ist.
 */
function openProjects(customer: Customer | null, kept?: string | null) {
  return (customer?.projects ?? []).filter((project) => !project.archived || project.id === kept);
}

/** Das einzige laufende Projekt eines Kunden, sonst keines. */
function onlyProject(customer: Customer | null): string | null {
  const open = openProjects(customer);
  return open.length === 1 ? open[0]!.id : null;
}

type EditorActions = Pick<
  TaxoneActions,
  'saveDraft' | 'finalizeDraft' | 'saveCustomer' | 'findEditorCustomers'
> &
  // „Entwurf löschen" bietet der Editor nur an, wenn die Host-Anwendung es mitgibt.
  Partial<Pick<TaxoneActions, 'deleteDraft'>>;

interface EditorProps {
  kind: 'invoice' | 'offer';
  data: EditorData;
  actions: EditorActions;
  /** Betrieb, dessen Leistungen zuerst gezeigt werden (der gewählte Betrieb der Host-Anwendung). */
  initialUnitId?: string | null;
}

export function DocumentEditor(props: EditorProps) {
  const router = useRouter();
  const loaded = props.data.document?.updatedAt ?? '';
  // Der Stand des Entwurfs, auf dem die Eingaben aufbauen. Einen neuen Stand vom
  // Server übernimmt der Editor nur auf „Neu laden". Sonst gingen Eingaben und
  // Meldungen verloren, etwa wenn ein gescheitertes Ausstellen den Entwurf
  // gespeichert hat und die Seite ihn mit neuem Stand liefert.
  const [built, setBuilt] = useState(loaded);
  const [reloadWanted, setReloadWanted] = useState(false);
  const [reloading, startReload] = useTransition();
  // „Verwerfen" eines zurückgeholten Stands baut den Editor frisch aus den Daten auf.
  const [round, setRound] = useState(0);
  if (reloadWanted && loaded !== built) {
    setBuilt(loaded);
    setReloadWanted(false);
  }
  return (
    <EditorForm
      key={`${built}:${round}`}
      {...props}
      reloading={reloading}
      onReload={() => {
        setReloadWanted(true);
        startReload(() => router.refresh());
      }}
      onDiscard={() => setRound((current) => current + 1)}
    />
  );
}

function EditorForm({
  kind,
  data,
  actions: hostActions,
  initialUnitId = null,
  reloading,
  onReload,
  onDiscard,
}: EditorProps & { reloading: boolean; onReload: () => void; onDiscard: () => void }) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const { paths, advisorLabel } = useTaxone();
  const { settings, catalog, businessUnits, today } = data;
  const existing = data.document;
  const noun = kind === 'invoice' ? 'Rechnung' : 'Angebot';
  const dateLabel = kind === 'invoice' ? 'Rechnungsdatum' : 'Angebotsdatum';
  // Ein gescheitertes Ausstellen speichert den Entwurf trotzdem. Ein zweiter
  // Versuch schreibt ihn weiter, statt einen zweiten anzulegen, und vergleicht
  // mit dem neuen Stand, statt einen falschen Konflikt zu melden.
  const [draftId, setDraftId] = useState<string | undefined>(existing?.id);
  const [base, setBase] = useState<string | undefined>(existing?.updatedAt);
  // Auf der Seite für einen neuen Beleg zählen die danach neu geladenen Daten die
  // Stunden des so gespeicherten Entwurfs schon zum Projekt (`data.projectHours`).
  // Sie gehören dem Beleg hier und zählen nicht doppelt (TX1-PRJ-002). `before`
  // sind die Daten vor dem Speichern: Solange keine neuen da sind, gibt es nichts abzuziehen.
  const [savedShare, setSavedShare] = useState<{
    projectId: string | null;
    hours: number;
    before: EditorData['projectHours'];
  } | null>(null);

  const choice = useEditorCustomers(data, actions.findEditorCustomers, draftId);
  const [customerId, setCustomerId] = useState<string | null>(existing?.customerId ?? null);
  const [pickingCustomer, setPickingCustomer] = useState(!existing?.customerId);
  // Hat der Kunde genau ein laufendes Projekt, ist es gewählt: Dann gibt es nichts zu fragen.
  const [projectId, setProjectId] = useState<string | null>(
    () =>
      existing?.projectId ??
      onlyProject(data.customers.find((entry) => entry.id === existing?.customerId) ?? null),
  );
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);

  // Die Positionen beim Öffnen. Gespeichert sind ihre Preise im Preismodus des Belegs. Gilt
  // für den Kunden heute ein anderer, weil er inzwischen anders eingeordnet ist, rechnet der
  // Editor sie um und zeigt jeden neuen Preis zum Prüfen (TX1-KAT-003).
  const [opened] = useState(() => {
    const known = data.customers.find((entry) => entry.id === existing?.customerId) ?? null;
    const to = modeFor(known, existing);
    const saved = (existing?.lines ?? [])
      .filter((line) => line.catalogItemId)
      .map((line): LineState => {
        const item = catalog.find((entry) => entry.id === line.catalogItemId);
        const catalogPrice = item ? priceInMode(item, existing!.priceMode) : line.unitPriceCents;
        return {
          key: line.id,
          id: line.id,
          catalogItemId: line.catalogItemId!,
          quantity: line.quantity,
          ...(catalogPrice !== line.unitPriceCents
            ? { customPriceCents: line.unitPriceCents }
            : {}),
          description: line.description ?? '',
          noteOpen: Boolean(line.description && line.description !== item?.description),
          ...(line.date ? { date: line.date } : {}),
        };
      });
    const free = (existing?.lines ?? []).filter((line) => !line.catalogItemId);
    const priced = linesInPriceMode(
      { lines: saved, freeLines: free },
      catalog,
      existing?.priceMode ?? to,
      to,
      existing?.lines,
    );
    return { ...priced, hints: known ? hintsOf(priced.converted, to, known) : {} };
  });
  const [lines, setLines] = useState<LineState[]>(opened.lines);
  // Positionen ohne Katalogbezug (etwa vom Assistenten): Sie bleiben, wie sie sind,
  // und lassen sich hier nur herausnehmen.
  const [freeLines, setFreeLines] = useState<DocumentLine[]>(opened.freeLines);
  // Eigene Preise, die eine andere Kundenart umgerechnet hat, je Position: zum Prüfen.
  const [priceHints, setPriceHints] = useState<Record<string, PriceHint>>(opened.hints);
  // Positionen, in deren Preisfeld ein Text steht, der sich nicht als Betrag lesen lässt.
  const [unreadPrices, setUnreadPrices] = useState<readonly string[]>([]);
  const [unitFilter, setUnitFilter] = useState<string>(() =>
    initialUnitId && catalog.some((item) => item.businessUnitId === initialUnitId)
      ? initialUnitId
      : 'all',
  );

  const [issueDate, setIssueDate] = useState<IsoDate>(existing?.issueDate ?? today);
  // Nur ein hier gewähltes Datum geht mit; sonst trägt der Beleg den Tag des Ausstellens (TX1-PFL-003).
  const [issueDateTouched, setIssueDateTouched] = useState(false);
  // Die Zusatzbox „Noch etwas dazu?"; Meldungen zum Belegdatum öffnen sie.
  const [extrasOpen, setExtrasOpen] = useState(false);
  const [dateMode, setDateMode] = useState<'day' | 'period'>(
    existing?.servicePeriod ? 'period' : 'day',
  );
  const [serviceDate, setServiceDate] = useState<string>(existing?.serviceDate ?? today);
  const [periodStart, setPeriodStart] = useState<string>(existing?.servicePeriod?.start ?? '');
  const [periodEnd, setPeriodEnd] = useState<string>(existing?.servicePeriod?.end ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverFindings, setServerFindings] = useState<Finding[]>([]);
  const [pending, startTransition] = useTransition();
  // Zählt hoch, wenn die Prüfkarte in den Blick soll; erst nach dem Zeichnen der Meldung.
  const [checksWanted, setChecksWanted] = useState(0);
  // Der Editor hat einen angefangenen Stand aus dem Browser zurückgeholt.
  const [restored, setRestored] = useState(false);

  const customer = choice.known.find((entry) => entry.id === customerId) ?? null;
  const projects = openProjects(customer, existing?.projectId);
  const project = projects.find((entry) => entry.id === projectId) ?? null;
  const projectSnapshot = project
    ? { label: project.label, ...(project.reference ? { reference: project.reference } : {}) }
    : null;
  const priceMode = modeFor(customer, existing);

  const docLines: DocumentLine[] = useMemo(
    () => [
      ...lines.flatMap((line) => {
        const item = catalog.find((entry) => entry.id === line.catalogItemId);
        if (!item) return [];
        // Mit demselben Text, den das Speichern schickt (editorLineOut im Kern). Legt der
        // Katalog gerade keine Steuer fest, zählt die Position mit ihrer bisherigen;
        // die Prüfung meldet das als Fehler (TX1-PFL-001 Nr. 8).
        const { preview } = editorLineOut(line, item, {
          priceMode,
          fallbackVat: existing?.lines.find((entry) => entry.id === line.id)?.vat,
        });
        return preview ? [preview] : [];
      }),
      ...freeLines,
    ],
    [lines, freeLines, catalog, priceMode, existing],
  );
  const totals = useMemo(() => computeTotals(docLines, priceMode), [docLines, priceMode]);
  // Stunden auf diesem Beleg: für das Kontingent des Projekts.
  const draftHours = docLines.reduce(
    (sum, line) => (line.unit === 'HUR' ? sum + line.quantity : sum),
    0,
  );
  /** Stunden, die andere Belege im Projekt schon tragen. */
  const hoursElsewhere = (id: string) => {
    const loaded = data.projectHours[id];
    // Ein Kunde aus der Suche bringt sie selbst mit, ohne die Stunden dieses Belegs.
    if (loaded === undefined) return choice.hours[id] ?? 0;
    const own =
      savedShare && savedShare.projectId === id && data.projectHours !== savedShare.before
        ? savedShare.hours
        : 0;
    return Math.max(0, Math.round((loaded - own) * 1000) / 1000);
  };

  const period =
    kind === 'invoice' && dateMode === 'period' && isIsoDate(periodStart) && isIsoDate(periodEnd)
      ? { start: periodStart, end: periodEnd }
      : null;
  const day =
    kind === 'invoice' && dateMode === 'day' && isIsoDate(serviceDate) ? serviceDate : null;

  const draftDocument: Document = {
    id: draftId ?? 'neu',
    kind,
    status: 'draft',
    number: null,
    customerId,
    issueDate,
    serviceDate: day,
    servicePeriod:
      dateMode === 'period' && kind === 'invoice' ? (period ?? { start: '', end: '' }) : null,
    dueDate: null,
    validUntil: null,
    priceMode,
    lines: docLines,
    // Mit dem Text, damit die Prüfung Zeichen meldet, die die PDF nicht drucken kann.
    ...(notes.trim() ? { notes: notes.trim() } : {}),
    ...(project && projectSnapshot ? { projectId: project.id, project: projectSnapshot } : {}),
    createdAt: '',
    updatedAt: '',
  };
  const findings = checkDocument(draftDocument, {
    settings,
    customer,
    catalog,
    // Mit dem heutigen Tag prüft die Prüfung auch das Belegdatum (TX1-PFL-003).
    today,
    // Kontingent des Projekts: Stunden, die andere Belege schon tragen.
    ...(project?.budgetHours ? { projectHoursUsed: hoursElsewhere(project.id) } : {}),
  });
  const errors = findings.filter((finding) => finding.level === 'error');
  const warnings = findings.filter((finding) => finding.level === 'warning');
  const obligation =
    kind === 'invoice' && customer && docLines.length > 0
      ? eInvoiceObligation({
          customerKind: customer.kind,
          customerCountryIso: customer.countryIso,
          serviceDate: effectiveServiceDate({ serviceDate: day, servicePeriod: period, issueDate }),
          grossCents: totals.grossCents,
          lines: docLines,
          smallBusiness: settings.smallBusiness,
          priorYearRevenueOver800k: settings.priorYearRevenueOver800k,
        })
      : null;

  const input: DraftInput = {
    ...(draftId ? { id: draftId } : {}),
    // Hat sich der Entwurf seitdem anderswo geändert, speichert der Kern nichts.
    ...(base ? { baseUpdatedAt: base } : {}),
    kind,
    customerId,
    projectId: project?.id ?? null,
    ...(issueDateTouched ? { issueDate } : {}),
    serviceDate: day,
    servicePeriod: period,
    priceMode,
    notes,
    lines: [
      // Genau der Text, den die Vorschau zeigt. Zuklappen blendet das Feld nur aus;
      // ein geleertes Feld nimmt den Text bewusst heraus ('' ersetzt ihn nicht durch den Standardtext).
      ...lines.map((line) => editorLineInput(line)),
      ...freeLines.map(draftLineInput),
    ],
  };

  // ----- Angefangener Stand im Browser ----------------------------------------
  // Verlässt die Nutzerin den Editor ohne zu speichern, ist ihr Stand beim
  // nächsten Öffnen wieder da, solange der Entwurf auf dem Server derselbe ist.

  const stashAt = stashKey(paths.home, kind, draftId);
  const snapshot: EditorStash = {
    customerId,
    projectId,
    priceMode,
    lines,
    freeLineIds: freeLines.map((line) => line.id),
    issueDate,
    issueDateTouched,
    dateMode,
    serviceDate,
    periodStart,
    periodEnd,
    notes,
  };
  const snapshotJson = JSON.stringify(snapshot);
  // Der Stand beim Öffnen: Solange nichts davon abweicht, gibt es nichts abzulegen.
  const [openedJson] = useState(snapshotJson);
  // Nach dem Speichern, Ausstellen, Löschen oder Verwerfen legt der Editor nichts mehr ab.
  const stashDone = useRef(false);
  const stashLatest = useRef<{ key: string; base: string; state: EditorStash } | null>(null);
  // Solange der Kunde eines abgelegten Stands noch geholt wird, bleibt der Stand liegen und
  // die Maske zu: Was sie jetzt eingäbe, überschriebe der Stand gleich wieder.
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    const stash = readStash(stashAt, base ?? '');
    if (!stash) return;
    if (JSON.stringify(stash) === openedJson) {
      // Nichts Neues darin.
      dropStash(stashAt);
      return;
    }
    const known = choice.known.find((entry) => entry.id === stash.customerId) ?? null;
    if (known || !stash.customerId || !choice.partial) {
      restore(stash, known);
      return;
    }
    // Er steht nicht unter den Kunden, die die Seite mitbringt.
    setRestoring(true);
    void choice.byId(stash.customerId).then((found) => {
      setRestoring(false);
      if (!stashDone.current) restore(stash, found);
    });
    // Nur beim Öffnen: Danach gehört der Stand der Nutzerin.
  }, []);

  /** Setzt einen abgelegten Stand ein; `known` ist sein Kunde, wenn es ihn noch gibt. */
  function restore(stash: EditorStash, known: Customer | null) {
    const projectKept = openProjects(known, existing?.projectId).some(
      (entry) => entry.id === stash.projectId,
    );
    setCustomerId(known?.id ?? null);
    setPickingCustomer(!known);
    setProjectId(projectKept ? stash.projectId : onlyProject(known));
    // Die Preise im Stand gelten in seinem Preismodus, die der freien Positionen in dem des
    // gespeicherten Belegs. Gilt für den zurückgeholten Kunden ein anderer, umgerechnet wie
    // beim Wechsel des Kunden (TX1-KAT-003).
    const restoredMode = modeFor(known, existing);
    // Eine Leistung, die es nicht mehr gibt, ließe sich nicht speichern.
    const kept = stash.lines.filter((line) => catalog.some((i) => i.id === line.catalogItemId));
    const own = linesInPriceMode(
      { lines: kept, freeLines: [] },
      catalog,
      stash.priceMode ?? restoredMode,
      restoredMode,
      existing?.lines,
    );
    const free = linesInPriceMode(
      {
        lines: [],
        freeLines: (existing?.lines ?? []).filter(
          (line) => !line.catalogItemId && stash.freeLineIds.includes(line.id),
        ),
      },
      catalog,
      existing?.priceMode ?? restoredMode,
      restoredMode,
    );
    setLines(own.lines);
    setFreeLines(free.freeLines);
    setPriceHints(
      known ? hintsOf({ ...own.converted, ...free.converted }, restoredMode, known) : {},
    );
    // Ein nicht gewähltes Datum bleibt der Tag des Ausstellens, nicht der Tag des Ablegens.
    if (stash.issueDateTouched && isIsoDate(stash.issueDate)) {
      setIssueDate(stash.issueDate);
      setIssueDateTouched(true);
    }
    setDateMode(stash.dateMode);
    setServiceDate(stash.serviceDate);
    setPeriodStart(stash.periodStart);
    setPeriodEnd(stash.periodEnd);
    setNotes(stash.notes);
    setRestored(true);
  }

  useEffect(() => {
    stashLatest.current =
      snapshotJson === openedJson ? null : { key: stashAt, base: base ?? '', state: snapshot };
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (stashDone.current || restoring) return;
      // Wieder wie beim Öffnen: Dann gibt es nichts zurückzuholen.
      if (snapshotJson === openedJson) dropStash(stashAt);
      else writeStash(stashAt, base ?? '', JSON.parse(snapshotJson) as EditorStash);
    }, STASH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [stashAt, base, snapshotJson, openedJson, restoring]);

  useEffect(() => {
    // Beim Verlassen, Neuladen oder Wegwischen der App die letzte Eingabe noch ablegen.
    const flush = () => {
      const latest = stashLatest.current;
      if (latest && !stashDone.current) writeStash(latest.key, latest.base, latest.state);
    };
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHidden);
    // Beim Abmelden räumt die Host-Anwendung alle Stände weg: Danach legt dieser Editor nichts
    // mehr ab, auch nicht, wenn er nach dem Abmelden verschwindet.
    const stopCleared = onStashesCleared(() => {
      stashDone.current = true;
    });
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHidden);
      stopCleared();
      flush();
    };
  }, []);

  /** Der Stand ist auf dem Server angekommen oder verworfen: nichts mehr ablegen. */
  function finishStash() {
    stashDone.current = true;
    dropStash(stashAt);
  }

  function discardRestored() {
    finishStash();
    onDiscard();
  }

  useEffect(() => {
    if (checksWanted === 0) return;
    const card = document.getElementById(CHECKS_ID);
    if (!card) return;
    // Am großen Bildschirm steht die Karte neben dem Formular, gleich über „Ausstellen".
    if (window.matchMedia('(min-width: 1024px)').matches) return;
    // Steht sie schon im Blick, bleibt die Seite stehen.
    const { top } = card.getBoundingClientRect();
    if (top >= 0 && top < window.innerHeight * 0.6) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [checksWanted]);

  const paper: PaperData = {
    kind,
    number: null,
    seller: settings.seller,
    buyer: customer,
    issueDate,
    serviceDate: day,
    servicePeriod: period,
    dueDate: kind === 'invoice' ? addDays(issueDate, settings.paymentTermDays) : null,
    validUntil: kind === 'offer' ? addDays(issueDate, settings.offerValidDays) : null,
    priceMode,
    lines: docLines,
    totals,
    ...(notes.trim() ? { notes: notes.trim() } : {}),
    ...(projectSnapshot ? { project: projectSnapshot } : {}),
  };

  // ----- Aktionen -------------------------------------------------------------

  function selectCustomer(next: Customer) {
    // Wechselt der Preismodus (Privat brutto, Firma netto), rechnet der Editor eigene
    // Preise mit der Steuer der Leistung um, statt sie zu verwerfen, und zeigt jeden
    // umgerechneten Preis zum Prüfen (TX1-KAT-003). Steuerfreie Preise bleiben gleich.
    // Freie Positionen ebenso: Ihr Betrag galt im bisherigen Modus und hieße sonst
    // still etwas anderes (aus 12,50 mit Steuer würden 12,50 ohne).
    const nextMode = defaultPriceMode(next);
    if (nextMode !== priceMode) {
      const priced = linesInPriceMode(
        { lines, freeLines },
        catalog,
        priceMode,
        nextMode,
        existing?.lines,
      );
      setLines(priced.lines);
      setFreeLines(priced.freeLines);
      setPriceHints(hintsOf(priced.converted, nextMode, next));
    }
    // Das Projekt gehört zum Kunden: Bei einem anderen Kunden gilt das alte nicht mehr.
    if (next.id !== customerId) setProjectId(onlyProject(next));
    setCustomerId(next.id);
    setPickingCustomer(false);
    choice.keep(next);
  }

  function addItem(item: CatalogItem) {
    setLines((current) => {
      // Eine Position mit Tag wächst nicht still um eins; dann kommt eine neue dazu (TX1-PRJ-003).
      const found = lineToIncrease(current, item.id);
      if (found) {
        return current.map((line) =>
          line === found
            ? { ...line, quantity: Math.round((line.quantity + 1) * 1000) / 1000 }
            : line,
        );
      }
      // Tragen die anderen Positionen dieser Leistung einen Tag, ist das Feld dafür gleich offen.
      const dated = current.some((line) => line.catalogItemId === item.id && lineDay(line));
      return [
        ...current,
        {
          key: crypto.randomUUID(),
          catalogItemId: item.id,
          quantity: 1,
          // Der Standardtext der Leistung steht gleich darunter, wie in Tagesfrage und Monatslauf.
          description: item.description ?? '',
          noteOpen: dated,
        },
      ];
    });
  }

  const patchLine = (key: string, patch: Partial<LineState>) =>
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  const removeLine = (key: string) =>
    setLines((current) => current.filter((line) => line.key !== key));

  function scrollTo(target: Finding['target']) {
    const id =
      target === 'customer'
        ? STAGE_ID.customer
        : target === 'lines'
          ? STAGE_ID.lines
          : target === 'dates'
            ? STAGE_ID.dates
            : null;
    const stage = id ? document.getElementById(id) : null;
    // Was keinen Schritt hat (Einstellungen, Katalog, unbekannte Ziele), zeigt die Prüfkarte.
    if (stage) stage.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else setChecksWanted((count) => count + 1);
  }

  /** Zur Stelle, an der sich eine Meldung beheben lässt. */
  function show(finding: Finding) {
    if (concernsIssueDate(finding)) {
      // Das Belegdatum steht in der Zusatzbox; bei Angeboten gibt es keinen Schritt für Daten.
      setExtrasOpen(true);
      requestAnimationFrame(() =>
        document
          .getElementById(ISSUE_DATE_ID)
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
      );
      return;
    }
    if (finding.target === 'notes') {
      // Der Text unter dem Beleg steht ebenfalls in der Zusatzbox.
      setExtrasOpen(true);
      requestAnimationFrame(() => {
        const field = document.getElementById(NOTES_ID);
        field?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        field?.focus({ preventScroll: true });
      });
      return;
    }
    if (finding.target === 'lines' && finding.refId) {
      // Zur Position selbst; die Anmerkung geht dafür auf, wenn die Meldung ihr gilt.
      const line = lines.find((entry) => entry.key === finding.refId || entry.id === finding.refId);
      if (line && finding.ruleId === 'TX1-DES-001-ZEICHEN-ANMERKUNG' && !line.noteOpen) {
        patchLine(line.key, { noteOpen: true });
      }
      const anchor = lineAnchor(line?.key ?? finding.refId);
      if (line || document.getElementById(anchor)) {
        requestAnimationFrame(() =>
          document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
        );
        return;
      }
    }
    scrollTo(finding.target);
  }

  const listName = kind === 'invoice' ? 'Rechnungen' : 'Angebote';
  // Bricht die Verbindung ab, ist offen, ob der Server den Auftrag noch erledigt hat.
  const connectionLost = (what: string) =>
    `Die Verbindung ist abgebrochen. Bitte sehen Sie unter ${listName} nach, ob ${what} schon da ist, bevor Sie es noch einmal versuchen.`;

  function markUnreadPrice(key: string, unread: boolean) {
    setUnreadPrices((current) =>
      unread
        ? current.includes(key)
          ? current
          : [...current, key]
        : current.filter((entry) => entry !== key),
    );
  }

  /**
   * Steht in einem Preisfeld noch ein Text, der kein Betrag ist, zählt weiter der
   * alte Preis. Dann nicht still damit speichern oder ausstellen, sondern zur
   * Position führen und es sagen. `true`, wenn es so ist.
   */
  function stopAtUnreadPrice(): boolean {
    const line = lines.find((entry) => unreadPrices.includes(entry.key));
    if (!line) return false;
    const name = catalog.find((entry) => entry.id === line.catalogItemId)?.name ?? 'eine Position';
    requestAnimationFrame(() =>
      document
        .getElementById(lineAnchor(line.key))
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
    );
    setError(
      `Der Preis für ${name} lässt sich nicht lesen. Bitte als Betrag eingeben, zum Beispiel 1500,00.`,
    );
    return true;
  }

  function saveDraft() {
    if (stopAtUnreadPrice()) return;
    setError(null);
    setRestored(false);
    startTransition(async () => {
      const result = await actions.saveDraft(input);
      if (!result.ok) {
        setError(result.lost ? connectionLost('der Entwurf') : result.error);
        setChecksWanted((count) => count + 1);
        return;
      }
      finishStash();
      router.push(kind === 'invoice' ? paths.invoices : paths.offers);
      router.refresh();
    });
  }

  function finalize() {
    if (stopAtUnreadPrice()) {
      setConfirmOpen(false);
      return;
    }
    setError(null);
    setServerFindings([]);
    setRestored(false);
    startTransition(async () => {
      const result = await actions.finalizeDraft(input);
      if (!result.ok) {
        // Der Entwurf ist gespeichert, nur das Ausstellen scheiterte: hier weiterarbeiten,
        // ohne Seitenwechsel, damit Meldung und Befunde stehen bleiben.
        if (result.saved) {
          // Der Stand liegt jetzt unter dem gespeicherten Entwurf, nicht mehr unter „neu".
          if (result.saved.id !== draftId) dropStash(stashAt);
          setDraftId(result.saved.id);
          setBase(result.saved.updatedAt);
          // Eine Seite mit Entwurf lädt die Stunden ohne ihn; nur die für einen neuen Beleg zählt ihn mit.
          // Angebote zählen dort nie mit (`projectHours` im Kern): nichts abzuziehen.
          if (!existing && kind === 'invoice')
            setSavedShare({
              projectId: input.projectId ?? null,
              hours: draftHours,
              before: data.projectHours,
            });
        }
        setConfirmOpen(false);
        setError(result.lost ? connectionLost('der Beleg') : result.error);
        setServerFindings(result.findings ?? []);
        // Am Handy stehen Meldung und Liste unter der Vorschau.
        setChecksWanted((count) => count + 1);
        return;
      }
      finishStash();
      router.push(`${paths.document(result.data.id, kind)}?neu=1`);
      router.refresh();
    });
  }

  function requestFinalize() {
    if (stopAtUnreadPrice()) return;
    if (errors.length > 0) {
      const first = errors[0]!;
      // Zum Schritt, in dem sich die erste Meldung beheben lässt; alles andere
      // (etwa die Steuernummer in den Einstellungen) zeigt die Prüfkarte.
      show(first);
      const more = errors.length - 1;
      setError(
        more === 0
          ? first.message
          : `${first.message} Die Liste zeigt ${more === 1 ? 'einen weiteren Punkt' : `${more} weitere Punkte`}.`,
      );
      return;
    }
    setError(null);
    setConfirmOpen(true);
  }

  function removeDraft() {
    const remove = actions.deleteDraft;
    if (!draftId || !remove) return;
    setError(null);
    startTransition(async () => {
      const result = await remove(draftId);
      if (!result.ok) return setError(result.error);
      finishStash();
      setDeleteOpen(false);
      router.push(kind === 'invoice' ? paths.invoices : paths.offers);
      router.refresh();
    });
  }

  // Der Kern speichert nicht, wenn sich der Entwurf inzwischen anderswo geändert hat.
  const conflict = error?.startsWith('Dieser Entwurf hat sich inzwischen geändert') ?? false;
  function reload() {
    // Auf der Seite für einen neuen Beleg gibt es nichts neu zu laden: dann zum gespeicherten Entwurf.
    if (!existing && draftId) {
      router.push(paths.editDocument(draftId, kind));
      return;
    }
    // Die Meldung bleibt stehen, bis der neue Stand da ist; dann baut sich der Editor neu auf.
    onReload();
  }

  const findingAction = (finding: Finding) =>
    finding.target === 'settings' ? (
      <Link href={paths.settings} className="tx1-btn-ghost shrink-0">
        Öffnen
      </Link>
    ) : finding.target === 'catalog' || finding.target === undefined ? null : (
      <button type="button" className="tx1-btn-ghost shrink-0" onClick={() => show(finding)}>
        Zeigen
      </button>
    );

  // ----- Darstellung ----------------------------------------------------------

  const unitsInCatalog = businessUnits.filter((unit) =>
    catalog.some((item) => item.businessUnitId === unit.id),
  );
  const visibleCatalog = catalog.filter(
    (item) => unitFilter === 'all' || item.businessUnitId === unitFilter,
  );
  const datesDone = kind === 'offer' || day !== null || period !== null;
  const shown = [
    ...errors,
    ...serverFindings.filter((f) => !errors.some((e) => e.ruleId === f.ruleId)),
  ];
  // Gesperrte Leistungen klärt die betreuende Stelle; der Hinweis sagt, wer, und bietet die Frage an.
  // Eine Leistung, die nicht mehr im Angebot ist, steht nur im Entwurf und braucht keine Klärung.
  const offered = catalog.filter((item) => item.active);
  const noneSelectable =
    offered.length > 0 && offered.every((item) => catalogItemBlocker(item, settings));
  const someLocked = visibleCatalog.some(
    (item) => item.active && catalogItemBlocker(item, settings),
  );
  // Einheiten mit Tag, etwa aus der Tagesfrage, im gespeicherten Entwurf: Löschen nimmt sie mit,
  // und die Tagesfrage fragt beantwortete Tage nicht noch einmal ab. Das sagt der Dialog.
  const datedUnits = (existing ? existing.lines : [...lines, ...freeLines]).filter((line) =>
    lineDay(line),
  ).length;

  return (
    <div className="tx1-page">
      <Link href={kind === 'invoice' ? paths.invoices : paths.offers} className="back-link">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Zurück
      </Link>
      <h1 className="tx1-h1">{existing ? `${noun} weiterschreiben` : `${noun} schreiben`}</h1>
      <p className="tx1-lead">
        {kind === 'invoice'
          ? 'Drei Fragen, dann ist die Rechnung fertig.'
          : 'Zwei Fragen, dann ist das Angebot fertig.'}
      </p>
      {restored ? (
        <div className="alert-info-sm mt-4 flex flex-wrap items-center gap-x-3" role="status">
          <span className="flex-1">Ihr angefangener Stand ist wieder da.</span>
          <button type="button" className="tx1-ask-link" onClick={discardRestored}>
            Verwerfen
          </button>
        </div>
      ) : restoring ? (
        <p className="alert-info-sm mt-4" role="status">
          Ihr angefangener Stand wird geholt.
        </p>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]" inert={restoring}>
        <div className="min-w-0 space-y-4">
          {/* 1 Kunde ------------------------------------------------------- */}
          <Stage
            id={STAGE_ID.customer}
            num={1}
            title="Für wen?"
            sub={
              !customer
                ? 'Wählen Sie den Kunden.'
                : projects.length > 0 && !project
                  ? 'Wählen Sie noch das Projekt.'
                  : undefined
            }
            state={customer && (projects.length === 0 || project) ? 'done' : 'active'}
            action={
              customer && !pickingCustomer ? (
                <button
                  type="button"
                  className="tx1-btn-ghost"
                  onClick={() => setPickingCustomer(true)}
                >
                  Ändern
                </button>
              ) : null
            }
          >
            {customer && !pickingCustomer ? (
              <div className="flex items-center gap-3">
                <span className="avatar" aria-hidden>
                  {customer.name.slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <p className="tx1-row-title truncate">{customer.name}</p>
                  <p className="tx1-row-sub truncate">
                    {[customer.street, `${customer.postalCode} ${customer.city}`.trim()]
                      .filter(Boolean)
                      .join(', ') || 'Anschrift fehlt noch'}
                  </p>
                </div>
                <span
                  className={
                    customer.kind === 'private' ? 'badge-gray ml-auto' : 'badge-brand ml-auto'
                  }
                >
                  {customer.kind === 'private'
                    ? 'Privat'
                    : customer.kind === 'business'
                      ? 'Firma'
                      : 'Behörde'}
                </span>
              </div>
            ) : (
              <div className="space-y-3">
                {choice.known.length > 6 ? <CustomerSearchField {...choice} /> : null}
                <div
                  className="tx1-tiles"
                  role="group"
                  aria-label="Kunde"
                  aria-busy={choice.searching || undefined}
                >
                  {choice.shown.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      className={`tx1-tile ${entry.id === customerId ? 'is-selected' : ''}`}
                      aria-pressed={entry.id === customerId}
                      onClick={() => selectCustomer(entry)}
                    >
                      <span className="tx1-tile-title">{entry.name}</span>
                      <span className="tx1-tile-meta">
                        {entry.city || 'Ort fehlt'} ·{' '}
                        {entry.kind === 'private'
                          ? 'Privat'
                          : entry.kind === 'business'
                            ? 'Firma'
                            : 'Behörde'}
                      </span>
                    </button>
                  ))}
                  <button
                    type="button"
                    // „!“: .tx1-tile setzt den Rand (border: … solid) außerhalb jeder Ebene und schlüge border-dashed.
                    className="tx1-tile items-start !border-dashed"
                    onClick={() => setNewCustomerOpen(true)}
                  >
                    <span className="tx1-tile-title flex items-center gap-2">
                      <UserPlus className="h-4 w-4 text-brand-600" aria-hidden />
                      Neuer Kunde
                    </span>
                    <span className="tx1-tile-meta">Name und Anschrift eingeben</span>
                  </button>
                </div>
                <p className="text-sm text-muted" role="status">
                  {customerNote(choice)}
                </p>
              </div>
            )}
            {customer && !pickingCustomer && projects.length > 0 ? (
              <div className="mt-4">
                <p className="label">Für welches Projekt?</p>
                <div className="tx1-tiles" role="group" aria-label="Projekt">
                  {projects.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      className={`tx1-tile ${entry.id === project?.id ? 'is-selected' : ''}`}
                      aria-pressed={entry.id === project?.id}
                      onClick={() => setProjectId(entry.id)}
                    >
                      <span className="tx1-tile-title">{entry.label}</span>
                      <span className="tx1-tile-meta">
                        {[
                          entry.reference ? `Aktenzeichen ${entry.reference}` : 'ohne Aktenzeichen',
                          entry.archived ? 'abgeschlossen' : '',
                          entry.budgetHours
                            ? `${fmtQuantity(
                                hoursElsewhere(entry.id) +
                                  (entry.id === project?.id ? draftHours : 0),
                              )} von ${fmtQuantity(entry.budgetHours)} Std.${entry.id === project?.id ? ' mit diesem Beleg' : ' berechnet'}`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </Stage>

          {/* 2 Leistungen --------------------------------------------------- */}
          <Stage
            id={STAGE_ID.lines}
            num={2}
            title={kind === 'invoice' ? 'Was haben Sie geleistet?' : 'Was bieten Sie an?'}
            sub={`Antippen fügt hinzu. Menge und Preis stellen Sie danach ein; der Preis gilt dann nur für diese${noun === 'Rechnung' ? ' Rechnung' : 's Angebot'}.`}
            state={docLines.length > 0 ? 'done' : customer ? 'active' : 'open'}
          >
            {unitsInCatalog.length > 1 ? (
              <div className="tx1-chips mb-3" role="group" aria-label="Bereich">
                <button
                  type="button"
                  className="tx1-chip"
                  aria-pressed={unitFilter === 'all'}
                  onClick={() => setUnitFilter('all')}
                >
                  Alle
                </button>
                {unitsInCatalog.map((unit) => (
                  <button
                    key={unit.id}
                    type="button"
                    className="tx1-chip"
                    aria-pressed={unitFilter === unit.id}
                    onClick={() => setUnitFilter(unit.id)}
                  >
                    {unit.name}
                  </button>
                ))}
              </div>
            ) : null}

            <div className="tx1-tiles">
              {visibleCatalog.map((item) => {
                const blocker = catalogItemBlocker(item, settings);
                // Über alle Positionen dieser Leistung, auch die mit eigenem Tag.
                const count = quantityOfItem(lines, item.id);
                const unit = businessUnits.find((entry) => entry.id === item.businessUnitId);
                if (blocker) {
                  return (
                    // Kein aria-disabled: Ohne Rolle wirkt es nicht. Die Sperre sagt das Schild, wie im Katalog.
                    <div key={item.id} className="tx1-tile is-locked">
                      <UnitBadge unit={unit} />
                      <span className="tx1-tile-title mt-1">{item.name}</span>
                      <span className="badge-yellow self-start">
                        <Lock className="mr-1 h-3 w-3" aria-hidden />
                        {blocker}
                      </span>
                      <span className="tx1-tile-meta">
                        {/* Nicht mehr im Angebot: Da gibt es nichts zu klären, die Position lässt sich herausnehmen. */}
                        {item.active
                          ? `Das klärt ${advisorLabel}.`
                          : 'Steht nur noch in diesem Entwurf.'}
                      </span>
                    </div>
                  );
                }
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`tx1-tile ${count > 0 ? 'is-selected' : ''}`}
                    onClick={() => addItem(item)}
                    // Der Name ersetzt den Inhalt der Kachel; Preis, Steuer und Menge gehören deshalb mit hinein.
                    aria-label={`${item.name}, ${fmtEUR(priceInMode(item, priceMode))} ${unitPhrase(item)}${
                      priceMode === 'net' ? ', netto' : ''
                    }, ${describeVat(item.vat)}${count > 0 ? `, ${fmtQuantity(count)} gewählt` : ''}, eins hinzufügen`}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <UnitBadge unit={unit} />
                      {count > 0 ? (
                        <span className="badge-brand">
                          <Check className="mr-1 h-3 w-3" aria-hidden />
                          {fmtQuantity(count)} gewählt
                        </span>
                      ) : null}
                    </span>
                    <span className="tx1-tile-title mt-1">{item.name}</span>
                    <span className="mt-1 flex items-baseline gap-1.5">
                      <span className="tx1-tile-price">{fmtEUR(priceInMode(item, priceMode))}</span>
                      <span className="tx1-tile-meta">
                        {unitPhrase(item)}
                        {priceMode === 'net' ? ', netto' : ''}
                      </span>
                    </span>
                    <span className="tx1-tile-meta">{describeVat(item.vat)}</span>
                  </button>
                );
              })}
            </div>
            {catalog.length === 0 ? (
              <p className="alert-info-sm">
                Im Leistungskatalog steht noch nichts. {advisorLabel} legt die Leistungen an.
              </p>
            ) : noneSelectable || someLocked ? (
              <p className="alert-info-sm mt-3 flex flex-wrap items-center gap-x-3">
                <span className="flex-1">
                  {noneSelectable
                    ? `Noch ist keine Leistung freigegeben. Das erledigt ${advisorLabel}.`
                    : `Gesperrte Leistungen klärt ${advisorLabel}.`}
                </span>
                <Link href={paths.questions} className="tx1-ask-link">
                  Nachfragen
                </Link>
              </p>
            ) : null}

            {lines.length > 0 || freeLines.length > 0 ? (
              <div className="mt-5">
                <p className="eyebrow">Ihre Auswahl</p>
                <ul className="divide-y divide-border-subtle rounded-xl border border-default">
                  {lines.map((line) => {
                    const item = catalog.find((entry) => entry.id === line.catalogItemId);
                    if (!item) return null;
                    const price = line.customPriceCents ?? priceInMode(item, priceMode);
                    const amounts = totals.lines.find((entry) => entry.lineId === line.key);
                    // Tragen andere Positionen dieser Leistung einen Tag, gehört hier auch einer hin.
                    const wantsDay =
                      !lineDay(line) &&
                      lines.some(
                        (other) =>
                          other.key !== line.key &&
                          other.catalogItemId === line.catalogItemId &&
                          lineDay(other),
                      );
                    // Ein umgerechneter eigener Preis, solange er so steht (TX1-KAT-003).
                    const hint = priceHints[line.key];
                    const hintShown =
                      hint && hint.to === priceMode && hint.cents === price ? hint : null;
                    const dropHint = () => setPriceHints(({ [line.key]: _done, ...rest }) => rest);
                    // Die Steuer, mit der die Position zählt (wie in der Vorschau).
                    const vat = docLines.find((entry) => entry.id === line.key)?.vat ?? null;
                    // Bei Firmen und Behörden gilt der Preis ohne Steuer; das sagt das Feld dann auch.
                    const netTaxable = priceMode === 'net' && vat?.kind === 'taxable';
                    const priceLabel = `Preis ${unitPhrase(item)}${netTaxable ? ', netto' : ''}`;
                    const text = line.description.trim();
                    return (
                      <li key={line.key} id={lineAnchor(line.key)} className="p-3">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                          <div className="min-w-0 flex-1 basis-40">
                            <p className="tx1-row-title">{item.name}</p>
                            {/* Zugeklappt steht der Text trotzdem auf dem Beleg; deshalb auch hier. */}
                            {!line.noteOpen && text ? (
                              <p className="tx1-row-sub break-words">{text}</p>
                            ) : null}
                            <p className="tx1-row-sub">
                              {fmtEUR(
                                priceMode === 'gross'
                                  ? (amounts?.grossCents ?? 0)
                                  : (amounts?.netCents ?? 0),
                              )}
                              {priceMode === 'net' ? ' netto' : ''}
                            </p>
                          </div>
                          <QuantityStepper
                            label={item.name}
                            value={line.quantity}
                            onChange={(quantity) => patchLine(line.key, { quantity })}
                            onRemove={() => removeLine(line.key)}
                          />
                          <label className="flex flex-col items-end gap-0.5">
                            <span className="text-[11px] font-medium text-muted">{priceLabel}</span>
                            <PriceInput
                              label={`${priceLabel} für ${item.name}`}
                              cents={price}
                              onChange={(cents) =>
                                patchLine(line.key, {
                                  customPriceCents:
                                    cents === priceInMode(item, priceMode) ? undefined : cents,
                                })
                              }
                              onInvalid={(unread) => markUnreadPrice(line.key, unread)}
                            />
                            {netTaxable && vat ? (
                              // Je Einheit, nicht „Ihr Kunde zahlt": Die Steuer rundet je Satz über alle Positionen.
                              <span className="text-[11px] tabular-nums text-muted">
                                {`mit ${describeVat(vat)}: ${fmtEUR(priceInMode({ price: { cents: price, mode: 'net' }, vat }, 'gross'))}`}
                              </span>
                            ) : null}
                          </label>
                          <button
                            type="button"
                            className="icon-action"
                            aria-label={`Anmerkung zu ${item.name}`}
                            aria-pressed={line.noteOpen}
                            title="Anmerkung"
                            onClick={() => patchLine(line.key, { noteOpen: !line.noteOpen })}
                          >
                            <MessageSquareText className="h-4 w-4" />
                          </button>
                        </div>
                        {line.customPriceCents !== undefined ? (
                          <p className="mt-2 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                            {`Eigener Preis, nur für ${noun === 'Rechnung' ? 'diese Rechnung' : 'dieses Angebot'}. Sonst ${fmtEUR(priceInMode(item, priceMode))} ${unitPhrase(item)}${netTaxable ? ', netto' : ''}.`}
                            <button
                              type="button"
                              className="tx1-ask-link"
                              onClick={() => patchLine(line.key, { customPriceCents: undefined })}
                            >
                              Zurücksetzen
                            </button>
                          </p>
                        ) : null}
                        {hintShown ? (
                          <div className="alert-warning mt-2" role="status">
                            <p>{priceHintText(item.name, hintShown)}</p>
                            <div className="mt-1 flex flex-wrap gap-x-4">
                              <button type="button" className="tx1-ask-link" onClick={dropHint}>
                                Passt
                              </button>
                              {line.customPriceCents !== undefined ? (
                                <button
                                  type="button"
                                  className="tx1-ask-link"
                                  onClick={() => {
                                    patchLine(line.key, { customPriceCents: undefined });
                                    dropHint();
                                  }}
                                >
                                  Katalogpreis
                                </button>
                              ) : null}
                            </div>
                          </div>
                        ) : null}
                        {line.noteOpen ? (
                          <input
                            className="input mt-2"
                            placeholder={
                              wantsDay
                                ? `Tag der Einheit, z. B. am ${fmtDate(today)}`
                                : 'Anmerkung, z. B. Termine am 14. und 21. Dezember'
                            }
                            aria-label={`Anmerkung zu ${item.name}`}
                            value={line.description}
                            maxLength={300}
                            onChange={(event) =>
                              patchLine(line.key, { description: event.target.value })
                            }
                          />
                        ) : null}
                        {line.noteOpen && wantsDay && text ? (
                          // Steht schon der Standardtext im Feld, fehlt der Hinweis des leeren Felds.
                          <p className="mt-1 text-xs text-muted">{`Tag dazuschreiben, z. B. am ${fmtDate(today)}.`}</p>
                        ) : null}
                      </li>
                    );
                  })}
                  {freeLines.map((line) => {
                    // Ein beim Wechsel des Kunden umgerechneter Betrag, solange er so steht (TX1-KAT-003).
                    const hint = priceHints[line.id];
                    const hintShown =
                      hint && hint.to === priceMode && hint.cents === line.unitPriceCents
                        ? hint
                        : null;
                    return (
                      <li key={line.id} id={lineAnchor(line.id)} className="p-3">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                          <div className="min-w-0 flex-1 basis-40">
                            <p className="tx1-row-title">{line.name}</p>
                            <p className="tx1-row-sub">{freeLineText(line, priceMode === 'net')}</p>
                            {line.description ? (
                              <p className="tx1-row-sub">{line.description}</p>
                            ) : null}
                          </div>
                          <button
                            type="button"
                            className="tx1-btn-ghost shrink-0"
                            aria-label={`${line.name} entfernen`}
                            onClick={() =>
                              setFreeLines((current) =>
                                current.filter((entry) => entry.id !== line.id),
                              )
                            }
                          >
                            <Trash2 className="h-4 w-4" aria-hidden />
                            Entfernen
                          </button>
                        </div>
                        {hintShown ? (
                          <div className="alert-warning mt-2" role="status">
                            <p>{priceHintText(line.name, hintShown)}</p>
                            <div className="mt-1 flex flex-wrap gap-x-4">
                              <button
                                type="button"
                                className="tx1-ask-link"
                                onClick={() =>
                                  setPriceHints(({ [line.id]: _done, ...rest }) => rest)
                                }
                              >
                                Passt
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </Stage>

          {/* 3 Zeitpunkt ---------------------------------------------------- */}
          {kind === 'invoice' ? (
            <Stage
              id={STAGE_ID.dates}
              num={3}
              title="Wann war das?"
              sub="Der Tag der Leistung muss auf der Rechnung stehen."
              state={datesDone ? 'done' : docLines.length > 0 ? 'active' : 'open'}
            >
              <div className="space-y-3">
                <Segmented
                  label="Zeitpunkt der Leistung"
                  value={dateMode}
                  onChange={setDateMode}
                  options={[
                    { value: 'day', label: 'An einem Tag' },
                    { value: 'period', label: 'Über einen Zeitraum' },
                  ]}
                />
                {dateMode === 'day' ? (
                  <div className="flex flex-wrap items-end gap-3">
                    <Field label="Tag der Leistung">
                      <input
                        className="input"
                        type="date"
                        value={serviceDate}
                        min={FIRST_DAY}
                        max={addDays(today, 366)}
                        onChange={(event) => setServiceDate(event.target.value)}
                      />
                    </Field>
                    <div className="tx1-chips pb-0.5">
                      <button
                        type="button"
                        className="tx1-chip"
                        aria-pressed={serviceDate === today}
                        onClick={() => setServiceDate(today)}
                      >
                        Heute
                      </button>
                      <button
                        type="button"
                        className="tx1-chip"
                        aria-pressed={serviceDate === addDays(today, -1)}
                        onClick={() => setServiceDate(addDays(today, -1))}
                      >
                        Gestern
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Von">
                        <input
                          className="input"
                          type="date"
                          value={periodStart}
                          min={FIRST_DAY}
                          onChange={(event) => setPeriodStart(event.target.value)}
                        />
                      </Field>
                      <Field label="Bis">
                        <input
                          className="input"
                          type="date"
                          value={periodEnd}
                          min={periodStart || FIRST_DAY}
                          onChange={(event) => setPeriodEnd(event.target.value)}
                        />
                      </Field>
                    </div>
                    <div className="tx1-chips">
                      {(
                        [
                          ['Letzter Monat', monthRange(today, -1)],
                          ['Dieser Monat', monthRange(today, 0)],
                        ] as const
                      ).map(([label, range]) => (
                        <button
                          key={label}
                          type="button"
                          className="tx1-chip"
                          aria-pressed={periodStart === range.start && periodEnd === range.end}
                          onClick={() => {
                            setPeriodStart(range.start);
                            setPeriodEnd(range.end);
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </Stage>
          ) : null}

          {/* Zusatz --------------------------------------------------------- */}
          <details
            className="details-box card"
            open={extrasOpen}
            onToggle={(event) => setExtrasOpen(event.currentTarget.open)}
          >
            <summary>Noch etwas dazu? (freiwillig)</summary>
            <div className="space-y-3 px-4 pb-4">
              <Field label="Text unter dem Beleg" hint="Zum Beispiel ein Dank oder ein Hinweis.">
                <textarea
                  id={NOTES_ID}
                  className="input min-h-20"
                  value={notes}
                  maxLength={2000}
                  onChange={(event) => setNotes(event.target.value)}
                />
              </Field>
              <div className="flex flex-wrap items-end gap-3">
                <Field label={dateLabel} className="max-w-48">
                  <input
                    id={ISSUE_DATE_ID}
                    className="input"
                    type="date"
                    value={issueDate}
                    min={FIRST_DAY}
                    max={today}
                    onChange={(event) => {
                      if (!isIsoDate(event.target.value)) return;
                      setIssueDate(event.target.value);
                      setIssueDateTouched(true);
                    }}
                  />
                </Field>
                <div className="tx1-chips pb-0.5">
                  <button
                    type="button"
                    className="tx1-chip"
                    aria-label={`${dateLabel}: heute`}
                    aria-pressed={issueDate === today}
                    onClick={() => {
                      setIssueDate(today);
                      setIssueDateTouched(true);
                    }}
                  >
                    Heute
                  </button>
                </div>
              </div>
            </div>
          </details>
        </div>

        {/* Vorschau und Abschluss -------------------------------------------- */}
        <aside className="min-w-0 space-y-4 lg:sticky lg:top-20 lg:self-start">
          <PaperPreview
            data={paper}
            stamp="Vorschau"
            design={settings.design}
            logoUrl={settings.design.logo ? paths.logo(settings.design.logo.sha256) : null}
          />

          {/* Meldung und Prüfkarte zusammen: Dorthin führt „Ausstellen", wenn etwas ohne eigenen Schritt fehlt. */}
          <div id={CHECKS_ID} className="scroll-mt-20 space-y-4">
            <ErrorNote message={error} />
            {conflict ? (
              <button
                type="button"
                className="btn-secondary tx1-btn-lg tx1-btn-block"
                onClick={reload}
                disabled={reloading || pending}
              >
                <RotateCcw className="h-4 w-4" aria-hidden />
                {reloading ? 'Wird geladen …' : 'Neu laden'}
              </button>
            ) : null}
            <div className="card p-4">
              {shown.length === 0 ? (
                <div className="tx1-check">
                  <span className="tx1-check-icon tx1-level-ok" aria-hidden>
                    <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
                  </span>
                  <div>
                    <p className="tx1-check-text">Alles vollständig.</p>
                    <p className="tx1-check-hint">
                      {kind === 'invoice'
                        ? 'Alle Pflichtangaben einer Rechnung sind vorhanden.'
                        : 'Das Angebot kann raus.'}
                    </p>
                  </div>
                </div>
              ) : (
                shown.map((finding) => (
                  <FindingRow
                    key={`${finding.ruleId}${finding.refId ?? ''}`}
                    finding={finding}
                    action={findingAction(finding)}
                  />
                ))
              )}
              {warnings.map((finding) => (
                <FindingRow
                  key={`${finding.ruleId}${finding.refId ?? ''}`}
                  finding={finding}
                  action={findingAction(finding)}
                />
              ))}
              {obligation ? (
                <div className="tx1-check">
                  <span className="tx1-check-icon tx1-level-info" aria-hidden>
                    <FileCheck2 className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <p className="tx1-check-text">{obligation.reason}</p>
                    <p className="tx1-check-hint">
                      Die maschinenlesbare Fassung liegt der PDF in jedem Fall bei.
                    </p>
                    {obligation.ruleId === 'TX1-ERE-001-BEHOERDE' ? (
                      <p className="tx1-check-hint">
                        Die XRechnung laden Sie nach dem Ausstellen beim Beleg.
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
          <div className="hidden flex-col gap-2 lg:flex">
            <button
              type="button"
              className="btn-primary tx1-btn-lg tx1-btn-block"
              onClick={requestFinalize}
              disabled={pending}
            >
              {noun} ausstellen
            </button>
            <button
              type="button"
              className="btn-secondary tx1-btn-lg tx1-btn-block"
              onClick={saveDraft}
              disabled={pending}
            >
              Als Entwurf speichern
            </button>
          </div>
          <button
            type="button"
            className="btn-secondary tx1-btn-lg tx1-btn-block lg:hidden"
            onClick={saveDraft}
            disabled={pending}
          >
            Als Entwurf speichern
          </button>
          {draftId && actions.deleteDraft ? (
            <button
              type="button"
              className="tx1-btn-ghost tx1-btn-danger tx1-btn-block"
              onClick={() => {
                setError(null);
                setDeleteOpen(true);
              }}
              disabled={pending}
            >
              <Trash2 className="h-4 w-4" aria-hidden />
              Entwurf löschen
            </button>
          ) : null}
        </aside>
      </div>

      {/* Leiste am Handy ------------------------------------------------------ */}
      <div className="tx1-bottom-bar">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted">
            {noun === 'Rechnung' ? 'Rechnungsbetrag' : 'Angebotssumme'}
          </p>
          <p className="text-lg font-bold tabular-nums text-primary">{fmtEUR(totals.grossCents)}</p>
        </div>
        <button
          type="button"
          className="btn-primary tx1-btn-lg"
          onClick={requestFinalize}
          disabled={pending || restoring}
        >
          Ausstellen
        </button>
      </div>

      <Dialog
        open={newCustomerOpen}
        onClose={() => setNewCustomerOpen(false)}
        title="Neuer Kunde"
        dismissOnBackdrop={false}
      >
        <CustomerFields
          saveCustomer={actions.saveCustomer}
          submitLabel="Speichern und auswählen"
          onCancel={() => setNewCustomerOpen(false)}
          onSaved={(saved) => {
            selectCustomer(saved);
            setNewCustomerOpen(false);
          }}
        />
      </Dialog>

      <Dialog
        open={confirmOpen}
        onClose={() => (pending ? undefined : setConfirmOpen(false))}
        title={`${noun} jetzt ausstellen?`}
      >
        <p className="text-[15px] text-secondary">
          {noun} über <strong className="text-primary">{fmtEUR(totals.grossCents)}</strong> an{' '}
          <strong className="text-primary">{customer?.name}</strong>.
        </p>
        <ul className="mt-3 space-y-1.5 text-sm text-muted">
          <li>
            {kind === 'invoice'
              ? `Rechnungsdatum ${fmtDate(issueDate)}, fällig am ${fmtDate(addDays(issueDate, settings.paymentTermDays))}.`
              : `Angebotsdatum ${fmtDate(issueDate)}, gültig bis ${fmtDate(addDays(issueDate, settings.offerValidDays))}.`}
          </li>
          <li>Der Beleg bekommt jetzt seine Nummer.</li>
          <li>
            {kind === 'invoice'
              ? 'Danach lässt er sich nicht mehr ändern, nur noch stornieren.'
              : 'Danach lässt er sich nicht mehr ändern.'}
          </li>
        </ul>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            className="btn-secondary tx1-btn-lg"
            onClick={() => setConfirmOpen(false)}
            disabled={pending}
          >
            Noch nicht
          </button>
          <button
            type="button"
            className="btn-primary tx1-btn-lg"
            onClick={finalize}
            disabled={pending}
          >
            {pending ? 'Wird ausgestellt …' : 'Ja, ausstellen'}
          </button>
        </div>
      </Dialog>

      <Dialog
        open={deleteOpen}
        onClose={() => (pending ? undefined : setDeleteOpen(false))}
        title="Diesen Entwurf löschen?"
      >
        {datedUnits > 0 ? (
          <p className="alert-warning mb-3">
            {`Darin ${datedUnits === 1 ? 'steht eine Einheit' : `stehen ${datedUnits} Einheiten`} mit Tag, etwa aus der Tagesfrage. ${
              datedUnits === 1 ? 'Sie geht' : 'Sie gehen'
            } mit verloren, und die Tagesfrage fragt beantwortete Tage nicht noch einmal ab.`}
          </p>
        ) : null}
        <p className="text-sm text-secondary">
          Er ist noch nicht ausgestellt, es geht keine Nummer verloren.
        </p>
        <div className="mt-3">
          <ErrorNote message={error} />
        </div>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            className="btn-secondary tx1-btn-lg"
            onClick={() => setDeleteOpen(false)}
            disabled={pending}
          >
            Behalten
          </button>
          <button
            type="button"
            className="btn-danger-outline tx1-btn-lg"
            onClick={removeDraft}
            disabled={pending}
          >
            {pending ? 'Wird gelöscht …' : 'Löschen'}
          </button>
        </div>
      </Dialog>
    </div>
  );
}
