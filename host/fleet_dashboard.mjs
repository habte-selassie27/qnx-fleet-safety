import { renderInventory } from './fleet_inventory.mjs';

const get = id => document.getElementById(id);
const canvas = get('floor');
const ctx = canvas.getContext('2d');
const colors = {
  OK: {label: '#63e3b9', top: '#59bfaa', side: '#247c78', edge: '#165059'},
  SLOW: {label: '#ffc56d', top: '#e7ae61', side: '#ab733a', edge: '#694122'},
  STOP: {label: '#ff869b', top: '#da7189', side: '#a14461', edge: '#672c44'},
  READY: {label: '#a7bcff', top: '#798fd3', side: '#455f9d', edge: '#354975'}
};
const rack = {top: '#67849a', side: '#365a76', edge: '#233e53'};
const beam = {top: '#dbab55', side: '#ad762d', edge: '#81501b'};
const load = {top: '#c6a778', side: '#8e6b42', edge: '#6d5135'};
const crate = {top: '#567d8b', side: '#345c69', edge: '#253f51'};
const body = {top: '#e4e8e6', side: '#9daeb2', edge: '#738890'};
const rubber = {top: '#303c45', side: '#20282e', edge: '#121a21'};
const storedCrate = {top: '#a8f0d1', side: '#55a99b', edge: '#287c73'};
const obstruction = {top: '#f19252', side: '#a44331', edge: '#762d28'};
const concrete = {top: '#677783', side: '#465865', edge: '#384952'};
const presets = {
  perspective: {yaw: -.54, tilt: .54, blend: 0},
  iso: {yaw: -Math.PI / 4, tilt: Math.asin(1 / Math.sqrt(3)), blend: 1},
  top: {yaw: 0, tilt: Math.PI / 2, blend: 1},
};
const camera = {...presets.perspective, zoom: 1, panX: 0, panY: 0, follow: false};
const cameraTarget = {...presets.perspective};
const zoomLimits = {min: .72, max: 2.1, step: 1.2};
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const layers = Object.fromEntries(['route','history','dock','vector','warning','stop','nearest','packages','obstacle']
  .map(layer => [layer, get('layer-' + layer)]));
const bounds = {left: -7.4, right: 7.4, rear: -6.4, front: 6.4};
let width = 0, height = 0, previousFrame = 0;
let robots = [];
let drag = null;
let selected = 0;
let safety = {};
let hits = [];
let trails = [];
let sceneKey = '';
let staticFaces = [];
let layout;
let packageRecords = [];
let focusedPackage = null;
let transform;
const background = document.createElement('canvas');
const floor = background.getContext('2d');

function tag(index) {
  return String(index + 1).padStart(2, '0');
}

function rotate(x, z, y) {
  const across = x * transform.cosYaw - z * transform.sinYaw;
  const away = x * transform.sinYaw + z * transform.cosYaw;
  const depth = away * transform.cosTilt - y * transform.sinTilt;
  const up = away * transform.sinTilt + y * transform.cosTilt;
  const perspective = (1 - camera.blend) * depth;
  const scale = 22 / (22 + perspective);
  return {x: across * scale, y: -up * scale, depth};
}

function frameCamera() {
  transform = {
    cosYaw: Math.cos(camera.yaw), sinYaw: Math.sin(camera.yaw),
    cosTilt: Math.cos(camera.tilt), sinTilt: Math.sin(camera.tilt),
  };
  const corners = [bounds.left, bounds.right].flatMap(x =>
    [bounds.rear, bounds.front].flatMap(z => [0, 1.8].map(y => rotate(x, z, y))));
  const left = Math.min(...corners.map(point => point.x));
  const right = Math.max(...corners.map(point => point.x));
  const top = Math.min(...corners.map(point => point.y));
  const bottom = Math.max(...corners.map(point => point.y));
  const parcel = packageRecords.find(item => item.id === focusedPackage);
  const target = parcel ? (parcel.state === 'Carrying'
    ? robots[parcel.robot] : {x: parcel.position[0], z: parcel.position[1]})
    : camera.follow ? robots[selected] : null;
  transform.scale = Math.min(width * .92 / (right - left), height * .93 / (bottom - top)) * camera.zoom;
  transform.x = width / 2 + camera.panX - (target ? 0 : (left + right) / 2 * transform.scale);
  transform.y = height / 2 + camera.panY - (target ? 0 : (top + bottom) / 2 * transform.scale);
  transform.followX = target?.x ?? 0;
  transform.followZ = target?.z ?? 0;
}

function project([x, z, y]) {
  const point = rotate(x - transform.followX, z - transform.followZ, y);
  return {x: transform.x + point.x * transform.scale,
          y: transform.y + point.y * transform.scale, depth: point.depth};
}

function polygon(points, fill, stroke, pen = ctx, strokeWidth = 1) {
  pen.beginPath();
  pen.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) pen.lineTo(point.x, point.y);
  if (fill) {
    pen.closePath();
    pen.fillStyle = fill;
    pen.fill();
  }
  if (stroke) {
    pen.strokeStyle = stroke;
    pen.lineWidth = strokeWidth;
    pen.stroke();
  }
}

function ground(x0, z0, x1, z1, fill, stroke, pen = ctx) {
  polygon([[x0,z0,0], [x1,z0,0], [x1,z1,0], [x0,z1,0]].map(project), fill, stroke, pen);
}

function ring(x, z, radius, color) {
  const points = Array.from({length: 32}, (_, step) => {
    const angle = step * Math.PI / 16;
    return project([x + radius * Math.cos(angle), z + radius * Math.sin(angle), 0]);
  });
  polygon([...points, points[0]], null, color);
}

function prism(faces, footprint, base, height, color) {
  const low = footprint.map(([x, z]) => project([x, z, base]));
  const upper = footprint.map(([x, z]) => project([x, z, base + height]));
  function face(corners, fill) {
    faces.push({corners, fill, depth: corners.reduce((sum, point) => sum + point.depth, 0) / corners.length});
  }
  face(upper, color.top);
  for (let index = 0; index < low.length; index++) {
    const next = (index + 1) % low.length;
    const a = low[index], b = low[next], c = upper[next];
    // Each footprint is wound the same way. Draw only side faces facing the camera.
    if ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0) {
      face([a, b, c, upper[index]], index % 2 ? color.edge : color.side);
    }
  }
}

function box(faces, x, z, y, w, d, h, color) {
  prism(faces, [[x,z], [x+w,z], [x+w,z+d], [x,z+d]], y, h, color);
}

function drawWarehouse() {
  const ratio = background.width / width;
  floor.setTransform(ratio, 0, 0, ratio, 0, 0);
  floor.fillStyle = '#131c24';
  floor.fillRect(0, 0, width, height);
  const {left, right, rear, front} = bounds;
  ground(left, rear, right, front, '#53616a', '#8a969b', floor);
  for (let x = left; x < right; x += 1.48) {
    for (let z = rear; z < front; z += 1.28) {
      const tone = 71 + (Math.round((x - left) * 23 + (z - rear) * 31) % 13);
      ground(x, z, Math.min(right, x + 1.48), Math.min(front, z + 1.28),
             `rgb(${tone},${tone + 9},${tone + 15})`, '#52616b', floor);
    }
  }
  for (const z of [-.78, .78]) {
    ground(-6.6, z, 6.6, z + .035, '#e6be73', null, floor);
  }
  for (let x = -6; x < 6; x += .86) {
    ground(x, -.026, x + .4, .026, '#d3c9ac', null, floor);
  }
  for (const x of [-5.82, 5.82]) {
    for (let z = -1.12; z < 1.1; z += .22) {
      ground(x - .43, z, x + .43, z + .095, '#c7cacc', null, floor);
    }
  }
  for (const aisle of layout?.aisles ?? []) {
    polygon(aisle.map(([x,z]) => project([x,z,0])), null, '#88a2aa', floor);
  }
  staticFaces = [];
  for (const [[dx,dz], [x,z]] of layout?.storage ?? []) {
    ground(dx - .26, dz - .24, dx + .26, dz + .24, '#285b73', '#86d5f4', floor);
    ground(x - .29, z - .27, x + .29, z + .27, '#203e55', '#88d7ff', floor);
    box(staticFaces, x - .26, z - .235, .02, .52, .47, .09, crate);
  }
  for (const [, x, z, w, d] of layout?.machines ?? []) {
    ground(x - .15, z - .15, x + w + .15, z + d + .15, '#4c4740', '#deb874', floor);
    box(staticFaces, x, z, 0, w, d, .16, beam);
    box(staticFaces, x + .06, z + .06, .16, w - .12, d - .12, .86, rack);
    box(staticFaces, x + .16, z + .16, 1.02, w - .32, d - .32, .045, concrete);
    box(staticFaces, x + .14, z + .10, 1.065, .34, .39, .17, rubber);
    box(staticFaces, x + .19, z + .15, 1.235, .24, .25, .018, storedCrate);
  }
  for (const [index, [x, z]] of (layout?.racks ?? []).entries()) {
    ground(x + .1, z + .1, x + 1.72, z + .90, '#374853', null, floor);
    for (const dx of [0, 1.53]) {
      for (const dz of [0, .73]) box(staticFaces, x + dx, z + dz, 0, .055, .055, 1.58, rack);
    }
    for (const level of [.08, .61, 1.13]) {
      box(staticFaces, x, z, level, ...layout.rackSize, .065, beam);
      for (const slot of [0,1]) {
        const offset = x + .10 + slot * .72;
        box(staticFaces, offset, z + .11, level + .065, .61, .56, .055, load);
        const cargo = (index + slot) % 3 === 0 ? concrete : crate;
        box(staticFaces, offset + .035, z + .15, level + .12, .54, .49, .28, cargo);
      }
    }
  }
  for (const [x, z] of [[-7.19,-6.22], [7.01,-6.22], [7.01,5.95], [-7.19,5.95]]) {
    if (rotate(x, z, 0).depth > 0) {
      box(staticFaces, x, z, 0, .21, .21, 1.85, concrete);
      box(staticFaces, x - .04, z - .04, 0, .29, .29, .16, beam);
    }
  }
  for (const [x, z] of [[-6.9,-6.22], [-6.9,6.07]]) {
    if (rotate(x + 6.9, z, 0).depth > 0) box(staticFaces, x, z, 0, 13.8, .10, .75, concrete);
  }
}

function drawPath(points, color, dash = [], strokeWidth = 1) {
  if (points.length < 2) return;
  ctx.setLineDash(dash);
  polygon(points.map(point => project(point)), null, color, ctx, strokeWidth);
  ctx.setLineDash([]);
}

function drawRobot(faces, robot) {
  const {x, z, heading} = robot;
  const signal = colors[robot.command];
  const c = Math.cos(heading), s = Math.sin(heading);
  const rotate = ([dx,dz]) => [x + dx * c - dz * s, z + dx * s + dz * c];
  const part = (dx, dz, y, w, d, h, color) =>
    prism(faces, [[dx,dz],[dx+w,dz],[dx+w,dz+d],[dx,dz+d]].map(rotate), y, h, color);
  ground(x - .30, z - .22, x + .31, z + .27, '#34454d');
  for (const dx of [-.225, .126]) {
    for (const dz of [-.245, .173]) part(dx, dz, .028, .11, .07, .107, rubber);
  }
  const shape = [[-.31,-.14], [-.24,-.21], [.24,-.21], [.31,-.14],
                 [.31,.14], [.24,.21], [-.24,.21], [-.31,.14]];
  prism(faces, shape.map(rotate), .08, .065, rubber);
  prism(faces, shape.map(([dx, dz]) => rotate([dx * .94, dz * .94])), .145, .13, body);
  part(-.15, -.105, .275, .30, .21, .017, body);
  part(.045, -.054, .292, .13, .108, .055, rubber);
  part(.256, -.10, .248, .036, .20, .022, signal);
  part(-.292, -.08, .248, .036, .16, .022, colors[robot.command === 'STOP' ? 'STOP' : 'READY']);
  if (robot.cargo) part(-.18, -.115, .292, .23, .23, .23, load);
}

function draw(time) {
  const step = reducedMotion ? 1 : 1 - Math.exp(-Math.min(time - previousFrame, 100) / 60);
  previousFrame = time;
  for (const key of ['yaw','tilt','blend']) {
    const delta = cameraTarget[key] - camera[key];
    camera[key] += Math.abs(delta) < .001 ? delta : delta * step;
  }
  for (const robot of robots) {
    robot.x += (robot.targetX - robot.x) * step;
    robot.z += (robot.targetZ - robot.z) * step;
    const turn = Math.atan2(Math.sin(robot.targetHeading - robot.heading), Math.cos(robot.targetHeading - robot.heading));
    robot.heading += turn * step;
  }
  if (!width || !height) { requestAnimationFrame(draw); return; }
  frameCamera();
  const key = [width, height, camera.yaw, camera.tilt, camera.zoom, camera.blend,
    transform.x, transform.y, transform.followX, transform.followZ].join(',');
  if (key !== sceneKey) {
    sceneKey = key;
    drawWarehouse();
  }
  ctx.drawImage(background, 0, 0, width, height);
  const faces = staticFaces.slice();
  for (const [index, robot] of robots.entries()) {
    const {x, z} = robot;
    const active = index === selected || ['SLOW','STOP'].includes(robot.command);
    if (active && layers.warning.checked && safety.FLEET_SLOW_M) ring(x, z, safety.FLEET_SLOW_M, '#f4bd63');
    if (active && layers.stop.checked && safety.FLEET_STOP_M) ring(x, z, safety.FLEET_STOP_M, '#ff8a98');
    if (layers.history.checked) {
      for (const segment of trails[index] ?? []) drawPath(segment, index === selected ? '#a7ffdf' : '#4e9487');
    }
    if (robot.route.length) {
      const path = [[x,z,0], ...robot.route.map(([px,pz]) => [px,pz,0])];
      if (layers.route.checked) drawPath(path, '#b7c0cf', [4,5]);
      if (layers.dock.checked) {
        const [px,pz] = robot.route.at(-1);
        ring(px, pz, index === selected ? .22 : .12, '#b2e6de');
      }
    }
    if (layers.vector.checked) {
      const dx = Math.cos(robot.heading), dz = Math.sin(robot.heading);
      drawPath([[x,z,.26],[x + dx * .48,z + dz * .48,.26]], '#e3eff5');
      if (robot.velocity) drawPath([[x,z,.20],[x + dx * robot.velocity * 1.5,z + dz * robot.velocity * 1.5,.20]], '#79f4bf');
    }
    drawRobot(faces, robot);
  }
  if (layers.nearest.checked && view?.observations) {
    const nearest = view.observations.reduce((best, entry, index) =>
      entry[0] < view.observations[best][0] ? index : best, 0);
    const [distance, other] = view.observations[nearest];
    const first = robots[nearest], second = robots[other];
    if (first && second) drawPath([[first.x,first.z,.05],[second.x,second.z,.05]],
      distance < safety.FLEET_STOP_M ? '#ff8292' : distance < safety.FLEET_SLOW_M ? '#f8be6e' : '#9bb2c6', [3,4]);
  }
  if (view?.walkthrough?.stage === 2 && view.intersection != null) ring(0, 0, .52, '#71dbc6');
  const obstacle = view?.obstacle;
  if (obstacle && layers.obstacle.checked) {
    const [x, z, w, d] = obstacle.footprint;
    ground(x - .38, z - .38, x + w + .38, z + d + .38, '#b44d4b5c', '#ff9d71');
    drawPath([obstacle.start, ...obstacle.previous].map(([px,pz]) => [px,pz,.04]), '#ff927b', [5, 4], 2);
    drawPath([obstacle.start, ...obstacle.route].map(([px,pz]) => [px,pz,.04]), '#58eec6', [], 2);
    box(faces, x, z, 0, w, d, .39, obstruction);
  }
  const labels = [];
  const stacks = new Map();
  for (const parcel of packageRecords) {
    const {id, state, position, robot} = parcel;
    if (state === 'Carrying') {
      if (robots[robot]) labels.push([id, robots[robot].x, robots[robot].z, .38, '#ffe4ac']);
      continue;
    }
    if (state === 'Dispatched') continue;
    const [x,z] = position;
    const stored = state === 'Stored';
    const level = stored ? 0 : stacks.get(position.join(',')) ?? 0;
    if (!stored) {
      stacks.set(position.join(','), level + 1);
      if (!level) ground(x - .18, z - .18, x + .18, z + .18, '#735229', '#ffd78a');
      if (state === 'Reserved' && !level) ring(x, z, .27, '#ffd78a');
    }
    const base = stored ? .11 : level * .28;
    const size = stored ? .218 : .25;
    box(faces, x - size / 2, z - .125, base, size, .25, .28, stored ? storedCrate : load);
    labels.push([id, x, z, base + .3, stored ? '#a8f0d1' : '#ffe4ac']);
    if (id === focusedPackage) ring(x, z, .28, '#f5eff2');
  }
  faces.sort((a, b) => b.depth - a.depth);
  for (const face of faces) polygon(face.corners, face.fill, '#33444e');
  ctx.font = '700 12px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ead4a5';
  for (const [x, label] of [[-5.9, 'WEST DOCKS'], [5.9, 'EAST DOCKS']]) {
    const point = project([x, -.3, 0]);
    ctx.fillText(label, point.x, point.y + 10);
  }
  for (const [name, x, z, w, d] of layout?.machines ?? []) {
    const point = project([x + w / 2, z + d / 2, 1.38]);
    ctx.font = '700 10px ui-monospace, monospace';
    ctx.fillStyle = '#cce0e5';
    ctx.fillText(name.toUpperCase(), point.x, point.y);
  }
  if (layers.packages.checked) {
    const packageLabels = [];
    ctx.font = '700 9px ui-monospace, monospace';
    for (const [id, x, z, y, color] of labels) {
      const point = project([x, z, y]);
      let yLabel = point.y;
      while (packageLabels.some(other => Math.abs(other.x - point.x) < 21 && Math.abs(other.y - yLabel) < 12)) {
        yLabel -= 12;
      }
      packageLabels.push({x: point.x, y: yLabel});
      if (yLabel !== point.y) polygon([point, {x: point.x, y: yLabel}], null, color);
      ctx.fillStyle = focusedPackage === id ? '#275d55' : '#15242b';
      ctx.fillRect(point.x - 10, yLabel - 6, 20, 12);
      ctx.fillStyle = color;
      ctx.fillText(id, point.x, yLabel);
    }
  }
  hits = [];
  robots.forEach((robot, index) => {
    const point = project([robot.x, robot.z, .62]);
    const color = colors[robot.command].label;
    ctx.font = '700 12px ui-monospace, monospace';
    let labelY = point.y;
    while (hits.some(hit => Math.abs(hit.x - point.x) < 30 && Math.abs(hit.y - labelY) < 19)) labelY -= 19;
    if (labelY !== point.y) polygon([point, {x: point.x, y: labelY + 9}], null, color);
    ctx.fillStyle = index === selected ? '#20493e' : '#12212b';
    ctx.fillRect(point.x - 14, labelY - 9, 28, 18);
    if (index === selected) {
      ctx.strokeStyle = color;
      ctx.strokeRect(point.x - 14, labelY - 9, 28, 18);
    }
    ctx.fillStyle = color;
    ctx.fillText(tag(index), point.x, labelY);
    hits.push({x: point.x, y: labelY, anchorY: point.y + 7});
  });
  requestAnimationFrame(draw);
}

function resize() {
  const ratio = Math.min(devicePixelRatio || 1, 2);
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  background.width = canvas.width;
  background.height = canvas.height;
  sceneKey = '';
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function setView(mode) {
  Object.assign(cameraTarget, presets[mode]);
  setZoom(1);
  focusedPackage = null;
  camera.panX = camera.panY = 0;
  camera.follow = false;
  get('focus').setAttribute('aria-pressed', 'false');
  for (const [id, name] of [['overview','perspective'], ['iso','iso'], ['top','top']]) {
    get(id).setAttribute('aria-pressed', String(name === mode));
  }
}

function setZoom(value) {
  camera.zoom = Math.max(zoomLimits.min, Math.min(zoomLimits.max, value));
  get('zoom-level').textContent = Math.round(camera.zoom * 100) + '%';
  get('zoom-out').disabled = camera.zoom === zoomLimits.min;
  get('zoom-in').disabled = camera.zoom === zoomLimits.max;
}

function orbit(yaw, tilt) {
  camera.yaw += yaw;
  camera.tilt = Math.max(.4, Math.min(Math.PI / 2, camera.tilt + tilt));
  cameraTarget.yaw = camera.yaw;
  cameraTarget.tilt = camera.tilt;
  get('iso').setAttribute('aria-pressed', 'false');
  get('overview').setAttribute('aria-pressed', 'false');
  get('top').setAttribute('aria-pressed', 'false');
}

get('overview').addEventListener('click', () => setView('perspective'));
get('top').addEventListener('click', () => setView('top'));
get('iso').addEventListener('click', () => setView('iso'));
get('reset-camera').addEventListener('click', () => setView('perspective'));
function toggleFleet(collapsed) {
  get('fleet').classList.toggle('collapsed', collapsed);
  get('toggle-fleet').setAttribute('aria-expanded', String(!collapsed));
  get('toggle-fleet').textContent = collapsed ? 'Show fleet' : 'Hide fleet';
}
get('toggle-fleet').addEventListener('click', () => toggleFleet(!get('fleet').classList.contains('collapsed')));
document.querySelector('a[href="#inventory"]').addEventListener('click', () => { get('inventory').open = true; });
get('fleet-nav').addEventListener('click', () => toggleFleet(false));
get('zoom-out').addEventListener('click', () => setZoom(camera.zoom / zoomLimits.step));
get('zoom-in').addEventListener('click', () => setZoom(camera.zoom * zoomLimits.step));
get('focus').addEventListener('click', () => {
  focusedPackage = null;
  camera.follow = !camera.follow;
  camera.panX = camera.panY = 0;
  setZoom(camera.follow ? 1.6 : 1);
  get('focus').setAttribute('aria-pressed', String(camera.follow));
});
get('fullscreen').addEventListener('click', async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else await get('stage').requestFullscreen();
});
canvas.addEventListener('pointerdown', event => {
  drag = {x: event.clientX, y: event.clientY, pan: event.shiftKey, moved: false};
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointerup', event => {
  if (drag && !drag.moved) {
    const bounds = canvas.getBoundingClientRect();
    const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
    const closest = hits.reduce((best, point, index) => {
      const distance = Math.min(Math.hypot(point.x - x, point.y - y), Math.hypot(point.x - x, point.anchorY - y));
      return distance < best.distance ? {index, distance} : best;
    }, {index: -1, distance: 22});
    if (closest.index >= 0) selectRobot(closest.index);
  }
  drag = null;
});
canvas.addEventListener('lostpointercapture', () => { drag = null; });
canvas.addEventListener('pointermove', event => {
  if (!drag) return;
  if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 4) drag.moved = true;
  if (drag.pan) {
    camera.panX += event.movementX;
    camera.panY += event.movementY;
  } else if (drag.moved) orbit(event.movementX * .008, event.movementY * .006);
});
canvas.addEventListener('keydown', event => {
  const angles = {ArrowLeft: [-.13,0], ArrowRight: [.13,0], ArrowUp: [0,-.1], ArrowDown: [0,.1]};
  if (Object.hasOwn(angles, event.key)) {
    event.preventDefault();
    orbit(...angles[event.key]);
  } else if (['+', '=', '-', '−'].includes(event.key)) {
    event.preventDefault();
    setZoom(camera.zoom * (event.key === '+' || event.key === '=' ? zoomLimits.step : 1 / zoomLimits.step));
  }
});
canvas.addEventListener('wheel', event => {
  event.preventDefault();
  setZoom(camera.zoom * Math.exp(-event.deltaY * .001));
}, {passive: false});
new ResizeObserver(resize).observe(canvas);
resize();
requestAnimationFrame(draw);

const severityOf = {
  'COLLISION SLOW': 'warning', 'COLLISION STOP': 'critical',
  'LOW BATTERY STOP': 'critical', 'WATCHDOG': 'critical',
  'MANUAL E-STOP': 'critical', 'COMMAND LEASE EXPIRED': 'warning',
  'Independent guard STOP': 'critical', 'ALL OK': 'info'
};
const descriptions = {
  'COLLISION SLOW': 'QNX reduced the speed of nearby robots.',
  'COLLISION STOP': 'QNX stopped the affected robots. Unaffected routes continue.',
  'LOW BATTERY STOP': 'QNX stopped Robot 10 after receiving its low-battery observation.',
  'WATCHDOG': 'The supervisor reported stale state and stopped the fleet.',
  'MANUAL E-STOP': 'The QNX manual stop latch commanded the fleet to stop.',
  'COMMAND LEASE EXPIRED': 'The simulator stopped because it had no fresh command lease.',
  'Independent guard STOP': 'The guard sent its independent fallback STOP.',
  'ALL OK': 'The fleet received fresh OK commands.'
};
for (const name of Object.keys(severityOf)) get('event-type').add(new Option(name, name));
let generation = -1;
let frames = [];
let run = {phase: 'ready'};
let cursor = -1;
let view = null;
let replay = false;
let playback = false;
let replayWall = 0;
let replayTime = 0;
let lastFrameAt = 0;
let failures = 0;
let pending = false;
let incidentKey = '';

function updateRobots(state) {
  if (robots.length !== state.positions.length) {
    get('robots').replaceChildren();
    get('event-robot').querySelectorAll('[data-robot]').forEach(option => option.remove());
    robots = state.positions.map(([x, z], index) => {
      const button = document.createElement('button');
      const name = document.createElement('span');
      const badge = document.createElement('strong');
      button.type = 'button';
      button.className = 'robot';
      name.textContent = 'Robot ' + tag(index);
      button.append(name, badge);
      button.addEventListener('click', () => selectRobot(index));
      get('robots').append(button);
      const option = new Option('Robot ' + tag(index), index);
      option.dataset.robot = '';
      get('event-robot').append(option);
      return {x, z, targetX: x, targetZ: z, heading: index % 2 ? Math.PI : 0, targetHeading: index % 2 ? Math.PI : 0, route: [], command: 'READY', button, badge};
    });
    get('fleet-size').textContent = robots.length + ' robots';
  }
  robots.forEach((robot, index) => {
    const [x, z] = state.positions[index];
    if (Math.hypot(robot.x - x, robot.z - z) > .5) {
      robot.x = x;
      robot.z = z;
    }
    robot.targetX = x;
    robot.targetZ = z;
    robot.targetHeading = state.headings?.[index] ?? (index % 2 ? Math.PI : 0);
    robot.route = state.routes?.[index] ?? [];
    robot.cargo = state.robots?.[index]?.cargo;
    robot.velocity = state.velocities?.[index];
    robot.command = state.commands?.[index] ?? 'READY';
    robot.badge.textContent = robot.command === 'READY' ? 'STBY' : robot.command;
    robot.badge.className = robot.command.toLowerCase();
  });
}

function selectRobot(index) {
  selected = index;
  robots.forEach((robot, id) => robot.button.setAttribute('aria-pressed', String(id === selected)));
  get('robot-name').textContent = 'Robot ' + tag(index);
  const state = view;
  const coordinate = state?.positions[index];
  const observation = state?.observations?.[index];
  const command = state?.commands?.[index];
  get('position').textContent = coordinate ? coordinate.map(value => value.toFixed(2)).join(', ') + ' m' : '—';
  get('observation').textContent = observation ? tag(observation[1]) + ' · ' + observation[0].toFixed(2) + ' m' : '—';
  get('battery').textContent = state?.batteries ? state.batteries[index] + '%' : '—';
  const target = state?.routes?.[index]?.at(-1);
  const robot = state?.robots?.[index];
  get('destination').textContent = target ? locationText(target) : '—';
  get('robot-trips').textContent = state?.trips?.[index] ?? '—';
  get('robot-mission').textContent = robot?.mission ?? '—';
  get('robot-cargo').textContent = robot ? robot.cargo ?? 'Empty' : '—';
  const angle = state?.headings?.[index];
  get('heading').textContent = angle === undefined ? '—' :
    ['East','North','West','South'][Math.round(angle / (Math.PI / 2)) % 4] +
    ' · ' + Math.round(angle * 180 / Math.PI) % 360 + '°';
  get('pipeline-observation').textContent = observation ? 'R' + tag(observation[1]) + ' · ' + observation[0].toFixed(2) + ' m' : '—';
  const requested = state?.requested?.[index];
  const applied = state?.velocities?.[index];
  const requestedTurn = state?.requestedAngular?.[index];
  const appliedTurn = state?.appliedAngular?.[index];
  get('pipeline-request').textContent = requested === undefined ? '—' : velocity(requested, requestedTurn);
  get('pipeline-gate').textContent = command ?? '—';
  let source = 'Safety gate';
  if (command) {
    source = 'QNX safety supervisor';
    if (state.status === 'COMMAND LEASE EXPIRED') source = 'Host command lease';
    if (state.events.some(([event]) => event === 'Independent guard STOP')) source = 'Independent guard';
  }
  get('pipeline-source').textContent = '3. ' + source;
  get('pipeline-gate').parentElement.className = command?.toLowerCase() ?? '';
  get('pipeline-applied').textContent = applied === undefined ? '—' : velocity(applied, appliedTurn);
  get('pipeline-execution').textContent = robot?.execution ?? '—';
  const measuredRequest = Math.abs(requestedTurn || requested || 0);
  const measuredApplied = Math.abs(appliedTurn || applied || 0);
  const scale = Math.max(.001, measuredRequest, measuredApplied);
  get('requested-meter').max = get('applied-meter').max = scale;
  get('requested-meter').value = measuredRequest;
  get('applied-meter').value = measuredApplied;
  if (!command) get('constraint').textContent = 'Awaiting robot observations and QNX commands.';
  else if (command === 'OK') get('constraint').textContent = state.held
    ? 'Operator pause holds motion while the safety loop remains active.'
    : 'QNX permitted the host route request.';
  else get('constraint').textContent = descriptions[state.status] ?? 'QNX safety override applied.';
}

function updateTrails() {
  const recent = frames.slice(Math.max(0, cursor - 150), cursor + 1);
  trails = robots.map((_, index) => {
    const segments = [[]];
    let previous;
    recent.forEach((sample, offset) => {
      const [x, z] = sample.positions[index];
      if (previous && Math.hypot(x - previous[0], z - previous[1]) > .33) segments.push([]);
      if (offset % 3 === 0 || offset === recent.length - 1) segments.at(-1).push([x,z,0]);
      previous = [x,z];
    });
    return segments;
  });
}

const guidedEvents = {
  'COLLISION SLOW': 'Proximity warning', 'COLLISION STOP': 'Collision stop',
  'WATCHDOG': 'Telemetry watchdog', 'LOW BATTERY STOP': 'Robot battery fault',
  'MANUAL E-STOP': 'Manual emergency stop', 'Independent guard STOP': 'Independent guard takeover',
  'COMMAND LEASE EXPIRED': 'Command lease expired', 'ALL OK': 'Fleet cleared to move',
};
let guidedKey = '';
let guidedRobot;

function showWalkthrough(state) {
  const demo = state.walkthrough;
  const stage = demo.stage;
  const steps = get('guide-steps');
  steps.hidden = false;
  Array.from(steps.children).forEach((step, index) => {
    if (index + 1 === stage) step.setAttribute('aria-current', 'step');
    else step.removeAttribute('aria-current');
  });
  const key = generation + ':stage:' + stage;
  if (key !== guidedKey) {
    guidedKey = key;
    if (stage === 1) selectRobot(2);
    if (stage === 2) selectRobot(1);
    if (stage === 3 || stage === 4) selectRobot(0);
  }
  const delivered = state.trips.reduce((sum, value) => sum + value, 0);
  const titles = ['Autonomous fulfillment', 'Traffic conflict', 'Safety intervention', 'Intelligence failure', 'Recovery'];
  get('guide-title').textContent = titles[stage - 1];
  const copy = get('guide-copy');
  if (stage === 1) {
    const assigned = state.missions.filter(mission => mission.robot != null).length;
    const loaded = state.robots.filter(robot => robot.cargo).length;
    copy.textContent = assigned + ' assigned orders · ' + loaded + ' robots carrying packages · ' + delivered + ' verified deliveries.';
  } else if (stage === 2) {
    copy.textContent = 'R' + tag(state.intersection) + ' holds the intersection reservation. R02: ' + state.robots[1].execution +
      '. QNX independently reports ' + state.commands[0] + ' / ' + state.commands[1] + '.';
  } else if (stage === 3) {
    copy.textContent = 'The simulated conflicting request reached QNX. R01 · Requested ' +
      velocity(state.requested[0], state.requestedAngular[0]) + ' · ' + state.commands[0] + ' · Applied ' +
      velocity(state.velocities[0], state.appliedAngular[0]) + ' · Nearest ' + state.nearest.toFixed(2) + ' m.';
  } else if (stage === 4) {
    copy.textContent = demo.watchdog_ms == null ? 'The simulator interrupted robot-state telemetry. Waiting for the QNX watchdog.' :
      'Host observed watchdog STOP ' + demo.watchdog_ms.toFixed(0) + ' ms after interruption began. ' +
      (state.guardSeen ? 'The independent guard also intervened. ' : '') + 'Current supervisor state: ' + state.status + '.';
  } else {
    copy.textContent = 'Fresh QNX commands restored · ' + (delivered - demo.delivered_at_recovery) +
      ' deliveries after recovery · ' + delivered + '/' + state.missions.length + ' total · ' + state.contacts +
      ' contact episodes · proximity STOP at ' + demo.stop_separation.toFixed(2) + ' m.';
  }
}

function showGuide(state) {
  const enabled = get('guided').checked;
  get('guide-card').hidden = !enabled;
  if (!enabled) return;
  if (state.walkthrough) return showWalkthrough(state);
  get('guide-steps').hidden = true;
  if (state.obstacle) {
    const key = generation + ':obstacle';
    if (key !== guidedKey && !replay) {
      guidedKey = key;
      setView('top');
      selectRobot(state.obstacle.robot);
    }
    get('guide-title').textContent = 'Dynamic factory obstacle';
    get('guide-copy').textContent = get('planning-state').textContent +
      '. Dashed red shows the previous route. Solid teal shows the host-planned detour. QNX continues supervising robot separation.';
    return;
  }
  if (!state.commands || cursor < 0) {
    get('guide-title').textContent = 'Guided walkthrough';
    get('guide-copy').textContent = 'Start the selected scenario to highlight observed safety decisions as they happen.';
    guidedKey = '';
    return;
  }
  if (!replay && run.phase === 'complete') {
    const episodes = frames.flatMap(frame => frame.events).filter(([event]) =>
      severityOf[event] !== 'info').length;
    const completed = state.trips.reduce((sum, count) => sum + count, 0);
    get('guide-title').textContent = runOutcome();
    get('guide-copy').textContent = completed + ' deliveries · ' + episodes + ' safety transitions · ' +
      state.contacts + ' simulated contact episodes. Replay to inspect any intervention.';
    return;
  }
  const frame = frames.slice(0, cursor + 1).findLast(sample => sample.events.length);
  const incident = frame?.events.find(([event]) => event === 'Independent guard STOP') ?? frame?.events.at(-1);
  if (!incident) return;
  const [name, affected] = incident;
  const key = generation + ':' + frame.index + ':' + name;
  if (key !== guidedKey) {
    guidedKey = key;
    guidedRobot = affected.length && affected.length < robots.length ? affected[0] : undefined;
    if (guidedRobot !== undefined) selectRobot(guidedRobot);
  }
  get('guide-title').textContent = guidedEvents[name] ?? name;
  const robot = guidedRobot ?? selected;
  if (state.status === 'ALL OK' && state.missions?.some(mission => mission.completed != null)) {
    const delivered = state.missions.filter(mission => mission.completed != null);
    const latest = delivered.reduce((a, b) => a.completed > b.completed ? a : b);
    const recovering = state.time - frame.time < 2 && frames.slice(0, cursor + 1).some(sample =>
      sample.events.some(([event]) => ['COLLISION STOP', 'WATCHDOG', 'MANUAL E-STOP', 'Independent guard STOP'].includes(event)));
    get('guide-title').textContent = recovering ? 'Safety recovery' : 'Fulfillment active';
    get('guide-copy').textContent = (recovering ? 'Fresh QNX commands restored. ' : '') +
      'Robot ' + tag(latest.robot) + ' unloaded package ' + latest.id +
      ' at its dispatch station. ' + delivered.length + ' deliveries verified so far.';
  } else {
    get('guide-copy').textContent = descriptions[name] + ' Robot ' + tag(robot) +
      ' · Requested ' + velocity(frame.requested[robot], frame.requestedAngular?.[robot]) +
      ' · Applied ' + velocity(frame.velocities[robot], frame.appliedAngular?.[robot]) + '.';
  }
}

function velocity(speed, angular) {
  if (angular) return 'Turn · ' + (angular * 180 / Math.PI).toFixed(0) + '°/s';
  if (!speed) return 'Hold · 0.00 m/s';
  return 'Forward · ' + speed.toFixed(2) + ' m/s';
}

function locationText([x, y]) {
  return x.toFixed(2) + ', ' + y.toFixed(2) + ' m';
}

let missionBoardKey = '';
function focusPackage(id) {
  focusedPackage = id;
  camera.follow = false;
  camera.panX = camera.panY = 0;
  get('focus').setAttribute('aria-pressed', 'false');
  setZoom(1.6);
  get('warehouse-title').scrollIntoView({block: 'start'});
}

function showMissions(state) {
  const missions = state.missions ?? state.inventoryPreview ?? [];
  const pending = missions.filter(mission => mission.state === 'Pending');
  const completed = missions.filter(mission => mission.state === 'Completed');
  const failed = missions.filter(mission => mission.state === 'Failed');
  packageRecords = state.inventory ?? state.packagesPreview ?? [];
  renderInventory(packageRecords, Object.keys(layout?.slots ?? {}).length, formatTime, locationText, focusPackage);
  const obstacle = state.obstacle;
  const rerouted = obstacle && obstacle.route.length > 0;
  const delivered = obstacle && packageRecords.some(({id, state}) => id === obstacle.package && state === 'Stored');
  get('planning-state').textContent = obstacle ?
    'Host aisle obstruction · R' + tag(obstacle.robot) +
    (rerouted ? ' rerouted · 1 replan · ' : ' route blocked · ') + obstacle.package +
    (delivered ? ' stored' : rerouted ? ' in transit' : ' waiting') : '';
  get('mission-counts').textContent = missions.length ?
    pending.length + ' pending · ' + (missions.length - pending.length - completed.length - failed.length) +
    ' active · ' + completed.length + ' delivered · ' + failed.length + ' failed' : 'Awaiting scenario';
  get('intersection').textContent = 'Intersection ' + (state.intersection == null ? '—' : 'reserved by R' + tag(state.intersection));
  get('delivery-time').textContent = 'Mean mission time ' + (completed.length ?
    (completed.reduce((sum, mission) => sum + mission.completed - mission.created, 0) / completed.length).toFixed(1) + ' s' : '—');
  get('utilization').textContent = 'Utilization ' + (state.elapsed > 0 ?
    Math.min(100, 100 * state.movingSeconds / (state.elapsed * robots.length)).toFixed(0) + '%' : '—');
  get('congestion-time').textContent = 'Traffic wait ' + (state.congestionSeconds === undefined ? '—' : state.congestionSeconds.toFixed(1) + ' s');
  const key = JSON.stringify(missions.map(mission => [mission.id, mission.pickup, mission.robot, mission.state, mission.completed, mission.reason]));
  if (key === missionBoardKey) return;
  missionBoardKey = key;
  const body = get('mission-list');
  body.replaceChildren();
  for (const mission of missions) {
    const row = body.insertRow();
    for (const value of [mission.id, mission.robot == null ? '—' : 'R' + tag(mission.robot),
      locationText(mission.pickup) + ' → ' + locationText(mission.delivery),
      mission.storage_bay ?? '—',
      mission.reason ? mission.state + ' · ' + mission.reason : mission.state,
      mission.completed == null ? '—' : formatTime(mission.completed)]) row.insertCell().textContent = value;
  }
}

function formatTime(seconds) {
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' +
    (seconds % 60).toFixed(1).padStart(4, '0');
}

function percentile(list, proportion) {
  if (!list.length) return null;
  const ordered = list.sort((a, b) => a - b);
  return ordered[Math.ceil(ordered.length * proportion) - 1];
}

const chartConfig = {
  separation: {title: 'Closest separation', unit: 'm'},
  throughput: {title: 'Fulfillment throughput', unit: 'deliveries/min'},
  trips: {title: 'Completed deliveries', unit: 'deliveries'},
  velocity: {title: 'Robot speed, applied and requested', unit: 'm/s'},
  events: {title: 'Safety transitions', unit: 'transitions'},
  policy: {title: 'Host route timing distribution', unit: 'µs'},
  turnaround: {title: 'UDP turnaround distribution', unit: 'ms'},
};
const chart = get('chart');
let chartSamples = [];
let chartCursor = -1;
let lastComparison = -1;

function saveComparison(state) {
  if (run.phase !== 'complete' || replay || lastComparison === generation || !state.trips || frames.length !== run.frameCount) return;
  const title = Array.from(get('scenario').options).find(option => option.value === run.scenario)?.textContent ?? run.scenario;
  const trips = state.trips.reduce((sum, count) => sum + count, 0);
  const events = frames.reduce((sum, frame) => sum + frame.events.filter(([event]) => severityOf[event] !== 'info').length, 0);
  lastComparison = generation;
  const row = get('comparisons').insertRow(0);
  for (const value of [title, trips, state.contacts, events]) row.insertCell().textContent = value;
  if (get('comparisons').rows.length > 8) get('comparisons').deleteRow(-1);
}

function describeChart(index) {
  const sample = chartSamples[index];
  const mode = get('chart-mode').value;
  const {title, unit} = chartConfig[mode];
  if (!sample) {
    get('chart-detail').textContent = title + ' · awaiting data. Route timing is measured on the host; UDP timing includes VM transport and host polling.';
    return;
  }
  get('chart-detail').textContent = sample.range
    ? title + ' · ' + sample.range + ' ' + unit + ' · ' + sample.y + ' samples'
    : title + ' · ' + formatTime(sample.x) + ' · ' + sample.y.toFixed(2) + ' ' + unit +
      (sample.request === undefined ? '' : ' · requested ' + sample.request.toFixed(2) + ' ' + unit);
}

function drawAnalytics(state) {
  const history = cursor < 0 ? [] : frames.slice(0, cursor + 1);
  const count = state.trips?.reduce((total, value) => total + value, 0);
  const assigned = state.missions?.length ?? 0;
  get('completion').textContent = assigned ? Math.round(100 * count / assigned) + '% · ' + count + '/' + assigned : '—';
  const window = Number(get('chart-window').value);
  const start = window ? Math.max(0, (state.time ?? 0) - window) : 0;
  const recent = history.filter(sample => sample.time >= start);
  const hostTiming = recent.filter(sample => !sample.held);
  const policy = percentile(hostTiming.map(frame => frame.policyUs), .95);
  const turnaround = percentile(hostTiming.map(frame => frame.rttMs).filter(value => value !== null), .95);
  get('policy').textContent = policy === null ? '—' : policy.toFixed(1) + ' µs';
  get('turnaround').textContent = turnaround === null ? '—' : turnaround.toFixed(1) + ' ms';
  const mode = get('chart-mode').value;
  const distribution = mode === 'policy' || mode === 'turnaround';
  if (distribution) {
    const values = hostTiming.map(frame => mode === 'policy' ? frame.policyUs : frame.rttMs)
      .filter(value => value !== null);
    const highest = Math.max(0, ...values);
    const step = highest ? highest / 12 : 0;
    chartSamples = step ? Array.from({length: 12}, (_, index) => ({
      x: index * step,
      y: 0,
      range: (index * step).toFixed(1) + '–' + ((index + 1) * step).toFixed(1),
    })) : [];
    for (const value of values) if (step) chartSamples[Math.min(11, Math.floor(value / step))].y++;
  } else {
    let transitions = 0;
    chartSamples = recent.map(frame => {
      const trips = frame.trips.reduce((total, value) => total + value, 0);
      transitions += frame.events.filter(([event]) => severityOf[event] !== 'info').length;
      let value = frame.nearest;
      if (mode === 'throughput') value = frame.elapsed > 0 ? trips * 60 / frame.elapsed : 0;
      if (mode === 'trips') value = trips;
      if (mode === 'velocity') value = Math.abs(frame.velocities[selected]);
      if (mode === 'events') value = transitions;
      const sample = {x: frame.time, y: value};
      if (mode === 'velocity') sample.request = Math.abs(frame.requested[selected]);
      return sample;
    });
  }
  const paint = chart.getContext('2d');
  const ratio = Math.min(devicePixelRatio || 1, 2);
  const w = chart.clientWidth, h = chart.clientHeight;
  if (!w || !h) return;
  if (chart.width !== Math.round(w * ratio) || chart.height !== Math.round(h * ratio)) {
    chart.width = Math.round(w * ratio);
    chart.height = Math.round(h * ratio);
  }
  paint.setTransform(ratio, 0, 0, ratio, 0, 0);
  paint.clearRect(0, 0, w, h);
  const length = Math.max(1, (state.time ?? 0) - start);
  const highest = Math.max(mode === 'separation' ? 2.5 : 1,
    ...chartSamples.map(sample => Math.max(sample.y, sample.request ?? 0)));
  const x = time => 34 + (w - 49) * (time - start) / length;
  const y = distance => h - 20 - (h - 32) * distance / highest;
  paint.font = '10px ui-monospace, monospace';
  const marks = mode === 'separation'
    ? [[0, '#536778'], [safety.FLEET_STOP_M, '#ff8292'], [safety.FLEET_SLOW_M, '#f8be6e']]
    : [[0, '#536778'], [highest, '#536778']];
  for (const [value, color] of marks) {
    if (value === undefined) continue;
    paint.fillStyle = paint.strokeStyle = color;
    paint.fillText(value.toFixed(1), 6, y(value) + 3);
    paint.beginPath();
    paint.moveTo(x(start), y(value));
    paint.lineTo(x(start + length), y(value));
    paint.stroke();
  }
  if (distribution) {
    const bar = (w - 49) / 12;
    paint.fillStyle = '#66c4af';
    chartSamples.forEach((sample, index) => paint.fillRect(34 + index * bar + 1, y(sample.y), bar - 2, y(0) - y(sample.y)));
  } else {
    function series(field, color, dash) {
      paint.beginPath();
      paint.strokeStyle = color;
      paint.lineWidth = 2;
      paint.setLineDash(dash);
      for (const [index, sample] of chartSamples.entries()) {
        if (index === 0) paint.moveTo(x(sample.x), y(sample[field]));
        else paint.lineTo(x(sample.x), y(sample[field]));
      }
      paint.stroke();
      paint.setLineDash([]);
    }
    if (mode === 'velocity') series('request', '#aebdd2', [4,4]);
    series('y', '#65e3c3', []);
    paint.fillStyle = '#9aabb8';
    paint.fillText(start.toFixed(1) + ' s', x(start), h - 6);
    paint.fillText((start + length).toFixed(1) + ' s', x(start + length) - 27, h - 6);
  }
  chartCursor = Math.min(chartCursor, chartSamples.length - 1);
  if (chartCursor >= 0) {
    const sample = chartSamples[chartCursor];
    const at = distribution ? 34 + (chartCursor + .5) * (w - 49) / 12 : x(sample.x);
    paint.fillStyle = '#fbedd6';
    paint.beginPath();
    paint.arc(at, y(sample.y), 3, 0, Math.PI * 2);
    paint.fill();
  }
  if (chartCursor >= 0) describeChart(chartCursor);
  else get('chart-detail').textContent = chartConfig[mode].title +
    (mode === 'velocity' ? ' · Solid line: applied. Dashed line: requested.' :
     mode === 'policy' ? ' · Local route computation, no learned policy.' :
     mode === 'turnaround' ? ' · Includes VM transport and host polling.' :
     mode === 'events' ? ' · Each recorded safety transition is counted once.' :
     ' · Live or recorded simulator measurements.');
}

chart.addEventListener('pointermove', event => {
  if (!view || !chartSamples.length) return;
  const fraction = Math.max(0, Math.min(1, (event.offsetX - 34) / (chart.clientWidth - 49)));
  const mode = get('chart-mode').value;
  const span = chartSamples.at(-1).x - chartSamples[0].x;
  const target = chartSamples[0].x + fraction * span;
  chartCursor = mode === 'policy' || mode === 'turnaround' ? Math.min(11, Math.floor(fraction * 12)) :
    chartSamples.reduce((best, sample, index) =>
      Math.abs(sample.x - target) < Math.abs(chartSamples[best].x - target) ? index : best, 0);
  drawAnalytics(view);
});
chart.addEventListener('pointerleave', () => {
  chartCursor = -1;
  if (view) drawAnalytics(view);
});
chart.addEventListener('keydown', event => {
  if (!['ArrowLeft','ArrowRight'].includes(event.key) || !chartSamples.length || !view) return;
  event.preventDefault();
  chartCursor = Math.max(0, Math.min(chartSamples.length - 1, chartCursor + (event.key === 'ArrowRight' ? 1 : -1)));
  drawAnalytics(view);
});
for (const id of ['chart-mode','chart-window']) get(id).addEventListener('change', () => {
  chartCursor = -1;
  if (view) drawAnalytics(view);
});
new ResizeObserver(() => { if (view) drawAnalytics(view); }).observe(chart);

function showEvents() {
  const list = get('events');
  const severity = get('severity').value;
  const robot = get('event-robot').value;
  const type = get('event-type').value;
  const window = Number(get('event-window').value);
  const events = frames.slice(0, cursor + 1).flatMap((frame, frameIndex) =>
    frame.events.map(([name, affected]) => ({name, affected, frame, frameIndex}))
  );
  const matches = events.filter(event => {
    const fleet = event.affected.length === 0 || event.affected.length === robots.length;
    if (window && event.frame.time < (view?.time ?? 0) - window) return false;
    if (type !== 'all' && type !== event.name) return false;
    if (severity !== 'all' && severity !== severityOf[event.name]) return false;
    if (robot === 'all') return true;
    if (robot === 'fleet') return fleet;
    return fleet || event.affected.includes(Number(robot));
  }).reverse().slice(0, 80);
  const key = JSON.stringify([generation, severity, robot, type, window,
    matches.map(event => [event.frame.index, event.name])]);
  if (key === incidentKey) return;
  incidentKey = key;
  const scrollTop = list.scrollTop;
  list.replaceChildren();
  if (!matches.length) {
    const item = document.createElement('li');
    item.className = 'incident muted';
    item.textContent = 'No matching safety events';
    list.append(item);
  }
  for (const {name, affected, frame, frameIndex} of matches) {
    const item = document.createElement('li');
    const stamp = document.createElement('time');
    const level = document.createElement('span');
    const copy = document.createElement('div');
    const title = document.createElement('button');
    const detail = document.createElement('small');
    const severity = severityOf[name] ?? 'info';
    item.className = 'incident';
    level.className = 'event-level ' + ({critical: 'stop', warning: 'slow', info: 'ok'})[severity];
    copy.className = 'event-copy';
    stamp.textContent = formatTime(frame.time);
    level.textContent = severity.toUpperCase();
    title.textContent = name;
    title.className = 'event-jump';
    title.type = 'button';
    detail.textContent = affected.length && affected.length < robots.length
      ? affected.map(index => 'R' + tag(index)).join(', ') + ' · ' + descriptions[name]
      : descriptions[name];
    const primary = affected.length && affected.length < robots.length ? affected[0] : null;
    title.addEventListener('click', () => {
      if (primary !== null) selectRobot(primary);
      if (run.phase === 'complete' || run.phase === 'failed' || replay) {
        replay = true;
        playback = false;
        cursor = frameIndex;
        showFrame(frame);
        syncControls();
      }
      const robot = primary ?? selected;
      const comparison = get('incident-detail');
      comparison.className = 'chart-note event-detail muted';
      comparison.hidden = false;
      comparison.textContent = formatTime(frame.time) + ' · ' + name + ' · R' + tag(robot) +
        ' · Requested ' + velocity(frame.requested[robot], frame.requestedAngular?.[robot]) + ' · ' + frame.commands[robot] +
        ' · Applied ' + velocity(frame.velocities[robot], frame.appliedAngular?.[robot]);
    });
    copy.append(title, detail);
    item.append(stamp, level, copy);
    list.append(item);
  }
  list.scrollTop = scrollTop;
}

function showFrame(state) {
  view = state;
  updateRobots(state);
  updateTrails();
  selectRobot(selected);
  const count = state.trips?.reduce((total, value) => total + value, 0);
  get('moving').textContent = !replay && run.phase === 'complete' ? '0 / ' + robots.length : state.velocities ? state.velocities.filter((speed, index) => speed || state.appliedAngular?.[index]).length + ' / ' + robots.length : '—';
  get('trips').textContent = count ?? '—';
  get('throughput').textContent = state.elapsed > 0 ? (count * 60 / state.elapsed).toFixed(1) : '—';
  get('contacts').textContent = state.contacts ?? '—';
  if (safety.UPSTREAM_CONTACT_M) get('contact-definition').textContent =
    'Under ' + safety.UPSTREAM_CONTACT_M.toFixed(2) + ' m center distance';
  get('distance').textContent = state.nearest === undefined ? '—' : state.nearest.toFixed(2) + ' m';
  get('elapsed').textContent = state.elapsed === undefined ? '—' : formatTime(state.elapsed);
  get('playhead').textContent = formatTime(state.time ?? 0);
  get('telemetry').textContent = state.telemetryPaused ? 'Telemetry interrupted'
    : state.held ? 'Motion held · safety live' : replay ? 'Recorded telemetry' : run.phase === 'live' ? 'Live simulator feed' : 'Awaiting scenario';
  get('scene-status').textContent = state.status ?? 'Standby';
  get('scene-status').className = 'overlay ' +
    ({critical: 'stop', warning: 'slow', info: 'ok'})[severityOf[state.status] ?? 'info'];
  showEvents();
  showMissions(state);
  drawAnalytics(state);
  saveComparison(state);
  showGuide(state);
  get('safety-health').textContent = state.status ?? 'Awaiting scenario';
  get('reply-age').textContent = 'Command reply ' + (state.replyAgeMs == null ? '—' : state.replyAgeMs.toFixed(0) + ' ms ago');
  get('lease-state').textContent = 'Lease ' + (state.leaseRemainingMs == null ? '—' : state.leaseRemainingMs.toFixed(0) + ' ms left');
  get('watchdog-state').textContent = 'Watchdog ' + (state.status === 'WATCHDOG' ? 'active' : '—');
  get('estop-state').textContent = 'E-stop ' + (state.status === 'MANUAL E-STOP' ? 'latched' : '—');
  get('guard-state').textContent = 'Guard ' + (state.guardSeen ? 'fallback recorded' : '—');
}

function runOutcome() {
  if (frames.length < run.frameCount) return 'Loading final frames';
  const latest = frames.at(-1);
  return latest?.missions?.length && latest.missions.every(({state}) => state === 'Completed')
    ? 'All orders stored' : 'Time limit reached';
}

function syncControls() {
  const stale = run.phase === 'live' && !run.paused && performance.now() - lastFrameAt > 1800;
  const status = {ready: run.lastOutcome ?? 'Ready', starting: 'Starting QNX', live: run.paused ? 'Motion paused' : 'QNX live',
    complete: run.nextRunSeconds == null ? runOutcome() : 'Repeats in ' + run.nextRunSeconds + ' s',
    failed: 'Run failed', resetting: 'Resetting'};
  get('connection').textContent = failures ? 'Disconnected' : stale ? 'Feed stale' : status[run.phase];
  get('connection').className = 'pill ' + (failures || run.phase === 'failed' ? 'stop' : stale ? 'slow' : 'ok');
  get('fleet').classList.toggle('stale', !replay && (failures > 0 || stale || run.phase === 'failed'));
  get('mode').textContent = replay ? 'REPLAY · QNX CAPTURE' : 'SIMULATION';
  if (failures || stale) get('telemetry').textContent = 'Last received frame';
  if (!replay && run.phase === 'complete') get('telemetry').textContent = runOutcome();
  if (!replay && run.phase === 'failed') get('telemetry').textContent = 'Run failed';
  const busy = ['starting', 'live', 'resetting'].includes(run.phase);
  get('scenario').disabled = busy || pending;
  get('repeat').disabled = pending || failures > 0;
  if (!pending) get('repeat').checked = run.repeat === true;
  get('start').disabled = busy || pending || failures > 0;
  get('reset').disabled = run.phase === 'ready' || run.phase === 'resetting' || pending;
  get('replay').disabled = busy || !frames.length;
  get('pause').disabled = (!replay && run.phase !== 'live') || pending;
  get('pause').textContent = (replay ? !playback : run.paused) ? 'Resume' : 'Pause';
  get('seek').disabled = busy || !frames.length;
  get('seek').max = Math.max(0, frames.length - 1);
  get('seek').value = Math.max(0, cursor);
  get('error').hidden = !run.message;
  get('error').textContent = run.message ?? '';
}

async function control(action) {
  pending = true;
  syncControls();
  try {
    const response = await fetch('/control/' + action, {method: 'POST',
      headers: {'X-Fleet-Demo': 'control'}, signal: AbortSignal.timeout(2500)});
    if (!response.ok) throw new Error('Control request was not accepted');
    if (action === 'reset' || action === get('scenario').value) {
      replay = false;
      playback = false;
    }
    if (action === 'pause' || action === 'resume') run.paused = action === 'pause';
    if (action === 'repeat-on' || action === 'repeat-off') run.repeat = action === 'repeat-on';
  } catch (error) {
    run.message = error.message;
  } finally {
    pending = false;
    syncControls();
  }
}

get('start').addEventListener('click', () => control(get('scenario').value));
get('repeat').addEventListener('change', event => control(event.target.checked ? 'repeat-on' : 'repeat-off'));
get('reset').addEventListener('click', () => control('reset'));
get('pause').addEventListener('click', () => {
  if (!replay) return control(run.paused ? 'resume' : 'pause');
  playback = !playback;
  if (playback) {
    if (cursor === frames.length - 1) cursor = 0;
    replayWall = performance.now();
    replayTime = frames[cursor].time;
  }
  syncControls();
});
get('replay').addEventListener('click', () => {
  replay = playback = true;
  cursor = 0;
  replayWall = performance.now();
  replayTime = frames[0].time;
  showFrame(frames[0]);
  syncControls();
});
get('seek').addEventListener('input', event => {
  replay = true;
  playback = false;
  cursor = Number(event.target.value);
  showFrame(frames[cursor]);
  syncControls();
});
get('severity').addEventListener('change', showEvents);
get('event-robot').addEventListener('change', showEvents);
get('event-type').addEventListener('change', showEvents);
get('event-window').addEventListener('change', showEvents);
get('guided').addEventListener('change', () => { if (view) showGuide(view); });

function advanceReplay(now) {
  if (playback && replay) {
    const playbackTime = replayTime + (now - replayWall) / 1000;
    const before = cursor;
    while (cursor + 1 < frames.length && frames[cursor + 1].time <= playbackTime) cursor++;
    if (cursor !== before) {
      showFrame(frames[cursor]);
      syncControls();
    }
    if (cursor === frames.length - 1) {
      playback = false;
      syncControls();
    }
  }
  requestAnimationFrame(advanceReplay);
}
requestAnimationFrame(advanceReplay);

async function refresh() {
  try {
    const response = await fetch('/state?generation=' + generation + '&after=' + frames.length,
      {cache: 'no-store', signal: AbortSignal.timeout(1600)});
    if (!response.ok) throw new Error('State unavailable');
    const state = await response.json();
    get('floor-seed').textContent = 'Layout seed ' + (state.seed ?? '—');
    safety = state.safety;
    if (!layout && state.layout) {
      layout = state.layout;
      [bounds.left, bounds.right, bounds.rear, bounds.front] = layout.bounds;
      sceneKey = '';
      const timingList = get('qnx-timing');
      timingList.replaceChildren();
      const captures = Array.isArray(state.timing) ? state.timing : [];
      for (const timing of captures) {
        const item = document.createElement('li');
        item.textContent = (timing.workers ? timing.workers + ' CPU workers' : 'Idle') +
        ' · ' + timing.run + ' · QEMU replay · ' + timing.samples +
        ' samples · period ' + (timing.periodNs / 1e6).toFixed(0) + ' ms · decision p99 ' +
        (timing.decisionP99Ns / 1e3).toFixed(1) + ' µs · jitter p99 ' +
        (timing.jitterP99Ns / 1e3).toFixed(1) + ' µs · ' + timing.misses + ' late by a full period';
        timingList.append(item);
      }
      if (!captures.length) {
        const item = document.createElement('li');
        item.textContent = 'No recorded QNX benchmark found.';
        timingList.append(item);
      }
    }
    failures = 0;
    const changed = generation !== state.generation;
    if (changed) {
      focusedPackage = null;
      generation = state.generation;
      playback = replay = false;
      frames = [];
      cursor = -1;
      get('incident-detail').hidden = true;
    }
    const phaseChanged = run.phase !== state.phase;
    run = state;
    if (state.frames.length > 0) {
      lastFrameAt = performance.now();
      frames.push(...state.frames);
    }
    if (!replay && (changed || phaseChanged || state.frames.length > 0 || !view)) {
      cursor = frames.length - 1;
      showFrame(frames[cursor] ?? {positions: state.positions, inventoryPreview: state.inventoryPreview, packagesPreview: state.packagesPreview});
    }
  } catch {
    failures++;
  } finally {
    syncControls();
    setTimeout(refresh, failures ? Math.min(3000, 250 * 2 ** failures) : 145);
  }
}
refresh();
