#!/bin/sh
# Release gates for Cloudflare Workers Builds (build command: npm ci --ignore-scripts && npm run ci:build).
# Runs without the deploy credential: only the deploy step needs it.
# Gates: tests, leak check (files and commit e-mails), gitleaks (history), and the packed tarball installed outside the
# repository (LICENSE and README present, no lab-only references, connector tests on the installed files).
set -eu
unset CLOUDFLARE_API_TOKEN CF_API_TOKEN 2>/dev/null || true
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"

echo '== tests'
npm test

echo '== leak check: files'
node scripts/leak-check.mjs

echo '== leak check: commit e-mails'
git fetch --quiet --unshallow 2>/dev/null || true
git fetch --quiet origin main 2>/dev/null || true
if git rev-parse --verify --quiet FETCH_HEAD >/dev/null && [ "$(git rev-parse FETCH_HEAD)" != "$(git rev-parse HEAD)" ]; then
  node scripts/leak-check.mjs --authors "FETCH_HEAD..HEAD"
fi
node scripts/leak-check.mjs --authors "HEAD"

echo '== gitleaks: history'
gl=$(mktemp -d)
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) asset=gitleaks_8.30.1_linux_x64.tar.gz; sum=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
  *) asset= ;;
esac
if [ -n "$asset" ]; then
  curl -sSfL "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/$asset" -o "$gl/gl.tgz"
  echo "$sum  $gl/gl.tgz" | sha256sum -c - >/dev/null
  tar xzf "$gl/gl.tgz" -C "$gl" gitleaks
  "$gl/gitleaks" git . --redact --no-banner --exit-code 1
elif command -v gitleaks >/dev/null 2>&1; then
  gitleaks git . --redact --no-banner --exit-code 1
else
  echo 'gitleaks unavailable on this platform'; exit 1
fi

echo '== installed tarball'
out=$(mktemp -d)
trap 'rm -rf "$out" "$gl"' EXIT
npm pack --silent --pack-destination "$out" >/dev/null
ver() { node -p "require('$root/node_modules/$1/package.json').version"; }
mkdir "$out/try" && cd "$out/try" && npm init -y >/dev/null
npm install --ignore-scripts --no-audit --no-fund --silent "$out"/unfold-bioswarm-pi-*.tgz "typebox@$(ver typebox)" \
  "@earendil-works/pi-ai@$(ver @earendil-works/pi-ai)" "@earendil-works/pi-coding-agent@$(ver @earendil-works/pi-coding-agent)" >/dev/null
pkg=node_modules/@unfold/bioswarm-pi
test -s "$pkg/LICENSE" && test -s "$pkg/README.md" || { echo 'missing LICENSE or README in the package'; exit 1; }
if grep -rniE 'pool|socket|rpc' "$pkg"; then echo 'lab-only reference in the package'; exit 1; fi
# node --test skips node_modules, so the installed files are copied next to it.
cp -R "$pkg" installed && cp "$root"/*.test.mjs installed/
node --test installed/connector.test.mjs installed/policy.test.mjs
echo 'ci-check: all gates passed'
