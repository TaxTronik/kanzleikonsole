# Verzweigte Audit-Kette beim Upgrade

Die Migration `20261201120000_audit_chain_linear_unique` legt einen eindeutigen Index auf
`audit_log (tenant_id, prev_hash)` an. Sie bricht ohne Änderung ab, wenn in einem Tenant bereits
zwei Audit-Einträge denselben Vorgänger haben:

```text
Audit-Kette verzweigt (AUDIT-HASH-CHAIN-001): mehrere Einträge mit demselben prev_hash bei Tenant (Anzahl Vorgänger): …
```

## Was das bedeutet

Bis zu dieser Version konnte eine Aktion mit festem Datenbank-Snapshot ein Audit-Ereignis an eine
veraltete Kettenspitze hängen, wenn im selben Moment ein zweites Ereignis desselben Tenants
geschrieben wurde. Betroffen waren der CSV-Export des Fristenkontrollbuchs, der Export der
GwG-Kontrollliste, der Tagesabschluss der Fristenkontrolle und der Rollout einer
Jahresabschluss-Kampagne. Die Einträge selbst sind vollständig gespeichert. Die Kettenprüfung
(`./taxtronik werkzeug verify-chain`, Prüflauf im Worker, Prüfseite) meldet ab der Verzweigung eine Abweichung.

Ob eine Verzweigung auf diesem Weg entstanden ist oder eine andere Ursache hat, zeigt die Meldung
nicht. Das ist im Einzelfall zu prüfen.

## Befund sichern

Schreibende Dienste bleiben gestoppt. Die folgenden Abfragen lesen nur:

```sql
SELECT tenant_id, encode(prev_hash, 'hex') AS prev_hash, count(*) AS nachfolger,
       array_agg(id ORDER BY id) AS audit_ids
  FROM audit_log
 GROUP BY tenant_id, prev_hash
HAVING count(*) > 1
 ORDER BY tenant_id, min(id);
```

```sql
SELECT id, occurred_at, actor_type, actor_id, action, resource_type, resource_id
  FROM audit_log
 WHERE id = ANY (ARRAY[…]::bigint[])
 ORDER BY id;
```

Ergebnis, den Bericht von `./taxtronik werkzeug verify-chain` und ein aktuelles Backup zusammen ablegen, wie im
Abschnitt „Audit-Chain-Bruch“ der [Betriebsanleitung](day-2-operations.md) beschrieben.

## Wie es weitergeht

Audit-Einträge werden nicht gelöscht oder umgeschrieben. Ein automatisches Verfahren, das eine
verzweigte Kette wieder in eine lineare Folge überführt, enthält diese Version nicht. Über das
weitere Vorgehen entscheidet die Kanzlei mit dem Hersteller anhand des gesicherten Befunds. Bis
dahin bleibt die Installation auf dem bisherigen Stand. Das Upgrade lässt sich erst abschließen,
wenn die Abfrage oben keine Zeile mehr liefert.

Das Verhalten ab dieser Version beschreibt die
[Regel AUDIT-HASH-CHAIN-001](../fachkatalog/regeln/audit-und-assurance/audit-hash-chain-001-tenant-hashkette.md).
