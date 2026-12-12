import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "host"))
import fleet_dashboard as dashboard  # noqa: E402  (the dashboard is a script with sibling imports)
from warehouse import BOUNDS, CLEARANCE, FACTORY_MACHINES, PHYSICAL_OBSTACLES, RACKS, STAGING, aisle_clear


class DashboardLayoutTests(unittest.TestCase):
    def test_layout_publishes_the_planner_geometry(self):
        layout = json.loads(json.dumps(dashboard.LAYOUT))
        self.assertEqual([tuple(rect) for rect in layout["obstacles"]], list(PHYSICAL_OBSTACLES))
        self.assertEqual(layout["clearance"], CLEARANCE)
        self.assertEqual(len(layout["racks"]), len(RACKS))
        self.assertEqual(len(layout["machines"]), len(FACTORY_MACHINES))
        self.assertEqual([tuple(point) for point in layout["staging"]], list(STAGING))
        self.assertEqual(tuple(layout["bounds"]), BOUNDS)

    def test_corridor_covers_both_central_routes(self):
        x, y, w, d = dashboard.LAYOUT["corridor"]
        for route in dashboard.LAYOUT["aisles"][:2]:
            for px, py in route:
                if abs(px) < w / 2:
                    self.assertTrue(x <= px <= x + w and y <= py <= y + d)

    def test_preview_snapshot_lists_every_package_before_a_run(self):
        runs = dashboard.Runs()
        snapshot = json.loads(json.dumps(runs.snapshot(-1, 0)))
        self.assertEqual(len(snapshot["packagesPreview"]), 20)
        self.assertTrue(all(item["state"] == "Available" for item in snapshot["packagesPreview"]))
        self.assertIn("obstacles", snapshot["layout"])
        for x, y in (item["position"] for item in snapshot["packagesPreview"]):
            self.assertTrue(aisle_clear((x, y), (x, y)))


if __name__ == "__main__":
    unittest.main()
