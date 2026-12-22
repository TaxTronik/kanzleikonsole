'use client';

// Rückmeldung einer fibu-Aktion (Erfolg, Fehler, Hinweis) als Live-Region.
// Fachkatalog: FIBU-POST-STEPUP-001 (ungeprüfter Entwurf)

import type { FibuFeedback } from './feedback-store';

const FEEDBACK_CLASS: Readonly<Record<FibuFeedback['tone'], string>> = {
  success: 'alert-success-sm',
  // Erfolg mit Hinweisen, die vor dem Festschreiben zu erledigen sind.
  warning: 'alert-warning',
  error: 'alert-error-sm',
  info: 'alert-info-sm',
};

export function feedbackClass(feedback: FibuFeedback): string {
  return FEEDBACK_CLASS[feedback.tone];
}

export function ActionFeedback({ feedback }: { feedback: FibuFeedback | null }) {
  if (!feedback) return null;
  return (
    <p
      className={`${feedbackClass(feedback)} whitespace-pre-line`}
      role={feedback.tone === 'error' ? 'alert' : 'status'}
    >
      {feedback.text}
    </p>
  );
}
