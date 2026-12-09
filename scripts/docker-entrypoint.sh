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
  # After a server reboot the database container may still be starting. Retry ONLY "cannot reach the database" errors
  # (P1001 can't reach, P1002 timed out, P1017 server closed the connection) for up to MIGRATE_RETRY_SECONDS (default 60);
  # any other failure (a broken migration) fails at once, because retrying it changes nothing.
  deadline=$(( $(date +%s) + ${MIGRATE_RETRY_SECONDS:-60} ))
  while :; do
    out=$(node node_modules/prisma/build/index.js migrate deploy 2>&1)
    status=$?
    [ "$status" -eq 0 ] && break
    printf '%s\n' "$out" | grep -q -E 'P1001|P1002|P1017' || break
    [ "$(date +%s)" -ge "$deadline" ] && break
    echo "migrations: database not reachable yet, retrying in 5s"
    sleep 5
  done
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
