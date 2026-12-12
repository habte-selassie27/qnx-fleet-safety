// Performance analytics over recorded frames. Host route timing, UDP turnaround and QNX benchmark
// timing are reported separately; QEMU numbers are VM observations.
import { useMemo, useState } from 'react';
import { deliveryDurations, formatTime, inWindow, percentile, obstacleSummary, robotActivity, scenarioTitle, severityOf, sum, tag, TIME_WINDOWS } from '../derive.ts';
import { useStore } from '../store.ts';
import { isFrame, type Frame } from '../types.ts';
import { Panel, Pill } from './ui.tsx';

const MODES = {
  separation: ['Closest separation', 'm'], throughput: ['Fulfillment throughput', 'deliveries/min'], trips: ['Completed deliveries', 'deliveries'],
  velocity: ['Selected robot speed: applied (solid) vs requested (dashed)', 'm/s'], events: ['QNX safety transitions', 'transitions'],
  policy: ['Host route computation time', 'µs'], turnaround: ['UDP command turnaround (includes VM transport)', 'ms'],
} as const;
type Mode = keyof typeof MODES;

function series(frames: Frame[], mode: Mode, selected: number) {
  let transitions = 0;
  return frames.map(frame => {
    transitions += frame.events.filter(([name]) => severityOf[name] !== 'info').length;
    const trips = sum(frame.trips);
    const value = mode === 'throughput' ? (frame.elapsed > 0 ? (trips * 60) / frame.elapsed : 0) : mode === 'trips' ? trips
      : mode === 'velocity' ? Math.abs(frame.velocities[selected]) : mode === 'events' ? transitions : frame.nearest;
    return { x: frame.time, y: value, request: mode === 'velocity' ? Math.abs(frame.requested[selected]) : undefined };
  });
}

function Chart({ frames, mode, selected, safety }: { frames: Frame[]; mode: Mode; selected: number; safety: Record<string, number> }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 640, height = 190, left = 40, bottom = 22, top = 10, right = 12;
  const histogram = mode === 'policy' || mode === 'turnaround';
  const live = frames.filter(frame => !frame.held);
  const data = useMemo(() => {
    if (!histogram) return series(frames, mode, selected);
    const values = live.map(frame => (mode === 'policy' ? frame.policyUs : frame.rttMs)).filter((value): value is number => value != null);
    const highest = Math.max(0, ...values);
    const step = highest / 12;
    const bins = Array.from({ length: 12 }, (_, index) => ({ x: index * step, y: 0, range: (index * step).toFixed(1) + '–' + ((index + 1) * step).toFixed(1) }));
    if (step) for (const value of values) bins[Math.min(11, Math.floor(value / step))].y++;
    return step ? bins : [];
  }, [frames, mode, selected, histogram]);
  if (!data.length) return <div className="grid h-[190px] place-items-center text-xs text-muted">Start or replay a scenario to plot recorded measurements.</div>;
  const start = histogram ? 0 : data[0].x, end = histogram ? 12 : Math.max(start + 1, data.at(-1)!.x);
  const highest = Math.max(mode === 'separation' ? 2.5 : 1, ...data.map(point => Math.max(point.y, ('request' in point && point.request) || 0)));
  const sx = (value: number) => left + ((width - left - right) * (value - start)) / (end - start);
  const sy = (value: number) => height - bottom - ((height - bottom - top) * value) / highest;
  const path = (field: 'y' | 'request') => data.map((point, index) =>
    (index ? 'L' : 'M') + sx(point.x).toFixed(1) + ' ' + sy((point as Record<string, number>)[field] ?? 0).toFixed(1)).join(' ');
  const marks: [number, string][] = mode === 'separation' ? [[safety.FLEET_STOP_M, '#ff5a6e'], [safety.FLEET_SLOW_M, '#ffb547']] : [];
  const point = hover == null ? null : data[hover];
  return (
    <figure>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-[190px] w-full" role="img" aria-label={MODES[mode][0]}
           onPointerLeave={() => setHover(null)}
           onPointerMove={event => {
             const box = event.currentTarget.getBoundingClientRect();
             const fraction = Math.max(0, Math.min(1, ((event.clientX - box.left) / box.width * width - left) / (width - left - right)));
             if (histogram) setHover(Math.min(11, Math.floor(fraction * 12)));
             else {
               const target = start + fraction * (end - start);
               setHover(data.reduce((best, item, index) => (Math.abs(item.x - target) < Math.abs(data[best].x - target) ? index : best), 0));
             }
           }}>
        <line x1={left} x2={width - right} y1={sy(0)} y2={sy(0)} stroke="#3a4a55" />
        <text x={4} y={sy(highest) + 4} className="axis">{highest.toFixed(1)}</text>
        <text x={4} y={sy(0) + 4} className="axis">0</text>
        {marks.map(([value, color]) => value != null && (
          <g key={color}><line x1={left} x2={width - right} y1={sy(value)} y2={sy(value)} stroke={color} strokeDasharray="4 4" opacity={0.7} />
            <text x={4} y={sy(value) + 4} className="axis" fill={color}>{value.toFixed(2)}</text></g>
        ))}
        {histogram ? data.map((bin, index) => (
          <rect key={index} x={left + index * (width - left - right) / 12 + 1} width={(width - left - right) / 12 - 2}
                y={sy(bin.y)} height={sy(0) - sy(bin.y)} fill={hover === index ? '#8ff5dc' : '#3fbfa5'} rx={2} />
        )) : <>
          {mode === 'velocity' && <path d={path('request')} fill="none" stroke="#aebdd2" strokeWidth={1.5} strokeDasharray="4 4" />}
          <path d={path('y')} fill="none" stroke="#3ddc97" strokeWidth={2} />
          <text x={left} y={height - 6} className="axis">{start.toFixed(1)} s</text>
          <text x={width - right - 36} y={height - 6} className="axis">{end.toFixed(1)} s</text>
        </>}
        {point && !histogram && <circle cx={sx(point.x)} cy={sy(point.y)} r={3.5} fill="#fff3d6" />}
      </svg>
      <figcaption className="text-[11px] text-muted">
        {MODES[mode][0]} · {point ? ('range' in point ? point.range + ' ' + MODES[mode][1] + ' · ' + point.y + ' samples'
          : formatTime(point.x) + ' · ' + point.y.toFixed(2) + ' ' + MODES[mode][1]) : 'hover for values'}
      </figcaption>
    </figure>
  );
}

export function PerformancePanel() {
  const frames = useStore(state => state.frames);
  const cursor = useStore(state => state.cursor);
  const view = useStore(state => state.view);
  const selected = useStore(state => state.selected);
  const safety = useStore(state => state.safety);
  const timing = useStore(state => state.timing);
  const comparisons = useStore(state => state.comparisons);
  const fps = useStore(state => state.fps);
  const [mode, setMode] = useState<Mode>('separation');
  const [windowIndex, setWindowIndex] = useState(0);
  const frame = isFrame(view) ? view : null;
  const history = useMemo(() => frames.slice(0, cursor + 1), [frames, cursor]);
  const span = TIME_WINDOWS[windowIndex][1];
  const charted = useMemo(() => {
    const now = history.at(-1)?.time ?? 0;
    return span == null ? history : history.filter(item => inWindow(item.time, now, span));
  }, [history, span]);
  const live = history.filter(item => !item.held);
  const routeP95 = percentile(live.map(item => item.policyUs), 0.95);
  const rttP95 = percentile(live.map(item => item.rttMs).filter((value): value is number => value != null), 0.95);
  const durations = frame ? deliveryDurations(frame.missions) : [];
  const meanDuration = durations.length ? durations.reduce((total, item) => total + item.total, 0) / durations.length : null;
  const activity = useMemo(() => robotActivity(history, view?.positions.length ?? 0), [history, view]);
  const transitions = history.reduce((total, item) => total + item.events.filter(([name]) => severityOf[name] !== 'info').length, 0);
  const delivered = sum(frame?.trips);
  const obstacle = frame?.obstacle;
  const stats: [string, string][] = [
    ['Completed deliveries', frame ? String(delivered) : '—'],
    ['Mission completion', frame ? Math.round((100 * delivered) / frame.missions.length) + '% · ' + delivered + '/' + frame.missions.length : '—'],
    ['Throughput', frame && frame.elapsed > 0 ? ((delivered * 60) / frame.elapsed).toFixed(1) + ' / sim min' : '—'],
    ['Mean delivery duration', meanDuration == null ? '—' : meanDuration.toFixed(1) + ' s'],
    ['Fleet utilization', frame && frame.elapsed > 0 ? Math.min(100, (100 * frame.movingSeconds) / (frame.elapsed * frame.positions.length)).toFixed(0) + '%' : '—'],
    ['Traffic waiting', frame ? frame.congestionSeconds.toFixed(1) + ' s' : '—'],
    ['Obstacle response', frame ? (obstacle ? obstacleSummary(obstacle) : 'none') : '—'],
    ['QNX safety transitions', frame ? String(transitions) : '—'],
    ['Contact episodes', frame ? frame.contacts + ' (< ' + (safety.UPSTREAM_CONTACT_M ?? 0.5).toFixed(2) + ' m)' : '—'],
    ['Host route p95', routeP95 == null ? '—' : routeP95.toFixed(1) + ' µs'],
    ['UDP turnaround p95', rttP95 == null ? '—' : rttP95.toFixed(1) + ' ms'],
    ['Renderer', fps == null ? '—' : fps + ' FPS measured'],
  ];
  return (
    <div className="space-y-3">
      <Panel title="Performance analytics" aside={<>
        <select className="field" aria-label="Metric" value={mode} onChange={event => setMode(event.target.value as Mode)}>
          {(Object.keys(MODES) as Mode[]).map(key => <option key={key} value={key}>{MODES[key][0]}</option>)}
        </select>
        <select className="field" aria-label="Chart window" value={windowIndex} onChange={event => setWindowIndex(Number(event.target.value))}>
          {TIME_WINDOWS.map(([label], index) => <option key={label} value={index}>{label}</option>)}
        </select>
      </>}>
        <div className="mb-3 grid grid-cols-3 gap-x-3 gap-y-2">
          {stats.map(([label, value]) => <div key={label}><div className="text-[10px] uppercase tracking-wider text-muted">{label}</div><div className="font-mono text-sm">{value}</div></div>)}
        </div>
        <Chart frames={charted} mode={mode} selected={selected} safety={safety} />
      </Panel>
      <Panel title="Robot utilization" aside={<span className="text-xs text-muted">Share of simulation frames</span>}>
        <div className="space-y-1">
          {activity.map((row, index) => {
            const share = (value: number) => (row.samples ? (100 * value) / row.samples : 0);
            return (
              <div key={index} className="grid grid-cols-[2.5rem_1fr_6rem] items-center gap-2 text-[11px]">
                <span className="font-mono">R{tag(index)}</span>
                <div className="flex h-2.5 overflow-hidden rounded bg-white/5">
                  <span className="bg-teal-400" style={{ width: share(row.moving) + '%' }} title="Moving" />
                  <span className="bg-amber-400/80" style={{ width: share(row.trafficWait) + '%' }} title="Traffic wait" />
                  <span className="bg-rose-500/80" style={{ width: share(row.safetyHold) + '%' }} title="QNX SLOW/STOP" />
                </div>
                <span className="text-right font-mono text-muted">{share(row.moving).toFixed(0)}% moving</span>
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-[11px] text-muted"><span className="text-teal-300">■</span> moving · <span className="text-amber-300">■</span> host traffic wait · <span className="text-rose-400">■</span> QNX SLOW/STOP</p>
      </Panel>
      <Panel title="Recorded QNX timing benchmark" aside={<Pill>QEMU · VM observation</Pill>}>
        <ul className="space-y-1 text-xs">
          {!timing.length && <li className="text-muted">No recorded QNX benchmark found in bench/results.</li>}
          {timing.map(item => (
            <li key={item.run} className="font-mono text-[11px]">
              {item.workers ? item.workers + ' CPU workers' : 'Idle'} · {item.samples} samples · period {(item.periodNs / 1e6).toFixed(0)} ms ·
              decision p99 {(item.decisionP99Ns / 1e3).toFixed(1)} µs · jitter p99 {(item.jitterP99Ns / 1e3).toFixed(1)} µs · {item.misses} late by a full period
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Completed runs in this tab">
        <table className="data">
          <thead><tr><th>Scenario</th><th>Outcome</th><th>Deliveries</th><th>Contacts</th><th>QNX transitions</th></tr></thead>
          <tbody>
            {!comparisons.length && <tr><td colSpan={5} className="text-muted">Completed runs appear here.</td></tr>}
            {comparisons.map((row, index) => (
              <tr key={index}><td>{scenarioTitle(row.scenario)}</td><td>{row.outcome}</td><td className="font-mono">{row.deliveries}</td>
                <td className="font-mono">{row.contacts}</td><td className="font-mono">{row.transitions}</td></tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </div>
  );
}
