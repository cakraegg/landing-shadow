import test from 'node:test';
import assert from 'node:assert/strict';
import { landingCone, pointInPolygon, sampleRoute, routeRisk, analyzeSegments, segmentCrossesWall, segmentIntersectsRect, detourRoute, presetRoutes, missionStatus, SITE_A, WALLS, CLASS_MODELS } from './logic.js';
import { CLUSTERS, SAMPLE } from './data.js';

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
  const done = missionStatus([{x:0.5,y:0.3}, SITE_A], { score: 10, crossesWall: false });
  assert.equal(done.accomplished, true);
  const risky = missionStatus([{x:0.5,y:0.3}, SITE_A], { score: 60, crossesWall: false });
  assert.equal(risky.accomplished, false);
  assert.equal(risky.reachesSite, true);
  assert.equal(risky.underThreshold, false);
  const walled = missionStatus([{x:0.5,y:0.3}, SITE_A], { score: 0, crossesWall: true });
  assert.equal(walled.accomplished, false);
  assert.equal(walled.walkable, false);
  const short = missionStatus([{x:0.5,y:0.3}], { score: 0, crossesWall: false });
  assert.equal(short.reachesSite, false);
  assert.equal(missionStatus([], { score: null, crossesWall: false }).accomplished, false);
});
