#!/bin/sh
# Starts the server in its container, with continuous backups when there's storage for them.
set -e
config=${LITESTREAM_CONFIG:-/app/packages/sync/litestream.yml}

if [ -z "$BUCKET_NAME" ]; then
  if [ "$SNAPSHOTS_ONLY" = "1" ]; then
    echo "No backup storage: relying on Fly's daily volume snapshots."
    exec bun packages/sync/src/main.ts
  fi
  echo "No backup storage: run 'fly storage create', or set SNAPSHOTS_ONLY=1 (see DEPLOY.md)." >&2
  exit 1
fi

# A new, empty volume gets the latest backup. If there is a backup but it can't be read, this stops
# here rather than start with no accounts and back that up.
litestream restore -config "$config" -if-db-not-exists -if-replica-exists "$SYNC_DB_PATH"

exec litestream replicate -config "$config" -exec "bun packages/sync/src/main.ts"
