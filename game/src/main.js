// Comet Cove Kart Cup — an original sunset kart racer.
// Eight karts, three laps of a harbour circuit, item boxes, boost pads,
// drift boosts and a finish line you can cross first. Pure canvas 2D
// pseudo-3D: the road is projected segment by segment, every kart, palm
// and lantern is drawn with paths, and every sound is synthesised.

import { SEG_LEN, ROAD_W, buildTrack, minimapPoints, cornerAt, clamp, lerp, makeRng } from './track.js';
import { SoundBank } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const sound = new SoundBank();

let W = 1280, H = 900, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 1.6);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- constants
const CAM_H = 1180;
const CAM_DEPTH = 0.84;                    // ~100 degree field of view
const PLAYER_Z = CAM_H * CAM_DEPTH;
const DRAW_DIST = 150;                     // segments drawn ahead
const FOG_DENSITY = 4.2;
const MAX_SPEED = SEG_LEN * 60;            // 12,000 units/s
const BOOST_SPEED = MAX_SPEED * 1.28;
const ACCEL = MAX_SPEED / 3.4;
const BRAKE = -MAX_SPEED * 0.9;
const DECEL = -MAX_SPEED / 6;
const OFFROAD_LIMIT = MAX_SPEED * 0.34;
const OFFROAD_DECEL = -MAX_SPEED * 0.85;
const CENTRIFUGAL = 0.30;
const TOTAL_LAPS = 3;
const START_SEG = 4;

const segments = buildTrack(7);
const TRACK_LEN = segments.length * SEG_LEN;
const mapPts = minimapPoints(segments);
const START_DIST = START_SEG * SEG_LEN;

const RACERS = [
  { name: 'You', body: '#ffb02e', trim: '#e4572e', helmet: '#fff3d6', skin: '#f2b183' },
  { name: 'Mira', body: '#ff5d73', trim: '#8e2a4a', helmet: '#ffe3ec', skin: '#8d5a3b' },
  { name: 'Jun', body: '#2ec4b6', trim: '#16697a', helmet: '#e0fbfc', skin: '#f2c29b' },
  { name: 'Pippa', body: '#9b5de5', trim: '#5a189a', helmet: '#f1e4ff', skin: '#6b4226' },
  { name: 'Sol', body: '#f15bb5', trim: '#9d2c6e', helmet: '#fff0f7', skin: '#c68642' },
  { name: 'Bram', body: '#4361ee', trim: '#1d2a6e', helmet: '#dbe4ff', skin: '#e8b08a' },
  { name: 'Wren', body: '#80b918', trim: '#386641', helmet: '#f4ffd8', skin: '#f2b183' },
  { name: 'Kaito', body: '#00b4d8', trim: '#023e8a', helmet: '#e0f7ff', skin: '#d99a63' },
];

const ITEMS = {
  boost: { label: 'Comet Boost', glyph: '»', color: '#ff9f1c' },
  star: { label: 'Aurora Star', glyph: '★', color: '#ffe45e' },
  shield: { label: 'Bubble Shield', glyph: '◎', color: '#6ee7ff' },
  slick: { label: 'Ink Slick', glyph: '●', color: '#b8b8d9' },
};

// ------------------------------------------------------------------- state
const G = {
  mode: 'menu',           // menu | countdown | race | paused | finished
  time: 0,                // global clock for animation
  raceTime: 0,
  countdown: 0,
  countShown: 4,
  skyOffset: 0, hillOffset: 0,
  shake: 0,
  toast: '', toastT: 0,
  cornerName: '',
  particles: [],
  confetti: [],
  finishedAt: 0,
  demo: false,            // screenshot staging drives itself
  shotDrift: false,
  touchUI: typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches,
};

const player = {
  dist: START_DIST, x: 0, speed: 0, steerVis: 0,
  lap: 1, lapStart: 0, lapTimes: [], bestLap: Infinity,
  item: null, roulette: 0, rouletteGlyph: '?',
  boostT: 0, starT: 0, shieldT: 0, spinT: 0,
  drifting: false, driftDir: 0, driftCharge: 0,
  offroad: false, place: 8, finished: false, finishTime: 0,
  bumpCooldown: 0, padCooldown: 0,
};

let rivals = [];
function resetRace() {
  player.dist = START_DIST; player.x = 0; player.speed = 0;
  player.lap = 1; player.lapStart = 0; player.lapTimes = []; player.bestLap = Infinity;
  player.item = null; player.roulette = 0; player.boostT = 0; player.starT = 0;
  player.shieldT = 0; player.spinT = 0; player.drifting = false; player.driftCharge = 0;
  player.place = 8; player.finished = false; player.finishTime = 0;
  G.raceTime = 0; G.particles = []; G.confetti = []; G.shake = 0;
  G.cornerName = '';
  for (const seg of segments) { seg.slicks = []; for (const it of seg.items) { it.taken = false; it.respawn = 0; } }
  const rng = makeRng(99);
  rivals = RACERS.slice(1).map((r, i) => ({
    ...r,
    dist: START_DIST + (7 - i) * 780 + (i % 2) * 260,
    x: (i % 2 === 0 ? 0.38 : -0.38) + (rng() - 0.5) * 0.14,
    speed: 0,
    skill: 0.90 + rng() * 0.075,          // fraction of player top speed
    aggression: 0.4 + rng() * 0.6,
    phase: rng() * 6.28,
    wobble: 0.5 + rng() * 0.9,
    boostT: 0, spinT: 0, shieldT: 0,
    itemTimer: 6 + rng() * 14,
    finished: false, finishTime: 0, place: i + 1,
    lean: 0,
  }));
  updatePlaces();
}
resetRace();

// ------------------------------------------------------------------- input
const keys = {};
const touch = { left: false, right: false, gas: false, brake: false, drift: false };
let itemPressed = false;

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (e.repeat) return;
  keys[k] = true;
  sound.ensure();
  if (k === 'e' || k === 'enter' && G.mode === 'race') itemPressed = true;
  if (k === 'm') { const m = sound.toggleMute(); toast(m ? 'Sound off' : 'Sound on'); }
  if (k === 'p' || k === 'escape') togglePause();
  if (k === 'enter' || k === ' ') primaryAction();
  if (k === 'r' && G.mode === 'race') resetKart();
});
window.addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });

function input() {
  return {
    left: keys['arrowleft'] || keys['a'] || touch.left,
    right: keys['arrowright'] || keys['d'] || touch.right,
    gas: keys['arrowup'] || keys['w'] || touch.gas,
    brake: keys['arrowdown'] || keys['s'] || touch.brake,
    drift: keys['shift'] || keys[' '] || touch.drift,
  };
}

canvas.addEventListener('pointerdown', (e) => {
  sound.ensure();
  if (e.pointerType === 'touch') G.touchUI = true;
  const x = e.clientX, y = e.clientY;
  if (G.mode === 'menu' || G.mode === 'finished') { primaryAction(); return; }
  if (G.mode === 'paused') { togglePause(); return; }
  // On-screen buttons (drawn in drawTouchButtons) for touch/mouse.
  for (const b of touchButtons()) {
    if (Math.hypot(x - b.x, y - b.y) < b.r) {
      if (b.id === 'item') itemPressed = true;
      else if (b.id === 'pause') togglePause();
      else touch[b.id] = true;
      canvas.setPointerCapture(e.pointerId);
      return;
    }
  }
});
const clearTouch = () => { for (const k of Object.keys(touch)) touch[k] = false; };
canvas.addEventListener('pointerup', clearTouch);
canvas.addEventListener('pointercancel', clearTouch);

function touchButtons() {
  const r = Math.min(52, W * 0.055);
  return [
    { id: 'left', x: r + 26, y: H - r - 30, r, label: '◀' },
    { id: 'right', x: r * 3 + 44, y: H - r - 30, r, label: '▶' },
    { id: 'drift', x: W - r * 3 - 44, y: H - r - 30, r, label: 'DRIFT' },
    { id: 'gas', x: W - r - 26, y: H - r - 30, r: r * 1.12, label: 'GAS' },
    { id: 'brake', x: W - r - 26, y: H - r * 3 - 56, r: r * 0.86, label: '▼' },
    { id: 'item', x: r + 26, y: H - r * 3 - 56, r: r * 0.86, label: 'ITEM' },
    { id: 'pause', x: W - 44, y: 118, r: 26, label: '❚❚' },
  ];
}

function primaryAction() {
  sound.ensure();
  if (G.mode === 'menu' || G.mode === 'finished') startCountdown();
}
function startCountdown() {
  resetRace();
  G.mode = 'countdown';
  G.countdown = 3.4;
  G.countShown = 4;
  sound.stopMusic();
  announce('Race starting. Three laps, eight karts.');
}
function togglePause() {
  if (G.mode === 'race' || G.mode === 'countdown') {
    G.modeBeforePause = G.mode;
    G.mode = 'paused';
    sound.engine(0, false, false);
  } else if (G.mode === 'paused') {
    G.mode = G.modeBeforePause || 'race';
  }
}
function resetKart() {
  player.x = 0;
  player.speed = Math.min(player.speed, MAX_SPEED * 0.4);
  player.spinT = 0;
  toast('Back on the racing line');
}
function toast(msg, dur = 2.2) { G.toast = msg; G.toastT = dur; }
function announce(msg) { statusEl.textContent = msg; }

// ------------------------------------------------------------------ helpers
const segAt = (dist) => segments[((Math.floor(dist / SEG_LEN) % segments.length)
  + segments.length) % segments.length];
const wrapDist = (d) => ((d % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
function fmtTime(t) {
  if (!isFinite(t)) return '--:--.-';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}
const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];

function updatePlaces() {
  const all = [{ ref: player, dist: player.dist },
    ...rivals.map(r => ({ ref: r, dist: r.dist }))];
  all.sort((a, b) => b.dist - a.dist);
  all.forEach((e, i) => { e.ref.place = i + 1; });
  return all;
}

// ------------------------------------------------------------------ update
function update(dt) {
  G.time += dt;
  if (G.toastT > 0) G.toastT -= dt;
  G.shake = Math.max(0, G.shake - dt * 2.4);
  updateParticles(dt);
  sound.updateMusic(dt);

  if (G.mode === 'countdown') {
    G.countdown -= dt;
    const shown = Math.ceil(G.countdown - 0.4);
    if (shown !== G.countShown && shown >= 0 && shown <= 3) {
      G.countShown = shown;
      sound.countBeep(shown === 0);
      if (shown === 0) {
        G.mode = 'race';
        G.raceTime = 0;
        player.lapStart = 0;
        sound.startMusic();
        toast('GO!', 1.1);
        announce('Go! Lap 1 of 3.');
      }
    }
    // Karts creep and rev on the grid.
    for (const r of rivals) r.lean = Math.sin(G.time * 22 + r.phase) * 0.02;
    sound.engine(input().gas ? 0.45 : 0.14, false, true);
    return;
  }
  if (G.mode !== 'race') {
    if (G.mode === 'finished') updateConfetti(dt);
    sound.engine(0, false, false);
    return;
  }

  G.raceTime += dt;
  stepPlayer(dt);
  for (const r of rivals) stepRival(r, dt);
  collideKarts(dt);
  updatePlaces();

  // Corner name toast as new sections begin.
  const frac = wrapDist(player.dist) / TRACK_LEN;
  const corner = cornerAt(frac).name;
  if (corner !== G.cornerName) {
    if (G.cornerName && player.lap >= 1) toast(corner, 1.6);
    G.cornerName = corner;
  }

  // Item respawns.
  for (const seg of segments) {
    for (const it of seg.items) {
      if (it.taken && it.kind === 'box') {
        it.respawn -= dt;
        if (it.respawn <= 0) it.taken = false;
      }
    }
  }
  sound.engine(player.speed / MAX_SPEED, player.drifting && player.speed > MAX_SPEED * 0.3, true);
}

function stepPlayer(dt) {
  const inp = G.demo ? demoInput() : input();
  const seg = segAt(player.dist + PLAYER_Z);
  const speedFrac = player.speed / MAX_SPEED;

  player.boostT = Math.max(0, player.boostT - dt);
  player.starT = Math.max(0, player.starT - dt);
  player.shieldT = Math.max(0, player.shieldT - dt);
  player.bumpCooldown = Math.max(0, player.bumpCooldown - dt);
  player.padCooldown = Math.max(0, player.padCooldown - dt);

  const topSpeed = player.starT > 0 ? BOOST_SPEED * 1.04
    : player.boostT > 0 ? BOOST_SPEED : MAX_SPEED;

  if (player.spinT > 0) {
    player.spinT -= dt;
    player.speed = Math.max(0, player.speed - MAX_SPEED * 1.4 * dt);
  } else if (inp.gas) {
    player.speed += (player.boostT > 0 || player.starT > 0 ? ACCEL * 1.7 : ACCEL) * dt;
  } else if (inp.brake) {
    player.speed += BRAKE * dt;
  } else {
    player.speed += DECEL * dt;
  }
  if (player.boostT > 0 || player.starT > 0) {
    player.speed = Math.max(player.speed, BOOST_SPEED * 0.92);
  }
  player.offroad = Math.abs(player.x) > 1;
  if (player.offroad && player.speed > OFFROAD_LIMIT && player.starT <= 0) {
    player.speed += OFFROAD_DECEL * dt;
    if (Math.random() < 0.6) spawnDust();
  }
  player.speed = clamp(player.speed, 0, topSpeed);

  // Steering: sharper at speed, lazier when crawling.
  const steer = (inp.left ? -1 : 0) + (inp.right ? 1 : 0);
  const dx = dt * 2.35 * Math.min(1, speedFrac * 1.6 + 0.12);
  player.steerVis = lerp(player.steerVis, steer, Math.min(1, dt * 9));

  const wantDrift = inp.drift && steer !== 0 && speedFrac > 0.42 && player.spinT <= 0;
  if (wantDrift && !player.drifting) {
    player.drifting = true;
    player.driftDir = steer;
    player.driftCharge = 0;
  }
  if (player.drifting) {
    if (!inp.drift || speedFrac < 0.3) {
      // Release: cash the charge in as a boost.
      if (player.driftCharge > 0.85) { player.boostT = Math.max(player.boostT, 1.5); sound.boost(); toast('Drift boost!', 1.0); }
      else if (player.driftCharge > 0.4) { player.boostT = Math.max(player.boostT, 0.8); sound.boost(); }
      player.drifting = false;
      player.driftCharge = 0;
    } else {
      player.driftCharge = Math.min(1.4, player.driftCharge + dt);
      player.x += player.driftDir * dx * 1.25;
      spawnDriftSparks();
      player.speed = Math.max(player.speed - MAX_SPEED * 0.05 * dt, MAX_SPEED * 0.55);
    }
  }
  if (!player.drifting && player.spinT <= 0) player.x += steer * dx;

  // Centrifugal push flings you wide in fast corners.
  player.x -= dx * speedFrac * seg.curve * CENTRIFUGAL * (player.drifting ? 0.45 : 1);
  player.x = clamp(player.x, -2.6, 2.6);

  const prevLap = Math.floor((player.dist - START_DIST) / TRACK_LEN);
  player.dist += player.speed * dt;
  const newLap = Math.floor((player.dist - START_DIST) / TRACK_LEN);
  if (newLap > prevLap && !player.finished) onLapCrossed(newLap);

  checkPickups(seg);
  checkSlicks(seg, player, true);

  // Item roulette, then use.
  if (player.roulette > 0) {
    player.roulette -= dt;
    const glyphs = ['»', '★', '◎', '●', '?'];
    player.rouletteGlyph = glyphs[Math.floor(G.time * 14) % glyphs.length];
    if (player.roulette <= 0) {
      player.item = rollItem(player.place);
      sound.itemReady();
      toast(ITEMS[player.item].label + ' — press E', 1.8);
    }
  }
  if (itemPressed) { itemPressed = false; useItem(); }

  // Exhaust + boost flames.
  if (player.speed > 400 && Math.random() < 0.75) spawnExhaust();
  if ((player.boostT > 0 || player.starT > 0) && Math.random() < 0.9) spawnFlame();
}

function demoInput() {
  // Screenshot staging / attract driving: follow the racing line.
  const ahead = segAt(player.dist + PLAYER_Z + SEG_LEN * 14);
  const target = clamp(ahead.curve * 0.16, -0.72, 0.72);
  const steer = player.x < target - 0.06 ? 1 : player.x > target + 0.06 ? -1 : 0;
  return {
    left: steer < 0, right: steer > 0, gas: true, brake: false,
    drift: G.shotDrift && Math.abs(ahead.curve) > 1.2,
  };
}

function onLapCrossed(lapsDone) {
  const lapTime = G.raceTime - player.lapStart;
  if (lapsDone >= 1) {
    player.lapTimes.push(lapTime);
    player.bestLap = Math.min(player.bestLap, lapTime);
  }
  player.lapStart = G.raceTime;
  if (lapsDone >= TOTAL_LAPS) { finishRace(); return; }
  player.lap = lapsDone + 1;
  const final = player.lap === TOTAL_LAPS;
  toast(final ? 'FINAL LAP!' : `Lap ${player.lap} of ${TOTAL_LAPS}`, 2.0);
  sound.lapJingle(final);
  announce(final ? 'Final lap.' : `Lap ${player.lap}.`);
}

function finishRace() {
  player.finished = true;
  player.finishTime = G.raceTime;
  updatePlaces();
  for (const r of rivals) {
    if (!r.finished) {
      const remaining = (START_DIST + TOTAL_LAPS * TRACK_LEN) - r.dist;
      r.finishTime = G.raceTime + Math.max(0, remaining) / Math.max(3000, r.speed);
      r.finished = true;
    }
  }
  G.mode = 'finished';
  G.finishedAt = G.time;
  sound.stopMusic();
  sound.fanfare(player.place);
  sound.cheer(player.place <= 3);
  spawnConfetti();
  announce(`Finished ${ORDINAL[player.place - 1]} in ${fmtTime(player.finishTime)}.`);
}

function rollItem(place) {
  const r = Math.random();
  if (place >= 6) return r < 0.45 ? 'star' : r < 0.9 ? 'boost' : 'shield';
  if (place >= 3) return r < 0.5 ? 'boost' : r < 0.75 ? 'shield' : 'slick';
  return r < 0.45 ? 'shield' : r < 0.8 ? 'slick' : 'boost';
}

function useItem() {
  if (!player.item || G.mode !== 'race') return;
  const item = player.item;
  player.item = null;
  if (item === 'boost') { player.boostT = Math.max(player.boostT, 2.2); sound.boost(); }
  if (item === 'star') { player.starT = 6; sound.boost(); toast('Aurora Star!', 1.4); }
  if (item === 'shield') { player.shieldT = 14; sound.shieldUp(); }
  if (item === 'slick') {
    const seg = segAt(player.dist - SEG_LEN * 2);
    seg.slicks.push({ x: player.x, owner: 'you', born: G.time });
    if (seg.slicks.length > 3) seg.slicks.shift();
    sound.slickDrop();
    toast('Ink slick dropped', 1.2);
  }
}

function checkPickups(seg) {
  for (const it of seg.items) {
    if (it.taken) continue;
    if (Math.abs(player.x - it.x) > 0.34) continue;
    if (it.kind === 'box') {
      if (player.item || player.roulette > 0) continue;
      it.taken = true; it.respawn = 9;
      player.roulette = 0.85;
      sound.pickup();
      spawnSparkles();
    } else if (it.kind === 'pad' && player.padCooldown <= 0) {
      player.padCooldown = 0.6;
      player.boostT = Math.max(player.boostT, 1.15);
      sound.pad();
      spawnFlame();
    }
  }
}

function checkSlicks(seg, kart, isPlayer) {
  if (kart.spinT > 0) return;
  for (const slick of seg.slicks) {
    if (G.time - slick.born < 1.2) continue;
    if (isPlayer && slick.owner === 'you') continue;
    if (!isPlayer && slick.owner === kart.name) continue;
    if (Math.abs(kart.x - slick.x) > 0.3) continue;
    if (kart.starT > 0) continue;
    if (kart.shieldT > 0) {
      kart.shieldT = 0;
      if (isPlayer) { toast('Shield saved you!', 1.6); sound.shieldUp(); }
      seg.slicks = seg.slicks.filter(s => s !== slick);
      continue;
    }
    kart.spinT = 1.5;
    kart.speed *= 0.32;
    if (isPlayer) {
      G.shake = 0.7;
      sound.spinOut();
      toast('Spun out on ink!', 1.8);
    }
  }
}

function stepRival(r, dt) {
  r.boostT = Math.max(0, r.boostT - dt);
  r.shieldT = Math.max(0, r.shieldT - dt);
  const ahead = segAt(r.dist + SEG_LEN * 16);
  const here = segAt(r.dist);
  // Rubber-banding keeps the pack honest but beatable: trailing rivals
  // find a little pace, runaway leaders ease off a touch.
  const gap = r.dist - player.dist;
  const rubber = clamp(-gap / 26000, -0.045, 0.055);
  let target = MAX_SPEED * (r.skill + rubber);
  target *= 1 - Math.min(0.30, Math.abs(ahead.curve) * 0.055) * (1.15 - r.aggression * 0.4);
  if (r.boostT > 0) target = BOOST_SPEED * 0.97;
  if (r.spinT > 0) { r.spinT -= dt; target = MAX_SPEED * 0.16; }
  const accel = target > r.speed ? ACCEL * 0.82 : BRAKE * 0.55;
  r.speed = clamp(r.speed + accel * dt, 0, BOOST_SPEED);
  if (Math.abs(r.speed - target) < ACCEL * dt) r.speed = target;

  // Racing line: hug the inside, weave a little, dodge slicks late.
  let targetX = clamp(ahead.curve * 0.17, -0.75, 0.75)
    + Math.sin(G.time * r.wobble + r.phase) * 0.16;
  for (const slick of here.slicks) {
    if (Math.abs(r.x - slick.x) < 0.45) targetX = slick.x + (r.x >= slick.x ? 0.85 : -0.85);
  }
  const steerRate = 1.5 * dt * (r.spinT > 0 ? 0.2 : 1);
  r.lean = clamp((targetX - r.x) * 1.4, -1, 1);
  r.x += clamp(targetX - r.x, -steerRate, steerRate);
  r.x = clamp(r.x, -1.25, 1.25);

  r.dist += r.speed * dt;
  if (!r.finished && r.dist >= START_DIST + TOTAL_LAPS * TRACK_LEN) {
    r.finished = true;
    r.finishTime = G.raceTime;
  }
  checkSlicks(here, r, false);

  // Rivals use items too: boosts when behind, slicks when you tail them.
  r.itemTimer -= dt;
  if (r.itemTimer <= 0) {
    r.itemTimer = 9 + Math.random() * 16;
    const behindPlayer = player.dist - r.dist;
    if (behindPlayer > 400 && behindPlayer < 9000 && Math.random() < 0.65) {
      const seg = segAt(r.dist - SEG_LEN * 2);
      seg.slicks.push({ x: r.x, owner: r.name, born: G.time });
      if (seg.slicks.length > 3) seg.slicks.shift();
    } else if (gap < -1500) {
      r.boostT = 1.8;
    } else if (Math.random() < 0.4) {
      r.shieldT = 10;
    }
  }
}

function collideKarts(dt) {
  void dt;
  for (const r of rivals) {
    const dz = r.dist - player.dist;
    if (Math.abs(dz) > SEG_LEN * 1.15) continue;
    if (Math.abs(r.x - player.x) > 0.42) continue;
    if (player.starT > 0) {
      if (r.spinT <= 0) { r.spinT = 1.6; r.speed *= 0.3; sound.bump(); toast(`${r.name} spun!`, 1.2); }
      continue;
    }
    if (player.bumpCooldown > 0) continue;
    player.bumpCooldown = 0.5;
    const push = player.x <= r.x ? -1 : 1;
    player.x += push * 0.16;
    r.x -= push * 0.10;
    if (dz > 0 && player.speed > r.speed) player.speed = r.speed * 0.94;
    G.shake = Math.max(G.shake, 0.45);
    sound.bump();
  }
  // Rivals politely avoid stacking into each other.
  for (let i = 0; i < rivals.length; i++) {
    for (let j = i + 1; j < rivals.length; j++) {
      const a = rivals[i], b = rivals[j];
      if (Math.abs(a.dist - b.dist) < SEG_LEN && Math.abs(a.x - b.x) < 0.4) {
        const push = a.x <= b.x ? -1 : 1;
        a.x += push * 0.35 * dt * 4;
        b.x -= push * 0.35 * dt * 4;
      }
    }
  }
}

// ---------------------------------------------------------------- particles
function spawnParticle(p) {
  if (G.particles.length > 420) G.particles.shift();
  G.particles.push(p);
}
function kartScreenPos() { return { x: W / 2 + player.steerVis * 14, y: H * 0.90 }; }
function spawnExhaust() {
  const p = kartScreenPos();
  spawnParticle({ kind: 'smoke', x: p.x + (Math.random() < 0.5 ? -86 : 86), y: p.y + 26,
    vx: (Math.random() - 0.5) * 30, vy: 90 + Math.random() * 70,
    life: 0.45, maxLife: 0.45, size: 4 + Math.random() * 5 });
}
function spawnFlame() {
  const p = kartScreenPos();
  spawnParticle({ kind: 'flame', x: p.x + (Math.random() < 0.5 ? -86 : 86), y: p.y + 24,
    vx: (Math.random() - 0.5) * 40, vy: 300 + Math.random() * 160,
    life: 0.24, maxLife: 0.24, size: 6 + Math.random() * 6 });
}
function spawnDriftSparks() {
  const p = kartScreenPos();
  const col = player.driftCharge > 0.85 ? '#6ee7ff' : player.driftCharge > 0.4 ? '#ffb02e' : '#e8e8f2';
  for (let i = 0; i < 3; i++) {
    spawnParticle({ kind: 'spark', x: p.x + (Math.random() < 0.5 ? -78 : 78), y: p.y - 4,
      vx: -player.driftDir * (120 + Math.random() * 220), vy: -(40 + Math.random() * 130),
      life: 0.4, maxLife: 0.4, size: 3 + Math.random() * 3, color: col });
  }
}
function spawnDust() {
  const p = kartScreenPos();
  spawnParticle({ kind: 'dust', x: p.x + (Math.random() - 0.5) * 150, y: p.y,
    vx: (Math.random() - 0.5) * 160, vy: 40 + Math.random() * 90,
    life: 0.7, maxLife: 0.7, size: 12 + Math.random() * 16 });
}
function spawnSparkles() {
  for (let i = 0; i < 22; i++) {
    const a = Math.random() * 6.28;
    spawnParticle({ kind: 'spark', x: W / 2, y: H * 0.72,
      vx: Math.cos(a) * (90 + Math.random() * 180), vy: Math.sin(a) * 140 - 80,
      life: 0.6, maxLife: 0.6, size: 3.5, color: '#ffe45e' });
  }
}
function updateParticles(dt) {
  for (const p of G.particles) {
    p.life -= dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
    if (p.kind === 'spark') p.vy += 520 * dt;
    if (p.kind === 'smoke' || p.kind === 'dust') { p.size += 26 * dt; p.vy *= 0.96; }
  }
  G.particles = G.particles.filter(p => p.life > 0);
}
function spawnConfetti() {
  const colors = ['#ffb02e', '#ff5d73', '#2ec4b6', '#9b5de5', '#ffe45e', '#6ee7ff'];
  for (let i = 0; i < 190; i++) {
    G.confetti.push({
      x: Math.random() * W, y: -30 - Math.random() * H * 0.55,
      vx: (Math.random() - 0.5) * 90, vy: 130 + Math.random() * 190,
      rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 9,
      w: 7 + Math.random() * 8, h: 4 + Math.random() * 6,
      color: colors[i % colors.length],
    });
  }
}
function updateConfetti(dt) {
  for (const c of G.confetti) {
    c.x += (c.vx + Math.sin(G.time * 3 + c.rot) * 46) * dt;
    c.y += c.vy * dt;
    c.rot += c.vr * dt;
    if (c.y > H + 30) { c.y = -30; c.x = Math.random() * W; }
  }
}

// ------------------------------------------------------------------- render
const PALETTE = {
  skyTop: '#2b1055', skyMid: '#7597de', skyLow: '#ff9a5a', horizon: '#ffd29d',
  sun: '#fff3b0',
  farHill: '#5b4b8a', nearHill: '#3d5a45', sea: '#2a7f9e',
  grassA: '#3d9950', grassB: '#37904a',
  sandA: '#e8c07a', sandB: '#ddb269',
  roadA: '#4a4a58', roadB: '#43434f',
  rumbleA: '#e4572e', rumbleB: '#f6f1e7',
  lane: '#f6f1e7', fog: 'rgba(255,183,140,',
};

function project(p, cameraX, cameraY, cameraZ) {
  p.camera.x = (p.world.x || 0) - cameraX;
  p.camera.y = (p.world.y || 0) - cameraY;
  p.camera.z = (p.world.z || 0) - cameraZ;
  p.screen.scale = CAM_DEPTH / Math.max(1, p.camera.z);
  p.screen.x = Math.round(W / 2 + (p.screen.scale * p.camera.x * W) / 2);
  p.screen.y = Math.round(H / 2 - (p.screen.scale * p.camera.y * H) / 2);
  p.screen.w = Math.round((p.screen.scale * ROAD_W * W) / 2);
}

function polygon(x1, y1, x2, y2, x3, y3, x4, y4, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.lineTo(x4, y4);
  ctx.closePath(); ctx.fill();
}

function render() {
  // The camera trails the kart by PLAYER_Z; projecting from the kart
  // itself would make every rival loom twice its proper size.
  const cameraDist = player.dist - PLAYER_Z;
  const baseSeg = segAt(cameraDist);
  const basePct = wrapDist(cameraDist) % SEG_LEN / SEG_LEN;
  const playerSeg = segAt(player.dist + PLAYER_Z);
  const playerPct = wrapDist(player.dist + PLAYER_Z) % SEG_LEN / SEG_LEN;
  const playerY = lerp(playerSeg.p1.world.y, playerSeg.p2.world.y, playerPct);
  const maxy = H;

  ctx.save();
  if (G.shake > 0) {
    ctx.translate((Math.random() - 0.5) * G.shake * 15, (Math.random() - 0.5) * G.shake * 11);
  }

  drawSky(baseSeg, playerY);

  // Project the road ahead, accumulating curve offset like a real lens.
  let x = 0, dx = -(baseSeg.curve * basePct);
  const camX = player.x * ROAD_W;
  const camY = playerY + CAM_H;
  const camZ = wrapDist(cameraDist);
  for (let n = 0; n < DRAW_DIST; n++) {
    const seg = segments[(baseSeg.index + n) % segments.length];
    seg.looped = seg.index < baseSeg.index;
    seg.fog = Math.pow(n / DRAW_DIST, 2) * 0.92;
    seg.clip = maxy;
    const zOffset = seg.looped ? TRACK_LEN : 0;
    seg.p1.world.x = 0; seg.p2.world.x = 0;
    project(seg.p1, camX - x, camY, camZ - zOffset);
    project(seg.p2, camX - x - dx, camY, camZ - zOffset);
    x += dx;
    dx += seg.curve;
    seg._x1 = seg.p1.screen.x; seg._y1 = seg.p1.screen.y; seg._w1 = seg.p1.screen.w;
    seg._x2 = seg.p2.screen.x; seg._y2 = seg.p2.screen.y; seg._w2 = seg.p2.screen.w;
    seg._scale = seg.p1.screen.scale;
  }

  // Paint far to near so nearer tarmac (and its grass verge) overdraws
  // the distance; that overdraw is what hides road behind a crest.
  for (let n = DRAW_DIST - 1; n >= 0; n--) {
    const seg = segments[(baseSeg.index + n) % segments.length];
    seg._drawn = false;
    if (seg.p1.camera.z <= CAM_DEPTH || seg._y2 >= seg._y1) continue;
    drawSegment(seg);
    seg._drawn = true;
  }
  // Second pass far->near for sprites, items and karts sitting on segments.
  for (let n = DRAW_DIST - 1; n >= 0; n--) {
    const seg = segments[(baseSeg.index + n) % segments.length];
    if (seg.p1.camera.z <= CAM_DEPTH || !seg._drawn) continue;
    drawSegmentObjects(seg);
  }

  drawPlayerKart();
  drawParticles();
  ctx.restore();

  drawHUD();
  if (G.mode === 'menu') drawMenu();
  if (G.mode === 'countdown') drawCountdown();
  if (G.mode === 'paused') drawPaused();
  if (G.mode === 'finished') drawFinished();
  if ((G.mode === 'race' || G.mode === 'countdown') && G.touchUI) drawTouchButtons();
}

function drawSky(baseSeg, playerY) {
  const horizonY = H * 0.5 - clamp(playerY * 0.012, -40, 70);
  const grad = ctx.createLinearGradient(0, 0, 0, horizonY + H * 0.12);
  grad.addColorStop(0, PALETTE.skyTop);
  grad.addColorStop(0.42, '#7b5ea7');
  grad.addColorStop(0.72, PALETTE.skyLow);
  grad.addColorStop(1, PALETTE.horizon);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Sun with a soft halo, low over the cove.
  const sunX = W * 0.70 - (G.skyOffset % 1) * 30, sunY = horizonY - H * 0.16;
  const halo = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, H * 0.34);
  halo.addColorStop(0, 'rgba(255,243,176,0.95)');
  halo.addColorStop(0.25, 'rgba(255,190,110,0.55)');
  halo.addColorStop(1, 'rgba(255,160,90,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(sunX - H * 0.36, sunY - H * 0.36, H * 0.72, H * 0.72);
  ctx.fillStyle = PALETTE.sun;
  ctx.beginPath(); ctx.arc(sunX, sunY, H * 0.052, 0, 6.29); ctx.fill();

  // Stars fading in at the top of the dusk.
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  const starRng = makeRng(4242);
  for (let i = 0; i < 90; i++) {
    const sx = starRng() * W, sy = starRng() * H * 0.30;
    const tw = 0.4 + 0.6 * Math.abs(Math.sin(G.time * 1.7 + i));
    ctx.globalAlpha = tw * (1 - sy / (H * 0.34));
    ctx.fillRect(sx, sy, 2, 2);
  }
  ctx.globalAlpha = 1;

  // Clouds drift with the steering parallax.
  G.skyOffset += baseSeg.curve * (player.speed / MAX_SPEED) * 0.00022;
  drawClouds(horizonY);
  drawHills(horizonY, PALETTE.farHill, 0.30, H * 0.16, G.skyOffset * 0.5);
  // Sea glitter between the hills.
  ctx.fillStyle = PALETTE.sea;
  ctx.fillRect(0, horizonY - H * 0.015, W, H * 0.05);
  ctx.fillStyle = 'rgba(255,220,160,0.5)';
  for (let i = 0; i < 26; i++) {
    const gx = ((i * 173 + Math.sin(G.time * 2 + i) * 14) % W + W) % W;
    ctx.fillRect(gx, horizonY + (i % 5) * 7, 26 + (i % 4) * 12, 2.4);
  }
  drawHills(horizonY + H * 0.035, PALETTE.nearHill, 0.55, H * 0.10, G.skyOffset);

  // Ground base under everything the road does not cover.
  ctx.fillStyle = PALETTE.grassB;
  ctx.fillRect(0, horizonY + H * 0.035, W, H);
}

function drawClouds(horizonY) {
  const rng = makeRng(777);
  for (let i = 0; i < 11; i++) {
    const baseX = rng() * 1.4 - 0.2;
    const cy = H * (0.06 + rng() * 0.24);
    const s = 0.6 + rng() * 1.1;
    const cx = ((baseX - G.skyOffset * 0.24) % 1.4 + 1.4) % 1.4 * W - W * 0.2;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(255,205,190,0.85)' : 'rgba(255,235,225,0.8)';
    for (const [ox, oy, r] of [[0, 0, 46], [42, 8, 34], [-44, 10, 32], [14, -16, 30]]) {
      ctx.beginPath();
      ctx.ellipse(cx + ox * s, cy + oy * s, r * s * 1.5, r * s * 0.55, 0, 0, 6.29);
      ctx.fill();
    }
    void horizonY;
  }
}

function drawHills(horizonY, color, par, amp, offset) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, horizonY);
  for (let px = 0; px <= W; px += 24) {
    const t = px / W + offset * par;
    const y = horizonY - (Math.sin(t * 9.1) * 0.5 + Math.sin(t * 23.7 + 1.3) * 0.3
      + Math.sin(t * 4.3 + 4) * 0.55) * amp - amp * 0.4;
    ctx.lineTo(px, y);
  }
  ctx.lineTo(W, horizonY);
  ctx.closePath();
  ctx.fill();
}

function drawSegment(seg) {
  const { _x1: x1, _y1: y1, _w1: w1, _x2: x2, _y2: y2, _w2: w2 } = seg;
  const c = seg.color;
  const nearStart = seg.index < 3 || seg.index > segments.length - 3;
  // Verge: alternating grass, sandy near the harbour straight.
  ctx.fillStyle = nearStart ? (c ? PALETTE.sandA : PALETTE.sandB)
    : (c ? PALETTE.grassA : PALETTE.grassB);
  ctx.fillRect(0, y2, W, y1 - y2);
  // Rumble strips then tarmac.
  const r1 = w1 * 0.14, r2 = w2 * 0.14;
  polygon(x1 - w1 - r1, y1, x1 - w1, y1, x2 - w2, y2, x2 - w2 - r2, y2,
    c ? PALETTE.rumbleA : PALETTE.rumbleB);
  polygon(x1 + w1 + r1, y1, x1 + w1, y1, x2 + w2, y2, x2 + w2 + r2, y2,
    c ? PALETTE.rumbleA : PALETTE.rumbleB);
  polygon(x1 - w1, y1, x1 + w1, y1, x2 + w2, y2, x2 - w2, y2,
    c ? PALETTE.roadA : PALETTE.roadB);
  // Start/finish checker band.
  if (seg.index === START_SEG) {
    const cols = 10;
    for (let i = 0; i < cols; i++) {
      const fx1 = x1 - w1 + (2 * w1 * i) / cols, fx2 = x1 - w1 + (2 * w1 * (i + 1)) / cols;
      const gx1 = x2 - w2 + (2 * w2 * i) / cols, gx2 = x2 - w2 + (2 * w2 * (i + 1)) / cols;
      polygon(fx1, y1, fx2, y1, gx2, y2, gx1, y2, i % 2 ? '#f6f1e7' : '#23232e');
    }
  }
  // Lane dashes.
  if (c === 0) {
    for (const laneX of [-0.34, 0.34]) {
      const lw1 = w1 * 0.018, lw2 = w2 * 0.018;
      polygon(x1 + laneX * w1 - lw1, y1, x1 + laneX * w1 + lw1, y1,
        x2 + laneX * w2 + lw2, y2, x2 + laneX * w2 - lw2, y2, PALETTE.lane);
    }
  }
  // Boost pads: glowing chevrons painted on the tarmac.
  for (const it of seg.items) {
    if (it.kind !== 'pad') continue;
    const pulse = 0.65 + 0.35 * Math.sin(G.time * 7 - seg.index * 0.6);
    const pw1 = Math.min(w1 * 0.30, W * 0.17), pw2 = Math.min(w2 * 0.30, W * 0.17);
    const cx1 = x1 + it.x * w1, cx2 = x2 + it.x * w2;
    ctx.fillStyle = `rgba(46,196,182,${0.75 * pulse})`;
    polygon(cx1 - pw1, y1, cx1 + pw1, y1, cx2 + pw2, y2, cx2 - pw2, y2, ctx.fillStyle);
    ctx.fillStyle = `rgba(255,255,255,${0.8 * pulse})`;
    polygon(cx1 - pw1 * 0.55, y1, cx1, y1 - (y1 - y2) * 0.75, cx1 + pw1 * 0.55, y1,
      cx1, y1 - (y1 - y2) * 0.3, ctx.fillStyle);
  }
  // Ink slicks.
  for (const slick of seg.slicks) {
    const cx = x1 + slick.x * w1;
    const rx = w1 * 0.30, ry = Math.max(2, (y1 - y2) * 0.8);
    ctx.fillStyle = 'rgba(24,20,48,0.88)';
    ctx.beginPath(); ctx.ellipse(cx, y1 - ry * 0.4, rx, ry, 0, 0, 6.29); ctx.fill();
    ctx.fillStyle = 'rgba(155,93,229,0.55)';
    ctx.beginPath(); ctx.ellipse(cx - rx * 0.3, y1 - ry * 0.55, rx * 0.42, ry * 0.4, 0, 0, 6.29); ctx.fill();
  }
  // Sunset fog.
  if (seg.fog > 0.02) {
    ctx.fillStyle = PALETTE.fog + (seg.fog * 0.55).toFixed(3) + ')';
    ctx.fillRect(0, y2, W, y1 - y2);
  }
}

function drawSegmentObjects(seg) {
  const scale = seg._scale;
  const fogA = 1 - seg.fog * 0.75;
  ctx.globalAlpha = Math.max(0.25, fogA);
  for (const spr of seg.sprites) {
    const destX = seg._x1 + (scale * spr.x * ROAD_W * W) / 2;
    const unit = (scale * W) / 2;               // pixels per world unit
    drawScenery(spr, destX, seg._y1, unit);
  }
  // Item boxes hover and spin above the road.
  for (const it of seg.items) {
    if (it.kind !== 'box' || it.taken) continue;
    const destX = seg._x1 + (scale * it.x * ROAD_W * W) / 2;
    const size = clamp((scale * 540 * W) / 2, 2, 84);
    const bob = Math.sin(G.time * 3.2 + it.spin) * size * 0.14;
    drawItemBox(destX, seg._y1 - size * 1.05 + bob, size, G.time * 2.4 + it.spin);
  }
  // Rival karts standing on this segment.
  for (const r of rivals) {
    if (segAt(r.dist).index !== seg.index) continue;
    const dz = wrapDist(r.dist - player.dist);
    if (dz > DRAW_DIST * SEG_LEN || dz < 60) continue;
    const frac = (wrapDist(r.dist) % SEG_LEN) / SEG_LEN;
    const sx = lerp(seg._x1, seg._x2, frac) + (scale * r.x * ROAD_W * W) / 2;
    const sy = lerp(seg._y1, seg._y2, frac);
    const kartW = clamp((scale * 980 * W) / 2, 3, 430);
    drawKart(sx, sy, kartW, r, r.lean, r.spinT > 0 ? G.time * 14 : 0, r.boostT > 0, r.shieldT > 0);
    if (kartW > 34) drawNameTag(sx, sy - kartW * 0.86, r.name, r.place);
  }
  ctx.globalAlpha = 1;
}

function drawItemBox(x, y, size, spin) {
  const squish = Math.abs(Math.cos(spin)) * 0.55 + 0.45;
  ctx.save();
  ctx.translate(x, y);
  // Glow.
  const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, size * 1.15);
  glow.addColorStop(0, 'rgba(110,231,255,0.55)');
  glow.addColorStop(1, 'rgba(110,231,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(-size * 1.2, -size * 1.2, size * 2.4, size * 2.4);
  ctx.scale(squish, 1);
  const s = size / 2;
  const grad = ctx.createLinearGradient(-s, -s, s, s);
  grad.addColorStop(0, '#aef3ff'); grad.addColorStop(0.5, '#38b6ff'); grad.addColorStop(1, '#7b5ea7');
  ctx.fillStyle = grad;
  roundRect(-s, -s, size, size, size * 0.18); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.lineWidth = Math.max(1.5, size * 0.06);
  roundRect(-s, -s, size, size, size * 0.18); ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 ${size * 0.66}px system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('?', 0, size * 0.04);
  ctx.restore();
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawNameTag(x, y, name, place) {
  ctx.font = '700 13px system-ui, sans-serif';
  const label = `${place} ${name}`;
  const w = ctx.measureText(label).width + 16;
  ctx.fillStyle = 'rgba(20,16,44,0.62)';
  roundRect(x - w / 2, y - 11, w, 22, 11); ctx.fill();
  ctx.fillStyle = '#fff7e8';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y + 1);
}

// A kart seen from behind-three-quarter: fat rear tyres, spoiler, driver
// with helmet and scarf, exhausts. `w` is the on-screen width.
function drawKart(x, y, w, racer, lean, spinAngle, boosting, shielded) {
  const h = w * 0.78;
  ctx.save();
  ctx.translate(x, y);
  // Shadow.
  ctx.fillStyle = 'rgba(20,14,40,0.38)';
  ctx.beginPath(); ctx.ellipse(0, -h * 0.02, w * 0.52, h * 0.13, 0, 0, 6.29); ctx.fill();
  if (spinAngle) ctx.rotate(Math.sin(spinAngle) * 0.5);
  ctx.rotate(lean * 0.10);
  ctx.translate(lean * w * 0.05, 0);

  const tyre = (tx, tw, th) => {
    ctx.fillStyle = '#1d1d28';
    roundRect(tx - tw / 2, -th, tw, th, tw * 0.32); ctx.fill();
    ctx.fillStyle = '#3a3a4c';
    roundRect(tx - tw / 2, -th, tw * 0.34, th, tw * 0.16); ctx.fill();
    ctx.fillStyle = '#c9ced6';
    ctx.beginPath(); ctx.ellipse(tx, -th * 0.42, tw * 0.20, th * 0.20, 0, 0, 6.29); ctx.fill();
  };
  tyre(-w * 0.40, w * 0.24, h * 0.46);          // rear tyres
  tyre(w * 0.40, w * 0.24, h * 0.46);
  tyre(-w * 0.34, w * 0.17, h * 0.34);          // fronts peeking out
  tyre(w * 0.34, w * 0.17, h * 0.34);

  // Chassis + nose.
  const bodyGrad = ctx.createLinearGradient(0, -h * 0.75, 0, 0);
  bodyGrad.addColorStop(0, racer.body);
  bodyGrad.addColorStop(1, racer.trim);
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(-w * 0.42, -h * 0.10);
  ctx.quadraticCurveTo(-w * 0.46, -h * 0.52, -w * 0.26, -h * 0.58);
  ctx.lineTo(w * 0.26, -h * 0.58);
  ctx.quadraticCurveTo(w * 0.46, -h * 0.52, w * 0.42, -h * 0.10);
  ctx.quadraticCurveTo(0, h * 0.05, -w * 0.42, -h * 0.10);
  ctx.fill();
  // Side pods + racing stripe.
  ctx.fillStyle = racer.trim;
  roundRect(-w * 0.47, -h * 0.34, w * 0.20, h * 0.24, w * 0.06); ctx.fill();
  roundRect(w * 0.27, -h * 0.34, w * 0.20, h * 0.24, w * 0.06); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillRect(-w * 0.055, -h * 0.60, w * 0.11, h * 0.52);

  // Spoiler on struts.
  ctx.fillStyle = '#23232e';
  ctx.fillRect(-w * 0.30, -h * 0.78, w * 0.05, h * 0.24);
  ctx.fillRect(w * 0.25, -h * 0.78, w * 0.05, h * 0.24);
  ctx.fillStyle = racer.trim;
  roundRect(-w * 0.48, -h * 0.88, w * 0.96, h * 0.13, w * 0.05); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = `900 ${Math.max(6, h * 0.10)}px system-ui, sans-serif`;
  ctx.textBaseline = 'middle';
  if (w > 60) {
    ctx.textAlign = 'right'; ctx.fillText('COMET', -w * 0.20, -h * 0.815);
    ctx.textAlign = 'left'; ctx.fillText('COVE', w * 0.20, -h * 0.815);
  }

  // Seat + driver torso, arms to the wheel.
  ctx.fillStyle = '#2b2b3a';
  roundRect(-w * 0.21, -h * 0.72, w * 0.42, h * 0.42, w * 0.09); ctx.fill();
  ctx.fillStyle = racer.trim;
  ctx.beginPath();
  ctx.ellipse(0, -h * 0.62, w * 0.185, h * 0.24, 0, 0, 6.29); ctx.fill();
  ctx.strokeStyle = racer.trim;
  ctx.lineWidth = w * 0.075;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-w * 0.15, -h * 0.66); ctx.lineTo(-w * 0.24, -h * 0.50);
  ctx.moveTo(w * 0.15, -h * 0.66); ctx.lineTo(w * 0.24, -h * 0.50);
  ctx.stroke();
  ctx.fillStyle = racer.skin;
  ctx.beginPath(); ctx.arc(-w * 0.24, -h * 0.50, w * 0.045, 0, 6.29); ctx.fill();
  ctx.beginPath(); ctx.arc(w * 0.24, -h * 0.50, w * 0.045, 0, 6.29); ctx.fill();

  // Scarf fluttering behind the helmet.
  const flutter = Math.sin(G.time * 13 + x * 0.01) * w * 0.03;
  ctx.fillStyle = racer.body;
  ctx.beginPath();
  ctx.moveTo(-w * 0.04, -h * 0.84);
  ctx.quadraticCurveTo(-w * 0.26, -h * 0.80 + flutter, -w * 0.34, -h * 0.71 + flutter * 1.6);
  ctx.quadraticCurveTo(-w * 0.20, -h * 0.69, -w * 0.03, -h * 0.73);
  ctx.closePath(); ctx.fill();

  // Helmet with stripe and visor band.
  const hr = w * 0.165;
  const helmGrad = ctx.createRadialGradient(-hr * 0.4, -h * 0.95, hr * 0.2, 0, -h * 0.88, hr * 1.5);
  helmGrad.addColorStop(0, '#ffffff');
  helmGrad.addColorStop(0.35, racer.helmet);
  helmGrad.addColorStop(1, racer.trim);
  ctx.fillStyle = helmGrad;
  ctx.beginPath(); ctx.arc(0, -h * 0.88, hr, 0, 6.29); ctx.fill();
  ctx.fillStyle = racer.body;
  ctx.beginPath();
  ctx.ellipse(0, -h * 0.88, hr * 0.34, hr, 0, 0, 6.29);
  ctx.fill();
  ctx.fillStyle = 'rgba(30,30,50,0.85)';
  ctx.fillRect(-hr, -h * 0.88 - hr * 0.16, hr * 2, hr * 0.30);

  // Exhausts (+ boost flames).
  for (const ex of [-w * 0.30, w * 0.30]) {
    ctx.fillStyle = '#8a8fa3';
    ctx.beginPath(); ctx.ellipse(ex, -h * 0.13, w * 0.055, h * 0.055, 0, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#23232e';
    ctx.beginPath(); ctx.ellipse(ex, -h * 0.13, w * 0.034, h * 0.034, 0, 0, 6.29); ctx.fill();
    if (boosting) {
      const fl = h * (0.34 + Math.random() * 0.22);
      const fg = ctx.createLinearGradient(0, -h * 0.13, 0, -h * 0.13 + fl);
      fg.addColorStop(0, 'rgba(255,255,220,0.95)');
      fg.addColorStop(0.4, 'rgba(255,160,40,0.9)');
      fg.addColorStop(1, 'rgba(255,80,40,0)');
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.moveTo(ex - w * 0.045, -h * 0.12);
      ctx.lineTo(ex, -h * 0.12 + fl);
      ctx.lineTo(ex + w * 0.045, -h * 0.12);
      ctx.closePath(); ctx.fill();
    }
  }

  if (shielded) {
    ctx.strokeStyle = 'rgba(110,231,255,0.85)';
    ctx.lineWidth = Math.max(2, w * 0.02);
    ctx.fillStyle = 'rgba(110,231,255,0.13)';
    ctx.beginPath(); ctx.ellipse(0, -h * 0.48, w * 0.58, h * 0.62, 0, 0, 6.29);
    ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}

function drawPlayerKart() {
  const bounce = player.speed > 100
    ? Math.sin(G.time * 31) * 1.6 * (player.speed / MAX_SPEED)
      + (player.offroad ? Math.sin(G.time * 47) * 3.4 : 0)
    : Math.sin(G.time * 18) * 0.8;
  const w = clamp(W * 0.235, 190, 360);
  const x = W / 2 + player.steerVis * 16 + (player.drifting ? -player.driftDir * 10 : 0);
  const y = H * 0.935 + bounce;
  const lean = player.drifting ? player.driftDir * 1.5 : player.steerVis;
  const spin = player.spinT > 0 ? G.time * 16 : 0;
  if (player.starT > 0) {
    // Aurora aura.
    const hue = (G.time * 240) % 360;
    const aura = ctx.createRadialGradient(x, y - w * 0.36, 10, x, y - w * 0.36, w * 0.85);
    aura.addColorStop(0, `hsla(${hue},95%,70%,0.5)`);
    aura.addColorStop(1, `hsla(${(hue + 90) % 360},95%,70%,0)`);
    ctx.fillStyle = aura;
    ctx.fillRect(x - w, y - w * 1.3, w * 2, w * 1.6);
  }
  drawKart(x, y, w, RACERS[0], lean, spin,
    player.boostT > 0 || player.starT > 0, player.shieldT > 0);
  // Speed lines while boosting.
  if (player.boostT > 0 || player.starT > 0) {
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * 6.28 + G.time * 2;
      const r0 = Math.max(W, H) * 0.36, r1 = r0 + 90 + Math.random() * 70;
      ctx.beginPath();
      ctx.moveTo(W / 2 + Math.cos(a) * r0, H * 0.52 + Math.sin(a) * r0 * 0.7);
      ctx.lineTo(W / 2 + Math.cos(a) * r1, H * 0.52 + Math.sin(a) * r1 * 0.7);
      ctx.stroke();
    }
  }
}

function drawParticles() {
  for (const p of G.particles) {
    const a = clamp(p.life / p.maxLife, 0, 1);
    if (p.kind === 'smoke') ctx.fillStyle = `rgba(230,228,240,${a * 0.34})`;
    else if (p.kind === 'dust') ctx.fillStyle = `rgba(214,178,116,${a * 0.5})`;
    else if (p.kind === 'flame') ctx.fillStyle = `rgba(255,${140 + Math.floor(a * 90)},40,${a * 0.85})`;
    else ctx.fillStyle = p.color || '#fff';
    ctx.globalAlpha = p.kind === 'spark' ? a : 1;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, 6.29); ctx.fill();
    ctx.globalAlpha = 1;
  }
}

// --------------------------------------------------------------- scenery art
function drawScenery(spr, x, groundY, unit) {
  const s = spr.scale;
  const u = unit * s;
  if (u < 0.004) return;
  ctx.save();
  ctx.translate(x, groundY);
  // Never mirror anything carrying lettering.
  if (spr.flip && !['sign', 'stand', 'arch'].includes(spr.kind)) ctx.scale(-1, 1);
  switch (spr.kind) {
    case 'palm': {
      const trunkH = 1500 * u;
      ctx.strokeStyle = '#7a5230';
      ctx.lineWidth = Math.max(1, 130 * u);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(160 * u, -trunkH * 0.6, 420 * u, -trunkH);
      ctx.stroke();
      ctx.strokeStyle = '#2e8b57';
      ctx.lineWidth = Math.max(1, 95 * u);
      for (let i = 0; i < 7; i++) {
        const a = -0.25 - i * 0.42 + Math.sin(G.time * 1.6 + i) * 0.03;
        ctx.beginPath();
        ctx.moveTo(420 * u, -trunkH);
        ctx.quadraticCurveTo(
          420 * u + Math.cos(a) * 620 * u, -trunkH + Math.sin(a) * 620 * u - 260 * u,
          420 * u + Math.cos(a) * 1080 * u, -trunkH + Math.sin(a) * 1080 * u + 240 * u);
        ctx.stroke();
      }
      ctx.fillStyle = '#8a5a2b';
      for (const [ox, oy] of [[360, 60], [470, 80], [420, 130]]) {
        ctx.beginPath(); ctx.arc(ox * u, -trunkH + oy * u, 95 * u, 0, 6.29); ctx.fill();
      }
      break;
    }
    case 'pine': {
      const hgt = 1900 * u;
      ctx.fillStyle = '#5d4028';
      ctx.fillRect(-70 * u, -420 * u, 140 * u, 420 * u);
      for (let i = 0; i < 3; i++) {
        const wdt = (1150 - i * 300) * u, top = -hgt + i * 480 * u;
        ctx.fillStyle = ['#1f5c3d', '#27754e', '#2e8b57'][i];
        ctx.beginPath();
        ctx.moveTo(0, top);
        ctx.lineTo(wdt / 2, top + 780 * u);
        ctx.lineTo(-wdt / 2, top + 780 * u);
        ctx.closePath(); ctx.fill();
      }
      break;
    }
    case 'lantern': {
      const hgt = 1050 * u;
      ctx.strokeStyle = '#33334a';
      ctx.lineWidth = Math.max(1, 70 * u);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -hgt); ctx.stroke();
      const glow = ctx.createRadialGradient(0, -hgt, 10 * u, 0, -hgt, 560 * u);
      glow.addColorStop(0, 'rgba(255,214,140,0.85)');
      glow.addColorStop(1, 'rgba(255,190,110,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(-560 * u, -hgt - 560 * u, 1120 * u, 1120 * u);
      ctx.fillStyle = '#ffd98a';
      roundRect(-150 * u, -hgt - 190 * u, 300 * u, 380 * u, 90 * u); ctx.fill();
      ctx.strokeStyle = '#b3543a';
      ctx.lineWidth = Math.max(1, 46 * u);
      roundRect(-150 * u, -hgt - 190 * u, 300 * u, 380 * u, 90 * u); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-150 * u, -hgt - 60 * u); ctx.lineTo(150 * u, -hgt - 60 * u);
      ctx.moveTo(-150 * u, -hgt + 70 * u); ctx.lineTo(150 * u, -hgt + 70 * u);
      ctx.stroke();
      break;
    }
    case 'rock': {
      ctx.fillStyle = '#8d8fa3';
      ctx.beginPath();
      ctx.moveTo(-520 * u, 0); ctx.lineTo(-300 * u, -520 * u); ctx.lineTo(60 * u, -760 * u);
      ctx.lineTo(480 * u, -420 * u); ctx.lineTo(560 * u, 0);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#a9abc0';
      ctx.beginPath();
      ctx.moveTo(-300 * u, -520 * u); ctx.lineTo(60 * u, -760 * u);
      ctx.lineTo(160 * u, -300 * u); ctx.lineTo(-120 * u, -180 * u);
      ctx.closePath(); ctx.fill();
      break;
    }
    case 'umbrella': {
      ctx.strokeStyle = '#7a5230';
      ctx.lineWidth = Math.max(1, 60 * u);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(120 * u, -980 * u); ctx.stroke();
      for (let i = 0; i < 6; i++) {
        ctx.fillStyle = i % 2 ? '#ff5d73' : '#fff3d6';
        ctx.beginPath();
        ctx.moveTo(120 * u, -980 * u);
        const a0 = Math.PI + (i / 6) * Math.PI, a1 = Math.PI + ((i + 1) / 6) * Math.PI;
        ctx.arc(120 * u, -980 * u, 820 * u, a0, a1);
        ctx.closePath(); ctx.fill();
      }
      break;
    }
    case 'crate': {
      ctx.fillStyle = '#b07a45';
      ctx.fillRect(-340 * u, -680 * u, 680 * u, 680 * u);
      ctx.strokeStyle = '#7a5230';
      ctx.lineWidth = Math.max(1, 60 * u);
      ctx.strokeRect(-340 * u, -680 * u, 680 * u, 680 * u);
      ctx.beginPath();
      ctx.moveTo(-340 * u, -680 * u); ctx.lineTo(340 * u, 0);
      ctx.moveTo(340 * u, -680 * u); ctx.lineTo(-340 * u, 0);
      ctx.stroke();
      break;
    }
    case 'sign': {
      ctx.fillStyle = '#5d4028';
      ctx.fillRect(-60 * u, -900 * u, 120 * u, 900 * u);
      ctx.fillStyle = '#16697a';
      roundRect(-620 * u, -1500 * u, 1240 * u, 640 * u, 90 * u); ctx.fill();
      ctx.strokeStyle = '#ffd98a';
      ctx.lineWidth = Math.max(1, 55 * u);
      roundRect(-620 * u, -1500 * u, 1240 * u, 640 * u, 90 * u); ctx.stroke();
      ctx.fillStyle = '#fff7e8';
      ctx.font = `900 ${330 * u}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('COMET', 0, -1280 * u);
      ctx.fillText('COVE', 0, -950 * u);
      break;
    }
    case 'stand': {
      const wdt = 2600 * u, hgt = 1500 * u;
      ctx.fillStyle = '#4a3f78';
      ctx.fillRect(-wdt / 2, -hgt, wdt, hgt);
      ctx.fillStyle = '#ff9a5a';
      ctx.beginPath();
      ctx.moveTo(-wdt / 2 - 160 * u, -hgt);
      ctx.lineTo(0, -hgt - 520 * u);
      ctx.lineTo(wdt / 2 + 160 * u, -hgt);
      ctx.closePath(); ctx.fill();
      // Crowd: rows of bobbing dots in racer colours.
      const crowdCols = ['#ffb02e', '#ff5d73', '#2ec4b6', '#9b5de5', '#ffe45e', '#f6f1e7'];
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 14; col++) {
          const bob = Math.sin(G.time * 6 + col * 1.7 + row) * 26 * u;
          ctx.fillStyle = crowdCols[(col + row * 3) % crowdCols.length];
          ctx.beginPath();
          ctx.arc(-wdt / 2 + (col + 0.5) * (wdt / 14),
            -hgt + (row + 0.7) * (hgt / 4.6) + bob, 62 * u, 0, 6.29);
          ctx.fill();
        }
      }
      break;
    }
    case 'arch': {
      // Start gantry spanning the road (drawn at x=0 on its segment).
      const half = ROAD_W * 1.28 * unit;
      const top = -2350 * unit;
      ctx.fillStyle = '#2b1055';
      ctx.fillRect(-half - 130 * unit, top, 260 * unit, -top);
      ctx.fillRect(half - 130 * unit, top, 260 * unit, -top);
      const bannerGrad = ctx.createLinearGradient(-half, 0, half, 0);
      bannerGrad.addColorStop(0, '#e4572e');
      bannerGrad.addColorStop(0.5, '#ffb02e');
      bannerGrad.addColorStop(1, '#e4572e');
      ctx.fillStyle = bannerGrad;
      roundRect(-half - 200 * unit, top - 640 * unit, (half + 200 * unit) * 2, 640 * unit, 120 * unit);
      ctx.fill();
      // Checker trim.
      for (let i = 0; i < 22; i++) {
        ctx.fillStyle = i % 2 ? '#23232e' : '#f6f1e7';
        const cw = ((half + 200 * unit) * 2) / 22;
        ctx.fillRect(-half - 200 * unit + i * cw, top - 640 * unit, cw, 130 * unit);
        ctx.fillStyle = i % 2 ? '#f6f1e7' : '#23232e';
        ctx.fillRect(-half - 200 * unit + i * cw, top - 130 * unit, cw, 130 * unit);
      }
      ctx.fillStyle = '#2b1055';
      ctx.font = `900 ${430 * unit}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('★ COMET COVE CUP ★', 0, top - 320 * unit);
      // Bunting.
      for (let i = 0; i < 13; i++) {
        const bx = -half + (i / 12) * half * 2;
        const sag = Math.sin((i / 12) * Math.PI) * 300 * unit;
        ctx.fillStyle = ['#ff5d73', '#2ec4b6', '#ffe45e', '#9b5de5'][i % 4];
        ctx.beginPath();
        ctx.moveTo(bx - 110 * unit, top + sag);
        ctx.lineTo(bx + 110 * unit, top + sag);
        ctx.lineTo(bx, top + sag + 330 * unit);
        ctx.closePath(); ctx.fill();
      }
      break;
    }
    case 'lighthouse': {
      const hgt = 3400 * u;
      for (let i = 0; i < 5; i++) {
        ctx.fillStyle = i % 2 ? '#f6f1e7' : '#e4572e';
        const wdt = (760 - i * 70) * u;
        ctx.fillRect(-wdt / 2, -hgt + i * (hgt / 5), wdt, hgt / 5);
      }
      ctx.fillStyle = '#2b1055';
      ctx.fillRect(-330 * u, -hgt - 420 * u, 660 * u, 420 * u);
      ctx.beginPath();
      ctx.moveTo(-430 * u, -hgt - 420 * u);
      ctx.lineTo(0, -hgt - 980 * u);
      ctx.lineTo(430 * u, -hgt - 420 * u);
      ctx.closePath(); ctx.fill();
      const beamA = Math.sin(G.time * 0.7) * 0.5;
      ctx.save();
      ctx.translate(0, -hgt - 210 * u);
      ctx.rotate(beamA);
      const beam = ctx.createLinearGradient(0, 0, 5200 * u, 0);
      beam.addColorStop(0, 'rgba(255,243,176,0.55)');
      beam.addColorStop(1, 'rgba(255,243,176,0)');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(5200 * u, -520 * u); ctx.lineTo(5200 * u, 520 * u);
      ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#fff3b0';
      ctx.beginPath(); ctx.arc(0, -hgt - 210 * u, 190 * u, 0, 6.29); ctx.fill();
      break;
    }
    case 'boat': {
      const bob = Math.sin(G.time * 1.8 + x * 0.01) * 90 * u;
      ctx.translate(0, bob);
      ctx.fillStyle = '#8a4b2d';
      ctx.beginPath();
      ctx.moveTo(-950 * u, -260 * u);
      ctx.lineTo(950 * u, -260 * u);
      ctx.lineTo(640 * u, 260 * u);
      ctx.lineTo(-640 * u, 260 * u);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#5d4028';
      ctx.lineWidth = Math.max(1, 70 * u);
      ctx.beginPath(); ctx.moveTo(0, -260 * u); ctx.lineTo(0, -2200 * u); ctx.stroke();
      ctx.fillStyle = '#fff7e8';
      ctx.beginPath();
      ctx.moveTo(60 * u, -2150 * u);
      ctx.lineTo(60 * u, -380 * u);
      ctx.lineTo(900 * u, -380 * u);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ff5d73';
      ctx.beginPath();
      ctx.moveTo(-60 * u, -2000 * u);
      ctx.lineTo(-60 * u, -380 * u);
      ctx.lineTo(-720 * u, -380 * u);
      ctx.closePath(); ctx.fill();
      break;
    }
    default: break;
  }
  ctx.restore();
}

// ---------------------------------------------------------------------- HUD
function panel(x, y, w, h, r = 16) {
  ctx.fillStyle = 'rgba(22,16,52,0.62)';
  roundRect(x, y, w, h, r); ctx.fill();
  ctx.strokeStyle = 'rgba(255,217,138,0.5)';
  ctx.lineWidth = 1.6;
  roundRect(x, y, w, h, r); ctx.stroke();
}

function drawHUD() {
  if (G.mode === 'menu') return;
  ctx.textBaseline = 'middle';

  // Position, big and proud, top-left.
  panel(18, 16, 150, 92);
  ctx.fillStyle = '#ffd98a';
  ctx.font = '900 54px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(ORDINAL[player.place - 1], 34, 56);
  ctx.fillStyle = 'rgba(255,247,232,0.85)';
  ctx.font = '700 15px system-ui, sans-serif';
  ctx.fillText('of 8 karts', 36, 92);

  // Lap + times, top-centre.
  panel(W / 2 - 170, 16, 340, 92);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff7e8';
  ctx.font = '900 34px system-ui, sans-serif';
  ctx.fillText(player.lap >= TOTAL_LAPS && G.mode === 'race' ? 'FINAL LAP'
    : `LAP ${Math.min(player.lap, TOTAL_LAPS)}/${TOTAL_LAPS}`, W / 2, 46);
  ctx.font = '700 17px ui-monospace, monospace';
  ctx.fillStyle = '#ffd98a';
  ctx.fillText(`TIME ${fmtTime(G.raceTime)}   BEST ${fmtTime(player.bestLap)}`, W / 2, 84);

  // Standings tower, right.
  const all = [{ name: 'You', place: player.place, body: RACERS[0].body },
    ...rivals.map(r => ({ name: r.name, place: r.place, body: r.body }))]
    .sort((a, b) => a.place - b.place);
  panel(W - 196, 16, 178, 8 * 27 + 20);
  ctx.textAlign = 'left';
  ctx.font = '800 16px system-ui, sans-serif';
  all.forEach((e, i) => {
    const y = 42 + i * 27;
    if (e.name === 'You') {
      ctx.fillStyle = 'rgba(255,176,46,0.30)';
      roundRect(W - 188, y - 12, 162, 24, 8); ctx.fill();
    }
    ctx.fillStyle = e.body;
    ctx.beginPath(); ctx.arc(W - 172, y, 7, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#fff7e8';
    ctx.fillText(`${e.place}  ${e.name}`, W - 156, y + 1);
  });

  // Speedometer, bottom-right above the touch buttons.
  const kmh = Math.round(player.speed / MAX_SPEED * 148);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#fff7e8';
  ctx.font = '900 46px system-ui, sans-serif';
  ctx.fillText(String(kmh), W - 84, H - 158);
  ctx.font = '800 16px system-ui, sans-serif';
  ctx.fillStyle = '#ffd98a';
  ctx.fillText('km/h', W - 26, H - 146);
  // Speed bar.
  const barW = 190;
  ctx.fillStyle = 'rgba(22,16,52,0.55)';
  roundRect(W - 26 - barW, H - 128, barW, 12, 6); ctx.fill();
  const frac = clamp(player.speed / BOOST_SPEED, 0, 1);
  const barGrad = ctx.createLinearGradient(W - 26 - barW, 0, W - 26, 0);
  barGrad.addColorStop(0, '#2ec4b6'); barGrad.addColorStop(0.7, '#ffb02e'); barGrad.addColorStop(1, '#ff5d73');
  ctx.fillStyle = barGrad;
  if (frac > 0.01) { roundRect(W - 26 - barW, H - 128, barW * frac, 12, 6); ctx.fill(); }

  // Item slot, bottom-left above touch buttons.
  const slotX = 26, slotY = H - 228, slotS = 86;
  panel(slotX, slotY, slotS, slotS, 18);
  ctx.textAlign = 'center';
  if (player.roulette > 0) {
    ctx.fillStyle = '#ffe45e';
    ctx.font = '900 46px system-ui, sans-serif';
    ctx.fillText(player.rouletteGlyph, slotX + slotS / 2, slotY + slotS / 2 + 2);
  } else if (player.item) {
    const it = ITEMS[player.item];
    const pulse = 1 + Math.sin(G.time * 6) * 0.07;
    ctx.save();
    ctx.translate(slotX + slotS / 2, slotY + slotS / 2);
    ctx.scale(pulse, pulse);
    ctx.fillStyle = it.color;
    ctx.font = '900 46px system-ui, sans-serif';
    ctx.fillText(it.glyph, 0, 2);
    ctx.restore();
    ctx.fillStyle = '#fff7e8';
    ctx.font = '800 12.5px system-ui, sans-serif';
    ctx.fillText('E / TAP', slotX + slotS / 2, slotY + slotS + 14);
  } else {
    ctx.fillStyle = 'rgba(255,247,232,0.4)';
    ctx.font = '900 34px system-ui, sans-serif';
    ctx.fillText('?', slotX + slotS / 2, slotY + slotS / 2 + 2);
  }

  // Active effects row.
  const effects = [];
  if (player.starT > 0) effects.push(['★ STAR', player.starT, '#ffe45e']);
  if (player.boostT > 0) effects.push(['» BOOST', player.boostT, '#ff9f1c']);
  if (player.shieldT > 0) effects.push(['◎ SHIELD', player.shieldT, '#6ee7ff']);
  effects.forEach(([label, t, color], i) => {
    ctx.textAlign = 'left';
    ctx.fillStyle = color;
    ctx.font = '900 19px system-ui, sans-serif';
    ctx.fillText(`${label} ${t.toFixed(1)}`, 26, H - 262 - i * 26);
  });

  // Drift charge meter under the kart.
  if (player.drifting) {
    const mw = 230, mx = W / 2 - mw / 2, my = H - 66;
    ctx.fillStyle = 'rgba(22,16,52,0.6)';
    roundRect(mx, my, mw, 15, 8); ctx.fill();
    const charge = clamp(player.driftCharge / 0.85, 0, 1);
    ctx.fillStyle = player.driftCharge > 0.85 ? '#6ee7ff'
      : player.driftCharge > 0.4 ? '#ffb02e' : '#e8e8f2';
    if (charge > 0.02) { roundRect(mx, my, mw * charge, 15, 8); ctx.fill(); }
    ctx.fillStyle = '#fff7e8';
    ctx.font = '800 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(player.driftCharge > 0.85 ? 'RELEASE FOR BOOST!' : 'DRIFTING…', W / 2, my - 16);
  }

  drawMinimap();

  // Toast.
  if (G.toastT > 0 && G.toast) {
    const a = clamp(G.toastT / 0.5, 0, 1);
    ctx.globalAlpha = a;
    ctx.font = '900 34px system-ui, sans-serif';
    const tw = ctx.measureText(G.toast).width + 52;
    panel(W / 2 - tw / 2, H * 0.20, tw, 58, 29);
    ctx.fillStyle = '#fff7e8';
    ctx.textAlign = 'center';
    ctx.fillText(G.toast, W / 2, H * 0.20 + 30);
    ctx.globalAlpha = 1;
  }
}

function drawMinimap() {
  const size = clamp(W * 0.145, 128, 196);
  const x0 = 18, y0 = 126;
  panel(x0, y0, size, size, 18);
  const pad = size * 0.13;
  const px = (p) => x0 + pad + p.x * (size - pad * 2);
  const py = (p) => y0 + pad + p.y * (size - pad * 2);
  ctx.strokeStyle = 'rgba(246,241,231,0.9)';
  ctx.lineWidth = 5;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  mapPts.forEach((p, i) => { if (i === 0) ctx.moveTo(px(p), py(p)); else ctx.lineTo(px(p), py(p)); });
  ctx.closePath(); ctx.stroke();
  ctx.strokeStyle = 'rgba(74,74,88,0.9)';
  ctx.lineWidth = 2.4;
  ctx.stroke();
  const dot = (dist, color, r, ring) => {
    const idx = Math.floor(wrapDist(dist) / SEG_LEN) % mapPts.length;
    const p = mapPts[idx];
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(px(p), py(p), r, 0, 6.29); ctx.fill();
    if (ring) {
      ctx.strokeStyle = '#fff7e8'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(px(p), py(p), r + 2.4, 0, 6.29); ctx.stroke();
    }
  };
  for (const r of rivals) dot(r.dist, r.body, 4.4, false);
  dot(player.dist, '#ffb02e', 6, true);
  ctx.fillStyle = 'rgba(255,247,232,0.85)';
  ctx.font = '800 11.5px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('COMET COVE', x0 + size / 2, y0 + size - 12);
}

function drawTouchButtons() {
  for (const b of touchButtons()) {
    const active = touch[b.id];
    ctx.fillStyle = active ? 'rgba(255,176,46,0.55)' : 'rgba(22,16,52,0.42)';
    ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, 6.29); ctx.fill();
    ctx.strokeStyle = 'rgba(255,217,138,0.65)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, 6.29); ctx.stroke();
    ctx.fillStyle = '#fff7e8';
    ctx.font = `900 ${b.label.length > 2 ? 15 : 24}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(b.label, b.x, b.y + 1);
  }
}

// ------------------------------------------------------------------- screens
function drawMenu() {
  const pw = Math.min(760, W * 0.92), ph = Math.min(520, H * 0.86);
  const x = W / 2 - pw / 2, y = H * 0.055;
  ctx.fillStyle = 'rgba(24,14,54,0.87)';
  roundRect(x, y, pw, ph, 30); ctx.fill();
  ctx.strokeStyle = 'rgba(255,217,138,0.8)';
  ctx.lineWidth = 2.4;
  roundRect(x, y, pw, ph, 30); ctx.stroke();

  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffd98a';
  ctx.font = '900 21px system-ui, sans-serif';
  ctx.fillText('★  THE SUNSET GRAND PRIX  ★', W / 2, y + 46);
  const titleGrad = ctx.createLinearGradient(0, y + 60, 0, y + 190);
  titleGrad.addColorStop(0, '#fff3b0');
  titleGrad.addColorStop(0.55, '#ffb02e');
  titleGrad.addColorStop(1, '#ff5d73');
  ctx.fillStyle = titleGrad;
  ctx.font = `900 ${Math.min(92, pw * 0.125)}px system-ui, sans-serif`;
  ctx.fillText('COMET COVE', W / 2, y + 118);
  ctx.font = `900 ${Math.min(58, pw * 0.08)}px system-ui, sans-serif`;
  ctx.fillText('KART CUP', W / 2, y + 182);

  ctx.fillStyle = '#fff7e8';
  ctx.font = '600 19.5px system-ui, sans-serif';
  const lines = [
    'Eight karts, three laps of the harbour circuit at dusk.',
    'Grab item boxes, ride the boost pads, drift the hairpin —',
    'and cross the finish line first.',
  ];
  lines.forEach((line, i) => ctx.fillText(line, W / 2, y + 238 + i * 30));

  ctx.font = '700 17.5px system-ui, sans-serif';
  ctx.fillStyle = '#aef3ff';
  ctx.fillText('W A S D / arrows — drive      SHIFT — drift (release = boost)', W / 2, y + 348);
  ctx.fillText('E — use item      P — pause      M — sound      R — reset kart', W / 2, y + 378);
  ctx.fillStyle = 'rgba(255,247,232,0.75)';
  ctx.font = '600 16px system-ui, sans-serif';
  ctx.fillText('Touch buttons work too. Teal chevrons are boost pads.', W / 2, y + 410);

  const pulse = 1 + Math.sin(G.time * 4.4) * 0.035;
  ctx.save();
  ctx.translate(W / 2, y + ph - 52);
  ctx.scale(pulse, pulse);
  const btnGrad = ctx.createLinearGradient(-190, 0, 190, 0);
  btnGrad.addColorStop(0, '#e4572e'); btnGrad.addColorStop(1, '#ffb02e');
  ctx.fillStyle = btnGrad;
  roundRect(-196, -31, 392, 62, 31); ctx.fill();
  ctx.fillStyle = '#2b1055';
  ctx.font = '900 27px system-ui, sans-serif';
  ctx.fillText('▶  START THE RACE', 0, 2);
  ctx.restore();
}

function drawCountdown() {
  const shown = G.countShown;
  if (shown < 1 || shown > 3) return;
  const frac = (G.countdown - 0.4) - Math.floor(G.countdown - 0.4);
  const scale = 1 + (1 - frac) * 0.45;
  ctx.save();
  ctx.translate(W / 2, H * 0.36);
  ctx.scale(scale, scale);
  ctx.globalAlpha = clamp(frac * 2.4, 0, 1);
  ctx.fillStyle = 'rgba(22,16,52,0.55)';
  ctx.beginPath(); ctx.arc(0, 0, 96, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#ffd98a'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.arc(0, 0, 96, 0, 6.29); ctx.stroke();
  ctx.fillStyle = '#fff7e8';
  ctx.font = '900 118px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(shown), 0, 6);
  ctx.restore();
  ctx.fillStyle = '#fff7e8';
  ctx.font = '800 21px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Hold W to rev… release nothing, just GO on green!', W / 2, H * 0.36 + 140);
}

function drawPaused() {
  ctx.fillStyle = 'rgba(18,12,44,0.62)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff7e8';
  ctx.font = '900 64px system-ui, sans-serif';
  ctx.fillText('PAUSED', W / 2, H * 0.40);
  ctx.font = '700 21px system-ui, sans-serif';
  ctx.fillStyle = '#ffd98a';
  ctx.fillText('P / Esc / tap to resume  •  M sound  •  R reset kart', W / 2, H * 0.40 + 58);
}

function drawFinished() {
  for (const c of G.confetti) {
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(c.rot);
    ctx.fillStyle = c.color;
    ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
    ctx.restore();
  }
  const pw = Math.min(620, W * 0.92), ph = Math.min(640, H * 0.9);
  const x = W / 2 - pw / 2, y = H / 2 - ph / 2;
  ctx.fillStyle = 'rgba(24,14,54,0.86)';
  roundRect(x, y, pw, ph, 30); ctx.fill();
  ctx.strokeStyle = 'rgba(255,217,138,0.85)';
  ctx.lineWidth = 2.4;
  roundRect(x, y, pw, ph, 30); ctx.stroke();

  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffd98a';
  ctx.font = '900 20px system-ui, sans-serif';
  ctx.fillText(player.place === 1 ? '★ CHAMPION OF THE COVE ★' : '★ RACE COMPLETE ★', W / 2, y + 44);
  const placeGrad = ctx.createLinearGradient(0, y + 56, 0, y + 150);
  placeGrad.addColorStop(0, '#fff3b0'); placeGrad.addColorStop(1, '#ff5d73');
  ctx.fillStyle = placeGrad;
  ctx.font = '900 84px system-ui, sans-serif';
  ctx.fillText(ORDINAL[player.place - 1].toUpperCase() + ' PLACE', W / 2, y + 108);
  ctx.fillStyle = '#fff7e8';
  ctx.font = '700 20px ui-monospace, monospace';
  ctx.fillText(`Your time ${fmtTime(player.finishTime)}   •   Best lap ${fmtTime(player.bestLap)}`, W / 2, y + 164);

  const standings = [
    { name: 'You', body: RACERS[0].body, time: player.finishTime, you: true },
    ...rivals.map(r => ({ name: r.name, body: r.body, time: r.finishTime, you: false })),
  ].sort((a, b) => a.time - b.time);
  standings.forEach((e, i) => {
    const ry = y + 208 + i * 40;
    if (e.you) {
      ctx.fillStyle = 'rgba(255,176,46,0.30)';
      roundRect(x + 34, ry - 17, pw - 68, 34, 10); ctx.fill();
    }
    ctx.fillStyle = e.body;
    ctx.beginPath(); ctx.arc(x + 66, ry, 10, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#fff7e8';
    ctx.font = '800 20px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${i + 1}.  ${e.name}`, x + 90, ry + 1);
    ctx.textAlign = 'right';
    ctx.font = '700 19px ui-monospace, monospace';
    ctx.fillText(fmtTime(e.time), x + pw - 48, ry + 1);
    ctx.textAlign = 'center';
  });

  const pulse = 1 + Math.sin(G.time * 4.4) * 0.035;
  ctx.save();
  ctx.translate(W / 2, y + ph - 48);
  ctx.scale(pulse, pulse);
  const btnGrad = ctx.createLinearGradient(-190, 0, 190, 0);
  btnGrad.addColorStop(0, '#e4572e'); btnGrad.addColorStop(1, '#ffb02e');
  ctx.fillStyle = btnGrad;
  roundRect(-196, -29, 392, 58, 29); ctx.fill();
  ctx.fillStyle = '#2b1055';
  ctx.font = '900 25px system-ui, sans-serif';
  ctx.fillText('↻  RACE AGAIN (ENTER)', 0, 2);
  ctx.restore();
}

// ------------------------------------------------------------ shot staging
// ?shot=start|play|drift|end&seed=N stages a deterministic scene for the
// maker's screenshots; normal play never reads these parameters.
function stageShot() {
  const params = new URLSearchParams(location.search);
  const shot = params.get('shot');
  if (!shot) return;
  G.demo = true;
  if (shot === 'start') {
    G.mode = 'menu';
    return;
  }
  if (shot === 'play' || shot === 'drift') {
    G.mode = 'race';
    G.raceTime = 74.6;
    player.lap = 2;
    player.bestLap = 58.4;
    player.dist = START_DIST + TRACK_LEN + TRACK_LEN * 0.335;
    player.x = -0.18;
    player.speed = MAX_SPEED * 0.93;
    player.item = 'boost';
    const offsets = [4600, 3400, 2250, -1300, -2600, -3900, -5200];
    rivals.forEach((r, i) => {
      r.dist = player.dist + offsets[i];
      r.x = [-0.45, 0.38, -0.05, 0.55, -0.6, 0.2, -0.3][i];
      r.speed = MAX_SPEED * 0.9;
    });
    if (shot === 'drift') {
      player.dist = START_DIST + TRACK_LEN * 0.492;
      player.x = -0.28;
      player.drifting = true;
      player.driftDir = 1;
      player.driftCharge = 1.05;
      player.boostT = 1.4;
      G.shotDrift = true;
      rivals.forEach((r, i) => { r.dist = player.dist + [4200, 2850, -900, -2100, -3400, -4700, -6000][i]; });
    }
    updatePlaces();
    toast(shot === 'drift' ? 'Hairpin of the Comet' : 'Palm Coast', 30);
    return;
  }
  if (shot === 'end') {
    G.mode = 'race';
    player.dist = START_DIST + TRACK_LEN * 2.86;
    player.x = 0.05;
    player.speed = MAX_SPEED * 0.8;
    player.lap = 3;
    player.bestLap = 56.9;
    G.raceTime = 178.4;
    rivals.forEach((r, i) => {
      r.dist = player.dist + [-1400, -2900, -4300, -5800, -7400, -9100, -10900][i];
      r.x = [-0.4, 0.45, -0.15, 0.6, -0.55, 0.25, -0.3][i];
      r.speed = MAX_SPEED * 0.88;
    });
    finishRace();
    player.place = 1;
    player.finishTime = 178.4;
    G.toastT = 0;
  }
}
stageShot();

// -------------------------------------------------------------------- loop
let lastTs = performance.now();
function frame(ts) {
  // Screenshot staging runs in slow motion so the composed scene holds.
  const dt = clamp((ts - lastTs) / 1000, 0, 0.05) * (G.demo ? 0.022 : 1);
  lastTs = ts;
  update(dt);
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
