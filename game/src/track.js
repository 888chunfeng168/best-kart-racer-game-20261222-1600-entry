// Comet Cove circuit definition: a closed loop built from road segments.
// Each segment carries a curve value (how hard the road bends), a hill
// height for its far edge, roadside scenery, and optional pickups.
// The renderer projects these segments; the simulation reads curve + items.

export const SEG_LEN = 200;          // world units per segment
export const ROAD_W = 2100;          // half-width of the tarmac, world units
export const RUMBLE = 3;             // segments per rumble-strip colour band

// Deterministic PRNG so every visitor (and every screenshot) sees the
// same circuit, the same palms, the same item rows.
export function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = (a, b, t) => a + (b - a) * (-Math.cos(t * Math.PI) / 2 + 0.5);

// Scenery kinds the renderer knows how to paint.
export const SCENERY = {
  PALM: 'palm', PINE: 'pine', LANTERN: 'lantern', ROCK: 'rock',
  STAND: 'stand', ARCH: 'arch', SIGN: 'sign', UMBRELLA: 'umbrella',
  BOAT: 'boat', LIGHTHOUSE: 'lighthouse', CRATE: 'crate',
};

export function buildTrack(seed = 7) {
  const rng = makeRng(seed);
  const segs = [];
  let lastY = 0;

  const addSegment = (curve, y) => {
    const n = segs.length;
    segs.push({
      index: n,
      curve,
      p1: { world: { y: lastY, z: n * SEG_LEN }, camera: {}, screen: {} },
      p2: { world: { y, z: (n + 1) * SEG_LEN }, camera: {}, screen: {} },
      sprites: [],
      items: [],        // {kind:'box'|'pad', x, taken, respawn}
      slicks: [],       // dropped oil: {x, owner, born}
      fog: 0,
      clip: 0,
      looped: false,
      color: Math.floor(n / RUMBLE) % 2,
    });
    lastY = y;
  };

  // A stretch of road: ease the curve in, hold it, ease it out, while the
  // height glides to its target so hills never kink.
  const addRoad = (enter, hold, leave, curve, dy) => {
    const startY = lastY;
    const endY = startY + dy * SEG_LEN;
    const total = enter + hold + leave;
    for (let n = 0; n < enter; n++) {
      addSegment(easeInOut(0, curve, n / enter),
        easeInOut(startY, endY, n / total));
    }
    for (let n = 0; n < hold; n++) {
      addSegment(curve, easeInOut(startY, endY, (enter + n) / total));
    }
    for (let n = 0; n < leave; n++) {
      addSegment(easeInOut(curve, 0, n / leave),
        easeInOut(startY, endY, (enter + hold + n) / total));
    }
  };

  const S = 25, M = 45, L = 70;      // short / medium / long stretches
  // --- The lap, corner by corner. Names live in CORNERS below. ---
  addRoad(S, S, S, 0, 0);            // start/finish straight by the harbour
  addRoad(M, M, M, 2.2, 6);          // Lantern Rise, gentle right uphill
  addRoad(S, S, S, 0, -3);           // crest and breathe
  addRoad(M, M, M, -3.4, -8);        // Gullwing Drop, left sweeper down
  addRoad(S, M, S, 1.6, 2);          // market kink right
  addRoad(L, M, M, -2.6, 10);        // Palm Coast, long left along the sea
  addRoad(S, S, S, 0, 4);            // lighthouse straight
  addRoad(M, S, M, 4.2, -4);         // Hairpin of the Comet, hard right
  addRoad(S, S, S, -1.8, -6);        // switchback left
  addRoad(M, M, M, 2.8, -2);         // Boardwalk Bend right
  addRoad(S, S, S, 0, 0);            // boost straight
  addRoad(M, L, M, -2.0, 8);         // Sunset Climb, left and up
  addRoad(S, S, S, 3.0, 3);          // cliff flick right
  addRoad(M, M, M, -3.8, -10);       // Cove Plunge, left downhill
  addRoad(S, M, S, 0, -4);           // home straight approach
  addRoad(S, S, S, 1.2, 0);          // final gentle right onto the grid

  // Close the loop vertically: blend the tail heights back to zero so the
  // start line joins seamlessly.
  const total = segs.length;
  const tail = Math.min(60, total);
  for (let i = 0; i < tail; i++) {
    const seg = segs[total - tail + i];
    const t = (i + 1) / tail;
    seg.p2.world.y = lerp(seg.p2.world.y, 0, t * t);
    if (i + 1 < tail) segs[total - tail + i + 1].p1.world.y = seg.p2.world.y;
  }
  segs[0].p1.world.y = 0;

  decorate(segs, rng);
  placePickups(segs, rng);
  return segs;
}

function decorate(segs, rng) {
  const n = segs.length;
  const put = (i, kind, x, scale = 1) => {
    segs[((i % n) + n) % n].sprites.push({ kind, x, scale, flip: rng() < 0.5 });
  };
  // Start gantry + grandstands around the grid.
  put(2, SCENERY.ARCH, 0, 1.15);
  for (let i = -6; i < 14; i += 4) {
    put(i, SCENERY.STAND, -3.4, 1.2);
    put(i + 2, SCENERY.STAND, 3.4, 1.2);
  }
  // A palm avenue frames the grid so the cover shot reads instantly.
  for (let i = -4; i < 20; i += 3) {
    put(i, SCENERY.PALM, -2.05, 1.05);
    put(i + 1, SCENERY.PALM, 2.05, 1.05);
  }
  for (let i = 8; i < n; i++) {
    const seg = segs[i];
    const r = rng();
    const side = rng() < 0.5 ? -1 : 1;
    if (i % 7 === 0) {                       // lanterns line the whole lap
      put(i, SCENERY.LANTERN, -1.55, 0.9);
      put(i, SCENERY.LANTERN, 1.55, 0.9);
    }
    if (r < 0.34) put(i, SCENERY.PALM, side * (2.1 + rng() * 2.4), 0.9 + rng() * 0.7);
    else if (r < 0.46) put(i, SCENERY.PINE, side * (2.4 + rng() * 3), 0.9 + rng() * 0.8);
    else if (r < 0.53) put(i, SCENERY.ROCK, side * (1.9 + rng() * 1.6), 0.7 + rng() * 0.8);
    else if (r < 0.58) put(i, SCENERY.UMBRELLA, side * (2.6 + rng() * 2), 1);
    else if (r < 0.61) put(i, SCENERY.CRATE, side * (1.8 + rng() * 0.8), 0.9);
    if (rng() < 0.16) put(i, SCENERY.PALM, -side * (2.4 + rng() * 3), 0.8 + rng() * 0.6);
    if (i % 55 === 20) put(i, SCENERY.SIGN, side * 2.0, 1);
    void seg;
  }
  // Landmarks at memorable points of the lap.
  put(Math.floor(n * 0.36), SCENERY.LIGHTHOUSE, 5.2, 2.6);
  put(Math.floor(n * 0.37), SCENERY.BOAT, -6.5, 1.6);
  put(Math.floor(n * 0.62), SCENERY.BOAT, 6.8, 1.4);
  put(Math.floor(n * 0.80), SCENERY.LIGHTHOUSE, -6.0, 2.0);
}

function placePickups(segs, rng) {
  const n = segs.length;
  // Item-box rows: five boxes across the road, several times a lap.
  const rowsAt = [0.10, 0.27, 0.44, 0.58, 0.73, 0.88];
  for (const f of rowsAt) {
    const i = Math.floor(n * f);
    for (const x of [-0.72, -0.36, 0, 0.36, 0.72]) {
      segs[i].items.push({ kind: 'box', x, taken: false, respawn: 0, spin: rng() * 6.28 });
    }
  }
  // Boost pads: pairs on straights and corner exits, worth hunting for.
  const padsAt = [0.05, 0.20, 0.33, 0.50, 0.66, 0.78, 0.94];
  for (const f of padsAt) {
    const i = Math.floor(n * f);
    const x = (rng() * 1.2 - 0.6);
    segs[i].items.push({ kind: 'pad', x, taken: false, respawn: 0, spin: 0 });
    segs[i + 1].items.push({ kind: 'pad', x, taken: false, respawn: 0, spin: 0 });
  }
  // One early row so the opening lap teaches items within seconds.
  for (const x of [-0.5, 0, 0.5]) {
    segs[Math.floor(n * 0.035)].items.push({ kind: 'box', x, taken: false, respawn: 0, spin: x * 4 });
  }
  // A cheeky shortcut of pads hugging the inside of the hairpin.
  const hp = Math.floor(n * 0.50);
  for (let k = 0; k < 4; k++) {
    segs[hp + 6 + k].items.push({ kind: 'pad', x: 0.78, taken: false, respawn: 0, spin: 0 });
  }
}

// Named corners with the fraction of the lap where each begins, used for
// the "now entering" toast and the minimap labels.
export const CORNERS = [
  { at: 0.00, name: 'Harbour Straight' },
  { at: 0.08, name: 'Lantern Rise' },
  { at: 0.20, name: 'Gullwing Drop' },
  { at: 0.33, name: 'Palm Coast' },
  { at: 0.48, name: 'Hairpin of the Comet' },
  { at: 0.58, name: 'Boardwalk Bend' },
  { at: 0.70, name: 'Sunset Climb' },
  { at: 0.84, name: 'Cove Plunge' },
];

export function cornerAt(frac) {
  let cur = CORNERS[0];
  for (const c of CORNERS) if (frac >= c.at) cur = c;
  return cur;
}

// Minimap outline: integrate heading from segment curves once, then
// normalise into a unit box. The shape is the real circuit silhouette.
export function minimapPoints(segs) {
  const pts = [];
  let x = 0, y = 0, heading = -Math.PI / 2;
  // A closed circuit turns through exactly one full circle per lap.
  // Spread the shortfall evenly so the outline closes instead of
  // spiralling, while keeping each corner's relative tightness.
  const K = 0.0075;
  const curveSum = segs.reduce((sum, s) => sum + s.curve, 0) * K;
  const bias = (Math.PI * 2 - curveSum) / segs.length;
  for (const seg of segs) {
    pts.push({ x, y });
    heading += seg.curve * K + bias;
    x += Math.cos(heading);
    y += Math.sin(heading);
  }
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (const p of pts) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  const w = maxX - minX || 1, h = maxY - minY || 1;
  const s = 1 / Math.max(w, h);
  return pts.map(p => ({
    x: 0.5 + (p.x - (minX + maxX) / 2) * s,
    y: 0.5 + (p.y - (minY + maxY) / 2) * s,
  }));
}

export { clamp, lerp };
