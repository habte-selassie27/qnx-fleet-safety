#!/usr/bin/env python3
"""Cross-build, deploy, and benchmark fleet nodes on a QNX virtual target."""

import argparse
import csv
from datetime import datetime, timezone
import io
import hashlib
import json
import math
import os
from pathlib import Path
import platform
import re
import shlex
import shutil
import subprocess
import struct
import tempfile

ROOT = Path(__file__).resolve().parents[1]
IMAGE = ROOT / "build" / "qemu"
LINUX_AGENT = ROOT / "build" / "linux" / "fleet-agent"
COLUMNS = (
    "tick", "elapsed_ns", "period_ns", "lateness_ns", "decision_ns",
    "frame_age_ns", "slow_count", "stop_count", "watchdog",
)


def run(*command, **kwargs):
    return subprocess.run(command, check=True, **kwargs)


def ssh(args, command, **kwargs):
    options = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-p", str(args.port)]
    if args.known_hosts:
        options.extend(("-o", f"UserKnownHostsFile={args.known_hosts}",
                        "-o", "StrictHostKeyChecking=yes"))
    return run("ssh", *options, "--", args.ssh, command, **kwargs)


def build(args):
    if args.source:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        run("qcc", f"-Vgcc_nto{args.arch}", "-std=c11", "-O2", "-Wall", "-Wextra",
            "-Werror", *map(str, args.source), "-o", str(args.output))
    else:
        run("make", "-C", str(ROOT), "target", f"ARCH={args.arch}")


def image(args):
    options = ["--type=qemu", "--arch=x86_64"]
    if args.identity:
        public_key = args.identity.resolve(strict=True)
        with public_key.open("rb") as key:
            if not key.read(32).startswith((b"ssh-", b"ecdsa-", b"sk-")):
                raise ValueError("--identity must point to an OpenSSH public key")
        options.append(f"--ssh-ident={public_key}")
    args.directory.mkdir(exist_ok=True, parents=True)
    run("mkqnximage", *options, "--build", cwd=args.directory)


def deploy(args):
    binary = args.binary or ROOT / "build" / args.arch / "fleet-agent"
    upload(args, binary, args.node)


def upload(args, binary, name):
    node = shlex.quote(name)
    command = (
        'set -eu; umask 077; dir="$HOME/.qnx-fleet"; mkdir -p "$dir"; '
        'tmp=$(mktemp "$dir/.upload.XXXXXX"); trap \'rm -f "$tmp"\' EXIT; '
        f'cat > "$tmp"; chmod 700 "$tmp"; mv -f "$tmp" "$dir"/{node}'
    )
    with binary.open("rb") as source:
        ssh(args, command, stdin=source, timeout=getattr(args, "timeout", 45))


def elf_arch(path):
    with path.open("rb") as executable:
        header = executable.read(20)
    if len(header) != 20 or header[:6] != b"\x7fELF\x02\x01":
        raise ValueError(f"expected a little-endian 64-bit ELF artifact: {path}")
    machine = struct.unpack_from("<H", header, 18)[0]
    return {62: "x86_64", 183: "aarch64le"}.get(machine)


def qnx_guest(args, arch):
    identify = ('set -e; os=$(uname -s); release=$(uname -r); cpu=$(uname -p); '
                'printf "%s %s %s\\n" "$os" "$release" "$cpu"')
    version = ssh(args, identify, stdout=subprocess.PIPE, text=True, timeout=20).stdout.split()
    architectures = {"x86_64": {"x86_64"}, "aarch64le": {"aarch64", "aarch64le"}}
    if len(version) != 3 or version[0] != "QNX" or not re.fullmatch(
        r"8\.0(?:\..*)?", version[1]
    ) or version[2] not in architectures[arch]:
        raise ValueError(f"expected a QNX 8.0 {arch} guest, got {' '.join(version)!r}")
    return " ".join(version)


def verified_node(path, name):
    checksum = hashlib.sha256(path.read_bytes()).hexdigest()
    name = f"{name}-{checksum}"
    target = '"$HOME/.qnx-fleet"/' + shlex.quote(name)
    verify = (
        f'actual=$(if command -v sha256sum >/dev/null 2>&1; then sha256sum {target}; '
        f'else openssl dgst -sha256 -r {target}; fi) && test "${{actual%% *}}" = {checksum}'
    )
    return name, target, verify


def validate_replay(rows):
    if not any(row["slow_count"] == 2 and row["stop_count"] == 0 for row in rows[8:12]):
        raise ValueError("the replay produced no two-robot SLOW decision in the close pass")
    if not any(row["stop_count"] == 2 and not row["watchdog"] for row in rows[12:16]):
        raise ValueError("the replay produced no two-robot STOP decision in the close pass")
    if not any(row["watchdog"] and row["stop_count"] == 16 for row in rows[24:30]):
        raise ValueError("the replay produced no watchdog ALL STOP during the outage")
    if not any(not row["watchdog"] and not row["stop_count"] for row in rows[30:]):
        raise ValueError("the replay did not clear STOP after fresh state resumed")


def qnx_smoke(args):
    build_dir = ROOT / "build" / args.arch
    artifacts = [build_dir / name for name in ("contact-test", "test-core", "test-wire", "fleet-agent")]
    for artifact in artifacts:
        if not artifact.is_file():
            raise ValueError(f"missing {artifact}. Run make target ARCH={args.arch} first")
        if elf_arch(artifact) != args.arch:
            raise ValueError(f"artifact architecture does not match {args.arch}: {artifact}")
    if args.capture and args.capture.exists():
        raise FileExistsError(f"capture already exists: {args.capture}")
    print(qnx_guest(args, args.arch), flush=True)
    for artifact in artifacts:
        name, target, verify = verified_node(artifact, artifact.name)
        upload(args, artifact, name)
        if artifact.name == "fleet-agent":
            raw = ssh(args, f"{verify} && exec {target} 40 0", timeout=25,
                      stdout=subprocess.PIPE, text=True).stdout
            validate_replay(read_capture(raw, 40))
            if args.capture:
                args.capture.parent.mkdir(parents=True, exist_ok=True)
                with args.capture.open("x") as output:
                    output.write(raw)
        else:
            ssh(args, f"{verify} && exec {target}", timeout=20)
        print(f"PASS {artifact.name}", flush=True)


def read_manifest(path):
    manifest = json.loads(path.read_text())
    fields = {"name", "arch", "build", "source", "runtime", "args"}
    if not isinstance(manifest, dict) or set(manifest) != fields:
        raise ValueError("manifest must contain name, arch, build, source, runtime and args")
    if not isinstance(manifest["name"], str) or not re.fullmatch(
        r"[A-Za-z0-9][A-Za-z0-9_.-]*", manifest["name"]
    ):
        raise ValueError("invalid manifest name")
    if manifest["arch"] not in ("x86_64", "aarch64le") or manifest["build"] not in ("c", "cmake"):
        raise ValueError("invalid manifest architecture or build type")
    if not isinstance(manifest["source"], str):
        raise ValueError("manifest source must be a file or directory")
    parent = path.resolve().parent
    source = (parent / manifest["source"]).resolve()
    if not source.is_relative_to(parent):
        raise ValueError("manifest source must stay inside its directory")
    for key in ("runtime", "args"):
        if not isinstance(manifest[key], list) or not all(
            isinstance(item, str) and "\x00" not in item for item in manifest[key]
        ):
            raise ValueError(f"manifest {key} must be an array of strings")
    if any(not item.startswith("/") or ":" in item for item in manifest["runtime"]):
        raise ValueError("runtime library paths must be absolute and contain no colon")
    return manifest, source


def node(args):
    recipe, source = read_manifest(args.manifest)
    arch, name = recipe["arch"], recipe["name"]
    build_dir = ROOT / "build" / "nodes" / arch / name
    artifact = build_dir / name
    if args.operation == "build":
        build_dir.mkdir(parents=True, exist_ok=True)
        if recipe["build"] == "c":
            run("qcc", f"-Vgcc_nto{arch}", "-std=c11", "-Wall", "-Wextra", "-Werror",
                "-O2", str(source), "-o", str(artifact))
        else:
            if args.toolchain is None or args.ros_prefix is None:
                raise ValueError("the CMake fixture requires --toolchain and --ros-prefix")
            run("cmake", "-S", str(source), "-B", str(build_dir),
                f"-DCMAKE_TOOLCHAIN_FILE={args.toolchain.resolve()}",
                f"-DCMAKE_PREFIX_PATH={args.ros_prefix.resolve()}",
                "-DCMAKE_BUILD_TYPE=Release")
            run("cmake", "--build", str(build_dir))
        if elf_arch(artifact) != arch:
            raise ValueError(f"artifact architecture does not match {arch}")
        print(artifact)
        return

    if elf_arch(artifact) != arch:
        raise ValueError(f"artifact architecture does not match {arch}")
    qnx_guest(args, arch)
    name, target, verify = verified_node(artifact, name)
    if args.operation == "deploy":
        upload(args, artifact, name)
    if args.operation == "run":
        libpath = ":".join(recipe["runtime"])
        prefix = ""
        if libpath:
            existing = '"${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"'
            prefix = "export LD_LIBRARY_PATH=" + shlex.quote(libpath) + existing + "; "
        command = shlex.join(recipe["args"] if args.argv is None else args.argv)
        verify += f" && {{ {prefix}exec {target} {command}; }}"
    ssh(args, verify, timeout=args.timeout)


def read_capture(raw, expected):
    records = csv.DictReader(io.StringIO(raw))
    if tuple(records.fieldnames or ()) != COLUMNS:
        raise ValueError("unexpected benchmark CSV header")
    rows = []
    for tick, row in enumerate(records):
        if None in row or None in row.values():
            raise ValueError("incomplete benchmark CSV row")
        sample = {key: int(value) for key, value in row.items()}
        if sample["tick"] != tick or min(sample.values()) < 0 or sample["watchdog"] not in (0, 1):
            raise ValueError(f"invalid benchmark sample at tick {tick}")
        if rows and sample["elapsed_ns"] < rows[-1]["elapsed_ns"]:
            raise ValueError(f"nonmonotonic sample at tick {tick}")
        rows.append(sample)
    if len(rows) != expected:
        raise ValueError(f"expected {expected} samples, got {len(rows)}")
    return rows


def distribution(values):
    ordered = sorted(values)
    return {
        "min": ordered[0],
        "mean": sum(ordered) / len(ordered),
        **{label: ordered[math.ceil(len(ordered) * quantile) - 1]
           for label, quantile in (("p50", .50), ("p95", .95), ("p99", .99), ("p99.9", .999), ("max", 1))},
    }


def summarize(rows, period):
    return {
        "sample_count": len(rows),
        "period_sample_count": len(rows) - 1,
        "duration_ns": rows[-1]["elapsed_ns"] - rows[0]["elapsed_ns"],
        "actual_period_ns": distribution(row["period_ns"] for row in rows[1:]),
        "absolute_period_jitter_ns": distribution(abs(row["period_ns"] - period) for row in rows[1:]),
        "wakeup_lateness_ns": distribution(row["lateness_ns"] for row in rows),
        "decision_time_ns": distribution(row["decision_ns"] for row in rows),
        "deadline_misses": sum(row["lateness_ns"] >= period for row in rows),
        "watchdog_frame_age_ns_at_stop": [
            row["frame_age_ns"] for previous, row in zip(rows, rows[1:])
            if row["watchdog"] and not previous["watchdog"]
        ],
    }


def with_cpu_load(invocation, workers, duration):
    # Start and clean up workers in the same local or guest shell as the replay.
    # The independent timer also stops them if the SSH session is lost.
    return f'''set -e
pids=''
timer=''
cleanup() {{
    if [ -n "$timer" ]; then kill "$timer" 2>/dev/null || :; fi
    if [ -n "$pids" ]; then kill $pids 2>/dev/null || :; wait $pids 2>/dev/null || :; fi
}}
trap cleanup EXIT
trap 'exit 130' HUP INT TERM
remaining={workers}
while [ "$remaining" -gt 0 ]; do
    (while :; do
        iteration=0
        while [ "$iteration" -lt 2000 ]; do iteration=$((iteration + 1)); done
        sleep 0.01
    done) </dev/null >/dev/null 2>&1 &
    pids="$pids $!"
    remaining=$((remaining - 1))
done
(sleep {duration}; kill $pids 2>/dev/null || :) </dev/null >/dev/null 2>&1 &
timer=$!
sleep 1
kill -0 $pids
{invocation}
kill -0 $pids'''


def capture(args, guest):
    expected_seconds = math.ceil(args.samples * args.period_ns / 1e9)
    timeout = expected_seconds + 60
    load_limit = expected_seconds + 8
    command = [str(args.samples), str(args.priority)]
    workers = getattr(args, "load_workers", 0)
    if guest:
        invocation = '"$HOME/.qnx-fleet"/' + shlex.join([args.node, *command])
        if workers:
            invocation = with_cpu_load(invocation, workers, load_limit)
        return ssh(args, invocation, stdout=subprocess.PIPE, text=True, timeout=timeout).stdout
    invocation = [str(args.linux_binary.resolve()), *command]
    if workers:
        invocation = ["sh", "-c", with_cpu_load(shlex.join(invocation), workers, load_limit)]
    return run(*invocation, stdout=subprocess.PIPE, text=True, timeout=timeout).stdout


def provenance():
    source = run("git", "rev-parse", "HEAD", cwd=ROOT, capture_output=True, text=True).stdout.strip()
    changes = run("git", "status", "--porcelain", "--", ".", cwd=ROOT,
                  capture_output=True, text=True).stdout
    cpu = platform.processor() or platform.machine()
    cpuinfo = Path("/proc/cpuinfo")
    if cpuinfo.is_file():
        for line in cpuinfo.read_text().splitlines():
            if line.startswith("model name"):
                cpu = line.split(":", 1)[1].strip()
                break
    return {"git_commit": source, "working_tree_dirty": bool(changes), "host_cpu": cpu}


def bench(args):
    metadata = provenance()
    version = ""
    if not args.linux_only:
        version = qnx_guest(args, args.arch)

    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M")
    args.results.mkdir(parents=True, exist_ok=True)
    batch = Path(tempfile.mkdtemp(prefix=f"{timestamp}_fleet_", dir=args.results))
    targets = [] if args.qnx_only else [("linux", False)]
    if not args.linux_only:
        targets.append(("qemu-x86_64" if args.arch == "x86_64" else "rpi5", True))
    try:
        captures = []
        for target, guest in targets:
            raw = capture(args, guest)
            summary = summarize(read_capture(raw, args.samples), args.period_ns)
            captures.append((target, raw, summary, version if guest else None))
        for target, raw, summary, qnx_version in captures:
            directory = batch / target
            directory.mkdir()
            (directory / "raw.csv").write_text(raw)
            (directory / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
            meta = dict(metadata, target=target, qnx_version=qnx_version,
                        fifo_priority=args.priority or None, period_ns=args.period_ns,
                        cpu_load_workers=args.load_workers,
                        cpu_load_pattern="2000 shell increments, then 10 ms sleep" if args.load_workers else None,
                        load_settings=args.load_label)
            (directory / "meta.json").write_text(json.dumps(meta, indent=2) + "\n")
            print(f"{target}: {directory}")
    except (OSError, ValueError, subprocess.SubprocessError):
        shutil.rmtree(batch)
        raise


def demo(args):
    previous = None
    for row in read_capture(capture(args, bool(args.ssh)), args.samples):
        state = (row["slow_count"], row["stop_count"], row["watchdog"])
        if state != previous:
            label = "WATCHDOG / ALL STOP" if state[2] else f"SLOW {state[0]}  STOP {state[1]}"
            print(f"{row['elapsed_ns'] / 1e9:5.2f}s  {label}")
            previous = state


def export(args):
    destination = args.destination.resolve()
    destination.mkdir()
    try:
        shutil.copy2(ROOT / "LICENSE", destination / "LICENSE")
        if args.entry == "toolkit":
            shutil.copytree(ROOT / "toolkit" / "examples", destination / "examples")
            shutil.copy2(ROOT / "toolkit" / "README.md", destination / "README.md")
            (destination / "host").mkdir()
            shutil.copy2(ROOT / "host" / "fleetctl.py", destination / "host")
            shutil.copy2(ROOT / ".gitignore", destination / ".gitignore")
        elif args.entry == "port":
            for name in ("Makefile", "README.md", ".gitignore", "consumer.c"):
                shutil.copy2(ROOT / "port" / name, destination / name)
            for folder, files in (
                ("include", ("target/include/contact.h", "target/include/fleet_config.h")),
                ("src", ("target/src/core/contact.c",)),
                ("tests", ("tests/test_contact.c",)),
            ):
                (destination / folder).mkdir()
                for filename in files:
                    shutil.copy2(ROOT / filename, destination / folder)
        else:
            for name in ("Makefile", "README.md", "AGENTS.md", ".gitignore",
                         "target", "host", "tests", "docs", "port", "toolkit"):
                source = ROOT / name
                if source.is_dir():
                    shutil.copytree(source, destination / name, ignore=shutil.ignore_patterns("__pycache__", "build"))
                else:
                    shutil.copy2(source, destination / name)
            results = ROOT / "bench" / "results"
            if results.is_dir():
                shutil.copytree(results, destination / "bench" / "results")
        run("git", "init", "-b", "main", str(destination))
    except (OSError, subprocess.CalledProcessError):
        shutil.rmtree(destination)
        raise


def ssh_options(parser, required=True, with_node=True):
    parser.add_argument("--ssh", required=required, help="SSH user and target, e.g. root@192.168.1.30")
    parser.add_argument("--port", type=int, default=22)
    parser.add_argument("--known-hosts", type=Path, help="separate file containing the verified guest SSH key")
    if with_node:
        parser.add_argument("--node", default="fleet-agent", help="deployed executable name")


def capture_options(parser, samples):
    parser.add_argument("--samples", type=int, default=samples)
    parser.add_argument("--priority", type=int, default=0, help="equal SCHED_FIFO priority on both systems")
    parser.add_argument("--period-ns", type=int, default=50_000_000)
    parser.add_argument("--linux-binary", type=Path, default=LINUX_AGENT)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    tasks = parser.add_subparsers(dest="task", required=True)
    task = tasks.add_parser("build", help="build the entry or cross-compile C node sources")
    task.add_argument("--arch", choices=("x86_64", "aarch64le"), default="x86_64")
    task.add_argument("--source", nargs="+", type=Path)
    task.add_argument("--output", type=Path)
    task.set_defaults(action=build)
    task = tasks.add_parser("image", help="create a QNX QEMU image through mkqnximage")
    task.add_argument("--identity", type=Path, help="OpenSSH public key for the generated guest")
    task.add_argument("--directory", type=Path, default=IMAGE)
    task.set_defaults(action=image)
    task = tasks.add_parser("boot", help="boot a generated or unpacked Quick Start QEMU image")
    task.add_argument("--directory", type=Path, default=IMAGE)
    task.set_defaults(action=lambda args: run("mkqnximage", "--run=-h", cwd=args.directory))
    task = tasks.add_parser("ip", help="find the running QEMU guest")
    task.add_argument("--directory", type=Path, default=IMAGE)
    task.set_defaults(action=lambda args: run("mkqnximage", "--getip", cwd=args.directory, timeout=60))
    task = tasks.add_parser("deploy", help="upload a node to a running QNX guest via SSH")
    ssh_options(task)
    task.add_argument("--arch", choices=("x86_64", "aarch64le"), default="x86_64")
    task.add_argument("--binary", type=Path)
    task.set_defaults(action=deploy)
    task = tasks.add_parser("port-test", help="run the deployed port regression test on QNX")
    ssh_options(task)
    task.set_defaults(node="contact-test",
                      action=lambda args: ssh(args, '"$HOME/.qnx-fleet"/' + shlex.quote(args.node)))
    task = tasks.add_parser("qnx-smoke", help="verify and run the test suite and timer replay on QNX 8.0")
    ssh_options(task, with_node=False)
    task.add_argument("--arch", choices=("x86_64", "aarch64le"), default="x86_64")
    task.add_argument("--capture", type=Path, help="save guest replay CSV to a new file")
    task.set_defaults(action=qnx_smoke)
    task = tasks.add_parser("bench", help="capture comparable Linux/QNX CSV and summaries")
    ssh_options(task, required=False)
    capture_options(task, samples=1200)
    task.add_argument("--arch", choices=("x86_64", "aarch64le"), default="x86_64")
    task.add_argument("--results", type=Path, default=ROOT / "bench" / "results")
    task.add_argument("--load-label", default="no artificial load")
    task.add_argument("--load-workers", type=int, choices=range(5), default=0,
                      help="run up to four bursty CPU load workers on the measured system")
    run_on = task.add_mutually_exclusive_group()
    run_on.add_argument("--linux-only", action="store_true")
    run_on.add_argument("--qnx-only", action="store_true",
                        help="capture only the QNX guest, e.g. for a FIFO priority Linux cannot grant")
    task.set_defaults(action=bench)
    task = tasks.add_parser("demo", help="replay a close pass and missing frames")
    ssh_options(task, required=False)
    capture_options(task, samples=40)
    task.set_defaults(action=demo)
    task = tasks.add_parser("node", help="cross-build, verify, deploy or launch a manifested node")
    task.add_argument("operation", choices=("build", "deploy", "run"))
    task.add_argument("manifest", type=Path)
    task.add_argument("--toolchain", type=Path)
    task.add_argument("--ros-prefix", type=Path)
    task.add_argument("--argv", nargs="*")
    task.add_argument("--timeout", type=int, default=45)
    ssh_options(task, required=False)
    task.set_defaults(action=node)
    task = tasks.add_parser("export", help="copy the submission into a fresh local Git repository")
    task.add_argument("destination", type=Path)
    task.add_argument("--entry", choices=("supervisor", "toolkit", "port"), default="supervisor")
    task.set_defaults(action=export)
    args = parser.parse_args()
    if args.task == "build" and bool(args.source) != bool(args.output):
        parser.error("--source and --output must be used together")
    if args.task == "bench" and bool(args.ssh) == args.linux_only:
        parser.error("use --ssh for a comparison or --linux-only for a host run")
    if args.task == "bench" and args.load_workers and args.load_label == "no artificial load":
        args.load_label = f"{args.load_workers} bursty CPU load workers on the measured system"
    if args.task == "node" and (args.timeout < 1 or (args.operation != "build" and not args.ssh)):
        parser.error("node deploy/run requires --ssh and a positive timeout")
    if hasattr(args, "port") and not 1 <= args.port <= 65535:
        parser.error("--port must be between 1 and 65535")
    if hasattr(args, "node") and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", args.node):
        parser.error("--node must be a simple executable name")
    if hasattr(args, "samples") and not (
        2 <= args.samples <= 12000 and 0 <= args.priority <= 99 and args.period_ns > 0
    ):
        parser.error("require 2-12000 samples, FIFO priority 0-99, and a positive period")
    try:
        args.action(args)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(1, f"{args.task}: {error}\n")


if __name__ == "__main__":
    main()
