// Anwendungsfälle für Einrichtung und Einführung. Teil des Service aus ./service.ts.

import { catalogItemUsable } from './checks';
import type { IsoDate } from './dates';
import { TaxoneError } from './errors';
import {
  DEFAULT_ONBOARDING,
  MANUAL_STEPS,
  setupSteps,
  type OnboardingState,
  type SetupStep,
} from './onboarding';
import type { Store, StoreTx } from './store';
import type { Settings } from './types';

export interface SetupStatus {
  /** Alle Schritte: zuerst die der Nutzerin, dann die der betreuenden Stelle. */
  steps: SetupStep[];
  /** Erledigte und alle Schritte der Nutzerin. */
  userDone: number;
  userTotal: number;
  /** Erledigte und alle Schritte der betreuenden Stelle. */
  advisorDone: number;
  advisorTotal: number;
  /** Die Karte „Erste Schritte" ist ausgeblendet. */
  hidden: boolean;
  welcomeSeen: boolean;
  dismissedHints: string[];
  advisorLabel: string;
  greetingName: string;
}

interface OnboardingContext {
  store: Store;
  productName: string;
  settingsOf(tx: StoreTx): Promise<Settings>;
  today(): IsoDate;
  stamp(): string;
}

const HINT_ID = /^[a-z0-9-]{1,40}$/;

export function createOnboardingService(ctx: OnboardingContext) {
  const { store } = ctx;

  /** Ändert den Bedienzustand. Bewusst ohne Protokoll: Es ist kein Geschäftsvorfall. */
  function change(mutate: (state: OnboardingState) => OnboardingState): Promise<OnboardingState> {
    return store.transaction(async (tx) => {
      const settings = await ctx.settingsOf(tx);
      const onboarding = mutate({ ...DEFAULT_ONBOARDING, ...settings.onboarding });
      await tx.saveSettings({ ...settings, onboarding });
      return onboarding;
    });
  }

  return {
    getSetupStatus(): Promise<SetupStatus> {
      return store.transaction(async (tx) => {
        const settings = await ctx.settingsOf(tx);
        const catalog = (await tx.listCatalog()).filter((item) => item.active);
        // Jede Seite fragt danach: nur Zahlen, nicht der Bestand (TX1-LST-001).
        const { counts: inbound } = await tx.getInboundWork();
        const { counts: documents } = await tx.getDocumentOverview({
          today: ctx.today(),
          limit: 0,
        });
        const accounts = (await tx.listAccounts()).filter((account) => !account.archived);
        const steps = setupSteps({
          productName: ctx.productName,
          settings,
          units: (await tx.listBusinessUnits()).length,
          catalogActive: catalog.length,
          catalogUsable: catalog.filter((item) => catalogItemUsable(item, settings)).length,
          invoicesIssued: documents.issuedInvoices,
          inbound: inbound.all,
          inboundAssigned: inbound.withAccount,
          trips: (await tx.listTripPage({ offset: 0, limit: 0 })).total,
          accounts: accounts.length,
          accountsWithoutNumber: accounts.filter((account) => !account.ledgerNumber).length,
        });
        const of = (audience: SetupStep['audience']) =>
          steps.filter((step) => step.audience === audience);
        return {
          steps,
          userDone: of('user').filter((step) => step.done).length,
          userTotal: of('user').length,
          advisorDone: of('advisor').filter((step) => step.done).length,
          advisorTotal: of('advisor').length,
          hidden: !!settings.onboarding.checklistHidden,
          welcomeSeen: !!settings.onboarding.welcomeSeenAt,
          dismissedHints: settings.onboarding.dismissedHints,
          advisorLabel: settings.advisorLabel,
          greetingName: settings.greetingName,
        };
      });
    },

    /** Die Einführung ist gesehen oder übersprungen und erscheint nicht mehr von selbst. */
    markWelcomeSeen(): Promise<OnboardingState> {
      return change((state) => ({ ...state, welcomeSeenAt: state.welcomeSeenAt ?? ctx.stamp() }));
    },

    /** Einen Hinweis wegklicken. */
    async dismissHint(id: string): Promise<OnboardingState> {
      if (!HINT_ID.test(id)) throw new TaxoneError('Diesen Hinweis gibt es nicht.');
      return change((state) => ({
        ...state,
        dismissedHints: [...new Set([...state.dismissedHints, id])].slice(-60),
      }));
    },

    /** Einen Schritt abhaken, den taxone nicht selbst erkennen kann, oder den Haken zurücknehmen. */
    async setSetupStepChecked(id: string, checked: boolean): Promise<OnboardingState> {
      if (!MANUAL_STEPS.includes(id)) {
        throw new TaxoneError('Dieser Schritt hakt sich von selbst ab.');
      }
      return change((state) => ({
        ...state,
        checkedSteps: checked
          ? [...new Set([...state.checkedSteps, id])]
          : state.checkedSteps.filter((entry) => entry !== id),
      }));
    },

    /** Die Karte „Erste Schritte" auf der Startseite aus- oder wieder einblenden. */
    setChecklistHidden(hidden: boolean): Promise<OnboardingState> {
      return change((state) => {
        const { checklistHidden: _hidden, ...rest } = state;
        return hidden ? { ...rest, checklistHidden: true } : rest;
      });
    },

    /** Einführung, Hinweise und Startkarte wieder von vorn zeigen. Abgehakte Schritte bleiben. */
    restartOnboarding(): Promise<OnboardingState> {
      return change((state) => ({ dismissedHints: [], checkedSteps: state.checkedSteps }));
    },
  };
}
