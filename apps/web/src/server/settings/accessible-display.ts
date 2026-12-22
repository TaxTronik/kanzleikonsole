import 'server-only';

import {
  displayOptionsFromProfile,
  type AccessibleDisplayOptions,
} from '@/lib/accessible-display-options';
import type { AccountDisplaySource } from './layout-settings';

// Request-scoped and keyed by the complete actor identity (layout-settings.ts).
// Never use a shared browser preference or a tenant-wide setting for this
// personal display mode; it is therefore never cached across requests.

export interface AccessibleDisplaySetting {
  enabled: boolean;
  options: AccessibleDisplayOptions;
}

export function accessibleDisplayFromAccount(
  account: AccountDisplaySource | null,
): AccessibleDisplaySetting {
  return {
    enabled: account?.accessibleDisplay === true,
    options: displayOptionsFromProfile(account),
  };
}
