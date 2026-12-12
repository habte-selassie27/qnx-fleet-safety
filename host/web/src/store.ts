// The single telemetry connection. The Python dashboard and simulator remain authoritative;
// this store only mirrors their frames and keeps local view state such as selection and replay.
import { create } from 'zustand';
import type { Frame, Layout, Phase, Preview, RunState, Timing, View } from './types.ts';

export type CameraMode = 'perspective' | 'iso' | 'top' | 'follow' | 'cinematic';
export type Tab = 'mission' | 'missions' | 'inventory' | 'fleet' | 'safety' | 'performance';
export const LAYERS = {
  route: 'Planned routes', waypoints: 'Waypoints', destination: 'Destinations', history: 'Executed trails',
  vector: 'Requested vs applied velocity', graph: 'Navigation graph', obstacles: 'Static obstacle footprints',
  dynamic: 'Dynamic obstacle and replan', reservation: 'Intersection reservation', warning: 'Safety warning boundary',
  stop: 'Safety stop boundary', nearest: 'Nearest robot pair', packages: 'Package IDs', missionIds: 'Mission IDs',
} as const;
export type Layer = keyof typeof LAYERS;

/** Built for GitHub Pages: no dashboard, only recorded QNX runs exported by host/export_replays.py. */
export const STATIC_REPLAY = import.meta.env.VITE_STATIC_REPLAY === '1';

export interface Recording {
  capturedUtc: string;
  target: string;
  guest: string | null;
  gitHead: string | null;
  checksPassed: boolean;
  source: string;
}
export interface RecordingEntry { id: string; scenario: string; frames: number; capturedUtc: string; checksPassed: boolean }

interface Comparison { scenario: string | null; outcome: string; deliveries: number; contacts: number; transitions: number }

interface Store {
  // Mirrored from the dashboard.
  run: Omit<RunState, 'frames' | 'layout' | 'timing' | 'safety'> & { phase: Phase };
  layout: Layout | null;
  safety: Record<string, number>;
  timing: Timing[];
  frames: Frame[];
  failures: number;
  pending: boolean;
  lastFrameAt: number;
  // The frame being shown: live tail or a replay cursor.
  cursor: number;
  view: View | null;
  replay: boolean;
  playback: boolean;
  // Local presentation state.
  tab: Tab;
  selected: number;
  focusedPackage: string | null;
  camera: CameraMode;
  cameraRevision: number;
  layers: Record<Layer, boolean>;
  guided: boolean;
  fps: number | null;
  comparisons: Comparison[];
  recordings: RecordingEntry[];
  recording: Recording | null;
  set: (partial: Partial<Store>) => void;
}

const initialRun = {
  phase: 'ready' as Phase, scenario: null, generation: -1, lastOutcome: null, repeat: false, nextRunSeconds: null,
  message: '', paused: false, frameCount: 0, positions: [], seed: 0, inventoryPreview: [], packagesPreview: [],
};

export const useStore = create<Store>(set => ({
  run: initialRun,
  layout: null,
  safety: {},
  timing: [],
  frames: [],
  failures: 0,
  pending: false,
  lastFrameAt: 0,
  cursor: -1,
  view: null,
  replay: false,
  playback: false,
  tab: 'mission',
  selected: 0,
  focusedPackage: null,
  camera: 'perspective',
  cameraRevision: 0,
  layers: Object.fromEntries(Object.keys(LAYERS).map(key =>
    [key, !['vector', 'graph', 'obstacles', 'waypoints', 'missionIds'].includes(key)])) as Record<Layer, boolean>,
  guided: true,
  fps: null,
  comparisons: [],
  recordings: [],
  recording: null,
  set: partial => set(partial),
}));

const get = useStore.getState;

function preview(state: RunState): Preview {
  return { positions: state.positions, inventoryPreview: state.inventoryPreview, packagesPreview: state.packagesPreview };
}

let replayWall = 0;
let replayTime = 0;

export function showCursor(cursor: number) {
  const frames = get().frames;
  get().set({ cursor, view: frames[cursor] ?? get().view });
}

export function setCamera(camera: CameraMode) {
  get().set({ camera, focusedPackage: null, cameraRevision: get().cameraRevision + 1 });
}

export function focusPackage(id: string) {
  get().set({ focusedPackage: id, tab: get().tab, camera: get().camera === 'cinematic' ? 'perspective' : get().camera,
              cameraRevision: get().cameraRevision + 1 });
}

export function selectRobot(index: number) {
  get().set({ selected: index });
}

export function seek(cursor: number) {
  get().set({ replay: true, playback: false });
  showCursor(cursor);
}

export function startReplay() {
  const { frames } = get();
  if (!frames.length) return;
  replayWall = performance.now();
  replayTime = frames[0].time;
  get().set({ replay: true, playback: true });
  showCursor(0);
}

export function togglePlayback() {
  const { replay, playback, frames, cursor, run } = get();
  if (!replay) return control(run.paused ? 'resume' : 'pause');
  if (!playback) {
    const start = cursor >= frames.length - 1 ? 0 : cursor;
    replayWall = performance.now();
    replayTime = frames[start]?.time ?? 0;
    showCursor(start);
  }
  get().set({ playback: !playback });
}

export async function control(action: string) {
  if (STATIC_REPLAY) return staticControl(action);
  get().set({ pending: true });
  try {
    const response = await fetch('/control/' + action, {
      method: 'POST', headers: { 'X-Fleet-Demo': 'control' }, signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) throw new Error('Control request was not accepted');
    const run = { ...get().run };
    if (action === 'pause' || action === 'resume') run.paused = action === 'pause';
    if (action === 'repeat-on' || action === 'repeat-off') run.repeat = action === 'repeat-on';
    const leaveReplay = action === 'reset' || !['pause', 'resume', 'repeat-on', 'repeat-off'].includes(action);
    get().set({ run, ...(leaveReplay ? { replay: false, playback: false } : {}) });
  } catch (error) {
    get().set({ run: { ...get().run, message: (error as Error).message } });
  } finally {
    get().set({ pending: false });
  }
}

function advanceReplay(now: number) {
  const { playback, replay, frames, cursor } = get();
  if (playback && replay) {
    const target = replayTime + (now - replayWall) / 1000;
    let next = cursor;
    while (next + 1 < frames.length && frames[next + 1].time <= target) next++;
    if (next !== cursor) showCursor(next);
    if (next === frames.length - 1) get().set({ playback: false });
  }
  requestAnimationFrame(advanceReplay);
}

async function refresh() {
  try {
    const { run, frames } = get();
    const response = await fetch('/state?generation=' + run.generation + '&after=' + frames.length,
      { cache: 'no-store', signal: AbortSignal.timeout(1600) });
    if (!response.ok) throw new Error('State unavailable');
    const state = (await response.json()) as RunState;
    const changed = run.generation !== state.generation;
    const phaseChanged = run.phase !== state.phase;
    const { frames: incoming, layout, timing, safety, ...rest } = state;
    const nextFrames = changed ? incoming : incoming.length ? [...frames, ...incoming] : frames;
    const update: Partial<Store> = { run: rest, failures: 0, safety, frames: nextFrames };
    if (!get().layout) Object.assign(update, { layout, timing });
    if (incoming.length) update.lastFrameAt = performance.now();
    if (changed) Object.assign(update, { replay: false, playback: false, focusedPackage: null });
    const replay = changed ? false : get().replay;
    if (!replay && (changed || phaseChanged || incoming.length || !get().view)) {
      update.cursor = nextFrames.length - 1;
      update.view = nextFrames.at(-1) ?? preview(state);
    }
    get().set(update);
    recordComparison();
  } catch {
    get().set({ failures: get().failures + 1 });
  } finally {
    const failures = get().failures;
    setTimeout(refresh, failures ? Math.min(3000, 250 * 2 ** failures) : 145);
  }
}

let comparedGeneration = -1;
function recordComparison() {
  const { run, frames, comparisons } = get();
  if (run.phase !== 'complete' || comparedGeneration === run.generation || frames.length !== run.frameCount) return;
  const last = frames.at(-1);
  if (!last) return;
  comparedGeneration = run.generation;
  const transitions = frames.reduce((total, frame) =>
    total + frame.events.filter(([name]) => name !== 'ALL OK').length, 0);
  const missions = last.missions;
  const outcome = missions.length && missions.every(({ state }) => state === 'Completed') ? 'All orders stored' : 'Time limit reached';
  get().set({ comparisons: [{ scenario: run.scenario, outcome, deliveries: last.trips.reduce((a, b) => a + b, 0),
    contacts: last.contacts, transitions }, ...comparisons].slice(0, 8) });
}

// Static replay: the same frames the dashboard served, loaded from files instead of /state.
let loadedGeneration = 0;
async function loadRecording(id: string) {
  get().set({ pending: true, playback: false });
  try {
    const response = await fetch('replays/' + id + '.json', { cache: 'force-cache' });
    if (!response.ok) throw new Error('Recording unavailable');
    const state = (await response.json()) as RunState & { recording: Recording };
    const { frames, layout, timing, safety, recording, ...rest } = state;
    loadedGeneration += 1;
    get().set({
      run: { ...initialRun, ...rest, phase: 'complete', generation: loadedGeneration, frameCount: frames.length,
             inventoryPreview: [], packagesPreview: [] },
      frames, layout, timing, safety, recording, failures: 0, focusedPackage: null, selected: 0,
    });
    startReplay();
  } catch (error) {
    get().set({ failures: get().failures + 1, run: { ...get().run, message: (error as Error).message } });
  } finally {
    get().set({ pending: false });
  }
}

function staticControl(action: string) {
  if (get().recordings.some(({ id }) => id === action)) return loadRecording(action);
  if (action === 'reset') {
    get().set({ playback: false });
    return seek(0);
  }
}

async function connectStatic() {
  try {
    const response = await fetch('replays/index.json', { cache: 'no-store' });
    if (!response.ok) throw new Error('Recording index unavailable');
    const recordings = (await response.json()) as RecordingEntry[];
    get().set({ recordings });
    const requested = new URLSearchParams(location.search).get('run');
    const first = recordings.find(({ id }) => id === requested) ?? recordings[0];
    if (first) await loadRecording(first.id);
  } catch (error) {
    get().set({ failures: 1, run: { ...get().run, message: (error as Error).message } });
  }
}

export function connect() {
  if (new URLSearchParams(location.search).has('debug')) Object.assign(window, { afiStore: useStore, afiShow: showCursor });
  if (STATIC_REPLAY) connectStatic();
  else refresh();
  requestAnimationFrame(advanceReplay);
}
