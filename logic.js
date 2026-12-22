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

const pointInRect = (p, r) => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;

function segmentsIntersect(a, b, c, d) {
  const orient = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
  return o1 !== o2 && o3 !== o4;
}

/** True when segment a-b passes through the interior of a wall rectangle. */
export function segmentIntersectsRect(a, b, r) {
  if (pointInRect(a, r) || pointInRect(b, r)) return true;
  const corners = [
    { x: r.x, y: r.y }, { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h },
  ];
  return corners.some((c, i) => segmentsIntersect(a, b, c, corners[(i + 1) % 4]));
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
export function detourRoute(route, walls = WALLS, margin = 0.018) {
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
 * Preset clear routes for a cluster: straight through the shadow vs a
 * flank around it. Both are guaranteed walkable — endpoints are pushed
 * out of walls and legs detour around them.
 */
export function presetRoutes(cluster) {
  const clamp = (v) => Math.min(0.96, Math.max(0.04, v));
  const pt = (along, side) => pushOutOfWalls({
    x: clamp(cluster.x + cluster.aimX * along - cluster.aimY * side),
    y: clamp(cluster.y + cluster.aimY * along + cluster.aimX * side),
  });
  return {
    straight: detourRoute([pt(-0.22, 0), pt(0.3, 0)]),
    flank: detourRoute([pt(-0.22, 0.05), pt(0, 0.36), pt(0.3, 0.2)]),
  };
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
  const center = {
    x: cluster.x + Math.cos(baseAngle) * range,
    y: cluster.y + Math.sin(baseAngle) * range,
  };
  // Cone polygon: cast point -> arc of plausible landing points.
  const points = [{ x: cluster.x, y: cluster.y }];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const a = baseAngle - halfAngle + (2 * halfAngle * i) / steps;
    // Far edge bulges: centre of arc reaches full range, edges fall short.
    const t = 1 - Math.abs(i / steps - 0.5) * 0.45;
    points.push({
      x: cluster.x + Math.cos(a) * range * 1.25 * t,
      y: cluster.y + Math.sin(a) * range * 1.25 * t,
    });
  }
  return { model, range, halfAngleDeg: model.halfAngleDeg * uncertaintyScale, center, points };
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

/** Schematic site A centre (normalized map space) and mission terms. */
export const SITE_A = { x: 0.88, y: 0.309 };
export const MISSION = { riskThreshold: 25, reachRadius: 0.09 };

/**
 * Tactical round mission (coach objective, not a game score): reach
 * site A with a walkable route whose risk stays under the threshold.
 * Returns each condition separately so the panel can show progress.
 */
export function missionStatus(route, risk) {
  const end = route && route.length ? route[route.length - 1] : null;
  const reachesSite = Boolean(end)
    && Math.hypot(end.x - SITE_A.x, end.y - SITE_A.y) <= MISSION.reachRadius;
  const walkable = Boolean(risk) && risk.score !== null && !risk.crossesWall;
  const underThreshold = Boolean(risk) && risk.score !== null && risk.score < MISSION.riskThreshold;
  return {
    reachesSite, walkable, underThreshold,
    accomplished: reachesSite && walkable && underThreshold,
    threshold: MISSION.riskThreshold,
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
    const score = Math.round(100 * clamp01(0.42 * Math.sqrt(exposure) + 0.38 * Math.pow(heat, 0.65)
      + 0.20 * Math.pow(clamp01(1 - closest / 0.22), 1.5)));
    const level = crossesWall ? 'wall'
      : score >= 55 ? 'danger' : score >= 22 ? 'caution' : 'safe';
    segments.push({ index: i, a, b, length, exposure, closest, heat, crossesWall, score, level });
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
    return { score: null, verdict: 'Draw a route', exposure: 0, closest: null, length, factors: [], segments: [], crossesWall: false };
  }
  const segments = analyzeSegments(route, cone);
  const crossesWall = segments.some((s) => s.crossesWall);
  const inside = points.filter((p) => pointInPolygon(p, cone.points)).length;
  const exposure = inside / points.length;
  const closest = Math.min(...points.map((p) => Math.hypot(p.x - cone.center.x, p.y - cone.center.y)));
  const heat = points.reduce((s, p) => {
    const d = Math.hypot(p.x - cone.center.x, p.y - cone.center.y);
    return s + Math.exp(-((d / 0.20) ** 2));
  }, 0) / points.length;
  const proximity = clamp01(1 - closest / 0.22);
  const evidence = clamp01(cluster.count / 20);
  const raw = 100 * (0.42 * Math.sqrt(exposure) + 0.36 * Math.pow(heat, 0.65)
    + 0.14 * Math.pow(proximity, 1.5) + 0.08 * evidence * exposure);
  const score = Math.round(Math.min(100, raw));
  const verdict = crossesWall ? 'Invalid — crosses a wall'
    : score >= 65 ? 'Likely caught' : score >= 38 ? 'Risky' : score >= 15 ? 'Cautious' : 'Probably safe';
  const wallSegs = segments.filter((s) => s.crossesWall).map((s) => s.index);
  return {
    score, verdict, exposure, closest, length, segments, crossesWall,
    factors: [
      ...(crossesWall ? [{ name: 'Wall check', value: `segment ${wallSegs.join(', ')} crosses a wall — route is not walkable` }] : []),
      { name: 'Route inside landing cone', value: `${Math.round(exposure * 100)}% of route` },
      { name: 'Closest approach to inferred landing', value: `${Math.round(closest * 120)} m (map units)` },
      { name: 'Evidence behind this shadow', value: `${cluster.count} similar casts in sample` },
      { name: 'Model uncertainty', value: `±${Math.round(cone.halfAngleDeg)}° cone, ${cone.model.label.toLowerCase()} prior` },
    ],
  };
}
