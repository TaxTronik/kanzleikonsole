import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(__dirname, '../../prisma/migrations/20260823160000_form_upload_relation/migration.sql'),
  'utf8',
);

describe('Formular-Upload-Provenienz', () => {
  it('bindet Submission und Feld per Constraint, FK und Index', () => {
    expect(migration).toContain('"document_form_upload_pair_check"');
    expect(migration).toContain('"document_form_submission_fkey"');
    expect(migration).toContain('"document_form_submission_idx"');
    expect(migration).toContain('"document_open_form_field_upload_unique"');
    expect(migration).toContain('WHERE "form_submission_id" IS NOT NULL');
    expect(migration).toContain('AND "deleted_at" IS NULL');
  });

  it('vertraut beim Legacy-Backfill nicht allein den vom Mandanten steuerbaren answers', () => {
    expect(migration).toContain('JOIN "audit_log" audit');
    expect(migration).toContain('audit."action" = \'form.submission.upload\'');
    expect(migration).toContain('audit."after" ->> \'submissionId\'');
    expect(migration).toContain('audit."after" ->> \'fieldKey\'');
    expect(migration).toContain("THEN (entry.value ->> 'documentId')::UUID");
    expect(migration).toContain('ELSE NULL');
  });
});
