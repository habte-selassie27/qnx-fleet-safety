import subprocess
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from host import fleetctl


class FleetCtlTests(unittest.TestCase):
    def test_replay_commands_and_summary(self):
        raw = subprocess.check_output([fleetctl.LINUX_AGENT, "40"], text=True)
        rows = fleetctl.read_capture(raw, 40)
        fleetctl.validate_replay(rows)
        self.assertEqual(rows[8]["slow_count"], 2)
        self.assertEqual(rows[12]["stop_count"], 2)
        self.assertEqual(rows[25]["stop_count"], 16)
        self.assertEqual(rows[25]["watchdog"], 1)
        self.assertEqual(rows[30]["stop_count"], 0)
        summary = fleetctl.summarize(rows, 50_000_000)
        self.assertEqual(summary["sample_count"], 40)
        self.assertEqual(summary["period_sample_count"], 39)
        self.assertEqual(summary["actual_period_ns"]["min"], min(row["period_ns"] for row in rows[1:]))
        self.assertLessEqual(summary["decision_time_ns"]["p95"], summary["decision_time_ns"]["p99"])
        self.assertGreaterEqual(summary["watchdog_frame_age_ns_at_stop"][0], 100_000_000)
        for row in rows[24:30]:
            row["watchdog"] = 0
        with self.assertRaisesRegex(ValueError, "no watchdog ALL STOP"):
            fleetctl.validate_replay(rows)

    def test_qnx_guest_requires_matching_os_version_and_architecture(self):
        with patch.object(fleetctl, "ssh") as ssh:
            ssh.return_value = SimpleNamespace(stdout="QNX 8.0.6 x86_64\n")
            self.assertEqual(fleetctl.qnx_guest(None, "x86_64"), "QNX 8.0.6 x86_64")
            for response in ("Linux 8.0 x86_64", "QNX 7.1 x86_64", "QNX 8.0 aarch64le"):
                ssh.return_value = SimpleNamespace(stdout=response)
                with self.assertRaisesRegex(ValueError, "expected a QNX 8.0 x86_64 guest"):
                    fleetctl.qnx_guest(None, "x86_64")

    def test_reject_partial_capture(self):
        raw = ",".join(fleetctl.COLUMNS) + "\n0,0,0,0,0,0,0,0,0\n"
        with self.assertRaisesRegex(ValueError, "expected 2 samples"):
            fleetctl.read_capture(raw, 2)

    def test_bounded_cpu_load_preserves_command_output(self):
        program = fleetctl.with_cpu_load("printf 'sample'", 1, 3)
        result = subprocess.run(["sh", "-c", program], capture_output=True, text=True, timeout=5, check=True)
        self.assertEqual(result.stdout, "sample")

    def test_toolkit_manifest_points_to_a_local_source(self):
        workspace = Path(__file__).resolve().parents[1]
        path = workspace / "toolkit" / "examples" / "posix" / "node.json"
        recipe, source = fleetctl.read_manifest(path)
        self.assertEqual(recipe["arch"], "x86_64")
        self.assertEqual(source, path.parent / "fleet_state.c")
        self.assertTrue(source.is_file())
