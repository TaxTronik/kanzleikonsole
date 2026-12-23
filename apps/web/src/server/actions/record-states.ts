import { assertFormRevision, formRevision } from './form-revision';
import type {
  BwaPlan,
  BwaPlanLine,
  ClientCustomFieldDef,
  DocumentType,
  EmailTemplate,
  FormField,
  FormTemplate,
  InvoiceCategory,
  RequestTemplate,
  StaffSkill,
  StaffUser,
  TaxFiling,
  TaxScheduleConfig,
  WorkflowStep,
  WorkflowTemplate,
} from '@prisma/client';

// Angaben je Datensatz, die ein Bearbeitungsformular auf einmal ersetzt. Seite und
// Action bilden daraus denselben Vergleichswert (form-revision.ts). Spalten, die das
// Formular nicht schreibt (Reihenfolge, Zeitstempel), gehören nicht dazu.

export const emailTemplateState = (
  t: Pick<EmailTemplate, 'name' | 'category' | 'subject' | 'bodyMd' | 'active'>,
) => ({
  name: t.name,
  category: t.category,
  subject: t.subject,
  bodyMd: t.bodyMd,
  active: t.active,
});

export const requestTemplateState = (
  t: Pick<
    RequestTemplate,
    | 'name'
    | 'category'
    | 'title'
    | 'description'
    | 'priority'
    | 'dueAfterDays'
    | 'formTemplateId'
    | 'active'
  >,
) => ({
  name: t.name,
  category: t.category,
  title: t.title,
  description: t.description,
  priority: t.priority,
  dueAfterDays: t.dueAfterDays,
  formTemplateId: t.formTemplateId,
  active: t.active,
});

export const invoiceCategoryState = (
  c: Pick<InvoiceCategory, 'name' | 'slug' | 'emailTemplateId' | 'active'>,
) => ({ name: c.name, slug: c.slug, emailTemplateId: c.emailTemplateId, active: c.active });

export const customFieldState = (
  f: Pick<ClientCustomFieldDef, 'label' | 'helpText' | 'appliesTo' | 'options' | 'active'>,
) => ({
  label: f.label,
  helpText: f.helpText,
  appliesTo: f.appliesTo,
  options: f.options,
  active: f.active,
});

export const documentTypeState = (t: Pick<DocumentType, 'name' | 'active'>) => ({
  name: t.name,
  active: t.active,
});

export const skillState = (s: Pick<StaffSkill, 'label' | 'color'>) => ({
  label: s.label,
  color: s.color,
});

export const professionalProfileState = (
  u: Pick<StaffUser, 'isProfessional' | 'datevAdvisorNumber'>,
) => ({ isProfessional: u.isProfessional, datevAdvisorNumber: u.datevAdvisorNumber });

export const taxFilingState = (
  f: Pick<
    TaxFiling,
    | 'filingDate'
    | 'expectedAssessed'
    | 'expectedPrepaid'
    | 'expectedRefund'
    | 'expectedPay'
    | 'clientNote'
    | 'internalNote'
    | 'documentId'
  >,
) => ({
  filingDate: f.filingDate,
  expectedAssessed: f.expectedAssessed?.toFixed(2),
  expectedPrepaid: f.expectedPrepaid?.toFixed(2),
  expectedRefund: f.expectedRefund?.toFixed(2),
  expectedPay: f.expectedPay?.toFixed(2),
  clientNote: f.clientNote,
  internalNote: f.internalNote,
  documentId: f.documentId,
});

/** Zugeordnete Kennungen ohne Reihenfolge: Rollen, Rechte, Personen, Tätigkeitsbereiche. */
export const idSetState = (ids: readonly string[]) => [...ids].sort();

/** Wie `assertFormRevision` für eine Zuordnung, deren geladene Kennungen das Formular mitsendet. */
export function assertLoadedIds(
  loaded: readonly string[] | undefined,
  stored: readonly string[],
  was: string,
): void {
  assertFormRevision(loaded && formRevision(idSetState(loaded)), idSetState(stored), was);
}

/**
 * `steps` in der gespeicherten Reihenfolge. Die verknüpften Leitfäden vergleicht
 * `assertArticleLinksUnchangedTx` (server/knowledge/article-links.ts).
 */
export const workflowTemplateState = (
  t: Pick<WorkflowTemplate, 'description' | 'defaultSkillId'> & { steps: WorkflowStep[] },
) => ({
  description: t.description,
  defaultSkillId: t.defaultSkillId,
  steps: t.steps.map((s) => ({
    title: s.title,
    description: s.description,
    dueAfterDays: s.dueAfterDays,
    skillId: s.skillId,
    kind: s.kind,
    config: s.config,
    n8nEvent: s.n8nEvent,
  })),
});

/** `fields` in der gespeicherten Reihenfolge. */
export const formTemplateState = (
  t: Pick<FormTemplate, 'description' | 'introMd'> & { fields: FormField[] },
) => ({
  description: t.description,
  introMd: t.introMd,
  fields: t.fields.map((f) => ({
    key: f.key,
    label: f.label,
    type: f.type,
    required: f.required,
    helpText: f.helpText,
    defaultValue: f.defaultValue,
    minValue: f.minValue,
    maxValue: f.maxValue,
    options: f.options,
  })),
});

export const taxScheduleState = (
  configs: Array<
    Pick<
      TaxScheduleConfig,
      | 'kind'
      | 'active'
      | 'hasDauerfrist'
      | 'advised'
      | 'autoRequest'
      | 'reminderDaysBefore'
      | 'staffLeadDays'
    >
  >,
) =>
  Object.fromEntries(
    configs.map((c) => [
      c.kind,
      {
        active: c.active,
        hasDauerfrist: c.hasDauerfrist,
        advised: c.advised,
        autoRequest: c.autoRequest,
        reminderDaysBefore: c.reminderDaysBefore,
        staffLeadDays: c.staffLeadDays,
      },
    ]),
  );

export const bwaPlanState = (
  p: Pick<BwaPlan, 'name' | 'notes' | 'status'> & {
    lines: Array<Pick<BwaPlanLine, 'axis' | 'amount' | 'note'>>;
  },
) => ({
  name: p.name,
  notes: p.notes,
  status: p.status,
  lines: Object.fromEntries(
    p.lines.map((l) => [l.axis, { amount: l.amount.toFixed(2), note: l.note }]),
  ),
});
