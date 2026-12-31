-- MAIL-OUTBOX-001: Versandauftrag an die Betreuung eines Mandanten. Die Empfänger bestimmt der
-- Worker beim Versand. Eigene Migration, weil ein neuer Enum-Wert erst nach ihrem Ende
-- verwendbar ist.
ALTER TYPE public."mail_outbox_kind" ADD VALUE 'CLIENT_STAFF';
