import json
from math import dist, pi
import unittest

from host.warehouse import (
    AISLES, BLOCKED_AISLE, BLOCKED_WAIT_SECONDS, INTERSECTION_WAIT_SECONDS, OPERATOR_CLEAR_SECONDS, OBSTACLE_ROBOT, STAGING, STORAGE_BAYS,
    STORAGE_SLOTS, Warehouse, aisle_clear, plan,
)


class WarehouseTests(unittest.TestCase):
    def test_seeded_floor_packages_are_reachable_and_have_storage(self):
        first = Warehouse(17)
        replay = Warehouse(17)
        another = Warehouse(18)
        self.assertEqual(first.missions, replay.missions)
        changed = sum(a.pickup != b.pickup for a, b in zip(first.missions, another.missions))
        self.assertEqual(changed, 16)
        for index, mission in enumerate(first.missions):
            courier = index % len(STAGING)
            self.assertIsNotNone(plan(STAGING[courier], mission.pickup, first.graph))
            self.assertIsNotNone(plan(mission.pickup, mission.delivery, first.graph))
            self.assertEqual(mission.storage_bay, f"S{courier + 1:02}")
            self.assertEqual(mission.delivery, STORAGE_BAYS[courier][0])

    def test_plans_cardinal_segments_clear_of_racks(self):
        for aisle in AISLES:
            route = plan(aisle[0], aisle[-1])
            self.assertEqual(route[-1], aisle[-1])
            self.assertTrue(all(aisle_clear(a, b) for a, b in zip([aisle[0], *route], route)))
        self.assertFalse(aisle_clear((3.2, 4.2), (3.2, 5.4)))
        self.assertIsNone(plan(STAGING[2], STAGING[3]))

    def test_stop_freezes_turn_and_position(self):
        warehouse = Warehouse(17)
        before = warehouse.robots[0].position
        warehouse.integrate([(0, 2)] * 10, [2] * 10, .05)
        self.assertEqual(warehouse.robots[0].position, before)
        self.assertEqual(warehouse.robots[0].heading, 0)
        warehouse.integrate([(0, 2)] * 10, [1] * 10, .05)
        self.assertAlmostEqual(warehouse.robots[0].heading, .05)

    def test_unload_requires_cargo_and_ok_at_actual_destination(self):
        warehouse = Warehouse(17)
        robot = warehouse.robots[2]
        mission = warehouse.missions[2]
        robot.mission = mission
        mission.robot = 2
        mission.state = 'Unloading'
        robot.position = mission.delivery
        warehouse.requests([0] * 10, False, 1.0, .05, None)
        self.assertEqual(robot.deliveries, 0)
        robot.cargo = mission.id
        warehouse.requests([0, 0, 2] + [0] * 7, False, 1.1, .05, None)
        self.assertEqual(robot.deliveries, 0)
        warehouse.requests([0] * 10, False, 1.2, .05, None)
        self.assertEqual(robot.deliveries, 1)
        self.assertIsNone(robot.cargo)
        self.assertEqual(mission.completed, 1.2)

    def test_fulfillment_all_directions_and_intersection(self):
        warehouse = Warehouse(17)
        dt = .05
        for tick in range(820):
            commands = [0] * 10
            actions = warehouse.requests(commands, False, tick * dt, dt, None)
            owner = warehouse.intersection
            warehouse.integrate(actions, commands, dt)
            if owner is not None:
                self.assertGreaterEqual(abs(warehouse.robots[1 - owner].position[0]), 1.1 - 1e-6)
        self.assertEqual(warehouse.directions, {'north', 'south', 'east', 'west'})
        self.assertTrue(all(robot.deliveries for robot in warehouse.robots))
        self.assertGreater(warehouse.congestion_seconds, 0)
        delivered = [mission for mission in warehouse.missions if mission.completed is not None]
        self.assertEqual(len(delivered), sum(robot.deliveries for robot in warehouse.robots))
        self.assertTrue(all(mission.picked_up is not None and mission.picked_up < mission.completed
                            for mission in delivered))

    def test_corridor_reservation_is_released_outside_the_shared_section(self):
        warehouse = Warehouse(17)
        dt = .05
        released_with_mission = False
        for tick in range(840):
            actions = warehouse.requests([0] * 10, False, tick * dt, dt, None)
            couriers = warehouse.robots[:2]
            inside = [abs(robot.position[0]) < 1.1 - 1e-6 for robot in couriers]
            self.assertFalse(all(inside))
            for index, robot in enumerate(couriers):
                if inside[index]:
                    self.assertEqual(warehouse.intersection, index)
            if warehouse.intersection is None and any(robot.mission for robot in couriers):
                released_with_mission = True
            warehouse.integrate(actions, [0] * 10, dt)
            self.assertGreaterEqual(dist(*(robot.position for robot in warehouse.robots[:2])), 1.1 - 1e-6)
        self.assertTrue(released_with_mission)
        self.assertGreaterEqual(sum(robot.deliveries for robot in warehouse.robots[:2]), 3)

    def test_timed_out_waiter_parks_without_releasing_the_owner(self):
        warehouse = Warehouse(17)
        warehouse.assign(set())
        waiter = warehouse.robots[1]
        mission = waiter.mission
        warehouse.intersection = 0
        owner = warehouse.robots[0]
        owner.position, owner.heading, owner.waypoints = (0, -1.15), pi / 2, [(0, 1.15), (1.1, 1.15)]
        owner.mission.state = "To delivery"
        waiter.position, waiter.waypoints = (1.1, -1.15), [(0, -1.15), (0, 1.15)]
        waiter.reservation_wait = INTERSECTION_WAIT_SECONDS
        self.assertEqual(warehouse.requests([0] * 10, False, 42, .05, None)[1], (0.0, 0.0))
        self.assertEqual(mission.state, 'Failed')
        self.assertTrue(waiter.intersection_parked)
        self.assertEqual(warehouse.intersection, 0)
        warehouse.requests([0] * 10, False, 43, .05, None)
        self.assertIsNone(waiter.mission)
        self.assertEqual(waiter.deliveries, 0)

    def test_inventory_survives_every_transition_and_replay(self):
        warehouse = Warehouse(17)
        initial = warehouse.inventory()
        self.assertEqual(len(initial), 20)
        self.assertTrue(all(item["state"] == "Available" for item in initial))
        states = {item["id"]: {item["state"]} for item in initial}
        snapshots = []
        for tick in range(840):
            requests = warehouse.requests([0] * 10, False, tick * .05, .05, None)
            frame = warehouse.inventory()
            self.assertEqual(len({item["id"] for item in frame}), len(initial))
            stored = [item for item in frame if item["state"] == "Stored"]
            carrying = [item for item in frame if item["state"] == "Carrying"]
            self.assertEqual(len(stored), sum(robot.deliveries for robot in warehouse.robots))
            self.assertEqual(len(carrying), sum(robot.cargo is not None for robot in warehouse.robots))
            self.assertEqual(len({item["slot"] for item in stored}), len(stored))
            for item in frame:
                states[item["id"]].add(item["state"])
            for item in stored:
                self.assertEqual(warehouse.slots[item["slot"]], item["id"])
                self.assertEqual(item["position"], STORAGE_SLOTS[item["slot"]][1])
                self.assertLess(item["pickedUp"], item["storedAt"])
            if tick in (0, 60, 839):
                snapshots.append(json.loads(json.dumps(frame)))
            warehouse.integrate(requests, [0] * 10, .05)
        self.assertEqual(states["M03"], {"Available", "Reserved", "Carrying", "Stored"})
        self.assertEqual(snapshots[-1][2]["state"], "Stored")
        self.assertEqual(snapshots[0][2]["state"], "Reserved")
        self.assertEqual(Warehouse(17).inventory(), initial)

    def test_full_destination_retains_the_package_and_waits(self):
        warehouse = Warehouse(17)
        robot = warehouse.robots[2]
        mission = warehouse.missions[2]
        robot.position, robot.mission, robot.cargo = mission.delivery, mission, mission.id
        mission.state = "Unloading"
        for slot in warehouse.slots:
            if STORAGE_SLOTS[slot][0] == mission.storage_bay:
                warehouse.slots[slot] = "Occupied"
        warehouse.advance(2, robot, 1, .05, True)
        self.assertEqual(robot.execution, "Waiting for storage")
        self.assertEqual(robot.cargo, mission.id)
        self.assertIsNone(mission.completed)
        self.assertIsNone(mission.storage_slot)

    def test_obstacle_reroutes_original_cargo_without_entering_clearance(self):
        warehouse = Warehouse(17, obstacle_demo=True)
        for tick in range(840):
            actions = warehouse.requests([0] * 10, False, tick * .05, .05, None)
            before = [robot.position for robot in warehouse.robots]
            warehouse.integrate(actions, [0] * 10, .05)
            for start, robot in zip(before, warehouse.robots):
                self.assertTrue(aisle_clear(start, robot.position, warehouse.obstacles))
        event = warehouse.obstacle_event
        self.assertEqual(event["robot"], OBSTACLE_ROBOT)
        for route, expected in ((event["previous"], False), (event["route"], True)):
            self.assertEqual(all(aisle_clear(start, end, (BLOCKED_AISLE,))
                                 for start, end in zip([event["start"], *route], route)), expected)
        package = next(item for item in warehouse.inventory() if item["id"] == event["package"])
        self.assertEqual(package["state"], "Stored")
        self.assertGreater(package["storedAt"], event["at"])

    def test_unreachable_route_stops_and_preserves_cargo(self):
        warehouse = Warehouse(17)
        robot = warehouse.robots[2]
        robot.mission = warehouse.missions[2]
        robot.cargo = robot.mission.id
        self.assertFalse(warehouse.route(robot, (200, 200)))
        self.assertEqual(warehouse.follow(robot, .05), (0, 0))
        self.assertEqual(robot.execution, "Route blocked")
        self.assertEqual(warehouse.inventory()[2]["state"], "Carrying")
        self.assertIsNone(robot.mission.completed)

    def run_blocked(self, warehouse, ticks):
        robot = warehouse.robots[OBSTACLE_ROBOT]
        for tick in range(ticks):
            actions = warehouse.requests([0] * 10, False, tick * .05, .05, None)
            before = [item.position for item in warehouse.robots]
            if warehouse.obstacle_event and warehouse.obstacle_event["cleared"] is None:
                self.assertEqual(actions[OBSTACLE_ROBOT], (0, 0))
                self.assertEqual(robot.cargo, warehouse.obstacle_event["package"])
            warehouse.integrate(actions, [0] * 10, .05)
            for start, item in zip(before, warehouse.robots):
                self.assertTrue(aisle_clear(start, item.position, warehouse.obstacles))
        return warehouse.obstacle_event

    def test_blocked_robot_waits_with_cargo_until_the_obstacle_is_cleared(self):
        warehouse = Warehouse(17, blocked_demo=True)
        event = self.run_blocked(warehouse, 840)
        self.assertTrue(event["blocked"])
        self.assertGreaterEqual(event["cleared"] - event["at"], OPERATOR_CLEAR_SECONDS - .06)
        self.assertGreaterEqual(event["replanned"], event["cleared"])
        package = next(item for item in warehouse.inventory() if item["id"] == event["package"])
        self.assertEqual(package["state"], "Stored")
        self.assertGreater(package["storedAt"], event["cleared"])

    def test_blocked_robot_fails_after_bounded_wait_and_keeps_cargo(self):
        warehouse = Warehouse(17, blocked_demo=True)
        warehouse.clear_demo_obstacle = lambda now: False
        event = self.run_blocked(warehouse, int((BLOCKED_WAIT_SECONDS + 8) / .05))
        robot = warehouse.robots[OBSTACLE_ROBOT]
        mission = next(item for item in warehouse.missions if item.id == event["package"])
        self.assertIsNone(event["cleared"])
        self.assertEqual(mission.state, "Failed")
        self.assertEqual(mission.reason, "Destination is unreachable")
        self.assertIsNone(mission.completed)
        self.assertEqual(robot.cargo, event["package"])
