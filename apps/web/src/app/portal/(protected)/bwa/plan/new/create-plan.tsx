'use client';

import type { ComponentProps } from 'react';
import { PlanWizard } from '@/components/bwa/plan-wizard';
import { useShownClientId } from '@/components/shown-client';
import { createPlanAction } from '../actions';

/** Planungsassistent des Portals: legt nur für den angezeigten Mandanten an. */
export function CreatePlan(props: Omit<ComponentProps<typeof PlanWizard>, 'onCreate'>) {
  const shownClientId = useShownClientId();
  return <PlanWizard {...props} onCreate={createPlanAction.bind(null, shownClientId)} />;
}
