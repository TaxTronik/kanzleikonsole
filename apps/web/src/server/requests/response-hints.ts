/**
 * Vorgänge, an denen Hinweise zur Antwort auf eine Anforderung hängen: zur Nachricht an
 * der Anforderung, zur Abgabe am Formular. Das gilt für die Antwort selbst
 * (`notifyClientResponseTx`) und für eine abgewiesene Datei (`upload-abschluss.ts` im Worker).
 * Wer die Anforderung schließt, wieder öffnet oder zurückgibt, erledigt sie.
 */
export function clientResponseHints(request: { id: string; formSubmissionId: string | null }) {
  return [
    { resourceType: 'request', resourceId: request.id },
    ...(request.formSubmissionId
      ? [{ resourceType: 'form_submission', resourceId: request.formSubmissionId }]
      : []),
  ];
}
