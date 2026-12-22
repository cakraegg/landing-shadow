import test from 'node:test';
import assert from 'node:assert/strict';
import { landingCone, pointInPolygon, sampleRoute, routeRisk, CLASS_MODELS } from './logic.js';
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
