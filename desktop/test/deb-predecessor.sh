#!/usr/bin/env bash
# Build a disposable older package for CI only, outside the artifact directory.
set -euo pipefail
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
dpkg-deb -R "$1" "$work/root"
version=$(dpkg-deb -f "$1" Version)
dpkg --compare-versions "$version~fixture" lt "$version"
(
  cd "$work/root"
  sed -i "s/^Version:.*/Version: $version~fixture/" DEBIAN/control
  cd usr/lib/agent-desk/resources/runtime
  python3 - <<'PY'
import hashlib
import json
from pathlib import Path

marker = Path("app/old-runtime-fixture.txt")
marker.write_bytes(b"previous package")
manifest = Path("manifest.json")
data = json.loads(manifest.read_bytes())
data["files"][str(marker)] = hashlib.sha256(marker.read_bytes()).hexdigest()
manifest.write_text(json.dumps(data))
PY
  cd "$work/root"
  find usr -type f -print0 | sort -z | xargs -0 md5sum > DEBIAN/md5sums
)
dpkg-deb --root-owner-group -Zgzip -z1 --build "$work/root" "$2"
