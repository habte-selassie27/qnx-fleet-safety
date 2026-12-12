"""Local command center for live QNX scenarios and recorded playback."""

import argparse
from dataclasses import asdict
from datetime import datetime, timezone
from errno import EADDRINUSE
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from math import ceil
import os
from pathlib import Path
import platform
import signal
import subprocess
import sys
from tempfile import mkdtemp
from threading import Lock
import time
from urllib.parse import parse_qs, urlsplit

from fleet_sim import SAFETY, SCENARIOS, WAREHOUSE_POSITIONS
from warehouse import (
    AISLES, BOUNDS, CLEARANCE, CORRIDOR_HALF_WIDTH, FACTORY_MACHINES, PHYSICAL_OBSTACLES, RACKS, RACK_SIZE,
    STAGING, STORAGE_BAYS, STORAGE_SLOTS, Warehouse,
)

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "build/qemu-live"
PID_FILE = OUTPUT / "dashboard.pid"
DASHBOARD_LOG = OUTPUT / "dashboard.log"
WEB_DIST = Path(__file__).with_name("web") / "dist"
# One authoritative geometry payload: the renderer draws physical obstacles only from the simulator's list.
LAYOUT = {
    "machines": FACTORY_MACHINES, "slots": STORAGE_SLOTS, "aisles": AISLES, "racks": RACKS,
    "rackSize": RACK_SIZE, "storage": STORAGE_BAYS, "bounds": BOUNDS, "obstacles": PHYSICAL_OBSTACLES,
    "clearance": CLEARANCE, "staging": STAGING,
    "corridor": (-CORRIDOR_HALF_WIDTH, min(y for route in AISLES[:2] for _, y in route),
                 2 * CORRIDOR_HALF_WIDTH, max(y for route in AISLES[:2] for _, y in route)
                 - min(y for route in AISLES[:2] for _, y in route)),
}
MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2"}
REPEAT_DELAY = 5


def recorded_timing():
    directory = ROOT / "bench/results"
    captures = {}
    for path in sorted(directory.glob("*/qemu-x86_64/summary.json"), reverse=True):
        try:
            summary = json.loads(path.read_text())
            metadata = json.loads(path.with_name("meta.json").read_text())
            workers = metadata.get("cpu_load_workers")
            if workers is None and metadata.get("load_settings", "").startswith("idle"):
                workers = 0
            if workers is None:
                continue
            captures.setdefault(workers > 0, {"run": path.parent.parent.name, "periodNs": metadata["period_ns"],
                                "samples": summary["sample_count"], "misses": summary["deadline_misses"],
                                "decisionP99Ns": summary["decision_time_ns"]["p99"],
                                "jitterP99Ns": summary["absolute_period_jitter_ns"]["p99"], "workers": workers})
            if len(captures) == 2:
                break
        except (OSError, ValueError, KeyError):
            continue
    return [captures[key] for key in sorted(captures)]


class Runs:
    def __init__(self):
        self.lock = Lock()
        self.process = None
        self.generation = 0
        self.repeat = False
        self.timing = recorded_timing()
        self.reset()

    def reset(self, seed=None, scenario=None):
        warehouse = Warehouse(seed, obstacle_demo=scenario == "obstacle", blocked_demo=scenario == "blocked")
        self.seed = warehouse.seed
        self.inventory_preview = [asdict(mission) for mission in warehouse.missions]
        self.packages_preview = warehouse.inventory()
        self.scenario = scenario
        self.capture = None
        self.pause_file = None
        self.log = None
        self.offset = 0
        self.frames = []
        self.phase = "ready"
        self.message = ""
        self.completed_at = None
        self.interrupted = False
        self.last_outcome = None

    def save_summary(self, code, interrupted=False):
        def p95(field):
            values = sorted(frame[field] for frame in self.frames
                            if not frame["held"] and frame[field] is not None)
            return values[ceil(len(values) * .95) - 1] if values else None

        log = self.log.read_text(errors="replace").splitlines()
        guest = next((line.removeprefix("QEMU guest: ") for line in log
                      if line.startswith("QEMU guest: ")), None)
        last = self.frames[-1] if self.frames else {}
        missions = last.get("missions", [])
        completed = [mission for mission in missions if mission["state"] == "Completed"]
        result = "TIME_LIMIT"
        if interrupted:
            result = "INTERRUPTED"
        elif code:
            result = "FAILED"
        elif missions and len(completed) == len(missions):
            result = "ALL_ORDERS_STORED"
        summary = {
            "result": result, "guest": guest,
            "sample_count": len(self.frames), "simulated_seconds": last.get("elapsed"),
            "recorded_seconds": last.get("time"), "trips_by_robot": last.get("trips"),
            "contact_episodes": last.get("contacts"), "host_route_p95_us": p95("policyUs"),
            "host_udp_turnaround_p95_ms": p95("rttMs"),
            "missions": {"assigned": sum(mission["robot"] is not None for mission in missions),
                         "completed": len(completed), "total": len(missions)},
            "seed": self.seed,
            "directions": last.get("directions"), "congestion_seconds": last.get("congestionSeconds"),
        }
        if last.get("obstacle"):
            summary["obstacle"] = last["obstacle"]
        if last.get("walkthrough"):
            walkthrough = last["walkthrough"]
            summary["walkthrough"] = {
                "stages": sorted({frame["walkthrough"]["stage"] for frame in self.frames}),
                "proximity_stop_separation_m": walkthrough["stop_separation"],
                "host_observed_blackout_to_watchdog_ms": walkthrough["watchdog_ms"],
                "deliveries_after_recovery": len(completed) - walkthrough["delivered_at_recovery"]
                if walkthrough["stage"] == 5 else None,
            }
        self.log.with_name("summary.json").write_text(json.dumps(summary, indent=2) + "\n")

    def stop(self):
        if self.process and not self.interrupted and self.process.poll() is None:
            self.interrupted = True
            try:
                os.killpg(self.process.pid, signal.SIGINT)
            except ProcessLookupError:
                pass

    def poll(self):
        if self.capture and self.capture.exists():
            with self.capture.open("rb") as source:
                source.seek(self.offset)
                for line in source:
                    if not line.endswith(b"\n"):
                        break
                    self.frames.append(json.loads(line))
                    self.offset += len(line)
            if self.phase == "starting" and self.frames:
                self.phase = "live"
        if not self.process:
            return
        code = self.process.poll()
        if code is None:
            return
        self.process = None
        if self.phase == "resetting":
            self.save_summary(code, interrupted=True)
            self.reset()
            self.last_outcome = "Interrupted by reset"
        else:
            log = self.log.read_text(errors="replace")
            if code == 0 and "QNX live scenario checks passed." not in log:
                code = 1
            self.save_summary(code)
            if code == 0:
                self.phase = "complete"
                self.completed_at = time.monotonic()
            else:
                self.phase = "failed"
                self.repeat = False
                self.message = "\n".join(log.splitlines()[-5:])

    def tick(self):
        self.poll()
        if self.repeat and self.completed_at is not None and time.monotonic() >= self.completed_at + REPEAT_DELAY:
            self.control(self.scenario)

    def control(self, action):
        self.poll()
        if action in ("repeat-on", "repeat-off"):
            self.repeat = action == "repeat-on"
            if self.repeat and self.completed_at is not None:
                self.completed_at = time.monotonic()
            return True
        if action in SCENARIOS and self.process is None:
            OUTPUT.mkdir(parents=True, exist_ok=True)
            directory = Path(mkdtemp(prefix="gui.", dir=OUTPUT))
            self.reset(self.seed if self.phase == "ready" else None, action)
            self.capture = directory / "telemetry.jsonl"
            self.pause_file = directory / "pause"
            self.log = directory / "run.log"
            revision = subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT,
                                      capture_output=True, text=True, check=False)
            metadata = {
                "time_utc": datetime.now(timezone.utc).isoformat(), "scenario": action, "seed": self.seed,
                "target": "qemu-x86_64", "host": platform.platform(),
                "git_head": revision.stdout.strip() if revision.returncode == 0 else None,
                "note": "Run uses the working tree and local QNX target binaries.",
            }
            (directory / "meta.json").write_text(json.dumps(metadata, indent=2) + "\n")
            with self.log.open("wb") as log:
                self.process = subprocess.Popen(
                    ["bash", "host/qnx_live_demo.sh", "--capture", str(self.capture),
                     "--pause-file", str(self.pause_file), "--seed", str(self.seed)],
                    cwd=ROOT, env={**os.environ, "FLEET_SCENARIO": action, "PYTHON": sys.executable},
                    stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
                )
            self.generation += 1
            self.phase = "starting"
            return True
        if action == "reset":
            self.repeat = False
            self.generation += 1
            if self.process:
                self.phase = "resetting"
                self.stop()
            else:
                self.reset()
            return True
        if self.phase == "live" and action in ("pause", "resume"):
            if action == "pause":
                self.pause_file.touch()
            else:
                self.pause_file.unlink(missing_ok=True)
            return True
        return False

    def snapshot(self, generation, after):
        self.poll()
        if generation != self.generation:
            after = 0
        frames = [] if self.phase == "resetting" else self.frames
        return {
            "phase": self.phase, "scenario": self.scenario, "generation": self.generation,
            "lastOutcome": self.last_outcome,
            "repeat": self.repeat, "nextRunSeconds": max(0, ceil(self.completed_at + REPEAT_DELAY - time.monotonic()))
            if self.repeat and self.completed_at is not None else None,
            "message": self.message, "paused": bool(self.pause_file and self.pause_file.exists()),
            "frames": frames[after:after + 180], "frameCount": len(frames),
            "positions": WAREHOUSE_POSITIONS, "safety": SAFETY,
            "seed": self.seed, "inventoryPreview": self.inventory_preview if not self.frames else [],
            "packagesPreview": self.packages_preview if not self.frames else [],
            "layout": LAYOUT,
            "timing": self.timing,
        }


def managed_pid():
    try:
        pid = int(PID_FILE.read_text())
        args = Path(f"/proc/{pid}/cmdline").read_bytes().split(b"\0")
    except (OSError, ValueError):
        return None
    if os.fsencode(Path(__file__).resolve()) in args and b"--managed" in args:
        return pid
    return None


def start_background():
    if managed_pid():
        print("Dashboard already running at http://127.0.0.1:8765")
        return 0
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with DASHBOARD_LOG.open("ab") as log:
        child = subprocess.Popen(
            [sys.executable, str(Path(__file__).resolve()), "--managed"], cwd=ROOT,
            stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
        )
    for _ in range(50):
        if managed_pid():
            print("Dashboard running in the background at http://127.0.0.1:8765")
            return 0
        if child.poll() is not None:
            break
        time.sleep(.1)
    print(f"Background dashboard did not start. Check {DASHBOARD_LOG}", file=sys.stderr)
    return 1


def stop_background():
    pid = managed_pid()
    if pid is None:
        print("No background dashboard is running.")
        return 0
    try:
        os.kill(pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    for _ in range(250):
        if managed_pid() != pid:
            print("Background dashboard stopped.")
            return 0
        time.sleep(.1)
    print(f"Dashboard is still stopping. Check {DASHBOARD_LOG}", file=sys.stderr)
    return 1


def interrupt(_signum, _frame):
    raise KeyboardInterrupt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--background", action="store_true", help="start a detached dashboard")
    modes.add_argument("--stop", action="store_true", help="stop the detached dashboard")
    modes.add_argument("--managed", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.background:
        return start_background()
    if args.stop:
        return stop_background()

    runs = Runs()
    legacy_root = "/legacy" if (WEB_DIST / "index.html").exists() else "/"
    assets = {
        legacy_root: ("fleet_dashboard.html", "text/html; charset=utf-8"),
        "/fleet_dashboard.css": ("fleet_dashboard.css", "text/css; charset=utf-8"),
        "/fleet_dashboard.mjs": ("fleet_dashboard.mjs", "text/javascript; charset=utf-8"),
        "/fleet_inventory.mjs": ("fleet_inventory.mjs", "text/javascript; charset=utf-8"),
    }

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            route = urlsplit(self.path)
            if route.path in assets:
                name, mime = assets[route.path]
                self.respond(Path(__file__).with_name(name).read_bytes(), mime)
            elif legacy_root != "/" and (route.path == "/" or route.path.startswith("/assets/")):
                # The built React console; resolve() keeps requests inside the dist folder.
                target = (WEB_DIST / (route.path.lstrip("/") or "index.html")).resolve()
                if WEB_DIST.resolve() not in target.parents or not target.is_file():
                    self.send_error(404)
                    return
                self.respond(target.read_bytes(), MIME.get(target.suffix, "application/octet-stream"))
            elif route.path == "/state":
                query = parse_qs(route.query)
                try:
                    generation = int(query.get("generation", ["-1"])[0])
                    after = max(0, int(query.get("after", ["0"])[0]))
                except ValueError:
                    self.send_error(400)
                    return
                with runs.lock:
                    snapshot = runs.snapshot(generation, after)
                self.respond(json.dumps(snapshot, separators=(",", ":")).encode(), "application/json")
            else:
                self.send_error(404)

        def do_POST(self):
            # The custom header keeps cross-site forms from triggering local simulation controls.
            if self.headers.get("X-Fleet-Demo") != "control":
                self.send_error(403)
                return
            action = self.path.removeprefix("/control/")
            with runs.lock:
                accepted = runs.control(action)
            self.send_response(204 if accepted else 409)
            self.end_headers()

        def respond(self, content, mime):
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(content)

        def log_message(self, *_args):
            pass

    class DashboardServer(ThreadingHTTPServer):
        def service_actions(self):
            with runs.lock:
                runs.tick()

    try:
        server = DashboardServer(("127.0.0.1", 8765), Handler)
    except OSError as error:
        if error.errno != EADDRINUSE:
            raise
        print("Port 8765 is in use. Open http://127.0.0.1:8765 if the dashboard is already running.",
              file=sys.stderr)
        return 1

    with server:
        if args.managed:
            signal.signal(signal.SIGTERM, interrupt)
            PID_FILE.write_text(str(os.getpid()))
        try:
            print("Dashboard: http://127.0.0.1:8765", flush=True)
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            try:
                runs.stop()
                if runs.process:
                    runs.process.wait(timeout=20)
            finally:
                if args.managed:
                    PID_FILE.unlink(missing_ok=True)


if __name__ == "__main__":
    sys.exit(main())
