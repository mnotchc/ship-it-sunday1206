#!/usr/bin/env bash
set -Eeuo pipefail

root=/opt/ship-it-web
app_user=ship-it-web
proxy_unit=ship-it-web-proxy.service
tunnel_unit=ship-it-web-tunnel.service
local_url=http://127.0.0.1:18816
mode=${1:-check}
release=${2:-}

fail() {
    printf '%s\n' "$*" >&2
    exit 1
}

discover() {
    local proxy_start pid option
    local -a pids args settings
    systemctl is-active --quiet "$proxy_unit" || fail '比赛代理未运行。'
    systemctl is-active --quiet "$tunnel_unit" || fail '比赛隧道未运行。'
    proxy_start=$(systemctl show --property=ExecStart --value "$proxy_unit")
    proxy_bin=$(sed -nE 's/^\{ path=([^ ;]+).*/\1/p' <<< "$proxy_start")
    proxy_config=$(sed -nE 's/.* argv\[\]=[^;]* -c ([^ ;]+).*/\1/p' <<< "$proxy_start")
    [[ -x "$proxy_bin" && -n "$proxy_config" ]] || fail '无法确认比赛代理的程序和配置。'
    proxy_config=$(realpath -e -- "$proxy_config")
    [[ "$proxy_config" == "$root/"* ]] || fail '生效的代理配置不在比赛目录内。'
    active_port=$(sed -nE 's@^[[:space:]]*proxy_pass[[:space:]]+http://127\.0\.0\.1:([0-9]+);[[:space:]]*$@\1@p' "$proxy_config")
    [[ "$active_port" =~ ^[0-9]+$ ]] || fail '比赛代理需要一个明确的本机回源端口。'

    mapfile -t pids < <(ss -H -ltnp "sport = :$active_port" | sed -nE 's/.*pid=([0-9]+).*/\1/p' | sort -u)
    [[ ${#pids[@]} == 1 ]] || fail '无法确认当前后端进程。'
    pid=${pids[0]}
    old_unit=$(sed -nE 's@.*/(ship-it-web[-a-z0-9]*\.service)$@\1@p' "/proc/$pid/cgroup")
    [[ "$old_unit" != "$proxy_unit" && "$old_unit" != "$tunnel_unit" && -n "$old_unit" ]] || fail '当前后端不属于比赛应用。'
    [[ $(systemctl show -p MainPID --value "$old_unit") == "$pid" &&
        $(systemctl show -p User --value "$old_unit") == "$app_user" ]] || fail '当前后端服务身份与预期不符。'

    mapfile -d '' -t args < "/proc/$pid/cmdline"
    node=${args[0]}
    env_file=
    server=
    for option in "${args[@]:1}"; do
        case "$option" in
            --env-file=*) env_file=${option#*=} ;;
            "$root"/releases/*/app/src/server.mjs) server=$option ;;
        esac
    done
    [[ "$node" == "$root/runtime/"* && -x "$node" &&
        "$env_file" == "$root/releases/"* && -f "$env_file" && -f "$server" ]] ||
        fail '无法确认当前应用的专用运行时、配置或启动入口。'
    active_app=${server%/src/server.mjs}
    mapfile -t settings < <(
        cd "$active_app"
        runuser -u "$app_user" -- "$node" "--env-file=$env_file" --input-type=module -e '
            import { resolve } from "node:path";
            console.log(resolve(process.env.DATABASE_PATH || "./data/encounter.sqlite"));
            console.log(new URL(process.env.PUBLIC_BASE_URL).origin);
        '
    )
    [[ ${#settings[@]} == 2 && "${settings[1]}" == https://* ]] || fail '无法确认数据目录和公网地址。'
    database=$(realpath -e -- "${settings[0]}")
    [[ "$database" == "$root/data/"* && -f "$database" ]] || fail '数据库不在比赛应用的持久数据目录。'
    public_url=${settings[1]}
    tunnel_id=$(systemctl show --property=InvocationID --value "$tunnel_unit")
}

health() {
    local response
    response=$(curl -fsS -i --max-time 5 "$1/health") || return 1
    response=${response//$'\r'/}
    [[ ${response##*$'\n'} == ok ]] || return 1
    health_release=$(sed -nE 's/^[Xx]-[Ee]ncounter-[Rr]elease: ([a-z0-9-]+)$/\1/p' <<< "$response")
    [[ $# == 1 || "$health_release" == "${2-}" ]]
}

wait_for_health() {
    local attempt
    for ((attempt=0; attempt<12; attempt++)); do
        if health "$@" 2>/dev/null; then return 0; fi
        sleep 0.5
    done
    return 1
}

probe_site() {
    local base=$1 status
    curl -fsS --max-time 12 "$base/" -o /dev/null
    status=$(curl -sS --max-time 12 "$base/admin/data" -o /dev/null -w '%{http_code}')
    [[ "$status" == 303 ]] || fail '后台未按预期要求登录。'
}

check() {
    discover
    health "http://127.0.0.1:$active_port" || fail '当前应用健康检查失败。'
    health "$local_url" || fail '本机回源健康检查失败。'
    health "$public_url" || fail '公网健康检查失败。'
    probe_site "$public_url"
    if [[ -n "$release" ]]; then
        [[ "$release" =~ ^[0-9][a-z0-9-]{0,39}$ ]] || fail '发布名无效。'
        local snapshot="$root/data/backups/$release-before.sqlite"
        [[ -f "$active_app/deploy/verify-db.mjs" && -f "$snapshot" ]] || fail '缺少数据核对工具或对应的发布前备份。'
        runuser -u "$app_user" -- "$node" "$active_app/deploy/verify-db.mjs" "$database" "$snapshot"
    fi
    printf '当前应用：%s（本机端口 %s）\n代理配置：%s\n公网地址：%s\n首页和后台权限检查通过。\n' \
        "$old_unit" "$active_port" "$proxy_config" "$public_url"
}

activate() {
    local archive="$release_dir/encounter.tar.gz"
    local candidate_app="$release_dir/app"
    local candidate_port= port
    local candidate_unit="ship-it-web-$release.service"
    local backup_path="$root/data/backups/$release-before.sqlite"
    local previous_config="$release_dir/nginx.previous.conf"
    local next_config="$release_dir/nginx.next.conf"
    local pending previous_marker
    local started=0 switched=0
    local phase='确认线上环境'

    exec 9>"$root/proxy/release.lock"
    flock -n 9 || fail '已有比赛应用发布正在进行。'
    discover
    health "$local_url" || fail '当前回源不可用，发布已停止。'
    previous_marker=$health_release
    pending="$proxy_config.next-$release"
    [[ -f "$archive" && ! -e "$candidate_app" && ! -e "$pending" ]] || fail '发布包缺失或目标已存在。'
    for ((port=18817; port<=18826; port++)); do
        if [[ -z $(ss -H -ltn "sport = :$port") ]]; then
            candidate_port=$port
            break
        fi
    done
    [[ -n "$candidate_port" ]] || fail '比赛应用端口范围内没有空闲端口。'

    on_exit() {
        local rc=$?
        trap - EXIT
        if (( rc == 0 )); then return; fi
        set +e
        printf '发布未完成，失败阶段为%s。\n' "$phase" >&2
        if (( switched )); then
            if cp -p -- "$previous_config" "$pending" && mv -T -- "$pending" "$proxy_config" &&
               runuser -u "$app_user" -- "$proxy_bin" -s reload -c "$proxy_config" &&
               wait_for_health "$local_url" "$previous_marker"; then
                printf '流量已切回%s。\n' "$old_unit" >&2
            else
                printf '切回检查失败，新旧服务均已保留。代理备份为%s。\n' "$previous_config" >&2
                exit "$rc"
            fi
        fi
        if (( started )); then systemctl stop "$candidate_unit"; fi
        exit "$rc"
    }
    trap on_exit EXIT

    phase='备份数据库'
    install -d -m 0700 -o "$app_user" -g "$app_user" "$root/data/backups"
    runuser -u "$app_user" -- env "DATABASE_PATH=$database" "$node" "--env-file=$env_file" \
        "$active_app/src/manage.mjs" backup "$backup_path" >/dev/null

    phase='启动并验证候选版本'
    tar --no-same-owner --no-same-permissions -xzf "$archive" -C "$release_dir"
    systemd-run --quiet --unit="$candidate_unit" --property="User=$app_user" --property="Group=$app_user" \
        --property="WorkingDirectory=$candidate_app" --property=UMask=0077 --property=Restart=on-failure \
        --setenv="PORT=$candidate_port" --setenv="DATABASE_PATH=$database" --setenv="SHIP_IT_RELEASE=$release" \
        "$node" "--env-file=$env_file" "$candidate_app/src/server.mjs"
    started=1
    wait_for_health "http://127.0.0.1:$candidate_port" "$release" || fail '候选版本健康检查失败。'
    probe_site "http://127.0.0.1:$candidate_port"
    runuser -u "$app_user" -- "$node" "$candidate_app/deploy/verify-db.mjs" "$database" "$backup_path"

    phase='平滑切换代理'
    cp -p -- "$proxy_config" "$previous_config"
    printf 'app=%s\nunit=%s\nport=%s\n' "$active_app" "$old_unit" "$active_port" > "$release_dir/previous-release.txt"
    sed -E "s@(proxy_pass[[:space:]]+http://127\.0\.0\.1:)[0-9]+;@\1$candidate_port;@" "$proxy_config" > "$next_config"
    chgrp "$app_user" "$next_config"
    chmod 0640 "$next_config"
    runuser -u "$app_user" -- "$proxy_bin" -t -q -c "$next_config"
    install -m 0640 -o root -g "$app_user" "$next_config" "$pending"
    switched=1
    mv -T -- "$pending" "$proxy_config"
    runuser -u "$app_user" -- "$proxy_bin" -s reload -c "$proxy_config"

    phase='验证公网版本'
    wait_for_health "$local_url" "$release" || fail '比赛代理尚未转发到候选版本。'
    wait_for_health "$public_url" "$release" || fail '公网地址尚未转发到候选版本。'
    probe_site "$public_url"
    [[ $(systemctl show --property=InvocationID --value "$tunnel_unit") == "$tunnel_id" ]] ||
        fail '公网隧道进程发生了变化。'
    trap - EXIT

    local attempt
    for ((attempt=0; attempt<5; attempt++)); do
        if [[ -z $(ss -Htn state established "sport = :$active_port") ]]; then
            systemctl stop "$old_unit" || printf '旧服务仍在运行：%s\n' "$old_unit" >&2
            break
        fi
        sleep 1
    done
    if (( attempt == 5 )); then printf '旧服务仍有连接，已保留：%s\n' "$old_unit"; fi
    printf '发布版本：%s\n数据库备份：%s\n代理备份：%s\n公网地址：%s\n切换和公网验收通过。\n' \
        "$release_dir" "$backup_path" "$previous_config" "$public_url"
}

case "$mode" in
    check) check ;;
    prepare|activate)
        [[ "$release" =~ ^[0-9][a-z0-9-]{0,39}$ ]] || fail '发布名须以数字开头，仅使用小写字母、数字和连字符。'
        release_dir="$root/releases/$release"
        if [[ "$mode" == prepare ]]; then
            [[ ! -e "$release_dir" && ! -L "$release_dir" ]] || fail 'VPS 发布目录已存在。'
            install -d -m 0750 -o root -g "$app_user" "$release_dir"
        else
            [[ -d "$release_dir" && ! -L "$release_dir" ]] || fail 'VPS 发布目录无效。'
            activate
        fi
        ;;
    *) fail '支持的操作为 check、prepare 或 activate。' ;;
esac
