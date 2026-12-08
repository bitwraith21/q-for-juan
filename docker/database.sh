#!/bin/bash
set -euo pipefail

if [ "$(id -u)" = 0 ]; then
    mkdir -p /backup /restore /recovery-control /tmp/pgbackrest
    chown postgres:postgres /backup /restore /tmp/pgbackrest
    chmod 700 /backup /restore
    # Web and agent run as different UIDs. Only these two services mount this volume.
    chmod 1777 /recovery-control
fi
if [ "${1:-}" = agent ]; then
    exec gosu postgres python3 /opt/queue/recovery-agent.py
fi
if [ "${1:-}" = restore-test ]; then
    shift
    exec gosu postgres /opt/queue/restore-test.sh "$@"
fi
exec docker-entrypoint.sh "$@"
