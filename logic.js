// Landing Shadow inference model (pure logic, unit-tested).
//
// GRID + the ability supplement give us where utility was CAST, the aim
// direction, and caster velocity. They do not give where it LANDED.
// We therefore model each ability class with an explicit, inspectable
// throw/placement prior and render the result as a probability cone,
// never as a claimed exact landing point.

export const CLASS_MODELS = {
  // Placed devices: landing stays close to the cast point, narrow cone.
  trap:     { label: 'Trap / placed device', range: 0.055, halfAngleDeg: 16, uncertainty: 0.55 },
  // Screens/walls: deployed along the aim line at short-medium range.
  screen:   { label: 'Screen / wall',        range: 0.11,  halfAngleDeg: 20, uncertainty: 0.7 },
  // Smokes: thrown or targeted at medium range, wide landing spread.
  smoke:    { label: 'Smoke',                range: 0.17,  halfAngleDeg: 26, uncertainty: 1.0 },
  // Recon projectiles/creatures: travel far along the aim ray.
  recon:    { label: 'Recon projectile',     range: 0.24,  halfAngleDeg: 18, uncertainty: 0.85 },
  // Flashes: short-medium throw, timing matters more than exact spot.
  flash:    { label: 'Flash',                range: 0.13,  halfAngleDeg: 24, uncertainty: 0.9 },
  // Mobility: the "landing" is the caster's own destination.
  mobility: { label: 'Mobility',             range: 0.09,  halfAngleDeg: 22, uncertainty: 0.75 },
};

const clamp01 = (v) => Math.min(1, Math.max(0, v));

/** Single source of truth for every number shown on the page/README. */
export const SCORE_WEIGHTS = { exposure: 0.42, heat: 0.36, proximity: 0.14, evidence: 0.08 };
export const SEGMENT_WEIGHTS = { exposure: 0.42, heat: 0.38, proximity: 0.20 };
export const VERDICT_THRESHOLDS = { likelyCaught: 65, risky: 38, cautious: 15 };
export const SEGMENT_THRESHOLDS = { danger: 55, caution: 22 };
export const MAP_BOUNDS = { min: 0.02, max: 0.98 };
export const SPAWN = { x: 0.105, y: 0.855 };
export const SITE_A = { x: 0.88, y: 0.309 };
export const SITE_B = { x: 0.88, y: 0.796 };

/**
 * Schematic map walls/blocks, in normalized map space (0..1, y down).
 * Single source of truth: app.js draws exactly these rectangles, and
 * route validation tests segments against them. Original schematic
 * geometry — not a recreation of any game map.
 */
export const WALLS = [
  { x: 0.180, y: 0.395, w: 0.120, h: 0.084 },
  { x: 0.620, y: 0.158, w: 0.150, h: 0.092 },
  { x: 0.250, y: 0.711, w: 0.140, h: 0.079 },
  { x: 0.640, y: 0.658, w: 0.120, h: 0.111 },
  { x: 0.430, y: 0.395, w: 0.090, h: 0.118 },
];


/**
 * Walkable corridors: centreline segments of the schematic lanes.
 * Single source of truth — app.js draws exactly these lanes and route
 * validation samples against them. A point is walkable when it lies
 * within WALKABLE_HALF_WIDTH_PX of a centreline (map is 1000x760 px)
 * and outside every wall. Outside the corridors = invalid route,
 * exactly like crossing a wall.
 */
export const WALKABLE_HALF_WIDTH_PX = 78;
export const WALKABLE_SEGMENTS = [
  [{ x: 0.09, y: 0.237 }, { x: 0.09, y: 0.868 }],   // west lane
  [{ x: 0.33, y: 0.329 }, { x: 0.33, y: 0.868 }],   // west-mid vertical
  [{ x: 0.50, y: 0.158 }, { x: 0.50, y: 0.868 }],   // mid vertical
  [{ x: 0.56, y: 0.329 }, { x: 0.56, y: 0.618 }],   // mid-east vertical
  [{ x: 0.76, y: 0.329 }, { x: 0.76, y: 0.816 }],   // east vertical
  [{ x: 0.88, y: 0.309 }, { x: 0.88, y: 0.796 }],   // site lane A-B
  [{ x: 0.09, y: 0.237 }, { x: 0.50, y: 0.237 }],   // north lane
  [{ x: 0.33, y: 0.329 }, { x: 0.88, y: 0.329 }],   // site A approach
  [{ x: 0.09, y: 0.500 }, { x: 0.76, y: 0.500 }],   // mid lane
  [{ x: 0.33, y: 0.618 }, { x: 0.76, y: 0.618 }],   // south-mid lane
  [{ x: 0.76, y: 0.816 }, { x: 0.88, y: 0.816 }],   // site B approach
  [{ x: 0.09, y: 0.868 }, { x: 0.50, y: 0.868 }],   // spawn lane
];

const pxDist = (p, a, b) => {
  const P = { x: p.x * 1000, y: p.y * 760 }, A = { x: a.x * 1000, y: a.y * 760 }, B = { x: b.x * 1000, y: b.y * 760 };
  const dx = B.x - A.x, dy = B.y - A.y, len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : clamp01(((P.x - A.x) * dx + (P.y - A.y) * dy) / len2);
  return Math.hypot(P.x - (A.x + t * dx), P.y - (A.y + t * dy));
};

export function pointWalkable(p, walls = WALLS) {
  if (p.x < MAP_BOUNDS.min || p.x > MAP_BOUNDS.max || p.y < MAP_BOUNDS.min || p.y > MAP_BOUNDS.max) return false;
  if (walls.some((w) => p.x > w.x && p.x < w.x + w.w && p.y > w.y && p.y < w.y + w.h)) return false;
  if (pxDist(p, SPAWN, SPAWN) <= 48 || pxDist(p, SITE_A, SITE_A) <= 48) return true;
  return WALKABLE_SEGMENTS.some(([a, b]) => pxDist(p, a, b) <= WALKABLE_HALF_WIDTH_PX);
}

/** True only when every sampled point of the segment stays walkable. */
export function segmentWalkable(a, b, walls = WALLS) {
  const n = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.006));
  for (let i = 0; i <= n; i++) {
    if (!pointWalkable({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }, walls)) return false;
  }
  return true;
}

const pointInRect = (p, r) => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;

function segmentsIntersect(a, b, c, d) {
  const orient = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
  return o1 !== o2 && o3 !== o4;
}

/** True when segment a-b passes through the interior of a wall rectangle. */
export function segmentIntersectsRect(a, b, r) {
  if (pointInRect(a, r) || pointInRect(b, r)) return true;
  let start = 0, end = 1;
  for (const [origin, delta, min, max] of [
    [a.x, b.x - a.x, r.x, r.x + r.w],
    [a.y, b.y - a.y, r.y, r.y + r.h],
  ]) {
    if (min >= max) return false;
    if (delta === 0) {
      if (origin <= min || origin >= max) return false;
    } else {
      const t1 = (min - origin) / delta, t2 = (max - origin) / delta;
      start = Math.max(start, Math.min(t1, t2));
      end = Math.min(end, Math.max(t1, t2));
      if (start >= end) return false;
    }
  }
  return true;
}

/** First wall a segment crosses, or null when the segment is walkable. */
export function segmentCrossesWall(a, b, walls = WALLS) {
  return walls.find((w) => segmentIntersectsRect(a, b, w)) ?? null;
}

/**
 * Insert detour waypoints so no segment crosses a wall. Used by the
 * preset routes: a preset must always be a walkable route. Manual
 * routes are NOT auto-fixed — they are flagged instead, so the coach
 * sees exactly which segment is invalid.
 */
export function detourRoute(route, walls = WALLS, margin = 0.012) {
  if (!route || route.length < 2) return route ? [...route] : [];
  const out = [route[0]];
  // Returns waypoints from a (exclusive) to b (inclusive), or null when
  // no walkable detour exists within the depth budget. Corners are
  // tried cheapest-first, so the result is the shortest detour found.
  const walk = (a, b, depth) => {
    const wall = segmentCrossesWall(a, b, walls);
    if (!wall) return [b];
    if (depth > 8) return null;
    const corners = [
      { x: wall.x - margin, y: wall.y - margin },
      { x: wall.x + wall.w + margin, y: wall.y - margin },
      { x: wall.x + wall.w + margin, y: wall.y + wall.h + margin },
      { x: wall.x - margin, y: wall.y + wall.h + margin },
    ].map((p) => ({ x: clamp01(p.x), y: clamp01(p.y) }))
      .filter((p) => Math.hypot(p.x - a.x, p.y - a.y) > 1e-9 && Math.hypot(p.x - b.x, p.y - b.y) > 1e-9)
      .sort((p, q) => (Math.hypot(p.x - a.x, p.y - a.y) + Math.hypot(b.x - p.x, b.y - p.y))
        - (Math.hypot(q.x - a.x, q.y - a.y) + Math.hypot(b.x - q.x, b.y - q.y)));
    for (const via of corners) {
      const left = walk(a, via, depth + 1);
      if (!left) continue;
      const right = walk(via, b, depth + 1);
      if (right) return [...left, ...right];
    }
    return null;
  };
  for (let i = 1; i < route.length; i++) {
    const leg = walk(route[i - 1], route[i], 0);
    // Endpoint inside a wall cannot be detoured; keep it so validation
    // flags the segment instead of silently moving the coach's point.
    out.push(...(leg ?? [route[i]]));
  }
  return out;
}

/** Move a point out of any wall it sits inside, to the nearest edge. */
export function pushOutOfWalls(point, walls = WALLS, margin = 0.015) {
  let p = { ...point };
  for (const w of walls) {
    if (p.x > w.x - margin && p.x < w.x + w.w + margin && p.y > w.y - margin && p.y < w.y + w.h + margin) {
      const exits = [
        { x: w.x - margin, y: p.y }, { x: w.x + w.w + margin, y: p.y },
        { x: p.x, y: w.y - margin }, { x: p.x, y: w.y + w.h + margin },
      ].sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y));
      p = exits[0];
    }
  }
  return { x: clamp01(p.x), y: clamp01(p.y) };
}

/**
 * Corridor graph: nodes are lane endpoints + intersections + spawn +
 * site A; edges run along lanes between neighbouring nodes. Presets
 * pathfind on this graph, so they always start at spawn, end at
 * site A, and stay inside the walkable corridors (detouring walls).
 */
let cachedGraph = null;
function corridorGraph() {
  if (cachedGraph) return cachedGraph;
  const key = (p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`;
  const nodes = new Map();
  const add = (p) => { if (!nodes.has(key(p))) nodes.set(key(p), { ...p }); return nodes.get(key(p)); };
  for (const [a, b] of WALKABLE_SEGMENTS) { add(a); add(b); }
  for (const [a, b] of WALKABLE_SEGMENTS) {
    for (const [c, d] of WALKABLE_SEGMENTS) {
      // axis-aligned intersection
      if (a.x === b.x && c.y === d.y
        && c.x <= a.x && a.x <= d.x && a.y <= c.y && c.y <= b.y) add({ x: a.x, y: c.y });
    }
  }
  add(SPAWN); add(SITE_A);
  const edges = new Map([...nodes.keys()].map((k) => [k, []]));
  const link = (p, q) => {
    const route = detourRoute([p, q]);
    let ok = true;
    for (let i = 1; i < route.length; i++) if (!segmentWalkable(route[i - 1], route[i])) ok = false;
    if (!ok) return;
    const length = route.reduce((sum, pt, i) => (i ? sum + Math.hypot(pt.x - route[i - 1].x, pt.y - route[i - 1].y) : 0), 0);
    edges.get(key(p)).push({ to: key(q), route, length });
    edges.get(key(q)).push({ to: key(p), route: [...route].reverse(), length });
  };
  for (const [a, b] of WALKABLE_SEGMENTS) {
    const on = [...nodes.values()].filter((p) => pxDist(p, a, b) < 0.6)
      .sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y));
    for (let i = 1; i < on.length; i++) link(on[i - 1], on[i]);
  }
  link(SPAWN, { x: 0.09, y: 0.868 });
  cachedGraph = { nodes, edges, key };
  return cachedGraph;
}

function shortestPath(graph, from, to, edgeCost) {
  const dist = new Map([[graph.key(from), 0]]);
  const prev = new Map();
  const queue = [graph.key(from)];
  while (queue.length) {
    queue.sort((a, b) => (dist.get(a) ?? Infinity) - (dist.get(b) ?? Infinity));
    const cur = queue.shift();
    if (cur === graph.key(to)) break;
    for (const e of graph.edges.get(cur) ?? []) {
      const nd = (dist.get(cur) ?? Infinity) + edgeCost(e);
      if (nd < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, nd); prev.set(e.to, { from: cur, route: e.route }); queue.push(e.to); }
    }
  }
  if (!prev.has(graph.key(to)) && graph.key(from) !== graph.key(to)) return null;
  const legs = [];
  let cur = graph.key(to);
  while (cur !== graph.key(from)) { const step = prev.get(cur); legs.unshift(step.route); cur = step.from; }
  const out = [];
  for (const leg of legs) for (const p of leg) {
    if (!out.length || Math.hypot(p.x - out[out.length - 1].x, p.y - out[out.length - 1].y) > 1e-9) out.push(p);
  }
  return out;
}

/**
 * Preset clear routes, both spawn -> site A and walkable:
 * straight = corridor path routed via the node nearest the inferred
 * landing centre (the direct clear through the shadow);
 * flank = corridor path minimising length + landing-heat exposure
 * (the safest detour). Both end exactly at SITE_A.
 */
export function presetRoutes(cluster, uncertaintyScale = 1) {
  const graph = corridorGraph();
  const cone = landingCone(cluster, uncertaintyScale);
  const via = [...graph.nodes.values()]
    .filter((p) => pointWalkable(p)
      && Math.hypot(p.x - SPAWN.x, p.y - SPAWN.y) > 0.05 && Math.hypot(p.x - SITE_A.x, p.y - SITE_A.y) > 0.05)
    .sort((p, q) => Math.hypot(p.x - cone.center.x, p.y - cone.center.y)
      - Math.hypot(q.x - cone.center.x, q.y - cone.center.y))[0];
  const leg1 = shortestPath(graph, SPAWN, via, (e) => e.length);
  const leg2 = shortestPath(graph, via, SITE_A, (e) => e.length);
  const straight = [...(leg1 ?? [SPAWN]), ...(leg2 ?? [SITE_A]).slice(1)];
  const heatCost = (e) => {
    const { points } = sampleRoute(e.route);
    const heat = points.reduce((sum, p) => sum + Math.exp(-((Math.hypot(p.x - cone.center.x, p.y - cone.center.y) / 0.20) ** 2)), 0)
      / Math.max(1, points.length);
    const exposed = points.filter((p) => pointInPolygon(p, cone.points)).length / Math.max(1, points.length);
    return e.length * (1 + 4 * heat + 2 * exposed);
  };
  const flank = shortestPath(graph, SPAWN, SITE_A, heatCost) ?? straight;
  return { straight, flank };
}

/**
 * Pure click decision — the no-click-conflict contract, unit-tested:
 * draw mode ALWAYS adds a route point, even exactly on a cluster;
 * select mode only ever selects the nearest cluster (or nothing).
 */
export function resolveMapClick(mode, point, clusters) {
  if (mode === 'draw') return { action: 'add-point', point };
  let best = null, bestDist = Infinity;
  for (const c of clusters) {
    const d = pxDist(point, c, c);
    if (d < bestDist) { best = c; bestDist = d; }
  }
  return best && bestDist <= 55 ? { action: 'select-cluster', cluster: best } : { action: 'none' };
}

/**
 * Filter change never silently swaps the selected cluster: the
 * selection is kept and flagged when the filter hides it.
 */
export function filterSelection(selected, classFilter) {
  return { selected, filteredOut: classFilter !== 'all' && selected.cls !== classFilter };
}

/**
 * Build the landing probability cone for one cast cluster.
 * Coordinates are normalized map space (0..1, y down). Aim is a unit vector.
 * Pitch (view.z) stretches range for thrown classes: aiming up throws farther.
 */
export function landingCone(cluster, uncertaintyScale = 1) {
  const model = CLASS_MODELS[cluster.cls] ?? CLASS_MODELS.smoke;
  const pitchBoost = 1 + Math.max(-0.35, Math.min(0.9, cluster.pitch * 2.2));
  const range = model.range * pitchBoost;
  const halfAngle = (model.halfAngleDeg * Math.PI / 180) * uncertaintyScale;
  const baseAngle = Math.atan2(cluster.aimY, cluster.aimX);
  const rawCenter = {
    x: cluster.x + Math.cos(baseAngle) * range,
    y: cluster.y + Math.sin(baseAngle) * range,
  };
  // The inferred landing can project past the schematic map edge. The
  // centre is clamped inside the map and the polygon clipped to the
  // map bounds, flagged via `clipped`, and route scoring uses this
  // same clamped cone — what is drawn is what is scored.
  const clampBounds = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const center = { x: clampBounds(rawCenter.x, 0.06, 0.94), y: clampBounds(rawCenter.y, 0.06, 0.94) };
  let clipped = center.x !== rawCenter.x || center.y !== rawCenter.y;
  // Cone polygon: cast point -> arc of plausible landing points.
  const points = [{ x: cluster.x, y: cluster.y }];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const a = baseAngle - halfAngle + (2 * halfAngle * i) / steps;
    // Far edge bulges: centre of arc reaches full range, edges fall short.
    const t = 1 - Math.abs(i / steps - 0.5) * 0.45;
    const raw = {
      x: cluster.x + Math.cos(a) * range * 1.25 * t,
      y: cluster.y + Math.sin(a) * range * 1.25 * t,
    };
    const pt = { x: clampBounds(raw.x, MAP_BOUNDS.min, MAP_BOUNDS.max), y: clampBounds(raw.y, MAP_BOUNDS.min, MAP_BOUNDS.max) };
    if (pt.x !== raw.x || pt.y !== raw.y) clipped = true;
    points.push(pt);
  }
  return { model, range, halfAngleDeg: model.halfAngleDeg * uncertaintyScale, center, points, clipped };
}

export function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x, yi = polygon[i].y;
    const xj = polygon[j].x, yj = polygon[j].y;
    const crosses = (yi > point.y) !== (yj > point.y)
      && point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

export function distanceToSegment(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = clamp01(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2);
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Sample a polyline route at fixed spacing; returns points + total length. */
export function sampleRoute(route, spacing = 0.008) {
  if (!route || route.length === 0) return { points: [], length: 0 };
  if (route.length === 1) return { points: [route[0]], length: 0 };
  const points = [route[0]];
  let length = 0;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    length += segLen;
    const n = Math.max(1, Math.floor(segLen / spacing));
    for (let k = 1; k <= n; k++) {
      points.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
    }
  }
  return { points, length };
}

/** Round-mission levels: same spawn->site A clear, tighter risk caps. */
export const LEVELS = [
  { level: 1, riskThreshold: 25, label: 'Level 1 — clear under 25' },
  { level: 2, riskThreshold: 15, label: 'Level 2 — clear under 15' },
  { level: 3, riskThreshold: 8, label: 'Level 3 — clear under 8' },
];
export const MISSION = { riskThreshold: LEVELS[0].riskThreshold, reachRadius: 0.09, spawnRadius: 0.035 };

/**
 * Tactical round mission (coach objective with a win/lose loop, not an
 * avatar game): start at spawn, end at site A, stay walkable (no wall,
 * never outside the corridors), risk under the level threshold.
 * Points reward low risk and short routes; the optional round timer
 * is display-only and never changes the score.
 */
export function missionStatus(route, risk, level = 1) {
  const lvl = LEVELS.find((l) => l.level === level) ?? LEVELS[0];
  const start = route && route.length ? route[0] : null;
  const end = route && route.length ? route[route.length - 1] : null;
  const startsAtSpawn = Boolean(start)
    && Math.hypot(start.x - SPAWN.x, start.y - SPAWN.y) <= MISSION.spawnRadius;
  const reachesSite = Boolean(end)
    && Math.hypot(end.x - SITE_A.x, end.y - SITE_A.y) <= MISSION.reachRadius;
  const walkable = Boolean(risk) && risk.score !== null && !risk.invalid;
  const underThreshold = Boolean(risk) && risk.score !== null && risk.score < lvl.riskThreshold;
  const accomplished = startsAtSpawn && reachesSite && walkable && underThreshold;
  const points = accomplished
    ? Math.max(10, Math.round(100 - risk.score * 2 - risk.length * 12)) : 0;
  return {
    startsAtSpawn, reachesSite, walkable, underThreshold, accomplished, points,
    threshold: lvl.riskThreshold, level: lvl.level,
  };
}

/**
 * Per-segment feedback: every leg of the route is judged on its own —
 * wall crossing first (invalid), then cone exposure and closest
 * approach to the inferred landing centre. Levels: wall / danger /
 * caution / safe, each with a graded 0..100 segment score.
 */
export function analyzeSegments(route, cone) {
  const segments = [];
  if (!route || route.length < 2) return segments;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i];
    const { points, length } = sampleRoute([a, b]);
    const inside = points.filter((p) => pointInPolygon(p, cone.points)).length;
    const exposure = points.length ? inside / points.length : 0;
    const closest = Math.min(...points.map((p) => Math.hypot(p.x - cone.center.x, p.y - cone.center.y)));
    const heat = points.reduce((s, p) => {
      const d = Math.hypot(p.x - cone.center.x, p.y - cone.center.y);
      return s + Math.exp(-((d / 0.20) ** 2));
    }, 0) / points.length;
    const crossesWall = Boolean(segmentCrossesWall(a, b));
    const outsideWalkable = !crossesWall && !segmentWalkable(a, b);
    const score = Math.round(100 * clamp01(SEGMENT_WEIGHTS.exposure * Math.sqrt(exposure)
      + SEGMENT_WEIGHTS.heat * Math.pow(heat, 0.65)
      + SEGMENT_WEIGHTS.proximity * Math.pow(clamp01(1 - closest / 0.22), 1.5)));
    const level = crossesWall ? 'wall' : outsideWalkable ? 'outside'
      : score >= SEGMENT_THRESHOLDS.danger ? 'danger'
      : score >= SEGMENT_THRESHOLDS.caution ? 'caution' : 'safe';
    segments.push({ index: i, a, b, length, exposure, closest, heat, crossesWall, outsideWalkable, score, level });
  }
  return segments;
}

/**
 * Score a clear route against a landing cone.
 * Graded, not binary: cone exposure enters as a square root, a
 * Gaussian "heat" around the inferred landing centre rewards routes
 * that merely skirt the shadow with middle scores, and proximity is
 * softened. A route crossing a wall is invalid regardless of score —
 * the verdict says so instead of ever calling it safe.
 * Returns 0..100 + factor breakdown + per-segment analysis.
 */
export function routeRisk(route, cone, cluster) {
  const { points, length } = sampleRoute(route);
  if (points.length < 2) {
    return { score: null, verdict: 'Draw a route', exposure: 0, closest: null, length, factors: [], segments: [], crossesWall: false, outsideWalkable: false, invalid: false };
  }
  const segments = analyzeSegments(route, cone);
  const crossesWall = segments.some((s) => s.crossesWall);
  const outsideWalkable = segments.some((s) => s.outsideWalkable);
  const invalid = crossesWall || outsideWalkable;
  const inside = points.filter((p) => pointInPolygon(p, cone.points)).length;
  const exposure = inside / points.length;
  const closest = Math.min(...points.map((p) => Math.hypot(p.x - cone.center.x, p.y - cone.center.y)));
  const heat = points.reduce((s, p) => {
    const d = Math.hypot(p.x - cone.center.x, p.y - cone.center.y);
    return s + Math.exp(-((d / 0.20) ** 2));
  }, 0) / points.length;
  const proximity = clamp01(1 - closest / 0.22);
  const evidence = clamp01(cluster.count / 20);
  const raw = 100 * (SCORE_WEIGHTS.exposure * Math.sqrt(exposure) + SCORE_WEIGHTS.heat * Math.pow(heat, 0.65)
    + SCORE_WEIGHTS.proximity * Math.pow(proximity, 1.5) + SCORE_WEIGHTS.evidence * evidence * exposure);
  const score = Math.round(Math.min(100, raw));
  const verdict = crossesWall ? 'Invalid — crosses a wall'
    : outsideWalkable ? 'Invalid — outside walkable corridors'
    : score >= VERDICT_THRESHOLDS.likelyCaught ? 'Likely caught'
    : score >= VERDICT_THRESHOLDS.risky ? 'Risky'
    : score >= VERDICT_THRESHOLDS.cautious ? 'Cautious' : 'Probably safe';
  const wallSegs = segments.filter((s) => s.crossesWall).map((s) => s.index);
  return {
    score, verdict, exposure, closest, length, segments, crossesWall, outsideWalkable, invalid,
    factors: [
      ...(crossesWall ? [{ name: 'Wall check', value: `segment ${wallSegs.join(', ')} crosses a wall — route is not walkable` }] : []),
      ...(outsideWalkable ? [{ name: 'Walkable check', value: `segment ${segments.filter((x) => x.outsideWalkable).map((x) => x.index).join(', ')} leaves the walkable corridors — route is not walkable` }] : []),
      { name: 'Route inside landing cone', value: `${Math.round(exposure * 100)}% of route` },
      { name: 'Closest approach to inferred landing', value: `${Math.round(closest * 120)} m (map units)` },
      { name: 'Evidence behind this shadow', value: `${cluster.count} similar casts in sample` },
      { name: 'Model uncertainty', value: `±${Math.round(cone.halfAngleDeg)}° cone, ${cone.model.label.toLowerCase()} prior` },
    ],
  };
}
