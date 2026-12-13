#!/usr/bin/env bash
set -euo pipefail

python=${PYTHON:-python3}
scenario=${FLEET_SCENARIO:-full}
priority=${FLEET_PRIORITY:-0}
# Match decimal 0-99 as text: arithmetic would read a leading zero as octal.
if [[ ! $priority =~ ^(0|[1-9][0-9]?)$ ]]; then
    echo 'FLEET_PRIORITY must be a SCHED_FIFO priority from 0 to 99 (0 keeps the default policy).' >&2
    exit 2
fi
vm_dir=build/qemu-live
known_hosts=$vm_dir/known_hosts
if [[ ! -s $known_hosts ]]; then
    echo 'Start the local QNX demo VM and verify its SSH key. See docs/BUILD_AND_RUN.md.' >&2
    exit 1
fi
exec 9> "$vm_dir/demo.lock"
if ! flock -n 9; then
    echo 'A scenario is already using this QNX demo VM.' >&2
    exit 1
fi

ssh_command=(ssh -o "UserKnownHostsFile=$known_hosts" -o StrictHostKeyChecking=yes
    -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=5
    -o ServerAliveCountMax=2 -p 2223 root@127.0.0.1)
guest_identity=$("${ssh_command[@]}" 'set -e; os=$(uname -s); release=$(uname -r); cpu=$(uname -p); printf "%s %s %s\n" "$os" "$release" "$cpu"')
if [[ $guest_identity != 'QNX 8.0.'*' x86_64' ]]; then
    printf 'Expected the QNX 8.0 x86_64 demo VM. Detected %s\n' "$guest_identity" >&2
    exit 1
fi
printf 'QEMU guest: %s\n' "$guest_identity"
for node in fleet-supervisor fleet-guard; do
    "$python" host/fleetctl.py deploy --ssh root@127.0.0.1 --port 2223 \
        --known-hosts "$known_hosts" --node "$node" --binary "build/x86_64/$node"
done

run_dir=$(mktemp -d "$vm_dir/run.XXXXXX")
guest_dir=$("${ssh_command[@]}" 'mktemp -d /tmp/fleet-demo.XXXXXX')
if [[ ! $guest_dir =~ ^/tmp/fleet-demo\.[A-Za-z0-9]+$ ]]; then
    printf 'Unexpected guest temporary directory: %s\n' "$guest_dir" >&2
    exit 1
fi

cleanup() {
    if [[ -n ${fault_ssh:-} ]]; then kill "$fault_ssh" 2>/dev/null || :; fi
    timeout 10 "${ssh_command[@]}" \
        "if test -s '$guest_dir/guard.pid'; then
             pid=\$(cat '$guest_dir/guard.pid'); kill -TERM \"\$pid\" 2>/dev/null || :;
             while kill -0 \"\$pid\" 2>/dev/null; do sleep 1; done;
         fi
         rm -f '$guest_dir/guard.pid' '$guest_dir/estop'; rmdir '$guest_dir'" >/dev/null 2>&1 || :
    if [[ -n ${guard_ssh:-} ]]; then
        kill "$guard_ssh" 2>/dev/null || :
        wait "$guard_ssh" 2>/dev/null || :
    fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

"${ssh_command[@]}" \
    "cd ~/.qnx-fleet && echo \$\$ > '$guest_dir/guard.pid' && exec ./fleet-guard \
     10.0.2.15 10.0.2.2 47002 47003 ./fleet-supervisor 10.0.2.15 10.0.2.2 \
     47000 47001 $priority '$guest_dir/estop'" > "$run_dir/guard.log" 2>&1 9>&- &
guard_ssh=$!

supervisor=
for attempt in {1..40}; do
    supervisor=$(awk '/^supervisor pid=/ { sub(/^supervisor pid=/, ""); print; exit }' "$run_dir/guard.log")
    if [[ -n $supervisor ]]; then break; fi
    if ! kill -0 "$guard_ssh" 2>/dev/null; then break; fi
    sleep 0.25
done
if [[ ! $supervisor =~ ^[0-9]+$ ]]; then
    cat "$run_dir/guard.log" >&2
    echo 'The QNX guard did not report a supervisor PID.' >&2
    exit 1
fi

touch "$run_dir/simulator.log"
case "$scenario" in
    full) action="touch '$guest_dir/estop'; sleep 2; kill -KILL $supervisor; sleep 3; rm -f '$guest_dir/estop'" ;;
    supervisor) action="kill -KILL $supervisor" ;;
    estop) action="touch '$guest_dir/estop'; sleep 4; rm -f '$guest_dir/estop'" ;;
    normal|congestion|obstacle|blocked|keepout|telemetry|battery) action= ;;
    *) echo "Unknown scenario: $scenario" >&2; exit 2 ;;
esac
if [[ -n $action ]]; then
    (
        until grep -qx 'External fault requested' "$run_dir/simulator.log"; do sleep 0.1; done
        exec "${ssh_command[@]}" "set -e; $action"
    ) > "$run_dir/fault.log" 2>&1 9>&- &
    fault_ssh=$!
fi

duration=21
case "$scenario" in
    full) duration=48 ;;
    normal|obstacle|blocked) duration=42 ;;
esac
"$python" host/fleet_sim.py --bind 127.0.0.1 --target 127.0.0.1 --duration "$duration" \
    --scenario "$scenario" "$@" 2>&1 | tee "$run_dir/simulator.log"
if [[ -n ${fault_ssh:-} ]]; then
    if ! grep -qx 'External fault requested' "$run_dir/simulator.log"; then
        printf 'The %s scenario ended before its QNX fault phase. Logs are in %s\n' "$scenario" "$run_dir" >&2
        exit 1
    fi
    if ! wait "$fault_ssh"; then
        cat "$run_dir/fault.log" >&2
        exit 1
    fi
    fault_ssh=
fi

cat "$run_dir/guard.log"
if ! awk -v scenario="$scenario" '
    /COLLISION SLOW/ { slow = 1 }
    /COLLISION STOP/ { stop = 1 }
    /telemetry paused/ { blackout = 1 }
    blackout && /WATCHDOG/ { watchdog = 1 }
    /LOW BATTERY STOP/ { low = 1 }
    /MANUAL E-STOP/ { estop = 1 }
    /guard sent independent STOP/ { guard = 1 }
    estop && guard && /MANUAL E-STOP/ { latch = 1 }
    /ALL OK/ { ok = 1; if (stop || watchdog || estop || guard || low) recovered = 1 }
    /Warehouse outcome directions=4 delivered=[1-9][0-9]* robots_delivered=10/ { fulfillment = 1 }
    /Obstacle delivery verified:/ { obstacle = 1 }
    /Blocked-route delivery verified:/ { blocked = 1 }
    /Keep-out stop verified:/ { keepout = 1 }
    END {
        if (scenario == "full") exit !(slow && stop && watchdog && latch && recovered && fulfillment)
        if (scenario == "obstacle") exit !(ok && obstacle)
        if (scenario == "blocked") exit !(ok && blocked)
        if (scenario == "keepout") exit !(ok && keepout)
        if (scenario == "normal") exit !(ok && fulfillment)
        if (scenario == "congestion") exit !(slow && stop && recovered)
        if (scenario == "telemetry") exit !(watchdog && recovered)
        if (scenario == "battery") exit !(low && recovered)
        if (scenario == "supervisor") exit !(guard && recovered)
        if (scenario == "estop") exit !(estop && recovered)
        exit !ok
    }
' "$run_dir/simulator.log"; then
    printf 'QNX live scenario did not show every expected event. Logs are in %s\n' "$run_dir" >&2
    exit 1
fi
printf 'QNX live scenario checks passed. Logs are in %s\n' "$run_dir"
