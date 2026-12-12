// Safety center: QNX supervisor transitions with filters and inspection. Host planning holds are
// listed separately because they are route decisions, not QNX interventions.
import { useMemo, useState } from 'react';
import { descriptions, eventRows, formatTime, inWindow, PLANNING_HOLDS, severityOf, tag, TIME_WINDOWS, velocityText, type EventRow } from '../derive.ts';
import { seek, selectRobot, useStore } from '../store.ts';
import { isFrame } from '../types.ts';
import { Panel, Pill } from './ui.tsx';

const tone = { critical: 'stop', warning: 'slow', info: 'ok' } as const;

export function SafetyStatus() {
  const view = useStore(state => state.view);
  const frame = isFrame(view) ? view : null;
  return (
    <div className="flex flex-wrap gap-1.5">
      <Pill tone={frame ? (frame.status === 'KEEP-OUT SPEED LIMIT' ? 'slow' : tone[severityOf[frame.status] ?? 'info']) : 'muted'}>{frame?.status ?? 'Awaiting scenario'}</Pill>
      <Pill>Command reply {frame?.replyAgeMs == null ? '—' : frame.replyAgeMs.toFixed(0) + ' ms ago'}</Pill>
      <Pill>Lease {frame?.leaseRemainingMs == null ? '—' : frame.leaseRemainingMs.toFixed(0) + ' ms left'}</Pill>
      <Pill tone={frame?.status === 'WATCHDOG' ? 'stop' : 'muted'}>Watchdog {frame?.status === 'WATCHDOG' ? 'active' : 'clear'}</Pill>
      <Pill tone={frame?.status === 'MANUAL E-STOP' ? 'stop' : 'muted'}>E-stop {frame?.status === 'MANUAL E-STOP' ? 'latched' : 'clear'}</Pill>
      <Pill tone={frame?.guardSeen ? 'slow' : 'muted'}>Guard {frame?.guardSeen ? 'fallback STOP recorded' : 'standby'}</Pill>
      {frame?.telemetryPaused && <Pill tone="stop">Telemetry interrupted</Pill>}
    </div>
  );
}

export function SafetyCenter({ compact = false }: { compact?: boolean }) {
  const frames = useStore(state => state.frames);
  const cursor = useStore(state => state.cursor);
  const view = useStore(state => state.view);
  const robotCount = view?.positions.length ?? 0;
  const [severity, setSeverity] = useState('all');
  const [type, setType] = useState('all');
  const [robot, setRobot] = useState('all');
  const [windowIndex, setWindowIndex] = useState(0);
  const [inspected, setInspected] = useState<EventRow | null>(null);
  const events = useMemo(() => eventRows(frames, cursor), [frames, cursor]);
  const now = frames[cursor]?.time ?? 0;
  const matches = events.filter(event => {
    if (!inWindow(event.frame.time, now, TIME_WINDOWS[windowIndex][1])) return false;
    const fleet = event.affected.length === 0 || event.affected.length === robotCount;
    if (type !== 'all' && type !== event.name) return false;
    if (severity !== 'all' && severity !== severityOf[event.name]) return false;
    if (robot === 'all') return true;
    if (robot === 'fleet') return fleet;
    return fleet || event.affected.includes(Number(robot));
  }).reverse().slice(0, compact ? 6 : 120);
  const holds = useMemo(() => {
    const rows: { robot: number; reason: string; from: number; to: number }[] = [];
    const open = new Map<number, (typeof rows)[number]>();
    for (const frame of frames.slice(0, cursor + 1)) {
      frame.robots.forEach((state, index) => {
        const reason = PLANNING_HOLDS.has(state.execution) ? state.execution : null;
        const current = open.get(index);
        if (reason && current?.reason === reason) current.to = frame.time;
        else {
          if (current) open.delete(index);
          if (reason) {
            const row = { robot: index, reason, from: frame.time, to: frame.time };
            rows.push(row);
            open.set(index, row);
          }
        }
      });
    }
    return rows.reverse();
  }, [frames, cursor]);
  const inspect = (event: EventRow) => {
    const primary = event.affected.length && event.affected.length < robotCount ? event.affected[0] : null;
    if (primary !== null) selectRobot(primary);
    const phase = useStore.getState().run.phase;
    if (phase === 'complete' || phase === 'failed' || useStore.getState().replay) seek(event.frameIndex);
    setInspected(event);
  };
  const list = (
    <ol className="space-y-1">
      {!matches.length && <li className="text-xs text-muted">No matching QNX safety transitions</li>}
      {matches.map(event => {
        const level = severityOf[event.name] ?? 'info';
        const scoped = event.affected.length && event.affected.length < robotCount;
        return (
          <li key={event.frame.index + event.name} className="grid grid-cols-[3.5rem_4.5rem_1fr] items-start gap-2 rounded bg-white/[0.03] px-2 py-1.5">
            <time className="font-mono text-[11px] text-muted">{formatTime(event.frame.time)}</time>
            <Pill tone={tone[level]}>{level.toUpperCase()}</Pill>
            <div className="min-w-0">
              <button type="button" className="link text-left text-xs font-semibold" onClick={() => inspect(event)}>{event.name}</button>
              <div className="text-[11px] text-muted">{scoped ? event.affected.map(index => 'R' + tag(index)).join(', ') + ' · ' : ''}{descriptions[event.name]}</div>
            </div>
          </li>
        );
      })}
    </ol>
  );
  if (compact) return <Panel title="Safety alerts" aside={<span className="text-xs text-muted">QNX supervisor</span>}>{list}</Panel>;
  const detailRobot = inspected ? (inspected.affected.length && inspected.affected.length < robotCount ? inspected.affected[0] : useStore.getState().selected) : 0;
  return (
    <div className="space-y-3">
      <Panel title="Safety center" aside={<>
        <select className="field" aria-label="Severity" value={severity} onChange={event => setSeverity(event.target.value)}>
          <option value="all">All severities</option><option value="critical">Critical</option><option value="warning">Warning</option><option value="info">Info</option>
        </select>
        <select className="field" aria-label="Event type" value={type} onChange={event => setType(event.target.value)}>
          <option value="all">All event types</option>{Object.keys(severityOf).map(name => <option key={name}>{name}</option>)}
        </select>
        <select className="field" aria-label="Robot" value={robot} onChange={event => setRobot(event.target.value)}>
          <option value="all">All robots</option><option value="fleet">Fleet-wide</option>
          {Array.from({ length: robotCount }, (_, index) => <option key={index} value={index}>Robot {tag(index)}</option>)}
        </select>
        <select className="field" aria-label="Time window" value={windowIndex} onChange={event => setWindowIndex(Number(event.target.value))}>
          {TIME_WINDOWS.map(([label], index) => <option key={label} value={index}>{label}</option>)}
        </select>
      </>}>
        <SafetyStatus />
        {inspected && (
          <p className="mt-2 rounded border border-white/10 bg-white/5 px-2 py-1.5 font-mono text-[11px]">
            {formatTime(inspected.frame.time)} · {inspected.name} · R{tag(detailRobot)} · Requested{' '}
            {velocityText(inspected.frame.requested[detailRobot], inspected.frame.requestedAngular[detailRobot])} · {inspected.frame.commands[detailRobot]} ·
            Applied {velocityText(inspected.frame.velocities[detailRobot], inspected.frame.appliedAngular[detailRobot])} · nearest {inspected.frame.nearest.toFixed(2)} m
          </p>
        )}
        <h3 className="mb-1 mt-3 text-[11px] uppercase tracking-wider text-muted">QNX supervisor transitions</h3>
        <div className="max-h-[calc(50vh-6rem)] overflow-auto">{list}</div>
      </Panel>
      <Panel title="Host planning holds" aside={<span className="text-xs text-muted">Route decisions, not QNX interventions</span>}>
        <ol className="max-h-56 space-y-1 overflow-auto">
          {!holds.length && <li className="text-xs text-muted">No planning holds recorded</li>}
          {holds.slice(0, 60).map(hold => (
            <li key={hold.robot + ':' + hold.from} className="flex justify-between gap-2 rounded bg-white/[0.03] px-2 py-1 text-xs">
              <span><button type="button" className="link font-mono" onClick={() => selectRobot(hold.robot)}>R{tag(hold.robot)}</button> · {hold.reason}</span>
              <span className="font-mono text-muted">{formatTime(hold.from)} · {(hold.to - hold.from).toFixed(1)} s</span>
            </li>
          ))}
        </ol>
      </Panel>
    </div>
  );
}
