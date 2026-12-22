// CLIENT-FEEDBACK-001 / TAX-NOTICE-DECISION-001: these are operational policies, not legal conclusions.
export { FEEDBACK_INTERVAL_DAYS, canInviteFeedback } from '@taxtronik/db/workflow-feedback';
export function validInteractionResponse(kind: string, response: string): boolean {
  return kind === 'NOTICE'
    ? ['APPEAL_REQUESTED', 'NO_OBJECTIONS'].includes(response)
    : kind === 'FEEDBACK' && ['1', '2', '3', '4', '5'].includes(response);
}
