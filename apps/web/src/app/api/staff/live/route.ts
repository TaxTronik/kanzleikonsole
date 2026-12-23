// Antwortet die App noch? Fragt lib/reachable-refresh.ts vor jedem zeitgesteuerten
// Nachladen. Eigener Pfad je Oberfläche, weil der Reverse-Proxy bei getrennten Domains
// nur deren Pfade durchreicht. Ohne Sitzung: Die Antwort nennt nichts als den Prozess.
export { GET } from '@/app/api/live/route';
