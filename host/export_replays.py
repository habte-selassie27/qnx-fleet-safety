#!/usr/bin/env python3
"""Export recorded QNX runs as static replay files for the browser-only console.

Each run under docs/evidence/replay/<scenario>/ was captured by the dashboard from a real QNX 8.0
guest. This script only repackages those frames into the dashboard's /state shape; it never
generates or edits telemetry.
"""
import argparse
import gzip
import json
from pathlib import Path

from fleet_dashboard import LAYOUT, ROOT, recorded_timing
from fleet_sim import SAFETY, WAREHOUSE_POSITIONS

EVIDENCE = ROOT / "docs/evidence/replay"
ORDER = ["full", "keepout", "blocked"]


def export(output):
    output.mkdir(parents=True, exist_ok=True)
    index = []
    for directory in sorted(EVIDENCE.iterdir(), key=lambda path: ORDER.index(path.name)
                            if path.name in ORDER else len(ORDER)):
        meta = json.loads((directory / "meta.json").read_text())
        summary = json.loads((directory / "summary.json").read_text())
        log = (directory / "run.log").read_text(errors="replace")
        with gzip.open(directory / "telemetry.jsonl.gz", "rt") as source:
            frames = [json.loads(line) for line in source if line.strip()]
        passed = "QNX live scenario checks passed." in log
        record = {
            "scenario": meta["scenario"], "frames": frames, "frameCount": len(frames),
            "positions": WAREHOUSE_POSITIONS, "safety": SAFETY, "layout": LAYOUT, "timing": recorded_timing(),
            "seed": meta["seed"],
            "recording": {
                "capturedUtc": meta["time_utc"], "target": meta["target"], "guest": summary.get("guest"),
                "gitHead": meta["git_head"], "checksPassed": passed,
                "source": f"docs/evidence/replay/{directory.name}",
            },
        }
        (output / f"{directory.name}.json").write_text(json.dumps(record, separators=(",", ":")))
        index.append({"id": directory.name, "scenario": meta["scenario"], "frames": len(frames),
                      "capturedUtc": meta["time_utc"], "checksPassed": passed})
        print(f"{directory.name}: {len(frames)} frames, checks passed={passed}")
    (output / "index.json").write_text(json.dumps(index, indent=1) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("output", type=Path, help="directory that receives index.json and <scenario>.json")
    export(parser.parse_args().output)


if __name__ == "__main__":
    main()
