'use client';

// Rückmeldung einer fibu-Aktion (Erfolg, Fehler, Hinweis) als Live-Region.
// Fachkatalog: FIBU-POST-STEPUP-001 (ungeprüfter Entwurf)

import Link from 'next/link';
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
  const role = feedback.tone === 'error' ? 'alert' : 'status';
  const { links = [] } = feedback;
  if (links.length === 0) {
    return (
      <p className={`${feedbackClass(feedback)} whitespace-pre-line`} role={role}>
        {feedback.text}
      </p>
    );
  }
  return (
    <div className={`${feedbackClass(feedback)} space-y-1`} role={role}>
      <p className="whitespace-pre-line">{feedback.text}</p>
      <ul className="space-y-0.5">
        {links.map((link) => (
          <li key={`${link.href}:${link.label}`}>
            <Link className="underline" href={link.href}>
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
