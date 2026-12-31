// Echter Leserprozess, in dem ein Fehler außerhalb des Auftrags auftritt, wie ihn ein
// Parser aus einem Stream-Ereignis werfen kann.
process.stdin.once('end', () => {
  throw new Error('neben dem Auftrag');
});

void import('../dienst/leser');
