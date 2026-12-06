#!/usr/bin/env bash
set -euo pipefail

root=/opt/social-seating
releases=$root/releases
database=$root/data/seating.sqlite
service=social-seating.service
tunnel=social-seating-tunnel.service
origin=http://127.0.0.1:18766

fail() {
    printf '%s\n' "$1" >&2
    exit 1
}

current_release() {
    local directory
    directory=$(systemctl show -p WorkingDirectory --value "$service")
    [[ "$directory" == "$releases/"* && -d "$directory" ]] || fail 'Cannot determine the current Social Seating release.'
    printf '%s\n' "$directory"
}

check_origin() {
    local status
    curl --max-time 5 --retry 3 --retry-connrefused -fsS "$origin/healthz" -o /dev/null || return 1
    curl --max-time 5 -fsS "$origin/admin" -o /dev/null || return 1
    status=$(curl --max-time 5 -sS -o /dev/null -w '%{http_code}' "$origin/api/admin/state") || return 1
    [[ "$status" == 401 ]]
}

check() {
    local active
    systemctl is-active --quiet "$service" || return 1
    systemctl is-active --quiet "$tunnel" || return 1
    check_origin || return 1
    active=$(current_release) || return 1
    printf 'Active release: %s\n' "$active"
}

start_app() {
    systemd-run --unit=social-seating --uid=social-seating --working-directory="$1" \
        --property=Restart=on-failure --property=NoNewPrivileges=yes \
        /usr/bin/python3 -B "$2" --db "$database" serve --secure-cookie
}

activate() {
    exec 9> "$root/.deploy.lock"
    flock -n 9 || fail 'Another Social Seating cutover is already running.'

    local previous previous_entry next backup
    previous=$(current_release)
    previous_entry=app/app.py
    if [[ ! -f "$previous/$previous_entry" ]]; then previous_entry=app.py; fi
    [[ -f "$previous/$previous_entry" ]] || fail 'Cannot locate the previous entry point for rollback.'

    next=$releases/$release
    tar --no-same-owner --no-same-permissions -xzf "$next/social-seating.tar.gz" -C "$next"
    runuser -u social-seating -- /usr/bin/python3 -B "$next/app/app.py" --version

    install -d -m 0700 -o social-seating -g social-seating "$root/data/backups"
    backup=$root/data/backups/$release.sqlite
    [[ ! -e "$backup" ]] || fail 'A backup already exists for this release.'
    umask 077
    runuser -u social-seating -- /usr/bin/python3 - "$database" "$backup" <<'PY'
import sqlite3
import sys
from contextlib import closing

with closing(sqlite3.connect(sys.argv[1])) as source, closing(sqlite3.connect(sys.argv[2])) as target:
    source.backup(target)
PY

    systemctl stop "$service"
    if start_app "$next" app/app.py && check && [[ $(current_release) == "$next" ]]; then
        printf 'Database backup: %s\n' "$backup"
        return
    fi

    printf 'Cutover failed. Restoring the previous application release.\n' >&2
    if [[ $(systemctl show -p WorkingDirectory --value "$service") == "$next" ]]; then
        systemctl stop "$service"
    fi
    start_app "$previous" "$previous_entry"
    check_origin
    fail "Restored the previous application release: $previous"
}

mode=${1:-}
release=${2:-}
if [[ "$mode" != check && ! "$release" =~ ^[0-9][a-z0-9.-]{0,63}$ ]]; then
    fail 'Invalid release name.'
fi

case "$mode" in
    check) check ;;
    prepare)
        check
        mkdir -m 0755 -- "$releases/$release"
        ;;
    activate) activate ;;
    *) fail 'Expected check, prepare, or activate.' ;;
esac
