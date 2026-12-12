import { useEffect, useState } from 'react';
import { Activity, Boxes, Gauge, LayoutDashboard, ListChecks, ShieldCheck, TriangleAlert } from 'lucide-react';
import { formatTime, runOutcome, scenarioTitle, sum } from './derive.ts';
import { STATIC_REPLAY, useStore, type Tab } from './store.ts';
import { isFrame } from './types.ts';
import { FactoryScene } from './scene/FactoryScene.tsx';
import { GuideCard, ScenarioBar } from './panels/Scenario.tsx';
import { AgentInspector, FleetGrid, FleetIntelligence } from './panels/Fleet.tsx';
import { InventoryPanel, MissionsPanel } from './panels/Missions.tsx';
import { SafetyCenter } from './panels/Safety.tsx';
import { PerformancePanel } from './panels/Performance.tsx';
import { Pill, Stat } from './panels/ui.tsx';

const TABS: [Tab, string, typeof Activity][] = [
  ['mission', 'Mission control', LayoutDashboard], ['missions', 'Warehouse missions', ListChecks], ['inventory', 'Inventory', Boxes],
  ['fleet', 'Fleet intelligence', Activity], ['safety', 'Safety center', ShieldCheck], ['performance', 'Performance', Gauge],
];

function useNow(interval: number) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), interval);
    return () => clearInterval(timer);
  }, [interval]);
  return now;
}

function RunStatus() {
  const run = useStore(state => state.run);
  const failures = useStore(state => state.failures);
  const frames = useStore(state => state.frames);
  const replay = useStore(state => state.replay);
  const lastFrameAt = useStore(state => state.lastFrameAt);
  const now = useNow(500);
  const stale = run.phase === 'live' && !run.paused && now - lastFrameAt > 1800;
  const loading = useStore(state => STATIC_REPLAY && state.pending);
  const text = failures ? (STATIC_REPLAY ? 'Recording unavailable' : 'Disconnected') : loading ? 'Loading recording' : stale ? 'Feed stale' : {
    ready: run.lastOutcome ?? 'Ready', starting: 'Starting QNX', live: run.paused ? 'Motion paused' : 'QNX live',
    complete: run.nextRunSeconds == null ? runOutcome(frames, run.frameCount) : 'Repeats in ' + run.nextRunSeconds + ' s',
    failed: 'Run failed', resetting: 'Resetting',
  }[run.phase];
  const tone = failures || run.phase === 'failed' ? 'stop' : stale || run.lastOutcome ? 'slow'
    : run.phase === 'complete' && text === 'Time limit reached' ? 'slow' : 'ok';
  return (
    <div className="flex items-center gap-1.5">
      <Pill tone="info">{STATIC_REPLAY ? 'RECORDED QNX RUN' : replay ? 'REPLAY · QNX CAPTURE' : 'SIMULATION'}</Pill>
      {run.scenario && <Pill>{scenarioTitle(run.scenario)}</Pill>}
      <Pill tone={tone}>{text}</Pill>
    </div>
  );
}

function Kpis() {
  const view = useStore(state => state.view);
  const run = useStore(state => state.run);
  const replay = useStore(state => state.replay);
  const safety = useStore(state => state.safety);
  const frames = useStore(state => state.frames);
  const frame = isFrame(view) ? view : null;
  const delivered = sum(frame?.trips);
  const moving = frame ? frame.velocities.filter((speed, index) => speed || frame.appliedAngular[index]).length : null;
  const stored = frame?.inventory?.filter(item => item.state === 'Stored').length;
  return (
    <section className="panel grid grid-cols-6 gap-3 px-4 py-2.5" aria-label="Fleet metrics">
      <Stat label="Moving robots" value={frame ? (!replay && run.phase === 'complete' ? 0 : moving) + ' / ' + frame.positions.length : '—'} note="Applied velocity ≠ 0" />
      <Stat label="Packages stored" value={frame ? delivered : '—'} note={stored == null ? 'Verified pickup and unload' : stored + ' visible in storage slots'} />
      <Stat label="Throughput" value={frame && frame.elapsed > 0 ? ((delivered * 60) / frame.elapsed).toFixed(1) : '—'} note="Deliveries per simulation minute" />
      <Stat label="Contact episodes" value={frame ? frame.contacts : '—'} note={'Under ' + (safety.UPSTREAM_CONTACT_M ?? 0.5).toFixed(2) + ' m centre distance'} />
      <Stat label="Closest separation" value={frame ? frame.nearest.toFixed(2) + ' m' : '—'} note={'Slow < ' + (safety.FLEET_SLOW_M ?? 1).toFixed(2) + ' · stop < ' + (safety.FLEET_STOP_M ?? 0.7).toFixed(2) + ' m'} />
      <Stat label="Simulation time" value={frame ? formatTime(frame.elapsed) : '—'}
            note={frame?.telemetryPaused ? 'Telemetry interrupted' : frame?.held ? 'Motion held · safety live' : replay ? 'Recorded telemetry'
              : run.phase === 'live' ? 'Live simulator feed' : run.phase === 'complete' ? runOutcome(frames, run.frameCount)
              : run.phase === 'failed' ? 'Run failed' : run.lastOutcome ?? 'Awaiting scenario'} />
    </section>
  );
}

const REPOSITORY = 'https://github.com/habte-selassie27/qnx-fleet-safety';

/** GitHub Pages only: states plainly that this is a recording, and where it came from. */
function RecordingBanner() {
  const recording = useStore(state => state.recording);
  if (!STATIC_REPLAY) return null;
  if (!recording) return (
    <p className="rounded-md border border-sky-400/30 bg-sky-500/10 px-3 py-1.5 text-[12px] text-sky-100">
      Loading a run recorded from the QNX 8.0 supervisor. This page replays recordings; it is not a live connection.
    </p>
  );
  const captured = new Date(recording.capturedUtc).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  return (
    <p className="rounded-md border border-sky-400/30 bg-sky-500/10 px-3 py-1.5 text-[12px] text-sky-100">
      Replay of a recorded run, not a live connection. The {recording.guest ?? 'QNX 8.0'} supervisor ran in a QEMU guest
      ({captured}, commit{' '}
      {recording.gitHead ? <a className="underline" href={REPOSITORY + '/tree/' + recording.gitHead}>{recording.gitHead.slice(0, 7)}</a> : '—'}
      ; scenario checks {recording.checksPassed ? 'passed' : 'not passed'}). Raw capture:{' '}
      <a className="underline" href={REPOSITORY + '/tree/main/' + recording.source}>{recording.source}</a>.
      To run it live, see the <a className="underline" href={REPOSITORY + '#readme'}>build instructions</a>.
    </p>
  );
}

function SidePanel({ tab }: { tab: Tab }) {
  if (tab === 'missions') return <MissionsPanel />;
  if (tab === 'inventory') return <InventoryPanel />;
  if (tab === 'fleet') return <div className="space-y-3"><FleetIntelligence /><AgentInspector /></div>;
  if (tab === 'safety') return <SafetyCenter />;
  if (tab === 'performance') return <PerformancePanel />;
  return <div className="space-y-3"><FleetGrid /><AgentInspector /><SafetyCenter compact /></div>;
}

export function App() {
  const tab = useStore(state => state.tab);
  const message = useStore(state => state.run.message);
  const wide = tab !== 'mission';
  return (
    <div className="flex h-screen min-h-[680px] flex-col gap-2.5 p-2.5">
      <header className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-md border border-teal-400/40 bg-teal-400/10 font-mono text-xs font-bold text-teal-200">AFI</span>
          <div>
            <h1 className="text-[15px] font-semibold leading-tight">Autonomous Fleet Intelligence</h1>
            <p className="text-[11px] text-muted">Smart-factory digital twin · QNX 8.0 safety supervision</p>
          </div>
        </div>
        <nav className="flex flex-wrap gap-1" aria-label="Views">
          {TABS.map(([key, label, Icon]) => (
            <button key={key} type="button" className="tab" aria-current={tab === key ? 'page' : undefined}
                    onClick={() => useStore.getState().set({ tab: key })}>
              <Icon size={14} /> {label}
            </button>
          ))}
        </nav>
        <RunStatus />
      </header>
      {message && <p role="alert" className="flex items-center gap-2 rounded-md border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-200"><TriangleAlert size={15} /> {message}</p>}
      <RecordingBanner />
      <Kpis />
      <div className={'grid min-h-0 flex-1 gap-2.5 ' + (wide ? 'grid-cols-[minmax(0,1fr)_minmax(34rem,44%)]' : 'grid-cols-[minmax(0,1fr)_24rem] 2xl:grid-cols-[minmax(0,1fr)_28rem]')}>
        <section className="panel flex min-h-0 flex-col" aria-label="Factory digital twin">
          <div className="min-h-0 flex-1 p-1.5"><FactoryScene overlay={<GuideCard />} /></div>
          <ScenarioBar />
        </section>
        <aside className="min-h-0 overflow-y-auto pr-0.5">
          <SidePanel tab={tab} />
        </aside>
      </div>
    </div>
  );
}
