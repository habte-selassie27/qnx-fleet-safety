import unittest
import zlib

from host import fleet_sim as sim
from host.warehouse import INTERSECTION_ENTRY, Warehouse


def command(session, sequence, stamp, flags=0):
    body = sim.HEADER.pack(b"FLET", 1, 2, flags, 16, session, sequence, stamp) + bytes(16)
    return body + sim.CRC.pack(zlib.crc32(body))


class WalkthroughTests(unittest.TestCase):
    def test_state_changes_require_observed_evidence(self):
        warehouse = Warehouse()
        demo = sim.Walkthrough()
        clear = (sim.OK,) * 10
        stopped = (sim.STOP,) * 10
        demo.prepare(warehouse, 100)
        self.assertEqual(demo.stage, 1)
        warehouse.robots[2].deliveries = 1
        demo.prepare(warehouse, 110)
        demo.prepare(warehouse, 130)
        self.assertEqual(demo.stage, 2)
        self.assertEqual(warehouse.intersection, 0)
        demo.prepare(warehouse, 200)
        self.assertEqual(demo.stage, 2)
        warehouse.robots[0].position = INTERSECTION_ENTRY
        demo.prepare(warehouse, 210)
        demo.prepare(warehouse, 224)
        self.assertEqual(demo.stage, 3)
        demo.observe(warehouse, clear, 'ALL OK', 230, 1_000_000_000, False, False)
        self.assertIsNone(demo.stop_tick)
        demo.observe(warehouse, stopped, 'COLLISION STOP', 240, 1_100_000_000, False, False)
        demo.prepare(warehouse, 260)
        self.assertEqual(demo.stage, 4)
        demo.observe(warehouse, stopped, 'WATCHDOG', 261, 1_200_000_000, False, False)
        demo.observe(warehouse, clear, 'ALL OK', 262, 1_250_000_000, True, False)
        self.assertEqual(demo.stage, 4)
        demo.observe(warehouse, clear, 'ALL OK', 280, 2_200_000_000, True, True)
        self.assertEqual(demo.stage, 5)
        self.assertEqual(demo.delivered_at_recovery, 1)


class SimulatorLeaseTests(unittest.TestCase):
    def test_session_and_send_time_bound_actuation(self):
        link = sim.Link(4, robot_count=2)
        sent = 2 * sim.LEASE_NS
        link.sent.update({1: sent, 2: sent})
        link.accept(command(4, 1, 1), sent)
        self.assertEqual(link.output(sent)[0], (sim.STOP, sim.STOP))
        link.accept(command(3, 2, 2), sent)
        self.assertEqual(link.output(sent)[0], (sim.STOP, sim.STOP))
        link.accept(command(4, 2, 2), sent + sim.LEASE_NS - 1)
        self.assertEqual(link.output(sent + sim.LEASE_NS - 1)[0], (sim.OK, sim.OK))
        self.assertEqual(link.output(sent + sim.LEASE_NS)[0], (sim.STOP, sim.STOP))
        link.accept(command(4, 2, 3), sent + sim.LEASE_NS + 1)
        self.assertEqual(link.output(sent + sim.LEASE_NS + 1)[0], (sim.STOP, sim.STOP))

    def test_latched_stop_and_crc_rejection(self):
        link = sim.Link(5, robot_count=2)
        sent = 2 * sim.LEASE_NS
        link.sent[2] = sent
        link.accept(command(5, 2, 10, 2), sent)
        bad = bytearray(command(5, 2, 11))
        bad[-1] ^= 1
        link.accept(bytes(bad), sent + 1)
        self.assertEqual(link.output(sent + 1), ((sim.STOP, sim.STOP), "MANUAL E-STOP"))
        link.accept(command(5, 2, 12), sent + 2)
        self.assertEqual(link.output(sent + 2)[0], (sim.OK, sim.OK))

    def test_wire_coordinates_and_tenth_actuator(self):
        positions = sim.WAREHOUSE_POSITIONS
        frame = sim.frame_packet(8, 1, positions, [False] * 10)
        self.assertEqual(sim.HEADER.unpack_from(frame)[4], 10)
        self.assertEqual(sim.ROBOT.unpack_from(frame, sim.HEADER.size + 9 * sim.ROBOT.size),
                         (9, 0, 80, 0, 3200, 4200))
        low = int(sim.SAFETY["FLEET_BATTERY_STOP"])
        frame = sim.frame_packet(8, 2, positions, [False] * 10, [80] * 9 + [low])
        self.assertEqual(sim.ROBOT.unpack_from(frame, sim.HEADER.size + 9 * sim.ROBOT.size)[2], low)

        link = sim.Link(8)
        sent = 2 * sim.LEASE_NS
        link.sent[2] = sent
        body = bytearray(command(8, 2, 1)[:-sim.CRC.size])
        body[sim.HEADER.size + 9] = sim.STOP
        link.accept(body + sim.CRC.pack(zlib.crc32(body)), sent + 1)
        self.assertEqual(link.output(sent + 1)[0], (sim.OK,) * 9 + (sim.STOP,))
        self.assertEqual(link.output(sent + sim.LEASE_NS)[0], (sim.STOP,) * 10)


class KeepoutTests(unittest.TestCase):
    def test_generated_qnx_map_matches_the_simulator(self):
        from host import fleet_map
        self.assertEqual(fleet_map.OUTPUT.read_text(), fleet_map.render())

    def test_planned_motion_never_crosses_the_keepout_stop_line(self):
        from host.warehouse import obstacle_distance
        stop = sim.SAFETY["FLEET_KEEPOUT_STOP_M"]
        # The SLOW band must span at least two full-speed 50 ms steps (0.85 m/s).
        self.assertGreaterEqual(sim.SAFETY["FLEET_KEEPOUT_SLOW_M"] - stop, 2 * .85 * .05)
        for seed in range(6):
            for mode in ({}, {"obstacle_demo": True}, {"blocked_demo": True}):
                warehouse = Warehouse(seed, **mode)
                for tick in range(700):
                    actions = warehouse.requests([sim.OK] * 10, False, tick * .05, .05, None)
                    warehouse.integrate(actions, [sim.OK] * 10, .05)
                    for robot in warehouse.robots:
                        self.assertGreaterEqual(obstacle_distance(robot.position), stop, (seed, mode, tick))

    def test_reason_separates_keepout_from_robot_separation(self):
        from math import dist
        from host.warehouse import nearest_obstacle_point, obstacle_distance
        homes = list(sim.WAREHOUSE_POSITIONS)
        edge = nearest_obstacle_point(homes[4])
        scale = .30 / dist(edge, homes[4])  # 0.30 m from the nearest footprint edge, toward home
        near_rack = list(homes)
        near_rack[4] = (edge[0] + (homes[4][0] - edge[0]) * scale, edge[1] + (homes[4][1] - edge[1]) * scale)
        self.assertLess(obstacle_distance(near_rack[4]), sim.SAFETY["FLEET_KEEPOUT_STOP_M"])
        stopped = [sim.OK] * 10
        stopped[4] = sim.STOP
        self.assertEqual(sim.reason("COLLISION STOP", stopped, near_rack), "KEEP-OUT STOP")
        pair = list(homes)
        pair[5] = (homes[4][0] + .5, homes[4][1])
        both = list(stopped)
        both[5] = sim.STOP
        self.assertEqual(sim.reason("COLLISION STOP", both, pair), "COLLISION STOP")
        self.assertEqual(sim.reason("COLLISION STOP", stopped, homes, "KEEP-OUT STOP"), "KEEP-OUT STOP")
        self.assertEqual(sim.reason("COLLISION STOP", stopped, homes), "COLLISION STOP")
        self.assertEqual(sim.reason("WATCHDOG", stopped, near_rack), "WATCHDOG")
        slowed = [sim.OK] * 10
        slowed[4] = sim.SLOW
        self.assertEqual(sim.reason("COLLISION SLOW", slowed, near_rack), "KEEP-OUT SPEED LIMIT")
