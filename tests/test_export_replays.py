import gzip
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "host"))
import export_replays  # noqa: E402  (sibling imports, as in the dashboard tests)


class ExportReplayTests(unittest.TestCase):
    def test_replay_files_carry_the_recorded_frames_unchanged(self):
        with tempfile.TemporaryDirectory() as output:
            export_replays.export(Path(output))
            index = json.loads((Path(output) / "index.json").read_text())
            self.assertEqual([entry["id"] for entry in index], ["full", "keepout", "blocked"])
            for entry in index:
                source = export_replays.EVIDENCE / entry["id"]
                with gzip.open(source / "telemetry.jsonl.gz", "rt") as capture:
                    recorded = [json.loads(line) for line in capture if line.strip()]
                record = json.loads((Path(output) / (entry["id"] + ".json")).read_text())
                self.assertEqual(record["frames"], recorded)
                self.assertEqual(record["frameCount"], len(recorded))
                self.assertTrue(record["recording"]["checksPassed"], entry["id"])
                self.assertEqual(record["recording"]["guest"], "QNX 8.0.0 x86_64")
                self.assertEqual(record["scenario"], json.loads((source / "meta.json").read_text())["scenario"])


if __name__ == "__main__":
    unittest.main()
