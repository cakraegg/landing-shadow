import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { landingCone, pointInPolygon, sampleRoute, routeRisk, analyzeSegments, segmentCrossesWall, segmentIntersectsRect, detourRoute, presetRoutes, missionStatus, resolveMapClick, filterSelection, segmentWalkable, pointWalkable, SPAWN, SITE_A, WALLS, CLASS_MODELS, LEVELS, MAP_BOUNDS } from './logic.js';
import { CLUSTERS, SAMPLE } from './data.js';

// Expose the private helpers in memory without changing the application's exports.
const logicSource = await readFile(new URL('./logic.js', import.meta.url), 'utf8');
const helpersUrl = `data:text/javascript;base64,${Buffer.from(`${logicSource}\nexport { segmentsIntersect, pointInRect, shortestPath };`).toString('base64')}`;
const { segmentsIntersect, pointInRect, shortestPath } = await import(helpersUrl);

const trap = { id: 't', cls: 'trap', count: 12, x: 0.3, y: 0.5, aimX: 1, aimY: 0, pitch: 0, spreadM: 3, side: 'defender' };

test('cone centre lies along aim direction at model range', () => {
  const cone = landingCone(trap);
  assert.ok(cone.center.x > trap.x);
  assert.ok(Math.abs(cone.center.y - trap.y) < 1e-9);
  assert.ok(Math.abs((cone.center.x - trap.x) - CLASS_MODELS.trap.range) < 1e-9);
});

test('aiming up stretches thrown range, aiming down shortens it', () => {
  const up = landingCone({ ...trap, cls: 'smoke', pitch: 0.3 });
  const flat = landingCone({ ...trap, cls: 'smoke', pitch: 0 });
  const down = landingCone({ ...trap, cls: 'smoke', pitch: -0.3 });
  assert.ok(up.range > flat.range && flat.range > down.range);
});

test('uncertainty scale widens the cone', () => {
  const narrow = landingCone(trap, 0.6);
  const wide = landingCone(trap, 1.6);
  assert.ok(wide.halfAngleDeg > narrow.halfAngleDeg);
  assert.ok(pointInPolygon({ x: trap.x + 0.05, y: trap.y + 0.02 }, wide.points));
  assert.ok(!pointInPolygon({ x: trap.x + 0.05, y: trap.y + 0.02 }, narrow.points));
});

test('pointInPolygon basic cases', () => {
  const square = [{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}];
  assert.equal(pointInPolygon({x:0.5,y:0.5}, square), true);
  assert.equal(pointInPolygon({x:1.5,y:0.5}, square), false);
});

test('sampleRoute interpolates and measures length', () => {
  const { points, length } = sampleRoute([{x:0,y:0},{x:0.3,y:0.4}], 0.05);
  assert.ok(Math.abs(length - 0.5) < 1e-9);
  assert.ok(points.length >= 10);
  assert.deepEqual(points[points.length - 1], {x:0.3,y:0.4});
});

test('route through cone scores far riskier than route far away', () => {
  const cone = landingCone(trap);
  const through = routeRisk([{x:0.2,y:0.5},{x:0.5,y:0.5}], cone, trap);
  const away = routeRisk([{x:0.2,y:0.05},{x:0.5,y:0.05}], cone, trap);
  assert.ok(through.score > 50, `through=${through.score}`);
  assert.ok(away.score < 15, `away=${away.score}`);
  assert.ok(through.exposure > away.exposure);
});

test('empty route asks for a route instead of scoring', () => {
  const cone = landingCone(trap);
  assert.equal(routeRisk([], cone, trap).score, null);
  assert.equal(routeRisk([{x:0.1,y:0.1}], cone, trap).score, null);
});

test('bundled sample is aggregated clusters only, inside map space', () => {
  assert.ok(CLUSTERS.length >= 20);
  assert.ok(SAMPLE.usableCasts > 400);
  for (const c of CLUSTERS) {
    assert.ok(c.x >= 0 && c.x <= 1 && c.y >= 0 && c.y <= 1, c.id);
    assert.ok(Math.abs(Math.hypot(c.aimX, c.aimY) - 1) < 0.02, c.id);
    assert.ok(!('player' in c) && !('team' in c) && !('occurred_at' in c), c.id);
  }
});

test('segment vs wall intersection', () => {
  const wall = WALLS[1]; // x .62-.77, y .158-.25
  assert.equal(segmentIntersectsRect({x:0.60,y:0.20},{x:0.80,y:0.20}, wall), true);
  assert.equal(segmentIntersectsRect({x:0.60,y:0.10},{x:0.80,y:0.10}, wall), false);
  assert.equal(segmentIntersectsRect({x:0.70,y:0.20},{x:0.90,y:0.20}, wall), true); // endpoint inside
  assert.ok(segmentCrossesWall({x:0.60,y:0.20},{x:0.80,y:0.20}));
  assert.equal(segmentCrossesWall({x:0.05,y:0.05},{x:0.20,y:0.05}), null);
});

test('segment intersects a rectangle only when it reaches the interior', () => {
  const rect = { x: 1, y: 0, w: 1, h: 1 };
  const cases = [
    [{x:0,y:0}, {x:1,y:0}, false], // endpoint touches a corner
    [{x:0,y:1}, {x:2,y:-1}, false], // grazes a corner in the middle
    [{x:0,y:0}, {x:3,y:0}, false], // runs along an edge
    [{x:1,y:-1}, {x:1,y:2}, false], // runs along a vertical edge
    [{x:1,y:0}, {x:2,y:1}, true], // corner-to-corner through the interior
    [{x:0,y:-1}, {x:3,y:2}, true], // enters a corner and exits the opposite corner
    [{x:1,y:0}, {x:3,y:0.5}, true], // enters a corner and exits the opposite side
    [{x:1.5,y:0.5}, {x:3,y:0.5}, true], // endpoint inside
    [{x:1.5,y:0.5}, {x:1.5,y:0.5}, true], // stationary inside
    [{x:1,y:0.5}, {x:1,y:0.5}, false], // stationary on the boundary
  ];
  for (const [a, b, expected] of cases) {
    assert.equal(segmentIntersectsRect(a, b, rect), expected, `${JSON.stringify(a)} to ${JSON.stringify(b)}`);
    assert.equal(segmentIntersectsRect(b, a, rect), expected, `${JSON.stringify(b)} to ${JSON.stringify(a)}`);
  }
  assert.equal(segmentIntersectsRect({x:0,y:0.5}, {x:3,y:0.5}, { ...rect, w: 0 }), false);
  assert.equal(segmentIntersectsRect({x:1.5,y:-1}, {x:1.5,y:2}, { ...rect, h: 0 }), false);
});

test('segmentsIntersect handles parallel and crossing segments', () => {
  assert.equal(segmentsIntersect({x:0,y:0}, {x:2,y:0}, {x:0,y:1}, {x:2,y:1}), false);
  assert.equal(segmentsIntersect({x:0,y:0}, {x:2,y:2}, {x:0,y:2}, {x:2,y:0}), true);
  assert.equal(segmentsIntersect({x:2,y:2}, {x:0,y:0}, {x:2,y:0}, {x:0,y:2}), true);
});

test('segmentsIntersect includes non-collinear shared endpoints but excludes collinear overlaps', () => {
  assert.equal(segmentsIntersect({x:0,y:0}, {x:1,y:0}, {x:1,y:0}, {x:1,y:1}), true);
  assert.equal(segmentsIntersect({x:0,y:0}, {x:2,y:0}, {x:1,y:0}, {x:3,y:0}), false);
  assert.equal(segmentsIntersect({x:0,y:0}, {x:1,y:0}, {x:2,y:0}, {x:3,y:0}), false);
});

test('pointInRect excludes borders and points just outside', () => {
  const rect = { x: 1, y: 2, w: 4, h: 6 };
  assert.equal(pointInRect({x:3,y:5}, rect), true);
  for (const point of [
    {x:1,y:5}, {x:5,y:5}, {x:3,y:2}, {x:3,y:8}, {x:1,y:2},
    {x:1-1e-9,y:5}, {x:5+1e-9,y:5}, {x:3,y:2-1e-9}, {x:3,y:8+1e-9},
  ]) assert.equal(pointInRect(point, rect), false, JSON.stringify(point));
});

test('shortestPath returns null for an unreachable target and an empty path for the start', () => {
  const start = { x: 0, y: 0 }, middle = { x: 1, y: 0 }, goal = { x: 2, y: 0 };
  const key = (point) => `${point.x},${point.y}`;
  const graph = { key, edges: new Map([
    [key(start), [{ to: key(middle), route: [start, middle], length: 1 }]],
    [key(middle), []],
    [key(goal), []],
  ]) };
  const edgeCost = (edge) => edge.length;
  assert.deepEqual(shortestPath(graph, start, middle, edgeCost), [start, middle]);
  assert.equal(shortestPath(graph, start, goal, edgeCost), null);
  assert.deepEqual(shortestPath(graph, start, { ...start }, edgeCost), []);
});

test('wall-crossing route is invalid, never safe', () => {
  const cone = landingCone(trap);
  const throughWall = routeRisk([{x:0.60,y:0.20},{x:0.80,y:0.20}], cone, trap);
  assert.equal(throughWall.crossesWall, true);
  assert.match(throughWall.verdict, /Invalid/);
  assert.equal(throughWall.segments[0].level, 'wall');
});

test('per-segment feedback judges each leg on its own', () => {
  const cone = landingCone(trap);
  const segs = analyzeSegments([{x:0.05,y:0.05},{x:0.20,y:0.50},{x:0.42,y:0.50}], cone);
  assert.equal(segs.length, 2);
  assert.equal(segs[1].level, 'danger'); // straight through the cone centre
  assert.ok(segs[1].exposure > segs[0].exposure);
  assert.ok(segs[1].score > segs[0].score);
});

test('risk score is graded: middle route scores in the middle', () => {
  const s = CLUSTERS[0]; // recon-1, the largest cluster
  const cone = landingCone(s);
  const clamp = (v) => Math.min(0.96, Math.max(0.04, v));
  const px = -s.aimY, py = s.aimX;
  const atOffset = (off) => routeRisk(detourRoute([
    { x: clamp(s.x - s.aimX * 0.22 + px * off), y: clamp(s.y - s.aimY * 0.22 + py * off) },
    { x: clamp(s.x + s.aimX * 0.3 + px * off), y: clamp(s.y + s.aimY * 0.3 + py * off) },
  ]), cone, s).score;
  const straight = atOffset(0), middle = atOffset(0.08), far = atOffset(0.28);
  assert.ok(straight > middle && middle > far, `${straight} > ${middle} > ${far}`);
  assert.ok(middle >= 15 && middle <= 45, `middle=${middle} should be a middle score`);
});

test('preset routes detour around walls and stay walkable', () => {
  for (const s of CLUSTERS) {
    const { straight, flank } = presetRoutes(s);
    for (const preset of [straight, flank]) {
      for (let i = 1; i < preset.length; i++) {
        assert.equal(segmentCrossesWall(preset[i - 1], preset[i]), null,
          `${s.id} preset segment ${i} crosses a wall`);
      }
    }
  }
});

test('straight preset stays far riskier than flank for the largest cluster', () => {
  const s = CLUSTERS[0];
  const cone = landingCone(s);
  const { straight: straightRoute, flank: flankRoute } = presetRoutes(s);
  const straight = routeRisk(straightRoute, cone, s);
  const flank = routeRisk(flankRoute, cone, s);
  assert.equal(straight.crossesWall, false);
  assert.equal(flank.crossesWall, false);
  assert.ok(straight.score >= flank.score + 25, `straight=${straight.score} flank=${flank.score}`);
});

test('round mission: reach site A walkable and under threshold', () => {
  const done = missionStatus([SPAWN, {x:0.5,y:0.3}, SITE_A], { score: 10, invalid: false, length: 1.4 });
  assert.equal(done.accomplished, true);
  const risky = missionStatus([SPAWN, SITE_A], { score: 60, invalid: false, length: 1.4 });
  assert.equal(risky.accomplished, false);
  assert.equal(risky.reachesSite, true);
  assert.equal(risky.underThreshold, false);
  const walled = missionStatus([SPAWN, SITE_A], { score: 0, invalid: true, length: 1.4 });
  assert.equal(walled.accomplished, false);
  assert.equal(walled.walkable, false);
  const short = missionStatus([SPAWN], { score: 0, invalid: false, length: 0 });
  assert.equal(short.reachesSite, false);
  assert.equal(missionStatus([], { score: null, invalid: false, length: 0 }).accomplished, false);
});

test('draw mode click on a cluster adds a point, never selects (no click conflicts)', () => {
  const largest = CLUSTERS[0];
  const onCluster = { x: largest.x, y: largest.y };
  assert.deepEqual(resolveMapClick('draw', onCluster, CLUSTERS), { action: 'add-point', point: onCluster });
  assert.equal(resolveMapClick('select', onCluster, CLUSTERS).action, 'select-cluster');
  assert.equal(resolveMapClick('select', onCluster, CLUSTERS).cluster, largest);
  assert.equal(resolveMapClick('select', { x: 0.02, y: 0.02 }, CLUSTERS).action, 'none');
  assert.equal(resolveMapClick('draw', { x: 0.02, y: 0.02 }, CLUSTERS).action, 'add-point');
});

test('presets start at spawn, end at site A, walkable for all clusters', () => {
  for (const c of CLUSTERS) {
    const { straight, flank } = presetRoutes(c);
    for (const preset of [straight, flank]) {
      assert.deepEqual(preset[0], SPAWN, `${c.id} preset must start at spawn`);
      assert.deepEqual(preset[preset.length - 1], SITE_A, `${c.id} preset must end at site A`);
      for (let i = 1; i < preset.length; i++) {
        assert.equal(segmentWalkable(preset[i - 1], preset[i]), true,
          `${c.id} preset segment ${i} leaves walkable corridors or crosses a wall`);
      }
      assert.equal(routeRisk(preset, landingCone(c), c).invalid, false, `${c.id} preset invalid`);
    }
  }
});

test('route not starting at spawn cannot accomplish the mission', () => {
  const noSpawn = missionStatus([{ x: 0.5, y: 0.3 }, SITE_A], { score: 1, invalid: false, length: 1 });
  assert.equal(noSpawn.startsAtSpawn, false);
  assert.equal(noSpawn.accomplished, false);
});

test('segment outside walkable corridors is invalid, never safe', () => {
  const cone = landingCone(trap);
  // North-east corner: far from every corridor centreline.
  assert.equal(pointWalkable({ x: 0.95, y: 0.05 }), false);
  const outside = routeRisk([{ x: 0.90, y: 0.05 }, { x: 0.97, y: 0.12 }], cone, trap);
  assert.equal(outside.outsideWalkable, true);
  assert.equal(outside.invalid, true);
  assert.match(outside.verdict, /Invalid/);
  assert.equal(outside.segments[0].level, 'outside');
});

test('filter never silently swaps the selected cluster', () => {
  const sel = CLUSTERS[0]; // recon
  const kept = filterSelection(sel, 'smoke');
  assert.equal(kept.selected, sel);
  assert.equal(kept.filteredOut, true);
  assert.equal(filterSelection(sel, 'recon').filteredOut, false);
  assert.equal(filterSelection(sel, 'all').filteredOut, false);
});

test('mission levels tighten the threshold and award points', () => {
  const route = [SPAWN, SITE_A];
  const risk = { score: 10, invalid: false, length: 1.4 };
  assert.equal(missionStatus(route, risk, 1).accomplished, true);
  assert.equal(missionStatus(route, risk, 2).accomplished, true);
  assert.equal(missionStatus(route, risk, 3).accomplished, false);
  assert.deepEqual(LEVELS.map((l) => l.riskThreshold), [25, 15, 8]);
  assert.ok(missionStatus(route, risk, 1).points > 0);
  assert.equal(missionStatus(route, { score: 60, invalid: false, length: 1.4 }, 1).points, 0);
});

test('landing cone centre and polygon stay inside map bounds for all clusters', () => {
  for (const c of CLUSTERS) {
    for (const u of [0.6, 1, 1.7]) {
      const cone = landingCone(c, u);
      assert.ok(cone.center.x >= MAP_BOUNDS.min && cone.center.x <= MAP_BOUNDS.max, `${c.id} centre x`);
      assert.ok(cone.center.y >= MAP_BOUNDS.min && cone.center.y <= MAP_BOUNDS.max, `${c.id} centre y`);
      for (const pt of cone.points) {
        assert.ok(pt.x >= MAP_BOUNDS.min && pt.x <= MAP_BOUNDS.max, `${c.id} polygon x`);
        assert.ok(pt.y >= MAP_BOUNDS.min && pt.y <= MAP_BOUNDS.max, `${c.id} polygon y`);
      }
    }
  }
});
