#!/usr/bin/env bash
# Publish every plugin package in this suite to npm.
# Requires an authenticated npm session that belongs to the @elysium scope owner.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
for package in daybreak-sentinel flawless-ego hoarding-calico relentless-sword trickster-contraption; do
  echo "=== $package ==="
  (cd "$root/$package" && npm publish --access public "$@")
done
