# Werte eines Schlüssels aus den CI-Workflows, je Fundstelle eine Zeile:
#   <datei>:<zeile>: <wert>
#
#   awk -v schluessel='uses' -f scripts/workflow-werte.awk <workflow>...
#
# Ohne YAML-Parser, weil die Pin-Guards vor der Installation laufen. Erkannt
# werden der Schlüssel in eigener Zeile, hinter dem Listenstrich, in
# Anführungszeichen und in der Flow-Form ({ uses: … }). Kommentare zählen nicht.
# Steht der Wert nicht auf derselben Zeile, bleibt er leer.
BEGIN {
  quote = "[\"\047]?"
  muster = "(^|[[:space:],{])" quote "(" schluessel ")" quote "[[:space:]]*:([[:space:]]+[^[:space:],}]*|$)"
}
{
  zeile = $0
  sub(/\r$/, "", zeile)
  sub(/^[[:space:]]*#.*$/, "", zeile)
  sub(/[[:space:]]#.*$/, "", zeile)
  while (match(zeile, muster)) {
    wert = substr(zeile, RSTART, RLENGTH)
    zeile = substr(zeile, RSTART + RLENGTH)
    sub(/^[^:]*:[[:space:]]*/, "", wert)
    gsub(/["\047]/, "", wert)
    print FILENAME ":" FNR ": " wert
  }
}
