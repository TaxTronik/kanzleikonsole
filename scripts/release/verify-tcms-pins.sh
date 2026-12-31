#!/usr/bin/env bash
# Release-Gate fuer die Images von Tax-CMS; Optionen und Ablauf: verify-dienst-pins.sh.
set -euo pipefail
exec bash "$(dirname "${BASH_SOURCE[0]}")/verify-dienst-pins.sh" tcms "$@"
