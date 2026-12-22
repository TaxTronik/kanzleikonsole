/** Überspringt die Warnung vor einem möglichen Doppel-Mandanten (beide Anlagewege). */
export function ConfirmDuplicateField() {
  return (
    <label className="flex items-center gap-2 text-sm text-muted">
      <input type="checkbox" name="confirmDuplicate" value="1" className="checkbox" />
      Trotzdem anlegen, auch wenn ein möglicher Doppel-Mandant gemeldet wird
    </label>
  );
}
