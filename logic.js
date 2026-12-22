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

/**
 * Score a clear route against a landing cone.
 * Risk combines: share of route inside the cone (exposure), closest
 * approach to the inferred landing centre, and how much evidence
 * (cluster count) backs the inference. Returns 0..100 + factor breakdown.
 */
export function routeRisk(route, cone, cluster) {
  const { points, length } = sampleRoute(route);
  if (points.length < 2) {
    return { score: null, verdict: 'Draw a route', exposure: 0, closest: null, length, factors: [] };
  }
  const inside = points.filter((p) => pointInPolygon(p, cone.points)).length;
  const exposure = inside / points.length;
  const closest = Math.min(...points.map((p) => Math.hypot(p.x - cone.center.x, p.y - cone.center.y)));
  const proximity = clamp01(1 - closest / 0.22);
  const evidence = clamp01(cluster.count / 20);
  // Crossing the inferred landing centre is dangerous even on a long route,
  // so proximity is squared and exposure is scaled before weighting.
  const raw = 100 * (0.42 * Math.min(1, exposure * 2) + 0.48 * proximity * proximity + 0.10 * evidence * exposure);
  const score = Math.round(Math.min(100, raw));
  const verdict = score >= 65 ? 'Likely caught' : score >= 38 ? 'Risky' : score >= 15 ? 'Cautious' : 'Probably safe';
  return {
    score, verdict, exposure, closest, length,
    factors: [
      { name: 'Route inside landing cone', value: `${Math.round(exposure * 100)}% of route` },
      { name: 'Closest approach to inferred landing', value: `${Math.round(closest * 120)} m (map units)` },
      { name: 'Evidence behind this shadow', value: `${cluster.count} similar casts in sample` },
      { name: 'Model uncertainty', value: `±${Math.round(cone.halfAngleDeg)}° cone, ${cone.model.label.toLowerCase()} prior` },
    ],
  };
}
