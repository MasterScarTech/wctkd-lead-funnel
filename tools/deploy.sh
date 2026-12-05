#!/bin/bash
# Deploy the Lead Funnel app to Cloudflare Pages project "leads", production branch main only.
# Preview: https://leads-example.pages.dev
# Do NOT attach a custom domain or change DNS from this script.
# Never deploys to staff-example.
# Needs wrangler 4 in $WRANGLER_DIR (default /tmp/wr4) and a wrangler OAuth login.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export CLOUDFLARE_ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-YOUR_CLOUDFLARE_ACCOUNT_ID}"
WR="${WRANGLER_DIR:-/tmp/wr4}/node_modules/.bin/wrangler"
STAGE="$(mktemp -d)"; trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/public" "$STAGE/node_modules/.cache"; echo '{"private": true}' > "$STAGE/package.json"
cp -r "$ROOT/site/." "$STAGE/public/"
# never ship a real student / family name from school systems (demo uses @example.com only)
if grep -rqE "@(your-school-domain)" "$STAGE/public" 2>/dev/null; then echo "Refusing to deploy: unexpected school-domain addresses in site files" >&2; exit 1; fi
cd "$STAGE"
"$WR" pages deploy public --project-name leads --branch main --commit-dirty=true
