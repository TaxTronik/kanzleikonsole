// =============================================================================
// Bucket-Schlüssel für Client-IPs (IP-Rate-Limits, distinkte Fehl-IPs).
//
// Einem IPv6-Anschluss wird üblicherweise ein ganzes /64 zugeteilt; die
// unteren 64 Bit wählt der Client frei. Zählte jede Adresse einzeln, umginge
// eine einzige Quelle jedes IP-Limit durch Adresswechsel und stellte allein
// die fünf "verschiedenen" IPs der Kontosperre (lockout.ts). Buckets und
// Zählschlüssel fassen IPv6 deshalb auf das /64-Präfix zusammen. IPv4 und
// IPv4-mapped IPv6 bleiben unverändert.
//
// Nur für Schlüssel: Audit und Logs behalten die volle Adresse. Ohne
// Abhängigkeiten, damit lockout.ts (DI-rein) den Helfer nutzen kann.
// =============================================================================

import { isIPv6 } from 'node:net';

const IPV4_MAPPED_IPV6 = /^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/;

/**
 * Schlüsselanteil einer Client-IP: für IPv6 das /64-Präfix
 * (`2001:db8:1:2::/64`), sonst der Wert selbst.
 */
export function ipRateLimitKey(ip: string): string {
  if (!isIPv6(ip)) return ip;
  let canonical: string;
  try {
    // Wie normalizeIpAddress: kanonische Form über den WHATWG-URL-Parser.
    canonical = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  } catch {
    return ip;
  }
  if (IPV4_MAPPED_IPV6.test(canonical)) return ip;
  const [head = '', tail] = canonical.split('::');
  const leading = head ? head.split(':') : [];
  const trailing = tail ? tail.split(':') : [];
  const groups =
    tail === undefined
      ? leading
      : [...leading, ...Array<string>(8 - leading.length - trailing.length).fill('0'), ...trailing];
  return `${groups.slice(0, 4).join(':')}::/64`;
}
