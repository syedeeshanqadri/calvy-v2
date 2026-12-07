#!/bin/sh
# Container entrypoint (Dockerfile ENTRYPOINT). This is the source of truth for applying migrations on deploy:
# the NEW image applies its own prisma/migrations before it starts serving, so code never runs ahead of the schema.
# `prisma migrate deploy` uses DIRECT_URL (schema directUrl) and takes a Postgres advisory lock, so two containers
# starting at once are safe. On failure it exits non-zero without starting the server: the deploy fails and the old
# container keeps serving. Migrations must be additive (expand → migrate → contract, see docs/selfhost.md), because
# the old container keeps running for a moment against the new schema.
set -u

if [ "${SKIP_MIGRATIONS:-}" = "1" ]; then
  echo "migrations: skipped (SKIP_MIGRATIONS=1)"
else
  out=$(node node_modules/prisma/build/index.js migrate deploy 2>&1)
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "$out"
    echo "migrations: FAILED (prisma migrate deploy exit $status). Not starting the server." >&2
    exit 1
  fi
  # Prisma lists each applied migration as a "└─ <timestamp>_<name>/" line.
  applied=$(printf '%s\n' "$out" | grep -c -E '└─ [0-9]{14}_[^/]*/' || true)
  if [ "$applied" -gt 0 ]; then
    printf '%s\n' "$out" | grep -E '└─ [0-9]{14}_[^/]*/' | sed -e 's/^ *└─ /migrations: + /' -e 's#/$##'
    echo "migrations: applied $applied"
  else
    echo "migrations: up to date"
  fi
fi

exec node server.js
