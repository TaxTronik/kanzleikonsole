/**
 * Vorgänge, an denen Hinweise des Mandanten zu einer Anforderung hängen
 * (`notifyClientResponseTx`): Nachrichten an der Anforderung, die Abgabe am
 * Formular. Wer die Anforderung schließt oder zurückgibt, erledigt beide.
 */
export function clientResponseHints(request: { id: string; formSubmissionId: string | null }) {
  return [
    { resourceType: 'request', resourceId: request.id },
    ...(request.formSubmissionId
      ? [{ resourceType: 'form_submission', resourceId: request.formSubmissionId }]
      : []),
  ];
}
