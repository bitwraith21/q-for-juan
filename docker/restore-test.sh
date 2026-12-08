#!/bin/bash
set -euo pipefail

name="${1:?provide an isolated test name}"
shift
[[ "$name" =~ ^[a-zA-Z0-9-]{1,60}$ ]] || exit 2
arguments=()
case "${1:-}" in
    time)
        [[ "${2:-}" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}[-T\ ][0-9:.+Z\ -]+$ ]] || exit 2
        target="${2/T/ }"
        target="${target/%Z/+00}"
        arguments=(--type=time "--target=$target" --target-action=promote)
        ;;
    backup)
        [[ "${2:-}" =~ ^[0-9]{8}-[0-9]{6}F$ ]] || exit 2
        arguments=("--set=$2" --type=immediate --target-action=promote)
        ;;
    *) exit 2 ;;
esac
repo="${3:-1}"
[[ "$repo" =~ ^[12]$ ]] || exit 2
data="/restore/$name"
mkdir "$data"
chmod 700 "$data"
socket="$(mktemp -d /tmp/isolated-queue.XXXXXXXX)"
trap 'pg_ctl -D "$data" -m fast -w stop >/dev/null 2>&1 || true; rm -f "$socket/pg_hba.conf"; rmdir "$socket" || true' EXIT
printf 'local all all trust\n' > "$socket/pg_hba.conf"
pgbackrest --stanza=queue "--repo=$repo" "--pg1-path=$data" "${arguments[@]}" restore >&2
pg_ctl -D "$data" -l "$data/isolated-postgres.log" -o "-c listen_addresses='' -c port=5544 -c unix_socket_directories=$socket -c archive_mode=off -c hba_file=$socket/pg_hba.conf" -w -t 600 start >&2
query=(psql -X -v ON_ERROR_STOP=1 -h "$socket" -p 5544 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At)
promoted=false
for ((attempt=0; attempt<120; attempt++)); do
    if [[ "$("${query[@]}" -c 'SELECT pg_is_in_recovery()' 2>/dev/null)" == f ]]; then
        promoted=true
        break
    fi
    sleep 1
done
if [[ "$promoted" != true ]]; then
    tail -n 18 "$data/isolated-postgres.log" >&2
    exit 1
fi
"${query[@]}" <<'SQL'
SELECT json_build_object(
    'isolated', NOT pg_is_in_recovery(),
    'branches', (SELECT count(*) FROM branches),
    'services', (SELECT count(*) FROM services),
    'workflows', (SELECT count(*) FROM workflows),
    'stages', (SELECT count(*) FROM stages),
    'users', (SELECT count(*) FROM users),
    'roles', (SELECT coalesce(json_object_agg(role, total), '{}'::json) FROM (SELECT role, count(*) AS total FROM users GROUP BY role) grouped),
    'tickets', (SELECT count(*) FROM tickets),
    'priority_tickets', (SELECT count(*) FROM tickets WHERE priority = 'senior'),
    'priority_status', (SELECT coalesce(json_object_agg(verification, total), '{}'::json) FROM (SELECT verification, count(*) AS total FROM tickets WHERE priority = 'senior' GROUP BY verification) grouped),
    'audit_events', (SELECT count(*) FROM audit_events),
    'drill_marker', (SELECT EXISTS (SELECT 1 FROM branches WHERE code = 'PITR-DRILL')),
    'post_target_marker', (SELECT EXISTS (SELECT 1 FROM branches WHERE code = 'PITR-LATE'))
);
SQL
