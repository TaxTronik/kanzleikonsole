// Zulässige Tage für Fälligkeiten und Pausen von Workflows. Beim Eintippen
// meldet der Browser gültige Zwischenstände wie 0002-01-24; außerhalb dieser
// Grenzen ist ein Datum ein Eingabefehler.
export const WORKFLOW_DATE_MIN = '2000-01-01';
export const WORKFLOW_DATE_MAX = '2099-12-31';
