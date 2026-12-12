// Frontend state consistency, checked against a real QNX capture and synthetic edge cases.
// Run with `npm test` (Node's built-in test runner; no extra dependency).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { eventRows, inventoryViolations, inWindow, obstacleSummary, missionCounts, packagePlacements, robotActivity, routeLength, runOutcome, trails } from './derive.ts';
import type { Frame, Mission, ObstacleEvent, PackageRecord } from './types.ts';

const capture = new URL('../../../docs/evidence/factory-obstacle/telemetry.jsonl.gz', import.meta.url);
const frames: Frame[] = gunzipSync(readFileSync(capture)).toString().trim().split('\n').map(line => JSON.parse(line));

test('recorded QNX obstacle run conserves every package in every frame', () => {
  assert.ok(frames.length > 800);
  const ids = frames[0].inventory!.map(item => item.id).sort();
  const stored = new Set<string>();
  for (const frame of frames) {
    assert.deepEqual(inventoryViolations(frame.inventory!, frame.robots, frame.trips, frame.missions), [], 'frame ' + frame.index);
    assert.deepEqual(frame.inventory!.map(item => item.id).sort(), ids);
    for (const item of frame.inventory!) {
      if (stored.has(item.id)) assert.equal(item.state, 'Stored', item.id + ' left storage at frame ' + frame.index);
      if (item.state === 'Stored') stored.add(item.id);
    }
  }
  assert.ok(stored.size > 10);
});

test('rendered placements never overlap two packages', () => {
  for (const frame of frames.filter((_, index) => index % 20 === 0)) {
    const seen = new Set<string>();
    for (const { position, level } of packagePlacements(frame.inventory!).values()) {
      const key = position.join(',') + '@' + level;
      assert.ok(!seen.has(key), 'overlap at ' + key + ' in frame ' + frame.index);
      seen.add(key);
    }
  }
});

test('the recorded detour avoids the blocked aisle and is longer than the original route', () => {
  const event = frames.at(-1)!.obstacle!;
  assert.equal(event.package, 'M03');
  assert.ok(routeLength(event.start, event.route) > routeLength(event.start, event.previous));
  const final = frames.at(-1)!.inventory!.find(item => item.id === event.package)!;
  assert.equal(final.state, 'Stored');
});

test('run outcome never reports success for a timed-out run', () => {
  assert.equal(runOutcome(frames, frames.length), 'Time limit reached');
  assert.equal(runOutcome(frames.slice(0, 10), frames.length), 'Loading final frames');
  const done = { ...frames.at(-1)!, missions: frames.at(-1)!.missions.map(mission => ({ ...mission, state: 'Completed' })) };
  assert.equal(runOutcome([done], 1), 'All orders stored');
});

test('conservation check reports duplicates, phantom cargo and mission mismatches', () => {
  const record = (id: string, state: PackageRecord['state'], extra: Partial<PackageRecord> = {}): PackageRecord =>
    ({ id, state, position: [0, 0], robot: null, slot: null, bay: 'S01', pickedUp: null, storedAt: null, ...extra });
  const robots = [{ execution: 'To delivery', mission: 'M02', cargo: 'M02' }];
  const missions = [{ id: 'M01', state: 'Completed' }, { id: 'M02', state: 'To delivery' }] as Mission[];
  assert.deepEqual(inventoryViolations([record('M01', 'Stored', { slot: 'S01-1' }), record('M02', 'Carrying', { robot: 0 })], robots, [1], missions), []);
  const problems = inventoryViolations([record('M01', 'Available'), record('M01', 'Available'), record('M02', 'Available')], robots, [1], missions);
  assert.ok(problems.some(text => text.includes('Duplicate package M01')));
  assert.ok(problems.some(text => text.includes('M02 is on a robot')));
  assert.ok(problems.some(text => text.includes('1 deliveries but 0 stored')));
  assert.ok(problems.some(text => text.includes('M01 mission Completed')));
});

test('mission groups separate planning holds from active and failed missions', () => {
  const mission = (state: string, reason: string | null = null) => ({ state, reason }) as Mission;
  assert.deepEqual(missionCounts([mission('Pending'), mission('To pickup'), mission('Assigned', 'Waiting for intersection'),
    mission('Completed'), mission('Failed', 'Destination is unreachable')]), { Pending: 1, Active: 1, Blocked: 1, Completed: 1, Failed: 1 });
});

test('trails break at teleports and activity counts only recorded frames', () => {
  const sample = frames.slice(0, 120);
  const paths = trails(sample, sample.length - 1, 10);
  assert.equal(paths.length, 10);
  for (const segments of paths) for (const segment of segments) {
    for (let index = 1; index < segment.length; index++) {
      const [a, b] = [segment[index - 1], segment[index]];
      assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1.2);
    }
  }
  const activity = robotActivity(sample, 10);
  assert.ok(activity.every(row => row.samples === sample.filter(frame => !frame.held).length));
  assert.ok(activity.some(row => row.moving > 0));
});

test('time windows keep only events recorded within the window before the cursor', () => {
  const cursor = frames.length - 1;
  const now = frames[cursor].time;
  const all = eventRows(frames, cursor);
  const recent = all.filter(row => inWindow(row.frame.time, now, 10));
  assert.ok(recent.every(row => row.frame.time >= now - 10 && row.frame.time <= now));
  assert.equal(all.filter(row => inWindow(row.frame.time, now, null)).length, all.length);
  assert.ok(inWindow(5, 10, 5) && !inWindow(4.9, 10, 5));
});

test('obstacle summary distinguishes detour, waiting and cleared responses', () => {
  const base: ObstacleEvent = { robot: 2, package: 'M03', at: 4.05, footprint: [0, 0, 1, 1], start: [0, 0],
    previous: [[0, 1]], route: [[1, 0], [1, 1], [0, 1]] };
  assert.match(obstacleSummary(base), /^Replan R03 .* \+2\.00 m detour$/);
  assert.match(obstacleSummary({ ...base, blocked: true, cleared: null, route: [] }), /R03 blocked .* no route, waiting/);
  assert.match(obstacleSummary({ ...base, blocked: true, cleared: 10.05, replanned: 10.05 }), /R03 waited 6\.0 s · cleared/);
});
