"""Rechnet die Vektoren der Audit-Prüfkette ohne Code des Produkts nach.

Nachbau nach der Beschreibung in
docs/development/module/audit-protokollierung.md, Abschnitt „Format der
Prüfkette“. Scheitert dieser Test, passen Nachbau und Vektoren nicht mehr
zusammen, und ein Dritter könnte die Kette nicht nachrechnen. Änderungen am
Text der Beschreibung bemerkt er nicht.

Nur Standardbibliothek; läuft über `pnpm test:pruefkette-format` in test:ops.
Fachkatalog: AUDIT-HASH-CHAIN-001, AUDIT-ARCHIVE-001
"""

from __future__ import annotations

from decimal import Decimal
import hashlib
import json
from pathlib import Path
import re
import unittest


VEKTOREN = (
    Path(__file__).parents[2]
    / "packages/evidence/src/__tests__/fixtures/pruefkette-format.json"
)
EREIGNISFELDER = (
    "tenantId",
    "occurredAt",
    "actorType",
    "actorId",
    "action",
    "resourceType",
    "resourceId",
    "before",
    "after",
)
KURZFORMEN = {
    '"': '\\"',
    "\\": "\\\\",
    "\b": "\\b",
    "\f": "\\f",
    "\n": "\\n",
    "\r": "\\r",
    "\t": "\\t",
}


def text(wert: str) -> str:
    def zeichen(z: str) -> str:
        if z in KURZFORMEN:
            return KURZFORMEN[z]
        return f"\\u{ord(z):04x}" if z < " " or "\ud800" <= z <= "\udfff" else z

    return '"' + "".join(map(zeichen, wert)) + '"'


def zahl(wert: int | float) -> str:
    """Number::toString aus ECMA-262: kürzeste Ziffernfolge des Double-Werts."""
    double = float(wert)
    if double == 0:
        return "0"
    ziffernfolge, exponent = Decimal(repr(abs(double))).as_tuple()[1:]
    ziffern = "".join(map(str, ziffernfolge))
    stelle = len(ziffern) + exponent  # Position des Dezimalpunkts
    ziffern = ziffern.rstrip("0")
    vorzeichen = "-" if double < 0 else ""
    if len(ziffern) <= stelle <= 21:
        return vorzeichen + ziffern.ljust(stelle, "0")
    if 0 < stelle <= 21:
        return f"{vorzeichen}{ziffern[:stelle]}.{ziffern[stelle:]}"
    if -6 < stelle <= 0:
        return f"{vorzeichen}0.{'0' * -stelle}{ziffern}"
    bruch = f".{ziffern[1:]}" if len(ziffern) > 1 else ""
    return f"{vorzeichen}{ziffern[0]}{bruch}e{stelle - 1:+d}"


def schluesselfolge(schluessel: str) -> tuple[int, int, bytes]:
    """Ganzzahlen von 0 bis 2^32-2 zuerst nach Wert, danach nach UTF-16-Einheiten."""
    if re.fullmatch(r"0|[1-9][0-9]{0,9}", schluessel) and int(schluessel) <= 2**32 - 2:
        return (0, int(schluessel), b"")
    return (1, 0, schluessel.encode("utf-16-be", "surrogatepass"))


def kanonisch(wert: object) -> str:
    if wert is None:
        return "null"
    if isinstance(wert, bool):
        return "true" if wert else "false"
    if isinstance(wert, str):
        return text(wert)
    if isinstance(wert, (int, float)):
        return zahl(wert)
    if isinstance(wert, list):
        return "[" + ",".join(map(kanonisch, wert)) + "]"
    assert isinstance(wert, dict)
    paare = (f"{text(k)}:{kanonisch(wert[k])}" for k in sorted(wert, key=schluesselfolge))
    return "{" + ",".join(paare) + "}"


def startwert(tenant_id: str) -> bytes:
    return hashlib.sha256(b"taxtronik-genesis:" + tenant_id.encode()).digest()


def ereignishash(vorgaenger: bytes, ereignis: dict[str, object]) -> bytes:
    inhalt = kanonisch({feld: ereignis[feld] for feld in EREIGNISFELDER})
    return hashlib.sha256(vorgaenger + inhalt.encode()).digest()


def hexwert(feld: str) -> bytes:
    assert feld.startswith("hex:")
    return bytes.fromhex(feld[4:])


class PruefketteFormat(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.vektoren = json.loads(VEKTOREN.read_text(encoding="utf-8"))

    def test_kanonische_darstellung(self) -> None:
        self.assertGreater(len(self.vektoren["kanonisch"]), 10)
        for vektor in self.vektoren["kanonisch"]:
            with self.subTest(vektor["name"]):
                self.assertEqual(kanonisch(vektor["eingabe"]), vektor["ausgabe"])

    def test_startwert(self) -> None:
        start = self.vektoren["startwert"]
        self.assertEqual(startwert(start["tenantId"]).hex(), start["sha256"])

    def test_ereignishash(self) -> None:
        self.assertGreater(len(self.vektoren["ereignisse"]), 1)
        for vektor in self.vektoren["ereignisse"]:
            with self.subTest(vektor["name"]):
                vorgaenger = bytes.fromhex(vektor["vorgaenger"])
                self.assertEqual(
                    ereignishash(vorgaenger, vektor["ereignis"]).hex(), vektor["sha256"]
                )

    def test_archivsegment(self) -> None:
        archiv = self.vektoren["archiv"]
        datei = "".join(zeile + "\n" for zeile in archiv["zeilen"]).encode()
        self.assertEqual(hashlib.sha256(datei).hexdigest(), archiv["dateiSha256"])
        vorgaenger = bytes.fromhex(archiv["ersterVorgaenger"])
        self.assertGreater(len(archiv["zeilen"]), 1)
        for zeile in archiv["zeilen"]:
            eintrag = json.loads(zeile)
            self.assertEqual(kanonisch(eintrag), zeile)
            self.assertEqual(hexwert(eintrag["prevHash"]), vorgaenger)
            vorgaenger = ereignishash(vorgaenger, eintrag)
            self.assertEqual(hexwert(eintrag["thisHash"]), vorgaenger)
        self.assertEqual(vorgaenger.hex(), archiv["letzterHash"])


if __name__ == "__main__":
    unittest.main()
