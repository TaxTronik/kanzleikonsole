/**
 * SHA-256 einer ganzen Datei. Rechnet außerhalb der Ereignisschleife: `createHash` hielte den
 * Prozess je 25 MB rund 80 ms an, und ein Upload braucht den Wert mehrmals.
 */
export async function sha256(bytes: Uint8Array): Promise<Buffer> {
  return Buffer.from(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
}
