#!/bin/bash
# The host scripts' bats tests on Linux under bash 3.2 (#194), the version
# macOS's /bin/bash is on the home server. CI blocks on this one because a
# Linux runner is always free; the same tests on a Mac run beside it, for what
# only macOS's own commands show, and don't block. Works on a dev machine too.
set -euo pipefail

# bash:3.2, pinned by digest. Alpine, so the tests' tools are added each run.
IMAGE="bash:3.2@sha256:cf0cad9724a4ef6abc3a94e83bb3b7622770ed3063f4a4827339c0ab62d2b643"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"

docker run --rm -v "$REPO:/src:ro" -w /src "$IMAGE" bash -euc '
  apk add --no-cache --quiet build-base nodejs npm python3 ruby
  # The scripts name /bin/bash; a package may have put a newer one there.
  ln -sf /usr/local/bin/bash /bin/bash
  version="$(/bin/bash -c "echo \${BASH_VERSION}")"
  echo "bash $version"
  case "$version" in 3.2.*) ;; *) echo "not bash 3.2"; exit 1 ;; esac
  npx --yes bats@1.11.1 host/tests
'
