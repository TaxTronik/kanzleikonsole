import { FileText, Inbox, ListChecks, Mail, Zap, type LucideIcon } from 'lucide-react';
import type { WorkflowStepKind } from '@/lib/workflow-step-kinds';

export const STEP_KIND_ICON: Readonly<Record<WorkflowStepKind, LucideIcon>> = {
  TASK: ListChecks,
  DOCUMENT_UPLOAD: FileText,
  CLIENT_REQUEST: Inbox,
  CLIENT_FORM: FileText,
  CLIENT_EMAIL: Mail,
  N8N_TRIGGER: Zap,
};
