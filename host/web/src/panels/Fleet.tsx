// Fleet overview, the agent inspector (observation → request → QNX → applied → execution), and
// the fleet intelligence table.
import { useMemo } from 'react';
import { headingText, locationText, PLANNING_HOLDS, robotActivity, tag, velocityText } from '../derive.ts';
import { selectRobot, setCamera, useStore } from '../store.ts';
import { isFrame } from '../types.ts';
import { commandTone, Panel, Pill } from './ui.tsx';

export function FleetGrid() {
  const view = useStore(state => state.view);
  const selected = useStore(state => state.selected);
  const frame = isFrame(view) ? view : null;
  const count = view?.positions.length ?? 0;
  return (
    <Panel title="Fleet" aside={<span className="text-xs text-muted">{count} robots</span>}>
      <div className="grid grid-cols-2 gap-1.5">
        {Array.from({ length: count }, (_, index) => {
          const command = frame?.commands[index];
          const robot = frame?.robots[index];
          return (
            <button key={index} type="button" aria-pressed={index === selected} onClick={() => selectRobot(index)}
                    className="robot-card">
              <span className="flex items-center justify-between gap-1">
                <span className="font-mono text-xs font-semibold">R{tag(index)}</span>
                <Pill tone={commandTone(command)}>{command ?? 'STBY'}</Pill>
              </span>
              <span className="truncate text-[11px] text-muted">
                {robot ? (robot.cargo ? robot.cargo + ' · ' : '') + robot.execution : 'Standby'}
              </span>
            </button>
          );
        })}
      </div>
    </Panel>
  );
}

export function AgentInspector() {
  const view = useStore(state => state.view);
  const index = useStore(state => state.selected);
  const camera = useStore(state => state.camera);
  const frame = isFrame(view) ? view : null;
  const robot = frame?.robots[index];
  const mission = frame?.missions.find(item => item.id === robot?.mission);
  const command = frame?.commands[index];
  const observation = frame?.observations[index];
  const route = frame?.routes[index] ?? [];
  let source = 'Safety gate';
  if (command) {
    source = 'QNX safety supervisor';
    if (frame.status === 'COMMAND LEASE EXPIRED') source = 'Host command lease';
    if (frame.events.some(([name]) => name === 'Independent guard STOP')) source = 'Independent guard';
  }
  const requested = Math.abs(frame?.requestedAngular[index] || frame?.requested[index] || 0);
  const applied = Math.abs(frame?.appliedAngular[index] || frame?.velocities[index] || 0);
  const scale = Math.max(0.001, requested, applied);
  const planningHold = robot && (PLANNING_HOLDS.has(robot.execution) || (mission?.reason && PLANNING_HOLDS.has(mission.reason)));
  let note = 'Select a robot to inspect its observations and applied command.';
  if (frame && command === 'OK') note = frame.held ? 'Operator pause holds motion while the safety loop remains active.' : 'QNX permitted the host route request.';
  else if (frame && command) note = source + ' applied ' + command + ' (' + frame.status + ').';
  if (planningHold) note += ' Host planning hold: ' + (mission?.reason ?? robot!.execution) + ' — not a QNX intervention.';
  const rows: [string, string][] = [
    ['Mission', mission ? mission.id + ' · ' + mission.state : '—'],
    ['Cargo', robot ? robot.cargo ?? 'Empty' : '—'],
    ['Pickup', mission ? locationText(mission.pickup) : '—'],
    ['Delivery', mission ? locationText(mission.delivery) + ' · ' + (mission.storage_slot ?? mission.storage_bay) : '—'],
    ['Position (x, y)', view?.positions[index] ? locationText(view.positions[index]) : '—'],
    ['Heading', headingText(frame?.headings[index])],
    ['Next waypoint', route[0] ? locationText(route[0]) : '—'],
    ['Route', route.length ? route.length + ' waypoints to ' + locationText(route.at(-1)!) : '—'],
    ['Nearest robot', observation ? 'R' + tag(observation[1]) + ' · ' + observation[0].toFixed(2) + ' m' : '—'],
    ['Battery observation', frame ? frame.batteries[index] + '%' : '—'],
    ['Deliveries', frame ? String(frame.trips[index]) : '—'],
  ];
  return (
    <Panel title="Agent inspector" aside={<>
      <Pill tone="info">R{tag(index)}</Pill>
      <button type="button" className="tool" aria-pressed={camera === 'follow'} onClick={() => setCamera(camera === 'follow' ? 'perspective' : 'follow')}>Follow</button>
    </>}>
      <p className="mb-2 text-[11px] text-muted">Deterministic host route planner · QNX safety override · no learned policy</p>
      <ol className="pipeline">
        <li><span>1. Observation</span><b>{observation ? 'R' + tag(observation[1]) + ' · ' + observation[0].toFixed(2) + ' m' : '—'}</b></li>
        <li><span>2. Host route request</span><b>{velocityText(frame?.requested[index], frame?.requestedAngular[index])}</b></li>
        <li className={commandTone(command)}><span>3. {source}</span><b>{command ?? '—'}</b></li>
        <li><span>4. Applied command</span><b>{velocityText(frame?.velocities[index], frame?.appliedAngular[index])}</b></li>
        <li><span>5. Execution</span><b>{robot?.execution ?? '—'}</b></li>
      </ol>
      <div className="my-2 grid grid-cols-[4.5rem_1fr] items-center gap-x-2 gap-y-1 text-[11px] text-muted">
        <span>Requested</span><meter min={0} max={scale} value={requested} />
        <span>Applied</span><meter min={0} max={scale} value={applied} />
      </div>
      <dl className="grid grid-cols-[7.5rem_1fr] gap-x-2 gap-y-1 text-xs">
        {rows.map(([label, value]) => <div key={label} className="contents"><dt className="text-muted">{label}</dt><dd className="truncate text-right font-mono">{value}</dd></div>)}
      </dl>
      <p className="mt-2 rounded bg-white/5 px-2 py-1.5 text-[11px] text-[#b9c7cc]">{note}</p>
    </Panel>
  );
}

export function FleetIntelligence() {
  const view = useStore(state => state.view);
  const frames = useStore(state => state.frames);
  const cursor = useStore(state => state.cursor);
  const frame = isFrame(view) ? view : null;
  const count = view?.positions.length ?? 0;
  const activity = useMemo(() => robotActivity(frames.slice(0, cursor + 1), count), [frames, cursor, count]);
  return (
    <Panel title="Fleet intelligence" aside={<span className="text-xs text-muted">Counted from recorded frames</span>}>
      <div className="overflow-auto">
        <table className="data">
          <thead><tr><th>Robot</th><th>QNX</th><th>Execution</th><th>Mission</th><th>Cargo</th><th>Deliveries</th><th>Moving</th><th>Traffic wait</th><th>Non-OK</th></tr></thead>
          <tbody>
            {Array.from({ length: count }, (_, index) => {
              const row = activity[index];
              const share = (value: number) => (row?.samples ? Math.round((100 * value) / row.samples) + '%' : '—');
              return (
                <tr key={index} className="cursor-pointer" onClick={() => selectRobot(index)}>
                  <td className="font-mono">R{tag(index)}</td>
                  <td><Pill tone={commandTone(frame?.commands[index])}>{frame?.commands[index] ?? 'STBY'}</Pill></td>
                  <td>{frame?.robots[index].execution ?? '—'}</td>
                  <td className="font-mono">{frame?.robots[index].mission ?? '—'}</td>
                  <td className="font-mono">{frame?.robots[index].cargo ?? '—'}</td>
                  <td className="font-mono">{frame?.trips[index] ?? '—'}</td>
                  <td className="font-mono">{share(row?.moving ?? 0)}</td>
                  <td className="font-mono">{row?.samples ? (row.trafficWait * 0.05).toFixed(1) + ' s' : '—'}</td>
                  <td className="font-mono">{share(row?.safetyHold ?? 0)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-muted">
        Moving: share of 50 ms simulation frames with non-zero applied velocity. Traffic wait: host corridor reservation holds.
        Non-OK: frames where QNX commanded SLOW or STOP. Navigation is deterministic A* over a waypoint graph; no reinforcement learning.
      </p>
    </Panel>
  );
}
