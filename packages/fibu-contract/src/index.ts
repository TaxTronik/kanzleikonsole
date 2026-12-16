// HTTP-Vertrag zwischen Kanzleikonsole und fibu (ADR 0001, Meilenstein F3a).
// Hängt nur von zod und node:crypto ab, damit die Konsole ihn vendoren kann (F5).
export * from './basis/json';
export * from './basis/zeichen';
export * from './akteur';
export * from './signatur';
export * from './erneute-anmeldung';
export * from './fehler';
export * from './bereiche/gemeinsam';
export * from './bereiche/einrichtung';
export * from './bereiche/buchen';
export * from './bereiche/abgaben';
export * from './bereiche/auswertungen';
export * from './bereiche/prueferzugang';
export * from './bereiche/shop-feed';
export * from './bereiche/system';
export * from './bereiche/taxone';
export * from './endpunkte';
