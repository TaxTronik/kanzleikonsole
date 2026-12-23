'use client';

// =============================================================================
// Belegnummer einer Buchung (Belegfeld 1)
// Fachkatalog: FIBU-DIENST-001 (ungeprüfter Entwurf)
//
// Pflicht in jeder Maske; Leerzeichen allein zählen nicht, fibu wiese sie ab. Die
// Kennung eines Bankumsatzes ist keine Belegnummer (FP-V2-N02): Ohne Rechnung aus dem
// Kontoabgleich bleibt das Feld leer, und `missingHint` sagt, was einzutragen ist.
// =============================================================================

export function ReferenceField({
  id,
  label,
  className,
  value,
  disabled = false,
  missingHint,
  onChange,
}: {
  id: string;
  label: string;
  className?: string;
  value: string;
  disabled?: boolean;
  /** Hinweis, solange die Angabe fehlt. */
  missingHint?: string | undefined;
  onChange: (value: string) => void;
}) {
  const hint = disabled || value.trim() !== '' ? undefined : missingHint;
  return (
    <div className={className}>
      <label className="label-sm" htmlFor={id}>
        {label}
        <input
          id={id}
          className="input mt-1 font-mono"
          required
          pattern=".*\S.*"
          title="Bitte eine Belegnummer eintragen"
          maxLength={100}
          disabled={disabled}
          aria-describedby={hint ? `${id}-hint` : undefined}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      {hint ? (
        <p id={`${id}-hint`} className="mt-1 text-xs text-secondary">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
