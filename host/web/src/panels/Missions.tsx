// Warehouse missions and persistent inventory, both read from the simulator's records.
import { useMemo, useState } from 'react';
import { Crosshair } from 'lucide-react';
import { deliveryDurations, formatTime, inventoryCounts, inventoryViolations, locationText, missionCounts, missionGroup,
  missionStep, MISSION_STEPS, obstacleSummary, tag, type MissionGroup } from '../derive.ts';
import { focusPackage, selectRobot, useStore } from '../store.ts';
import { isFrame, type Mission, type PackageRecord } from '../types.ts';
import { Panel, Pill } from './ui.tsx';

const groupTone: Record<MissionGroup, 'ok' | 'slow' | 'stop' | 'info' | 'muted'> =
  { Pending: 'muted', Active: 'info', Blocked: 'slow', Completed: 'ok', Failed: 'stop' };

// Selectors must return a stable value: a fresh [] on every call makes React re-render forever
// while no frame has arrived yet (for example while a GitHub Pages recording is still loading).
const NO_MISSIONS: Mission[] = [];
const NO_PACKAGES: PackageRecord[] = [];

function useMissions(): Mission[] {
  return useStore(state => (isFrame(state.view) ? state.view.missions : state.view?.inventoryPreview) ?? NO_MISSIONS);
}

function useInventory(): PackageRecord[] {
  return useStore(state => (isFrame(state.view) ? state.view.inventory : state.view?.packagesPreview) ?? NO_PACKAGES);
}

/** Lifecycle steps reached, shown as discrete stages rather than an invented percentage. */
function Lifecycle({ state }: { state: string }) {
  const step = missionStep(state);
  return (
    <span className="flex gap-0.5" title={state} aria-label={'Lifecycle stage ' + state}>
      {MISSION_STEPS.slice(1).map((name, index) => (
        <span key={name} className={'h-1.5 w-2.5 rounded-sm ' + (step < 0 ? 'bg-rose-500/70' : index + 1 <= step ? 'bg-teal-400' : 'bg-white/10')} />
      ))}
    </span>
  );
}

export function MissionsPanel() {
  const missions = useMissions();
  const view = useStore(state => state.view);
  const frame = isFrame(view) ? view : null;
  const [filter, setFilter] = useState<MissionGroup | 'All'>('All');
  const counts = missionCounts(missions);
  const durations = deliveryDurations(missions);
  const mean = durations.length ? durations.reduce((total, item) => total + item.total, 0) / durations.length : null;
  const obstacle = frame?.obstacle;
  return (
    <Panel title="Warehouse missions" aside={<span className="text-xs text-muted">Seed {frame?.seed ?? useStore.getState().run.seed}</span>}>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {(['All', 'Pending', 'Active', 'Blocked', 'Completed', 'Failed'] as const).map(group => (
          <button key={group} type="button" className="tool" aria-pressed={filter === group} onClick={() => setFilter(group)}>
            {group} {group === 'All' ? missions.length : counts[group]}
          </button>
        ))}
      </div>
      <div className="mb-2 flex flex-wrap gap-1.5 text-xs">
        <Pill>Mean mission time {mean == null ? '—' : mean.toFixed(1) + ' s'}</Pill>
        <Pill>Corridor {frame?.intersection == null ? 'free' : 'reserved by R' + tag(frame.intersection)}</Pill>
        <Pill>Traffic wait {frame ? frame.congestionSeconds.toFixed(1) + ' s' : '—'}</Pill>
        {obstacle && <Pill tone={obstacle.blocked && obstacle.cleared == null ? 'stop' : 'slow'}>{obstacleSummary(obstacle)}</Pill>}
      </div>
      <div className="max-h-[calc(100vh-24rem)] overflow-auto">
        <table className="data">
          <thead><tr><th>Mission</th><th>Robot</th><th>Pickup → delivery</th><th>Storage</th><th>Lifecycle</th><th>State</th><th>Stored at</th></tr></thead>
          <tbody>
            {missions.filter(mission => filter === 'All' || missionGroup(mission) === filter).map(mission => (
              <tr key={mission.id}>
                <td className="font-mono">{mission.id}</td>
                <td className="font-mono">{mission.robot == null ? '—' : <button type="button" className="link" onClick={() => selectRobot(mission.robot!)}>R{tag(mission.robot)}</button>}</td>
                <td className="font-mono text-[11px]">{locationText(mission.pickup)} → {locationText(mission.delivery)}</td>
                <td className="font-mono">{mission.storage_slot ?? mission.storage_bay}</td>
                <td><Lifecycle state={mission.state} /></td>
                <td><Pill tone={groupTone[missionGroup(mission)]}>{mission.state}{mission.reason ? ' · ' + mission.reason : ''}</Pill></td>
                <td className="font-mono">{mission.completed == null ? '—' : formatTime(mission.completed)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

export function InventoryPanel() {
  const records = useInventory();
  const layout = useStore(state => state.layout);
  const view = useStore(state => state.view);
  const focused = useStore(state => state.focusedPackage);
  const frame = isFrame(view) ? view : null;
  const counts = inventoryCounts(records);
  const violations = useMemo(() => (frame && records.length ? inventoryViolations(records, frame.robots, frame.trips, frame.missions) : []),
    [records, frame]);
  const bays = useMemo(() => {
    const capacity = new Map<string, number>();
    for (const [bay] of Object.values(layout?.slots ?? {})) capacity.set(bay, (capacity.get(bay) ?? 0) + 1);
    return [...capacity.entries()].map(([bay, total]) => ({ bay, total, used: records.filter(record => record.state === 'Stored' && record.bay === bay).length }));
  }, [layout, records]);
  const capacity = Object.keys(layout?.slots ?? {}).length;
  return (
    <Panel title="Inventory" aside={frame && (violations.length
      ? <Pill tone="stop" title={violations.join('\n')}>{violations.length} conservation issue{violations.length > 1 ? 's' : ''}</Pill>
      : <Pill tone="ok" title="Every package is in exactly one state and agrees with robot cargo, missions and delivery counts.">Conservation verified</Pill>)}>
      <div className="mb-2 grid grid-cols-5 gap-2 text-center">
        {([['Total', records.length], ['Awaiting pickup', counts.Available], ['Reserved', counts.Reserved],
          ['In transit', counts.Carrying], ['Stored', counts.Stored]] as const).map(([label, value]) => (
          <div key={label} className="rounded bg-white/5 px-1 py-1.5"><div className="font-mono text-lg">{value}</div><div className="text-[10px] text-muted">{label}</div></div>
        ))}
      </div>
      <div className="mb-2">
        <div className="mb-1 flex justify-between text-[11px] text-muted"><span>Storage occupancy</span><span className="font-mono">{counts.Stored} / {capacity} slots</span></div>
        <div className="grid grid-cols-10 gap-1">
          {bays.map(({ bay, total, used }) => (
            <div key={bay} title={bay + ': ' + used + '/' + total} className="rounded bg-white/5 p-1 text-center">
              <div className="flex justify-center gap-0.5">{Array.from({ length: total }, (_, slot) => (
                <span key={slot} className={'h-2.5 w-2.5 rounded-sm ' + (slot < used ? 'bg-teal-400' : 'bg-white/15')} />))}</div>
              <div className="mt-0.5 font-mono text-[9px] text-muted">{bay}</div>
            </div>
          ))}
        </div>
      </div>
      <div className="max-h-[calc(100vh-27rem)] overflow-auto">
        <table className="data">
          <thead><tr><th>Package</th><th>State</th><th>Robot</th><th>Location</th><th>Slot</th><th>Picked up</th><th>Stored</th></tr></thead>
          <tbody>
            {records.map(record => (
              <tr key={record.id} className={focused === record.id ? 'bg-teal-400/10' : ''}>
                <td><button type="button" className="link font-mono" title="Focus in the digital twin" onClick={() => focusPackage(record.id)}>
                  <Crosshair size={11} className="mr-1 inline" />{record.id}</button></td>
                <td><Pill tone={record.state === 'Stored' ? 'ok' : record.state === 'Carrying' ? 'info' : record.state === 'Reserved' ? 'slow' : 'muted'}>{record.state}</Pill></td>
                <td className="font-mono">{record.robot == null ? '—' : 'R' + tag(record.robot)}</td>
                <td className="font-mono text-[11px]">{locationText(record.position)}</td>
                <td className="font-mono">{record.slot ?? '—'}</td>
                <td className="font-mono">{record.pickedUp == null ? '—' : formatTime(record.pickedUp)}</td>
                <td className="font-mono">{record.storedAt == null ? '—' : formatTime(record.storedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
