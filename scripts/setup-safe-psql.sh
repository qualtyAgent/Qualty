#!/usr/bin/env bash
# Per-developer setup for the safe-psql wrapper.
#
# Idempotent. Does:
#   1. Symlink ./scripts/safe-psql → ~/.local/bin/safe-psql (skipped if a
#      different version already exists; we don't clobber).
#   2. Append [larpscan-prod] section to ~/.pg_service.conf, fetching the
#      AI_READONLY_DB_PASSWORD from Doppler (project qualty, config prd).
#   3. Print next steps (open the SSH tunnel, run a test query).
#
# Run via:  npm run setup:safe-psql
set -euo pipefail

REPO_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
SAFE_PSQL_SRC=$REPO_ROOT/scripts/safe-psql
SAFE_PSQL_DST=$HOME/.local/bin/safe-psql
SVC=$HOME/.pg_service.conf

step() { printf '\n%s\n' "==> $*"; }
warn() { printf 'WARN: %s\n' "$*" >&2; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

# ---- 1. install safe-psql to ~/.local/bin/ ----
step "Installing safe-psql to ~/.local/bin/"
mkdir -p "$HOME/.local/bin"

if [[ -e $SAFE_PSQL_DST || -L $SAFE_PSQL_DST ]]; then
  current_target=$(readlink "$SAFE_PSQL_DST" 2>/dev/null || echo "")
  if [[ "$current_target" == "$SAFE_PSQL_SRC" ]]; then
    echo "  ✓ already symlinked to repo copy"
  else
    warn "  ~/.local/bin/safe-psql already exists and is not a symlink to this repo."
    warn "  Leaving it alone. If you want to switch, remove it manually:"
    warn "    rm $SAFE_PSQL_DST && bash $0"
  fi
else
  ln -s "$SAFE_PSQL_SRC" "$SAFE_PSQL_DST"
  echo "  ✓ symlinked $SAFE_PSQL_SRC → $SAFE_PSQL_DST"
fi

# Check PATH
case ":$PATH:" in
  *":$HOME/.local/bin:"*)
    echo "  ✓ ~/.local/bin is on PATH"
    ;;
  *)
    warn "  ~/.local/bin is NOT on PATH. Add to your shell rc:"
    warn "    export PATH=\"\$HOME/.local/bin:\$PATH\""
    ;;
esac

# ---- 2. populate [larpscan-prod] in ~/.pg_service.conf ----
step "Configuring ~/.pg_service.conf"
touch "$SVC"
chmod 600 "$SVC"

if grep -q '^\[larpscan-prod\]' "$SVC"; then
  echo "  ✓ [larpscan-prod] section already present"
else
  command -v doppler >/dev/null || fail "doppler CLI not found. Install: brew install dopplerhq/cli/doppler"
  echo "  Fetching AI_READONLY_DB_PASSWORD from Doppler (qualty/prd)..."
  PWD_VAL=$(doppler secrets get AI_READONLY_DB_PASSWORD --project qualty --config prd --plain 2>/dev/null || true)
  [[ -n "$PWD_VAL" ]] || fail "could not fetch AI_READONLY_DB_PASSWORD — make sure you're logged in: doppler login"

  cat >> "$SVC" <<EOF

[larpscan-prod]
host=localhost
port=5435
user=ai_readonly
dbname=qualty-prod
password=$PWD_VAL
EOF
  echo "  ✓ appended [larpscan-prod] (mode 600)"
fi

# ---- 3. next steps ----
step "Done. Next steps:"
cat <<EOF
  1. Make sure 'my-vps' SSH alias is set up — see docs/ssh-setup.md.
  2. Open the SSH tunnel:    npm run tunnel:db
  3. Test the connection:    safe-psql larpscan-prod -c "SELECT 1"
EOF
