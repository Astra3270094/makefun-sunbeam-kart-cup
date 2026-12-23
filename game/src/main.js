// Sunbeam Kart Cup — a complete original kart racer.
// Eight karts, three laps of Bubble Bay: drift the hairpins, grab item boxes
// (Turbo Fizz, Bubble Shield, Soap Trap, Confetti Rocket), beat seven rivals
// to the chequered finish. Canvas 2D, no libraries, no network.
import { initAudio, setEngine, toggleMute, sfx } from './audio.js';

const cv = document.getElementById('game'), g = cv.getContext('2d');
const mini = document.getElementById('minimap'), mg = mini.getContext('2d');
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
const AUTOPILOT = params.has('autopilot');

// ---------- deterministic rng for decoration ----------
let seed = 1234567;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const rr = (a, b) => a + rnd() * (b - a);

// ---------- track: closed Catmull-Rom loop ----------
const CTRL = [
  [340, 820], [560, 430], [920, 310], [1260, 450], [1470, 260], [1860, 310],
  [2110, 570], [1970, 910], [2160, 1210], [1810, 1410], [1410, 1260],
  [1110, 1460], [760, 1360], [470, 1460], [270, 1160],
];
const TRACK_W = 210, SAMPLES_PER = 44;
const pts = [];
for (let i = 0; i < CTRL.length; i++) {
  const p0 = CTRL[(i - 1 + CTRL.length) % CTRL.length], p1 = CTRL[i];
  const p2 = CTRL[(i + 1) % CTRL.length], p3 = CTRL[(i + 2) % CTRL.length];
  for (let j = 0; j < SAMPLES_PER; j++) {
    const t = j / SAMPLES_PER, t2 = t * t, t3 = t2 * t;
    pts.push({
      x: 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
      y: 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
    });
  }
}
const N = pts.length;
let trackLen = 0;
for (let i = 0; i < N; i++) {
  const a = pts[i], b = pts[(i + 1) % N];
  a.s = trackLen;
  trackLen += Math.hypot(b.x - a.x, b.y - a.y);
  const prev = pts[(i - 1 + N) % N];
  let dx = b.x - prev.x, dy = b.y - prev.y;
  const m = Math.hypot(dx, dy) || 1; dx /= m; dy /= m;
  a.tx = dx; a.ty = dy; a.nx = -dy; a.ny = dx;
}
for (let i = 0; i < N; i++) { // curvature ahead, for AI braking
  const a = pts[i], b = pts[(i + 26) % N];
  a.curve = Math.abs(Math.atan2(b.ty, b.tx) - Math.atan2(a.ty, a.tx));
  if (a.curve > Math.PI) a.curve = 2 * Math.PI - a.curve;
}
const atS = s => pts[((Math.round(s / trackLen * N) % N) + N) % N];
const WORLD = { w: 2450, h: 1750 };

// ---------- racers ----------
const RACERS = [
  { name: 'YOU', color: '#e4572e', dark: '#a53c1c', helmet: '#ffcf3f' },
  { name: 'PIP', color: '#2a9d8f', dark: '#1c6e64', helmet: '#ffffff' },
  { name: 'MOMO', color: '#ef6f9c', dark: '#c24a76', helmet: '#ffe3ee' },
  { name: 'ZED', color: '#4361ee', dark: '#2c43b8', helmet: '#bcd0ff' },
  { name: 'LULU', color: '#f4a259', dark: '#c47a36', helmet: '#fff1dd' },
  { name: 'KOBO', color: '#7b5ea7', dark: '#5a4280', helmet: '#e3d7ff' },
  { name: 'TANSY', color: '#57a773', dark: '#3c7a52', helmet: '#eaffef' },
  { name: 'ROOK', color: '#4a4e69', dark: '#31344a', helmet: '#ffd6a5' },
];
const ITEMS = [
  { id: 'boost', icon: '🥤', name: 'TURBO FIZZ' },
  { id: 'shield', icon: '🫧', name: 'BUBBLE SHIELD' },
  { id: 'trap', icon: '🧼', name: 'SOAP TRAP' },
  { id: 'rocket', icon: '🎆', name: 'CONFETTI ROCKET' },
];
const LAPS = 3;
let karts = [], boxes = [], traps = [], rockets = [], particles = [], skids = [];
let state = 'menu'; // menu | count | race | done
let countT = 0, raceT = 0, cam = { x: 340, y: 820, z: 0.72 }, shake = 0;
let playerColor = RACERS[0].color;
const keys = {};
let mouseSteer = 0, mouseDown = false;

function makeKart(i, gridSlot) {
  const back = 90 + Math.floor(gridSlot / 2) * 92;
  const lat = (gridSlot % 2 === 0 ? -1 : 1) * 52;
  const p = atS(-back);
  return {
    i, name: RACERS[i].name, color: i === 0 ? playerColor : RACERS[i].color,
    dark: RACERS[i].dark, helmet: RACERS[i].helmet,
    x: p.x + p.nx * lat, y: p.y + p.ny * lat,
    ang: Math.atan2(p.ty, p.tx), speed: 0, idx: ((Math.round(-back / trackLen * N) % N) + N) % N,
    lap: 1, prog: -back - (gridSlot % 2) * 6, half: false, finished: false, finishT: 0,
    item: null, boostT: 0, shieldT: 0, spinT: 0, drift: 0, off: false,
    skill: i === 0 ? 1 : rr(0.86, 0.985), lane: rr(-58, 58), laneT: rr(2, 6),
    lapStart: 0, best: 0, aiItemT: rr(3, 9), wob: rr(0, 9),
  };
}

function resetRace() {
  seed = 987654;
  const order = [3, 1, 5, 0, 6, 2, 7, 4]; // player starts 4th on the grid
  karts = RACERS.map((_, i) => makeKart(i, order.indexOf(i)));
  boxes = [];
  for (const f of [0.045, 0.16, 0.34, 0.52, 0.7, 0.87])
    for (const lat of [-62, 0, 62]) {
      const p = atS(f * trackLen);
      boxes.push({ x: p.x + p.nx * lat, y: p.y + p.ny * lat, t: 0, spin: rr(0, 6) });
    }
  traps = []; rockets = []; particles = []; skids = [];
  raceT = 0; countT = 3.999; state = 'count';
  $('results').classList.add('hidden'); $('menu').classList.add('hidden');
  banner('READY…', 'Bubble Bay · 3 laps · 8 karts');
  updateHUD();
}

// ---------- helpers ----------
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }
function fmt(t) { if (!t) return '--:--'; const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + s.toFixed(1).padStart(4, '0'); }
function banner(big, sub = '') { $('banner').textContent = big; $('subbanner').textContent = sub; }
let toastT = 0;
function toast(msg) { const el = $('toast'); el.textContent = msg; el.style.opacity = 1; toastT = 2.2; }
const player = () => karts[0];
const standings = () => [...karts].sort((a, b) => (b.finished - a.finished) || (b.prog - a.prog));
const posOf = k => standings().indexOf(k) + 1;
const ordinal = n => n + (['th', 'st', 'nd', 'rd'][n] || 'th');

function nearestIdx(k) {
  let best = k.idx, bd = 1e18;
  for (let d = -46; d <= 46; d++) {
    const i = ((k.idx + d) % N + N) % N, p = pts[i];
    const dd = (p.x - k.x) ** 2 + (p.y - k.y) ** 2;
    if (dd < bd) { bd = dd; best = i; }
  }
  k.idx = best;
  return Math.sqrt(bd);
}

// ---------- items ----------
function giveItem(k) {
  const pos = posOf(k);
  const pool = pos <= 2 ? ['boost', 'shield', 'trap', 'boost']
    : pos >= 6 ? ['rocket', 'boost', 'rocket', 'shield']
    : ['boost', 'shield', 'trap', 'rocket'];
  k.item = ITEMS.find(it => it.id === pool[Math.floor(Math.random() * pool.length)]);
  if (k.i === 0) { sfx.pickup(); toast(k.item.icon + ' ' + k.item.name + '!'); }
}
function useItem(k) {
  if (!k.item || k.spinT > 0) return;
  const id = k.item.id; k.item = null;
  if (id === 'boost') { k.boostT = 1.7; if (k.i === 0) sfx.boost(); }
  if (id === 'shield') { k.shieldT = 7; if (k.i === 0) sfx.shield(); }
  if (id === 'trap') {
    traps.push({ x: k.x - Math.cos(k.ang) * 46, y: k.y - Math.sin(k.ang) * 46, owner: k.i, t: 0 });
    if (k.i === 0) sfx.click();
  }
  if (id === 'rocket') {
    const ahead = standings().filter(o => o !== k && o.prog > k.prog && !o.finished)
      .sort((a, b) => a.prog - b.prog)[0];
    rockets.push({ x: k.x + Math.cos(k.ang) * 40, y: k.y + Math.sin(k.ang) * 40, ang: k.ang, owner: k.i, target: ahead || null, t: 0 });
    if (k.i === 0) sfx.rocket();
  }
}
function hitKart(k, byRocket) {
  if (k.shieldT > 0) { k.shieldT = 0; burst(k.x, k.y, '#9be7ff', 16); if (k.i === 0) toast('🫧 Shield saved you!'); return; }
  k.spinT = 1.25; k.speed *= 0.25;
  burst(k.x, k.y, '#ffffff', 20);
  if (k.i === 0) { sfx.spin(); shake = 9; toast(byRocket ? '🎆 Rocket hit!' : '🧼 You slipped on soap!'); }
}
function burst(x, y, color, n, spd = 190) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = rr(spd * 0.3, spd);
    particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: rr(0.4, 0.9), color, r: rr(3, 7) });
  }
}

// ---------- driving ----------
function driveAI(k, dt) {
  k.laneT -= dt;
  if (k.laneT < 0) { k.laneT = rr(2.5, 6); k.lane = rr(-62, 62); }
  const look = 130 + Math.abs(k.speed) * 0.55;
  const p = atS(pts[k.idx].s + look);
  let tx = p.x + p.nx * k.lane, ty = p.y + p.ny * k.lane;
  for (const o of karts) { // gentle overtaking / avoidance
    if (o === k) continue;
    const dx = o.x - k.x, dy = o.y - k.y, d = Math.hypot(dx, dy);
    if (d < 95 && d > 1) { tx -= dx / d * 46; ty -= dy / d * 46; }
  }
  const want = Math.atan2(ty - k.y, tx - k.x);
  const diff = angDiff(want, k.ang);
  k.ang += clamp(diff, -2.5 * dt, 2.5 * dt) * clamp(Math.abs(k.speed) / 160, 0.25, 1);
  const curve = pts[(k.idx + 30) % N].curve;
  const gap = player().prog - k.prog; // rubber-band keeps the pack honest
  const band = clamp(1 + gap / 9000, 0.93, 1.09);
  let top = 468 * k.skill * band * (1 - clamp(curve * 1.15, 0, 0.52));
  if (k.off) top = Math.min(top, 215);
  if (k.boostT > 0) top = 640;
  k.speed += clamp(top - k.speed, -520 * dt, 300 * dt);
  k.drift = clamp(diff * 0.7, -0.5, 0.5);
  k.aiItemT -= dt;
  if (k.item && k.aiItemT < 0) { useItem(k); k.aiItemT = rr(4, 10); }
}

function drivePlayer(k, dt) {
  if (AUTOPILOT) return driveAI(k, dt);
  const up = keys.ArrowUp || keys.KeyW, down = keys.ArrowDown || keys.KeyS;
  let steer = (keys.ArrowLeft || keys.KeyA ? -1 : 0) + (keys.ArrowRight || keys.KeyD ? 1 : 0);
  if (mouseDown) steer = mouseSteer;
  const drifting = (keys.ShiftLeft || keys.ShiftRight) && Math.abs(steer) > 0 && k.speed > 240;
  const top = k.boostT > 0 ? 660 : k.off ? 225 : 492;
  if (up) k.speed += (k.boostT > 0 ? 460 : 335) * dt;
  else if (down) k.speed -= (k.speed > 30 ? 560 : 220) * dt;
  else k.speed -= k.speed * 0.55 * dt;
  k.speed = clamp(k.speed, -150, top + (k.speed > top ? -260 * dt * 4 : 0));
  if (k.speed > top) k.speed = Math.max(top, k.speed - 300 * dt);
  const grip = clamp(Math.abs(k.speed) / 210, 0, 1) * Math.sign(k.speed || 1);
  k.ang += steer * (drifting ? 3.1 : 2.25) * grip * dt;
  k.drift += ((drifting ? steer * 0.62 : steer * 0.18) - k.drift) * Math.min(1, dt * 9);
  if (drifting && Math.random() < 0.75) {
    skids.push({ x: k.x - Math.cos(k.ang) * 22, y: k.y - Math.sin(k.ang) * 22, t: 2.6 });
    particles.push({ x: k.x, y: k.y, vx: rr(-40, 40), vy: rr(-40, 40), t: 0.45, color: '#ffffff', r: rr(4, 9) });
    if (!k.driftBoost) k.driftBoost = 0;
    k.driftBoost += dt;
  } else if (k.driftBoost > 0.55) { k.boostT = Math.max(k.boostT, 0.85); sfx.boost(); toast('💨 Drift boost!'); k.driftBoost = 0; }
  else k.driftBoost = 0;
}

function stepKart(k, dt) {
  const distC = nearestIdx(k);
  k.off = distC > TRACK_W / 2 - 8;
  if (k.spinT > 0) { k.spinT -= dt; k.ang += 11 * dt; k.speed -= k.speed * 2.4 * dt; }
  else if (state === 'race' && !k.finished) (k.i === 0 ? drivePlayer : driveAI)(k, dt);
  else k.speed -= k.speed * 0.8 * dt;
  k.boostT = Math.max(0, k.boostT - dt);
  k.shieldT = Math.max(0, k.shieldT - dt);
  k.x += Math.cos(k.ang) * k.speed * dt;
  k.y += Math.sin(k.ang) * k.speed * dt;
  k.x = clamp(k.x, 30, WORLD.w - 30); k.y = clamp(k.y, 30, WORLD.h - 30);
  if (k.boostT > 0 && Math.random() < 0.9)
    particles.push({ x: k.x - Math.cos(k.ang) * 34, y: k.y - Math.sin(k.ang) * 34, vx: rr(-30, 30), vy: rr(-30, 30), t: 0.35, color: Math.random() < 0.5 ? '#ff9f1c' : '#ffe45e', r: rr(5, 11) });

  // lap / progress tracking through the start-finish line
  const s = pts[k.idx].s;
  if (s > trackLen * 0.45 && s < trackLen * 0.6) k.half = true;
  const prevProg = k.prog;
  k.prog = (k.lap - 1) * trackLen + s;
  if (state === 'race' && k.half && prevProg > k.prog + trackLen * 0.5) {
    k.half = false;
    const lapTime = raceT - k.lapStart;
    if (k.lap >= 1 && lapTime > 5) k.best = k.best ? Math.min(k.best, lapTime) : lapTime;
    k.lapStart = raceT;
    if (k.lap >= LAPS) {
      k.finished = true; k.finishT = raceT; k.prog = LAPS * trackLen + (8 - posOf(k));
      if (k.i === 0) finishRace();
      else if (posOf(k) === 1) toast('🏁 ' + k.name + ' finished first!');
    } else {
      k.lap++;
      if (k.i === 0) {
        sfx.lap();
        banner(k.lap === LAPS ? 'FINAL LAP!' : 'LAP ' + k.lap, 'Best lap ' + fmt(k.best));
        setTimeout(() => { if (state === 'race') banner(''); }, 1800);
      }
    }
    k.prog = (k.lap - 1) * trackLen + s;
  }
}

function finishRace() {
  state = 'done';
  const pos = posOf(player());
  sfx.fanfare();
  for (let i = 0; i < 5; i++) burst(player().x + rr(-160, 160), player().y + rr(-120, 120),
    ['#e4572e', '#ffcf3f', '#2a9d8f', '#ef6f9c', '#4361ee'][i], 42, 300);
  banner('');
  $('resultTitle').textContent = pos === 1 ? '🏆 YOU WIN THE SUNBEAM CUP!' : '🏁 YOU FINISHED ' + ordinal(pos).toUpperCase();
  $('resultTable').innerHTML = standings().map((k, i) =>
    `<tr class="${k.i === 0 ? 'me' : ''}"><td>${ordinal(i + 1)}</td>` +
    `<td><span style="display:inline-block;width:16px;height:16px;border-radius:4px;border:2px solid #123a4a;background:${k.color}"></span> ${k.name}</td>` +
    `<td>${k.finished ? fmt(k.finishT) : 'Lap ' + Math.min(k.lap, LAPS) + '/' + LAPS}</td>` +
    `<td>best ${fmt(k.best)}</td></tr>`).join('');
  setTimeout(() => $('results').classList.remove('hidden'), 1400);
}

function update(dt) {
  if (state === 'count') {
    const before = Math.ceil(countT);
    countT -= dt;
    const now = Math.ceil(countT);
    if (now !== before && now >= 1) { banner(String(now)); sfx.count(false); }
    if (countT <= 0) {
      state = 'race'; raceT = 0;
      karts.forEach(k => k.lapStart = 0);
      banner('GO! 🏁'); sfx.count(true);
      setTimeout(() => { if (state === 'race') banner(''); }, 1100);
    }
  }
  if (state === 'race' || state === 'done') raceT += dt;
  if (toastT > 0) { toastT -= dt; if (toastT <= 0) $('toast').style.opacity = 0; }

  for (const k of karts) stepKart(k, dt);
  // kart-vs-kart bumps
  for (let i = 0; i < karts.length; i++) for (let j = i + 1; j < karts.length; j++) {
    const a = karts[i], b = karts[j];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    if (d > 0.1 && d < 52) {
      const push = (52 - d) / 2, ux = dx / d, uy = dy / d;
      a.x -= ux * push; a.y -= uy * push; b.x += ux * push; b.y += uy * push;
      const rel = Math.abs(a.speed - b.speed);
      a.speed *= 0.94; b.speed *= 0.94;
      if (rel > 130 && (a.i === 0 || b.i === 0)) { sfx.bump(); shake = Math.max(shake, 4); }
    }
  }
  // item boxes
  for (const box of boxes) {
    if (box.t > 0) { box.t -= dt; continue; }
    for (const k of karts) {
      if (!k.item && Math.hypot(k.x - box.x, k.y - box.y) < 46) { giveItem(k); box.t = 6; burst(box.x, box.y, '#ffcf3f', 14, 150); break; }
    }
  }
  for (const tr of traps) {
    tr.t += dt;
    for (const k of karts) {
      if (k.i !== tr.owner && tr.t > 0.4 && Math.hypot(k.x - tr.x, k.y - tr.y) < 40) { hitKart(k, false); tr.t = 999; }
    }
  }
  traps = traps.filter(t => t.t < 25);
  for (const r of rockets) {
    r.t += dt;
    if (r.target && !r.target.finished) {
      const want = Math.atan2(r.target.y - r.y, r.target.x - r.x);
      r.ang += clamp(angDiff(want, r.ang), -3.4 * dt, 3.4 * dt);
    }
    r.x += Math.cos(r.ang) * 720 * dt; r.y += Math.sin(r.ang) * 720 * dt;
    particles.push({ x: r.x, y: r.y, vx: rr(-25, 25), vy: rr(-25, 25), t: 0.4, color: ['#ef6f9c', '#ffcf3f', '#7ed6c9'][Math.floor(Math.random() * 3)], r: rr(3, 6) });
    for (const k of karts) {
      if (k.i !== r.owner && Math.hypot(k.x - r.x, k.y - r.y) < 44) { hitKart(k, true); r.t = 99; }
    }
  }
  rockets = rockets.filter(r => r.t < 6);
  particles = particles.filter(p => (p.t -= dt) > 0);
  for (const p of particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.94; p.vy *= 0.94; }
  skids = skids.filter(s => (s.t -= dt) > 0);

  // camera follows the player, leaning into the heading
  const p = player();
  const lookX = p.x + Math.cos(p.ang) * 90, lookY = p.y + Math.sin(p.ang) * 90;
  cam.x += (lookX - cam.x) * Math.min(1, dt * 3.2);
  cam.y += (lookY - cam.y) * Math.min(1, dt * 3.2);
  const targetZ = state === 'count' ? 0.66 : 0.86;
  cam.z += (targetZ - cam.z) * Math.min(1, dt * 1.6);
  shake = Math.max(0, shake - dt * 26);
  setEngine(clamp(Math.abs(p.speed) / 660, 0, 1), state === 'race');
  updateHUD();
}

function updateHUD() {
  if (!karts.length) return;
  const p = player();
  $('lapNum').textContent = Math.min(p.lap, LAPS) + '/' + LAPS;
  $('posNum').textContent = ordinal(posOf(p));
  $('timeNum').textContent = fmt(raceT);
  $('bestNum').textContent = fmt(p.best);
  $('speedNum').textContent = Math.round(Math.abs(p.speed) * 0.32);
  $('itemIcon').textContent = p.item ? p.item.icon : '🎁';
  $('itemName').textContent = p.item ? p.item.name : 'ITEM';
  $('standings').innerHTML = standings().map((k, i) =>
    `<div class="${k.i === 0 ? 'me' : ''}"><span>${i + 1}</span><span class="dot" style="background:${k.color}"></span>${k.name}${k.finished ? ' 🏁' : ''}</div>`).join('');
}

// ---------- scenery (precomputed, deterministic) ----------
seed = 424242;
const trees = [], flowers = [], umbrellas = [], balloons = [];
function clearOfTrack(x, y, pad) {
  for (let i = 0; i < N; i += 6) {
    const p = pts[i];
    if ((p.x - x) ** 2 + (p.y - y) ** 2 < (TRACK_W / 2 + pad) ** 2) return false;
  }
  return true;
}
for (let i = 0; i < 900 && trees.length < 150; i++) {
  const x = rr(40, WORLD.w - 40), y = rr(40, WORLD.h - 40);
  if (clearOfTrack(x, y, 46)) trees.push({ x, y, r: rr(20, 38), hue: rr(0, 1) });
}
for (let i = 0; i < 1400 && flowers.length < 420; i++) {
  const x = rr(20, WORLD.w - 20), y = rr(20, WORLD.h - 20);
  if (clearOfTrack(x, y, 14)) flowers.push({ x, y, c: ['#ff8fab', '#ffd166', '#ffffff', '#c77dff'][Math.floor(rnd() * 4)] });
}
for (let i = 0; i < 300 && umbrellas.length < 26; i++) {
  const p = pts[Math.floor(rnd() * N)], side = rnd() < 0.5 ? -1 : 1, d = TRACK_W / 2 + rr(70, 150);
  const x = p.x + p.nx * side * d, y = p.y + p.ny * side * d;
  if (x > 40 && y > 40 && x < WORLD.w - 40 && y < WORLD.h - 40 && clearOfTrack(x, y, 40))
    umbrellas.push({ x, y, c: ['#ef476f', '#ffd166', '#06d6a0', '#118ab2'][Math.floor(rnd() * 4)] });
}
for (let i = 0; i < 14; i++) balloons.push({ x: rr(100, WORLD.w - 100), y: rr(80, WORLD.h - 80), c: ['#ef476f', '#ffd166', '#06d6a0', '#118ab2', '#c77dff'][i % 5], ph: rr(0, 9) });
const tireStacks = [];
for (let i = 0; i < N; i += 30) {
  const p = pts[i];
  if (p.curve > 0.16) for (const side of [-1, 1])
    tireStacks.push({ x: p.x + p.nx * side * (TRACK_W / 2 + 24), y: p.y + p.ny * side * (TRACK_W / 2 + 24) });
}

// ---------- drawing ----------
function pathTrack(ctx) {
  ctx.beginPath();
  pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
  ctx.closePath();
}
function drawWorld(t) {
  // sea + sand + grass island
  g.fillStyle = '#37b8c9'; g.fillRect(cam.x - 1100, cam.y - 800, 2200, 1600);
  g.fillStyle = 'rgba(255,255,255,0.18)';
  for (let i = 0; i < 26; i++) {
    const x = ((i * 397 + t * 14) % (WORLD.w + 300)) - 150, y = (i * 271) % WORLD.h;
    g.beginPath(); g.ellipse(x, y, 60, 9, 0, 0, 7); g.fill();
  }
  g.fillStyle = '#f7dc9a'; roundRectPath(46, 46, WORLD.w - 92, WORLD.h - 92, 190); g.fill();
  g.fillStyle = '#69c24f'; roundRectPath(120, 120, WORLD.w - 240, WORLD.h - 240, 150); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.07)';
  for (let x = 120; x < WORLD.w - 120; x += 150) g.fillRect(x, 120, 75, WORLD.h - 240);
  for (const f of flowers) { g.fillStyle = f.c; g.beginPath(); g.arc(f.x, f.y, 4.5, 0, 7); g.fill(); }

  // track: kerbs, asphalt, edge lines, centre dashes
  g.lineJoin = g.lineCap = 'round';
  pathTrack(g); g.strokeStyle = '#e4572e'; g.lineWidth = TRACK_W + 34; g.stroke();
  pathTrack(g); g.strokeStyle = '#fff8e6'; g.lineWidth = TRACK_W + 34;
  g.setLineDash([46, 46]); g.stroke(); g.setLineDash([]);
  pathTrack(g); g.strokeStyle = '#454b5c'; g.lineWidth = TRACK_W; g.stroke();
  pathTrack(g); g.strokeStyle = '#525a6e'; g.lineWidth = TRACK_W - 46; g.stroke();
  pathTrack(g); g.strokeStyle = 'rgba(255,248,230,0.85)'; g.lineWidth = 5;
  g.setLineDash([34, 40]); g.stroke(); g.setLineDash([]);
  for (const s of skids) {
    g.fillStyle = `rgba(20,20,28,${clamp(s.t / 2.6, 0, 1) * 0.5})`;
    g.beginPath(); g.arc(s.x, s.y, 7, 0, 7); g.fill();
  }

  // start/finish chequer + grid slots + gantry
  const sp = pts[0];
  drawGantry(atS(58), t);
  g.save(); g.translate(sp.x, sp.y); g.rotate(Math.atan2(sp.ty, sp.tx));
  const cell = TRACK_W / 8;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 8; c++) {
    g.fillStyle = (r + c) % 2 ? '#123a4a' : '#ffffff';
    g.fillRect(-cell * 0.75 + r * cell * 0.5, -TRACK_W / 2 + c * cell, cell * 0.5, cell);
  }
  g.restore();
  for (let slot = 0; slot < 8; slot++) {
    const back = 90 + Math.floor(slot / 2) * 92, lat = (slot % 2 ? 1 : -1) * 52;
    const p = atS(-back);
    g.save(); g.translate(p.x + p.nx * lat, p.y + p.ny * lat); g.rotate(Math.atan2(p.ty, p.tx));
    g.strokeStyle = 'rgba(255,248,230,0.9)'; g.lineWidth = 4;
    g.strokeRect(-34, -24, 68, 48); g.restore();
  }
  drawGrandstand(t);

  for (const ts of tireStacks) {
    for (let i = 0; i < 3; i++) {
      g.fillStyle = i % 2 ? '#fff8e6' : '#e4572e';
      g.beginPath(); g.arc(ts.x, ts.y - i * 7, 17 - i * 2, 0, 7); g.fill();
      g.fillStyle = '#2b2f3a'; g.beginPath(); g.arc(ts.x, ts.y - i * 7, 8 - i, 0, 7); g.fill();
    }
  }
  for (const u of umbrellas) {
    g.fillStyle = 'rgba(0,0,0,0.15)'; g.beginPath(); g.ellipse(u.x + 8, u.y + 10, 34, 12, 0, 0, 7); g.fill();
    for (let i = 0; i < 8; i++) {
      g.fillStyle = i % 2 ? '#ffffff' : u.c;
      g.beginPath(); g.moveTo(u.x, u.y);
      g.arc(u.x, u.y, 36, i * Math.PI / 4, (i + 1) * Math.PI / 4); g.fill();
    }
    g.fillStyle = '#123a4a'; g.beginPath(); g.arc(u.x, u.y, 4, 0, 7); g.fill();
  }
  for (const tr of trees) {
    g.fillStyle = 'rgba(0,0,0,0.16)'; g.beginPath(); g.ellipse(tr.x + 10, tr.y + 14, tr.r, tr.r * 0.42, 0, 0, 7); g.fill();
    g.fillStyle = '#7a4a21'; g.fillRect(tr.x - 4, tr.y - 4, 8, 16);
    const greens = ['#2e933c', '#3fa34d', '#57b25e'];
    for (let i = 0; i < 3; i++) {
      g.fillStyle = greens[i];
      g.beginPath(); g.arc(tr.x + (i - 1) * tr.r * 0.42, tr.y - i * tr.r * 0.3, tr.r * (0.78 - i * 0.14), 0, 7); g.fill();
    }
    g.fillStyle = 'rgba(255,255,255,0.25)';
    g.beginPath(); g.arc(tr.x - tr.r * 0.3, tr.y - tr.r * 0.55, tr.r * 0.3, 0, 7); g.fill();
  }
  // item boxes: glowing rotating gift cubes
  for (const box of boxes) {
    if (box.t > 0) continue;
    const bob = Math.sin(t * 3 + box.spin) * 5;
    g.save(); g.translate(box.x, box.y + bob); g.rotate(Math.sin(t * 2 + box.spin) * 0.35);
    g.fillStyle = 'rgba(255,207,63,0.35)'; g.beginPath(); g.arc(0, 0, 40, 0, 7); g.fill();
    g.fillStyle = '#ffcf3f'; roundRectPath(-24, -24, 48, 48, 10); g.fill();
    g.lineWidth = 4; g.strokeStyle = '#123a4a'; g.stroke();
    g.fillStyle = '#e4572e'; g.fillRect(-24, -6, 48, 12); g.fillRect(-6, -24, 12, 48);
    g.fillStyle = '#ffffff'; g.font = '900 30px Trebuchet MS'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('?', 0, 2);
    g.restore();
  }
  for (const tr of traps) {
    g.save(); g.translate(tr.x, tr.y);
    g.fillStyle = 'rgba(155,231,255,0.75)';
    for (const [x, y, r] of [[0, 0, 20], [-16, 8, 13], [16, 9, 14], [2, -14, 12]]) {
      g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
      g.strokeStyle = '#ffffff'; g.lineWidth = 2.5; g.stroke();
    }
    g.font = '24px serif'; g.textAlign = 'center'; g.fillText('🧼', 0, 8);
    g.restore();
  }
  for (const r of rockets) {
    g.save(); g.translate(r.x, r.y); g.rotate(r.ang);
    g.fillStyle = '#ef476f'; g.beginPath(); g.moveTo(26, 0); g.lineTo(-14, -11); g.lineTo(-8, 0); g.lineTo(-14, 11); g.fill();
    g.fillStyle = '#ffffff'; g.beginPath(); g.arc(6, 0, 6, 0, 7); g.fill();
    g.fillStyle = '#ffcf3f'; g.beginPath(); g.moveTo(-12, 0); g.lineTo(-30, -6); g.lineTo(-24, 0); g.lineTo(-30, 6); g.fill();
    g.restore();
  }
  const sorted = [...karts].sort((a, b) => a.y - b.y);
  for (const k of sorted) drawKart(k, t);
  for (const p of particles) {
    g.globalAlpha = clamp(p.t * 1.8, 0, 1); g.fillStyle = p.color;
    g.beginPath(); g.arc(p.x, p.y, p.r, 0, 7); g.fill();
  }
  g.globalAlpha = 1;
  // drifting balloons with baskets
  for (const b of balloons) {
    const x = b.x + Math.sin(t * 0.24 + b.ph) * 46, y = b.y + Math.cos(t * 0.19 + b.ph) * 30;
    g.fillStyle = 'rgba(0,0,0,0.13)'; g.beginPath(); g.ellipse(x + 34, y + 66, 30, 11, 0, 0, 7); g.fill();
    for (let i = 0; i < 5; i++) {
      g.fillStyle = i % 2 ? '#ffffff' : b.c;
      g.beginPath(); g.ellipse(x, y, 34, 40, 0, Math.PI * (0.5 + i / 5), Math.PI * (0.5 + (i + 1) / 5)); g.fill();
      g.beginPath(); g.ellipse(x, y, 34, 40, 0, -Math.PI * (0.5 + i / 5), -Math.PI * (0.5 + (i + 1) / 5)); g.fill();
    }
    g.strokeStyle = '#7a4a21'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(x - 13, y + 34); g.lineTo(x - 9, y + 52); g.moveTo(x + 13, y + 34); g.lineTo(x + 9, y + 52); g.stroke();
    g.fillStyle = '#a9713a'; g.fillRect(x - 11, y + 52, 22, 15);
  }
}
function roundRectPath(x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function drawGantry(sp, t) {
  g.save(); g.translate(sp.x, sp.y); g.rotate(Math.atan2(sp.ty, sp.tx));
  for (const side of [-1, 1]) {
    g.fillStyle = '#123a4a'; g.fillRect(-9, side * (TRACK_W / 2 + 26) - 9, 18, 18);
    g.fillStyle = '#ffcf3f'; g.beginPath(); g.arc(0, side * (TRACK_W / 2 + 26), 13, 0, 7); g.fill();
  }
  g.fillStyle = '#123a4a'; g.fillRect(-13, -TRACK_W / 2 - 30, 26, TRACK_W + 60);
  g.fillStyle = '#fffbeb'; g.fillRect(-10, -TRACK_W / 2 - 26, 20, TRACK_W + 52);
  g.save(); g.rotate(Math.PI / 2);
  g.fillStyle = '#e4572e'; g.font = '900 25px Trebuchet MS'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('☀ SUNBEAM KART CUP 🏁', 0, 1);
  g.restore();
  // start lights
  const lit = state === 'count' ? Math.ceil(countT) : 0;
  for (let i = 0; i < 3; i++) {
    g.fillStyle = state === 'race' || state === 'done' ? '#57b25e' : (3 - i <= lit ? '#e4572e' : '#8a8f98');
    g.beginPath(); g.arc(30, -34 + i * 34, 13, 0, 7); g.fill();
    g.lineWidth = 3; g.strokeStyle = '#123a4a'; g.stroke();
  }
  g.restore();
}
function drawGrandstand(t) {
  const p = atS(-260), x = p.x + p.nx * -(TRACK_W / 2 + 120), y = p.y + p.ny * -(TRACK_W / 2 + 120);
  g.save(); g.translate(x, y); g.rotate(Math.atan2(p.ty, p.tx) + Math.PI / 2);
  g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(-128, -38, 268, 92);
  g.fillStyle = '#fffbeb'; g.fillRect(-135, -48, 270, 92);
  g.strokeStyle = '#123a4a'; g.lineWidth = 4; g.strokeRect(-135, -48, 270, 92);
  const cols = ['#e4572e', '#ffcf3f', '#2a9d8f', '#ef6f9c', '#4361ee', '#f4a259'];
  for (let row = 0; row < 4; row++) for (let i = 0; i < 22; i++) {
    g.fillStyle = cols[(i + row * 3) % 6];
    const bob = Math.sin(t * 6 + i * 1.7 + row) * 2.4;
    g.beginPath(); g.arc(-122 + i * 11.6, -32 + row * 19 + bob, 5.2, 0, 7); g.fill();
  }
  g.fillStyle = '#e4572e'; g.fillRect(-145, -72, 290, 26);
  g.fillStyle = '#ffffff'; g.font = '900 19px Trebuchet MS'; g.textAlign = 'center';
  g.fillText('★ BUBBLE BAY GRANDSTAND ★', 0, -53);
  g.restore();
}
function drawKart(k, t) {
  g.save(); g.translate(k.x, k.y);
  g.fillStyle = 'rgba(0,0,0,0.28)'; g.beginPath(); g.ellipse(5, 10, 40, 24, k.ang, 0, 7); g.fill();
  g.rotate(k.ang + k.drift * 0.55);
  // wheels
  g.fillStyle = '#22252e';
  for (const [x, y] of [[24, -24], [24, 24], [-24, -25], [-24, 25]]) {
    roundRectPath(x - 12, y - 8, 24, 16, 6); g.fill();
    g.fillStyle = '#c9ced6'; g.beginPath(); g.arc(x, y, 4.5, 0, 7); g.fill(); g.fillStyle = '#22252e';
  }
  // body
  g.fillStyle = k.dark; roundRectPath(-36, -23, 74, 46, 16); g.fill();
  g.fillStyle = k.color; roundRectPath(-34, -21, 70, 42, 15); g.fill();
  g.beginPath(); g.moveTo(20, -17); g.lineTo(48, -7); g.lineTo(48, 7); g.lineTo(20, 17); g.closePath(); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(-6, -21, 10, 42);
  g.fillStyle = k.dark; roundRectPath(-44, -27, 12, 54, 5); g.fill(); // spoiler
  g.fillStyle = '#fff8e6'; g.beginPath(); g.arc(44, -9, 5, 0, 7); g.arc(44, 9, 5, 0, 7); g.fill();
  // seat + driver
  g.fillStyle = '#2b2f3a'; roundRectPath(-24, -15, 30, 30, 9); g.fill();
  g.fillStyle = k.dark; g.beginPath(); g.arc(-8, 0, 14, 0, 7); g.fill();
  g.fillStyle = k.helmet; g.beginPath(); g.arc(-6, 0, 12.5, 0, 7); g.fill();
  g.fillStyle = k.color; g.fillRect(-17, -3.5, 22, 7);
  g.fillStyle = '#123a4a'; roundRectPath(1, -8, 9, 16, 4); g.fill(); // visor
  g.strokeStyle = '#2b2f3a'; g.lineWidth = 4;
  g.beginPath(); g.arc(13, 0, 9, -1.2, 1.2); g.stroke(); // steering wheel
  if (k.boostT > 0) {
    const fl = 26 + Math.sin(t * 40 + k.i) * 9;
    g.fillStyle = '#ff9f1c'; g.beginPath(); g.moveTo(-38, -8); g.lineTo(-38 - fl, 0); g.lineTo(-38, 8); g.fill();
    g.fillStyle = '#ffe45e'; g.beginPath(); g.moveTo(-38, -4); g.lineTo(-38 - fl * 0.6, 0); g.lineTo(-38, 4); g.fill();
  }
  g.restore();
  if (k.shieldT > 0) {
    g.fillStyle = 'rgba(155,231,255,0.32)'; g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 3;
    g.beginPath(); g.arc(k.x, k.y, 52 + Math.sin(t * 5) * 3, 0, 7); g.fill(); g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.75)'; g.beginPath(); g.arc(k.x - 18, k.y - 20, 10, 0, 7); g.fill();
  }
  if (k.spinT > 0) {
    g.font = '26px serif'; g.textAlign = 'center';
    g.fillText('💫', k.x, k.y - 46 + Math.sin(t * 9) * 3);
  }
  // name tag + player marker
  g.font = '900 15px Trebuchet MS'; g.textAlign = 'center';
  const w = g.measureText(k.name).width + 16;
  g.fillStyle = k.i === 0 ? '#e4572e' : 'rgba(18,58,74,0.78)';
  roundRectPath(k.x - w / 2, k.y - 66, w, 21, 9); g.fill();
  g.fillStyle = '#ffffff'; g.fillText(k.name, k.x, k.y - 51);
  if (k.i === 0) {
    const bob = Math.sin(t * 5) * 4;
    g.fillStyle = '#ffcf3f'; g.strokeStyle = '#123a4a'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(k.x, k.y - 74 + bob); g.lineTo(k.x - 13, k.y - 94 + bob); g.lineTo(k.x + 13, k.y - 94 + bob);
    g.closePath(); g.fill(); g.stroke();
  }
}
function drawMinimap() {
  mg.clearRect(0, 0, 220, 150);
  const sx = 220 / WORLD.w, sy = 150 / WORLD.h;
  mg.beginPath();
  pts.forEach((p, i) => i ? mg.lineTo(p.x * sx, p.y * sy) : mg.moveTo(p.x * sx, p.y * sy));
  mg.closePath();
  mg.strokeStyle = '#454b5c'; mg.lineWidth = 9; mg.lineJoin = 'round'; mg.stroke();
  mg.strokeStyle = '#ffffff'; mg.lineWidth = 2; mg.setLineDash([4, 5]); mg.stroke(); mg.setLineDash([]);
  for (const k of karts) {
    mg.fillStyle = k.color; mg.strokeStyle = '#123a4a'; mg.lineWidth = 1.6;
    mg.beginPath(); mg.arc(k.x * sx, k.y * sy, k.i === 0 ? 6 : 4.4, 0, 7); mg.fill(); mg.stroke();
  }
}
let frame = 0;
function draw(t) {
  const W = cv.width, H = cv.height;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#37b8c9'; g.fillRect(0, 0, W, H);
  const shx = shake ? rr(-shake, shake) : 0, shy = shake ? rr(-shake, shake) : 0;
  g.translate(W / 2 + shx, H / 2 + shy);
  g.scale(cam.z, cam.z);
  g.translate(-cam.x, -cam.y);
  drawWorld(t);
  g.setTransform(1, 0, 0, 1, 0, 0);
  // soft vignette
  const grad = g.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.95);
  grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(18,58,74,0.20)');
  g.fillStyle = grad; g.fillRect(0, 0, W, H);
  if (frame++ % 3 === 0) drawMinimap();
}

// ---------- input ----------
addEventListener('keydown', e => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  keys[e.code] = true;
  initAudio();
  if (e.code === 'Space' && state === 'race') useItem(player());
  if (e.code === 'KeyM') toast(toggleMute() ? '🔇 Sound off' : '🔊 Sound on');
  if (e.code === 'KeyP' && (state === 'race' || state === 'paused')) {
    state = state === 'paused' ? 'race' : 'paused';
    banner(state === 'paused' ? '⏸ PAUSED' : '', state === 'paused' ? 'Press P to resume' : '');
  }
  if (e.code === 'KeyR' && state !== 'menu') resetRace();
  if (e.code === 'Enter' && state === 'menu') startFromMenu();
});
addEventListener('keyup', e => keys[e.code] = false);
cv.addEventListener('pointerdown', e => { initAudio(); mouseDown = true; mouseSteer = e.clientX < innerWidth / 2 ? -1 : 1; });
addEventListener('pointermove', e => { if (mouseDown) mouseSteer = e.clientX < innerWidth / 2 ? -1 : 1; });
addEventListener('pointerup', () => mouseDown = false);
cv.addEventListener('dblclick', () => { if (state === 'race') useItem(player()); });

const colorsEl = $('colors');
for (const c of ['#e4572e', '#2a9d8f', '#ef6f9c', '#4361ee', '#f4a259', '#7b5ea7']) {
  const d = document.createElement('div');
  d.className = 'swatch' + (c === playerColor ? ' sel' : '');
  d.style.background = c;
  d.onclick = () => {
    playerColor = c; initAudio(); sfx.click();
    [...colorsEl.children].forEach(el => el.classList.toggle('sel', el === d));
    if (karts.length) karts[0].color = c;
  };
  colorsEl.appendChild(d);
}
function startFromMenu() { initAudio(); sfx.click(); resetRace(); }
$('startBtn').onclick = startFromMenu;
$('againBtn').onclick = () => { initAudio(); resetRace(); };

// ---------- screenshot staging (?shot=grid|race|final|results) ----------
function placeKart(k, s, lat, speed) {
  const p = atS(s);
  k.x = p.x + p.nx * lat; k.y = p.y + p.ny * lat;
  k.ang = Math.atan2(p.ty, p.tx); k.speed = speed;
  k.idx = ((Math.round(s / trackLen * N) % N) + N) % N;
  k.prog = (k.lap - 1) * trackLen + pts[k.idx].s;
}
function stageShot(name) {
  resetRace();
  $('hint').style.display = 'none';
  if (name === 'grid') {
    state = 'count'; countT = 2.4; banner('2', 'Bubble Bay · 3 laps · 8 karts');
    cam = { x: 430, y: 760, z: 0.68 };
  } else if (name === 'race') {
    state = 'race'; raceT = 21.6; banner('');
    const base = trackLen * 0.185;
    const spots = [[0, -30, 470], [130, 34, 455], [70, -58, 462], [-80, 44, 440],
      [-160, -20, 448], [210, -8, 452], [-250, 30, 430], [300, 52, 458]];
    karts.forEach((k, i) => { k.lap = 2; placeKart(k, base + spots[i][0], spots[i][1], spots[i][2]); });
    player().boostT = 1.4; player().item = ITEMS[3]; player().best = 14.2;
    karts[1].shieldT = 5; karts[3].item = ITEMS[0];
    traps.push({ x: player().x - 190, y: player().y + 60, owner: 2, t: 2 });
    rockets.push({ x: player().x + 170, y: player().y - 130, ang: player().ang, owner: 5, target: karts[7], t: 1 });
    cam = { x: player().x + 70, y: player().y, z: 0.88 };
    toast('🎆 CONFETTI ROCKET!');
  } else if (name === 'final') {
    state = 'race'; raceT = 36.8;
    karts.forEach((k, i) => {
      k.lap = 3;
      placeKart(k, -40 - i * 95 + (i === 0 ? 130 : 0), (i % 2 ? 1 : -1) * 46, 480 - i * 14);
    });
    player().prog = 2 * trackLen + trackLen - 5;
    player().best = 13.9; player().boostT = 1.2;
    banner('FINAL LAP!', 'You lead the pack home!');
    cam = { x: 420, y: 780, z: 0.7 };
    for (let i = 0; i < 4; i++)
      burst(340 + rr(-150, 150), 820 + rr(-170, 170), ['#e4572e', '#ffcf3f', '#2a9d8f', '#ef6f9c'][i], 30, 260);
  } else if (name === 'results') {
    state = 'done'; raceT = 45.2;
    karts.forEach((k, i) => {
      k.lap = 3; k.finished = i < 5; k.finishT = 44.6 + i * 1.4; k.best = 13.8 + i * 0.4;
      placeKart(k, 60 - i * 80, (i % 2 ? 1 : -1) * 48, 120);
      k.prog = LAPS * trackLen - i * 10;
    });
    player().finished = true; player().finishT = 44.6; player().best = 13.8;
    banner('');
    $('resultTitle').textContent = '🏆 YOU WIN THE SUNBEAM CUP!';
    $('resultTable').innerHTML = standings().map((k, i) =>
      `<tr class="${k.i === 0 ? 'me' : ''}"><td>${ordinal(i + 1)}</td><td>${k.name}</td><td>${k.finished ? fmt(k.finishT) : 'Lap 3/3'}</td><td>best ${fmt(k.best)}</td></tr>`).join('');
    $('results').classList.remove('hidden');
    cam = { x: 430, y: 770, z: 0.68 };
  }
  updateHUD();
  window.__staged = name;
}

// ---------- boot + main loop ----------
resetRace();
state = 'menu';
banner('');
$('menu').classList.remove('hidden');
cam = { x: 470, y: 760, z: 0.62 };
if (SHOT) stageShot(SHOT);
if (AUTOPILOT && !SHOT) { resetRace(); state = 'race'; banner(''); }
window.__game = { get state() { return state; }, get lap() { return player().lap; },
  get pos() { return posOf(player()); }, get prog() { return player().prog; }, trackLen };

let last = performance.now(), simT = 0;
function loop(now) {
  requestAnimationFrame(loop);
  let dt = Math.min(0.05, (now - last) / 1000); last = now;
  simT += dt;
  if (state !== 'paused' && !SHOT) { const fast = Math.min(60, parseInt(params.get('fast') || '1', 10) || 1); for (let i = 0; i < fast; i++) update(dt); }
  else if (SHOT) { // staged scene: gentle particle drift only
    particles = particles.filter(p => (p.t -= dt * 0.4) > 0);
    for (const p of particles) { p.x += p.vx * dt * 0.4; p.y += p.vy * dt * 0.4; }
  }
  draw(simT);
}
requestAnimationFrame(loop);
