import unittest

from host.warehouse import AISLES, INTERSECTION_WAIT_SECONDS, STAGING, STORAGE_BAYS, Warehouse, aisle_clear, plan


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
            if warehouse.intersection is not None:
                self.assertEqual(actions[1 - warehouse.intersection], (0.0, 0.0))
            warehouse.integrate(actions, commands, dt)
        self.assertEqual(warehouse.directions, {'north', 'south', 'east', 'west'})
        self.assertTrue(all(robot.deliveries for robot in warehouse.robots))
        self.assertGreater(warehouse.congestion_seconds, 0)
        delivered = [mission for mission in warehouse.missions if mission.completed is not None]
        self.assertEqual(len(delivered), sum(robot.deliveries for robot in warehouse.robots))
        self.assertTrue(all(mission.picked_up is not None and mission.picked_up < mission.completed
                            for mission in delivered))

    def test_timed_out_waiter_parks_without_releasing_the_owner(self):
        warehouse = Warehouse(17)
        warehouse.assign(set())
        waiter = warehouse.robots[1]
        mission = waiter.mission
        warehouse.intersection = 0
        waiter.reservation_wait = INTERSECTION_WAIT_SECONDS
        self.assertEqual(warehouse.requests([0] * 10, False, 42, .05, None)[1], (0.0, 0.0))
        self.assertEqual(mission.state, 'Failed')
        self.assertTrue(waiter.intersection_parked)
        self.assertEqual(warehouse.intersection, 0)
        warehouse.requests([0] * 10, False, 43, .05, None)
        self.assertIsNone(waiter.mission)
        self.assertEqual(waiter.deliveries, 0)
