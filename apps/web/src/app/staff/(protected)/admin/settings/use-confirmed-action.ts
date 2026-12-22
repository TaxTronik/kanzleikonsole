'use client';

import { useCallback, type TransitionStartFunction } from 'react';
import { confirmDialog } from '@/components/ui/modal';
import { callAction, type ActionCallResult } from '@/lib/call-action';

type Confirmation<TArgs extends unknown[]> = string | null | ((...args: TArgs) => string | null);

interface ConfirmedActionOptions<TArgs extends unknown[], TResult> {
  startTransition: TransitionStartFunction;
  confirmation: Confirmation<TArgs>;
  action: (...args: TArgs) => Promise<TResult>;
  onPending?: (...args: TArgs) => void;
  onResult?: (result: ActionCallResult<TResult>, ...args: TArgs) => void;
}

/**
 * Gemeinsamer Ablauf fuer irreversible Admin-Aktionen. Der aufrufende Screen
 * behaelt seine eine Transition und damit die bestehende globale Busy-Semantik.
 */
export function useConfirmedAction<TArgs extends unknown[], TResult>({
  startTransition,
  confirmation,
  action,
  onPending,
  onResult,
}: ConfirmedActionOptions<TArgs, TResult>): (...args: TArgs) => void {
  return useCallback(
    async (...args: TArgs) => {
      const message = typeof confirmation === 'function' ? confirmation(...args) : confirmation;
      if (message && !(await confirmDialog(message))) return;

      onPending?.(...args);
      startTransition(async () => {
        const result = await callAction(() => action(...args));
        onResult?.(result, ...args);
      });
    },
    [action, confirmation, onPending, onResult, startTransition],
  );
}
