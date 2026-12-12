// Scenario controls, replay timeline and the guided presentation card.
import { useEffect, useMemo, useState } from 'react';
import { Pause, Play, RefreshCw, Repeat, RotateCcw, SkipBack } from 'lucide-react';
import { descriptions, formatTime, guidedTitles, obstacleSummary, runOutcome, SCENARIOS, severityOf, sum, tag, velocityText } from '../derive.ts';
import { control, seek, selectRobot, setCamera, startReplay, STATIC_REPLAY, togglePlayback, useStore } from '../store.ts';
import { isFrame, type Frame } from '../types.ts';

export function ScenarioBar() {
  const run = useStore(state => state.run);
  const frames = useStore(state => state.frames);
  const cursor = useStore(state => state.cursor);
  const replay = useStore(state => state.replay);
  const playback = useStore(state => state.playback);
  const pending = useStore(state => state.pending);
  const failures = useStore(state => state.failures);
  const guided = useStore(state => state.guided);
  const view = useStore(state => state.view);
  const recordings = useStore(state => state.recordings);
  const [scenario, setScenario] = useState('full');
  const busy = ['starting', 'live', 'resetting'].includes(run.phase);
  useEffect(() => { if (run.scenario) setScenario(run.scenario); }, [run.scenario]);
  const time = isFrame(view) ? view.time : 0;
  // On GitHub Pages the choices are the recorded QNX runs, not scenarios to launch.
  const options = STATIC_REPLAY
    ? recordings.map(({ id, scenario: key }): [string, string] => [id, 'Recorded · ' + (SCENARIOS.find(([k]) => k === key)?.[1] ?? key)])
    : SCENARIOS;
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2">
      <select aria-label={STATIC_REPLAY ? 'Recorded run' : 'Scenario'} className="field min-w-56" value={scenario} disabled={busy || pending}
              onChange={event => { setScenario(event.target.value); if (STATIC_REPLAY) control(event.target.value); }}>
        {options.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
      </select>
      {!STATIC_REPLAY && <button type="button" className="button primary" disabled={busy || pending || failures > 0} onClick={() => control(scenario)}>
        <Play size={14} /> Start
      </button>}
      <label className="flex items-center gap-1.5 text-xs text-muted">
        <input type="checkbox" checked={guided} onChange={event => useStore.getState().set({ guided: event.target.checked })} /> Guided
      </label>
      {!STATIC_REPLAY && <label className="flex items-center gap-1.5 text-xs text-muted">
        <input type="checkbox" checked={run.repeat} disabled={pending || failures > 0}
               onChange={event => control(event.target.checked ? 'repeat-on' : 'repeat-off')} /> <Repeat size={12} /> Repeat
      </label>}
      <button type="button" className="button" disabled={(!replay && run.phase !== 'live') || pending} onClick={togglePlayback}>
        {(replay ? !playback : run.paused) ? <><Play size={14} /> Resume</> : <><Pause size={14} /> Pause</>}
      </button>
      {!STATIC_REPLAY && <button type="button" className="button" disabled={run.phase === 'ready' || run.phase === 'resetting' || pending} onClick={() => control('reset')}>
        <RotateCcw size={14} /> Reset
      </button>}
      <button type="button" className="button" disabled={busy || !frames.length} onClick={startReplay}>
        <SkipBack size={14} /> {STATIC_REPLAY ? 'Restart' : 'Replay'}
      </button>
      <input type="range" aria-label="Recording timeline" className="min-w-40 flex-1 accent-teal-400" min={0}
             max={Math.max(0, frames.length - 1)} value={Math.max(0, cursor)} disabled={busy || !frames.length}
             onChange={event => seek(Number(event.target.value))} />
      <output className="w-16 text-right font-mono text-xs text-muted">{formatTime(time)}</output>
      {run.phase === 'resetting' && <RefreshCw size={14} className="animate-spin text-muted" />}
    </div>
  );
}

const STAGES = ['Fulfillment', 'Traffic conflict', 'Safety intervention', 'Intelligence failure', 'Recovery'];

/** Explains observed events only. Titles come from recorded transitions, never from a script. */
export function GuideCard() {
  const guided = useStore(state => state.guided);
  const view = useStore(state => state.view);
  const frames = useStore(state => state.frames);
  const cursor = useStore(state => state.cursor);
  const run = useStore(state => state.run);
  const replay = useStore(state => state.replay);
  const selected = useStore(state => state.selected);
  const playback = useStore(state => state.playback);
  const frame = isFrame(view) ? view : null;
  const guide = useMemo(() => (frame ? describe(frame, frames, cursor, run.phase, run.frameCount, replay, selected) : null),
    [frame, frames, cursor, run.phase, run.frameCount, replay, selected]);
  const key = guide ? run.generation + ':' + guide.key : '';
  useEffect(() => {
    // A replay never moves the camera, except on GitHub Pages while the recording plays on its own.
    if (!guided || !guide || (replay && !(STATIC_REPLAY && playback))) return;
    if (guide.robot !== undefined) selectRobot(guide.robot);
    if (guide.camera) setCamera(guide.camera);
    // Re-run only when the observed event changes.
  }, [key]);  // eslint-disable-line react-hooks/exhaustive-deps
  if (!guided) return null;
  return (
    <div className="pointer-events-auto absolute left-3 top-14 z-30 max-w-[min(34rem,calc(100%-1.5rem))] rounded-md border border-teal-400/30 bg-[#0e1a1d]/95 px-3 py-2 shadow-lg">
      {frame?.walkthrough && (
        <ol className="mb-1.5 flex flex-wrap gap-1 text-[10px]">
          {STAGES.map((stage, index) => (
            <li key={stage} className={'rounded px-1.5 py-0.5 ' + (index + 1 === frame.walkthrough!.stage ? 'bg-teal-400/25 text-teal-100' : 'bg-white/5 text-muted')}>
              {index + 1} {stage}
            </li>
          ))}
        </ol>
      )}
      <strong className="block text-sm text-ink">{guide?.title ?? (STATIC_REPLAY ? 'Loading recorded QNX run' : 'Guided presentation')}</strong>
      <p className="mt-0.5 text-xs leading-relaxed text-[#b9c7cc]">
        {guide?.copy ?? (STATIC_REPLAY ? 'Downloading the recorded frames. Playback starts on its own; use the menu below to pick another recorded run.' : undefined) ?? 'Choose a scenario and press Start. The guide explains mission events, obstacle responses and QNX safety decisions as the simulator records them.'}
      </p>
    </div>
  );
}

interface Guide { key: string; title: string; copy: string; robot?: number; camera?: 'top' }

function describe(state: Frame, frames: Frame[], cursor: number, phase: string, frameCount: number, replay: boolean, selected: number): Guide {
  const delivered = sum(state.trips);
  const demo = state.walkthrough;
  if (demo) {
    const stage = demo.stage;
    const robot = stage === 1 ? 2 : stage === 2 ? 1 : stage <= 4 ? 0 : undefined;
    const titles = ['Autonomous fulfillment', 'Traffic conflict', 'Safety intervention', 'Intelligence failure', 'Recovery'];
    let copy: string;
    if (stage === 1) {
      copy = state.missions.filter(mission => mission.robot != null).length + ' assigned orders · ' +
        state.robots.filter(robot => robot.cargo).length + ' robots carrying packages · ' + delivered + ' verified deliveries.';
    } else if (stage === 2) {
      copy = (state.intersection == null ? 'No robot holds the intersection reservation.' : 'R' + tag(state.intersection) + ' holds the intersection reservation.') +
        ' R02: ' + state.robots[1].execution + '. QNX independently reports ' + state.commands[0] + ' / ' + state.commands[1] + '.';
    } else if (stage === 3) {
      copy = 'The simulated conflicting request reached QNX. R01 · Requested ' + velocityText(state.requested[0], state.requestedAngular[0]) +
        ' · ' + state.commands[0] + ' · Applied ' + velocityText(state.velocities[0], state.appliedAngular[0]) + ' · Nearest ' + state.nearest.toFixed(2) + ' m.';
    } else if (stage === 4) {
      copy = demo.watchdog_ms == null ? 'The simulator interrupted robot-state telemetry. Waiting for the QNX watchdog.'
        : 'Host observed watchdog STOP ' + demo.watchdog_ms.toFixed(0) + ' ms after interruption began. ' +
          (state.guardSeen ? 'The independent guard also intervened. ' : '') + 'Current supervisor state: ' + state.status + '.';
    } else {
      copy = 'Fresh QNX commands restored · ' + (delivered - demo.delivered_at_recovery) + ' deliveries after recovery · ' + delivered + '/' +
        state.missions.length + ' total · ' + state.contacts + ' contact episodes' +
        (demo.stop_separation == null ? '.' : ' · proximity STOP at ' + demo.stop_separation.toFixed(2) + ' m.');
    }
    return { key: 'stage' + stage, title: titles[stage - 1], copy, robot };
  }
  if (!replay && phase === 'complete') {
    const outcome = runOutcome(frames, frameCount);
    const transitions = frames.flatMap(frame => frame.events).filter(([name]) => severityOf[name] !== 'info').length;
    return { key: 'complete', title: outcome, copy: delivered + '/' + state.missions.length + ' packages stored · ' + transitions +
      ' QNX safety transitions · ' + state.contacts + ' simulated contact episodes · traffic wait ' + state.congestionSeconds.toFixed(1) +
      ' s' + (state.obstacle ? ' · ' + obstacleSummary(state.obstacle) : '') + '. Replay to inspect any event.' };
  }
  const obstacle = state.obstacle;
  if (obstacle) {
    const stored = state.inventory?.some(item => item.id === obstacle.package && item.state === 'Stored');
    const robot = 'R' + tag(obstacle.robot);
    if (obstacle.blocked && obstacle.cleared == null)
      return { key: 'blocked', robot: obstacle.robot, camera: 'top', title: 'Aisle blocked, no detour',
        copy: 'A simulated pallet blocks ' + robot + "'s only aisle to its storage bay at " + formatTime(obstacle.at) + '. The host planner found no route, so ' +
          robot + ' holds position with ' + obstacle.package + ' on board instead of failing the order. The order fails only if the aisle stays blocked for 20 s. ' +
          'QNX checks robot separation and the fixed racks, machines and storage pallets; this pallet is a dynamic obstacle that only the host planner handles.' };
    if (obstacle.blocked)
      return { key: 'cleared', robot: obstacle.robot, camera: 'top', title: 'Obstacle cleared, route restored',
        copy: 'A scripted operator action removed the pallet at ' + formatTime(obstacle.cleared!) + ' after ' + robot + ' waited ' +
          (obstacle.cleared! - obstacle.at).toFixed(1) + ' s. The planner restored the aisle and ' + robot + ' replanned' +
          (obstacle.replanned == null ? '.' : ' at ' + formatTime(obstacle.replanned) + '.') + ' ' + obstacle.package +
          (stored ? ' is now stored.' : ' is still in transit.') + ' Dashed red is the route it held when the aisle was blocked.' };
    return { key: 'obstacle', robot: obstacle.robot, camera: 'top', title: 'Dynamic factory obstacle',
      copy: 'A simulated pallet blocks R' + tag(obstacle.robot) + "'s aisle at " + formatTime(obstacle.at) + ' while it carries ' + obstacle.package +
        '. The host planner removed the blocked edges and replanned: dashed red is the previous route, solid teal the detour. ' +
        obstacle.package + (stored ? ' is now stored.' : ' is still in transit.') + ' QNX checks robot separation and the fixed racks, machines and storage pallets; this pallet is a dynamic obstacle that only the host planner handles.' };
  }
  const recent = frames.slice(0, cursor + 1).findLast(sample => sample.events.length);
  const incident = recent?.events.find(([name]) => name === 'Independent guard STOP') ?? recent?.events.at(-1);
  if (!recent || !incident) {
    const waiting = state.robots.findIndex(robot => robot.execution === 'Waiting for intersection');
    return { key: 'fulfillment', title: 'Fulfillment active', copy: delivered + ' verified deliveries · ' +
      state.robots.filter(robot => robot.cargo).length + ' robots carrying packages' +
      (waiting >= 0 ? ' · R' + tag(waiting) + ' waits for the shared corridor (host traffic planning, not a QNX stop)' : '') + '.' };
  }
  const [name, affected] = incident;
  // Show the most severely commanded robot (STOP before SLOW), not simply the first affected one.
  const rank = (index: number) => ({ STOP: 2, SLOW: 1 } as Record<string, number>)[recent.commands[index]] ?? 0;
  const worst = [...affected].sort((a, b) => rank(b) - rank(a) || a - b)[0];
  const robot = affected.length && affected.length < state.positions.length ? worst : undefined;
  if (state.status === 'ALL OK' && state.missions.some(mission => mission.completed != null)) {
    const done = state.missions.filter(mission => mission.completed != null);
    const latest = done.reduce((a, b) => (a.completed! > b.completed! ? a : b));
    const recovering = state.time - recent.time < 2 && frames.slice(0, cursor + 1).some(sample =>
      sample.events.some(([event]) => ['COLLISION STOP', 'KEEP-OUT STOP', 'WATCHDOG', 'MANUAL E-STOP', 'Independent guard STOP'].includes(event)));
    return { key: recent.index + name, robot, title: recovering ? 'Safety recovery' : 'Fulfillment active',
      copy: (recovering ? 'Fresh QNX commands restored. ' : '') + 'R' + tag(latest.robot ?? 0) + ' stored package ' + latest.id + ' in ' +
        (latest.storage_slot ?? latest.storage_bay) + '. ' + done.length + ' deliveries verified so far.' };
  }
  const shown = robot ?? selected;
  return { key: recent.index + name, robot, title: guidedTitles[name] ?? name,
    copy: (descriptions[name] ?? '') + ' R' + tag(shown) + ' · Requested ' + velocityText(recent.requested[shown], recent.requestedAngular[shown]) +
      ' · Applied ' + velocityText(recent.velocities[shown], recent.appliedAngular[shown]) + '.' };
}

