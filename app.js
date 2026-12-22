import { CLUSTERS, SAMPLE } from './data.js';
import { CLASS_MODELS, WALLS, landingCone, routeRisk, presetRoutes, missionStatus } from './logic.js';

const W = 1000, H = 760;
const svg = document.getElementById('map');
const NS = 'http://www.w3.org/2000/svg';
const COLORS = { trap:'#f472b6', screen:'#38bdf8', smoke:'#a78bfa', recon:'#4ade80', flash:'#facc15', mobility:'#fb923c' };

let selected = CLUSTERS[0];
let route = [];
let uncertainty = 1;
let classFilter = 'all';
let mode = 'select'; // 'select' picks clusters, 'draw' adds route points — never both

const el = (tag, attrs = {}, text) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text) n.textContent = text;
  return n;
};
const X = (x) => x * W;
const Y = (y) => y * H;

// Original schematic map: abstract lanes, blocks, and two sites.
// Deliberately not a recreation of any game map.
function drawMap() {
  svg.append(el('rect', { x: 18, y: 18, width: W - 36, height: H - 36, rx: 22, fill: '#111c30', stroke: '#26365c', 'stroke-width': 2 }));
  const lanes = [
    'M90 660 L330 660 L330 470 L560 470 L560 250 L900 250',
    'M90 180 L420 180 L420 380 L760 380 L760 620 L900 620',
    'M500 660 L500 120',
  ];
  for (const d of lanes) svg.append(el('path', { d, fill: 'none', stroke: '#1d2c4d', 'stroke-width': 74, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  for (const d of lanes) svg.append(el('path', { d, fill: 'none', stroke: '#2b4170', 'stroke-width': 2, 'stroke-dasharray': '10 12' }));
  for (const wall of WALLS) {
    svg.append(el('rect', { x: X(wall.x), y: Y(wall.y), width: wall.w * W, height: wall.h * H, rx: 10, fill: '#16233d', stroke: '#2b4170' }));
  }
  for (const [x,y,label] of [[880,235,'SITE A'],[880,605,'SITE B'],[105,650,'SPAWN']]) {
    svg.append(el('circle', { cx: x, cy: y, r: 34, fill: 'none', stroke: '#3b548c', 'stroke-width': 2, 'stroke-dasharray': '6 7' }));
    svg.append(el('text', { x: x - 30, y: y + 5, fill: '#7d93bd', 'font-size': 17, 'font-weight': 700 }, label));
  }
}

function drawCone() {
  const cone = landingCone(selected, uncertainty);
  const pts = cone.points.map((p) => `${X(p.x)},${Y(p.y)}`).join(' ');
  svg.append(el('polygon', { class: 'cone-shape', points: pts, fill: COLORS[selected.cls], opacity: 0.28, stroke: COLORS[selected.cls], 'stroke-width': 2, 'stroke-dasharray': '9 7' }));
  svg.append(el('ellipse', { cx: X(cone.center.x), cy: Y(cone.center.y), rx: 46, ry: 32, fill: 'none', stroke: COLORS[selected.cls], 'stroke-width': 2.5 }));
  svg.append(el('text', { x: X(cone.center.x) - 58, y: Y(cone.center.y) - 44, fill: COLORS[selected.cls], 'font-size': 17, 'font-weight': 800 }, 'LANDING ZONE?'));
  // aim arrow
  svg.append(el('line', {
    x1: X(selected.x), y1: Y(selected.y),
    x2: X(selected.x + selected.aimX * 0.07), y2: Y(selected.y + selected.aimY * 0.07),
    stroke: '#f8fafc', 'stroke-width': 3.5, 'stroke-linecap': 'round',
  }));
  return cone;
}

function drawClusters() {
  const visible = CLUSTERS.filter((c) => classFilter === 'all' || c.cls === classFilter);
  const ordered = [...visible.filter((c) => c !== selected).sort((a, b) => a.count - b.count),
    ...(visible.includes(selected) ? [selected] : [])];
  for (const c of ordered) {
    const isSel = c === selected;
    const g = el('g', { class: 'cluster-dot' });
    const r = 7 + Math.min(13, c.count * 0.55);
    const title = el('title', {}, `${c.id} — ${CLASS_MODELS[c.cls].label}, ${c.count} casts`);
    g.append(title);
    g.append(el('circle', { cx: X(c.x), cy: Y(c.y), r: r + 9, fill: COLORS[c.cls], opacity: isSel ? 0.35 : 0.14 }));
    g.append(el('circle', { class: 'core', cx: X(c.x), cy: Y(c.y), r, fill: COLORS[c.cls], stroke: isSel ? '#fff' : '#0b1220', 'stroke-width': isSel ? 3.5 : 1.5 }));
    if (isSel) {
      g.append(el('circle', { class: 'selected-ring', cx: X(c.x), cy: Y(c.y), r: r + 16, fill: 'none', stroke: '#fff', 'stroke-width': 2, 'stroke-dasharray': '5 5', opacity: 0.9 }));
    }
    g.append(el('text', {
      x: X(c.x), y: Y(c.y) + 5, 'text-anchor': 'middle', fill: '#0b1220',
      'font-size': isSel ? 15 : 13, 'font-weight': 800,
      stroke: isSel ? '#fff' : 'none', 'stroke-width': isSel ? 3 : 0, 'paint-order': 'stroke',
    }, String(c.count)));
    g.addEventListener('click', (ev) => { ev.stopPropagation(); if (mode !== 'select') return; selected = c; setMode('draw'); render(); });
    svg.append(g);
  }
}

const SEGMENT_COLORS = { safe: '#4ade80', caution: '#fbbf24', danger: '#f87171', wall: '#e879f9' };

function drawRoute(risk) {
  if (route.length === 0) return;
  if (route.length > 1 && risk.segments.length) {
    for (const seg of risk.segments) {
      svg.append(el('line', {
        x1: X(seg.a.x), y1: Y(seg.a.y), x2: X(seg.b.x), y2: Y(seg.b.y),
        stroke: SEGMENT_COLORS[seg.level], 'stroke-width': seg.level === 'wall' ? 7 : 5,
        'stroke-dasharray': seg.level === 'wall' ? '4 7' : '13 9',
        'stroke-linecap': 'round',
      }));
      if (seg.level === 'wall') {
        const mx = X((seg.a.x + seg.b.x) / 2), my = Y((seg.a.y + seg.b.y) / 2);
        for (const [dx1, dy1, dx2, dy2] of [[-11, -11, 11, 11], [-11, 11, 11, -11]]) {
          svg.append(el('line', { x1: mx + dx1, y1: my + dy1, x2: mx + dx2, y2: my + dy2, stroke: '#e879f9', 'stroke-width': 4.5, 'stroke-linecap': 'round' }));
        }
        svg.append(el('text', { x: mx + 16, y: my - 12, fill: '#f0abfc', 'font-size': 16, 'font-weight': 800 }, 'WALL'));
      }
    }
  }
  for (const p of route) svg.append(el('circle', { cx: X(p.x), cy: Y(p.y), r: 7, fill: '#f8fafc', stroke: '#0b1220', 'stroke-width': 2 }));
}

function renderPanels(cone, risk) {
  const m = CLASS_MODELS[selected.cls];
  document.getElementById('shadowBody').innerHTML = `
    <table>
      <tr><td>Cluster</td><td><b>${selected.id}</b> — ${m.label}, ${selected.side} side</td></tr>
      <tr><td>Evidence</td><td>${selected.count} similar casts (spread ${selected.spreadM} m)</td></tr>
      <tr><td>Inferred range</td><td>${Math.round(cone.range * 120)} m along aim, pitch-adjusted</td></tr>
      <tr><td>Uncertainty</td><td>±${Math.round(cone.halfAngleDeg)}° probability cone</td></tr>
    </table>`;
  const mission = missionStatus(route, risk);
  const check = (ok, label) => `<li>${ok ? '✓' : '○'} ${label}</li>`;
  document.getElementById('missionBody').innerHTML = `
    <p>Reach <b>site A</b> with a walkable route scoring under <b>${mission.threshold}</b>.</p>
    <ul class="mission-checks">
      ${check(mission.reachesSite, 'Route ends at site A')}
      ${check(mission.walkable, 'Route crosses no wall')}
      ${check(mission.underThreshold, `Risk under ${mission.threshold}`)}
    </ul>
    <p class="verdict ${mission.accomplished ? 'safe' : 'cautious'}">${mission.accomplished ? 'Mission accomplished' : 'Mission not yet accomplished'}</p>`;
  const body = document.getElementById('riskBody');
  if (risk.score === null) {
    body.innerHTML = 'Click on the map to draw your clear route, point by point — or use a preset.';
    return;
  }
  const cls = risk.crossesWall ? 'wall' : risk.score >= 65 ? 'caught' : risk.score >= 38 ? 'risky' : risk.score >= 15 ? 'cautious' : 'safe';
  const levelLabel = { safe: 'Safe', caution: 'Caution', danger: 'Danger', wall: 'Crosses wall' };
  body.innerHTML = `
    <div class="score ${cls}">${risk.score}<span style="font-size:22px;color:var(--muted)">/100</span></div>
    <div class="verdict ${cls}">${risk.verdict}</div>
    ${risk.crossesWall ? '<p class="wall-warning">This route is not walkable: a segment crosses a wall. Move the flagged point — the score never calls a wall-crossing route safe.</p>' : ''}
    <table>${risk.factors.map((f) => `<tr><td>${f.name}</td><td>${f.value}</td></tr>`).join('')}</table>
    <h3>Per segment</h3>
    <ul class="segments">${risk.segments.map((seg) => `<li><span class="seg-dot seg-${seg.level}"></span>Segment ${seg.index}: <b>${levelLabel[seg.level]}</b> — ${Math.round(seg.exposure * 100)}% in cone, closest ${Math.round(seg.closest * 120)} m</li>`).join('')}</ul>`;
}

function render() {
  svg.replaceChildren();
  drawMap();
  const cone = drawCone();
  drawClusters();
  const risk = routeRisk(route, cone, selected);
  drawRoute(risk);
  renderPanels(cone, risk);
}

function setMode(next) {
  mode = next;
  document.getElementById('modeSelect').setAttribute('aria-pressed', String(mode === 'select'));
  document.getElementById('modeDraw').setAttribute('aria-pressed', String(mode === 'draw'));
  document.getElementById('modeStatus').textContent = mode === 'select'
    ? 'Mode: select a cast cluster' : 'Mode: draw your clear route';
  svg.style.cursor = mode === 'draw' ? 'crosshair' : 'pointer';
}
document.getElementById('modeSelect').addEventListener('click', () => setMode('select'));
document.getElementById('modeDraw').addEventListener('click', () => setMode('draw'));

svg.addEventListener('click', (ev) => {
  if (mode !== 'draw') return;
  const rect = svg.getBoundingClientRect();
  route.push({ x: (ev.clientX - rect.left) / rect.width, y: (ev.clientY - rect.top) / rect.height });
  render();
});

const filter = document.getElementById('classFilter');
for (const [key, m] of Object.entries(CLASS_MODELS)) {
  const opt = document.createElement('option');
  opt.value = key; opt.textContent = m.label;
  filter.append(opt);
}
filter.addEventListener('change', () => {
  classFilter = filter.value;
  const first = CLUSTERS.find((c) => classFilter === 'all' || c.cls === classFilter);
  if (first) selected = first;
  render();
});

const unc = document.getElementById('uncertainty');
unc.addEventListener('input', () => {
  uncertainty = Number(unc.value) / 100;
  document.getElementById('uncertaintyVal').textContent = `${unc.value}%`;
  render();
});

document.getElementById('presetStraight').addEventListener('click', () => {
  route = presetRoutes(selected).straight;
  render();
});
document.getElementById('presetFlank').addEventListener('click', () => {
  route = presetRoutes(selected).flank;
  render();
});
document.getElementById('undoRoute').addEventListener('click', () => { route.pop(); render(); });
document.getElementById('clearRoute').addEventListener('click', () => { route = []; render(); });

document.getElementById('sampleNote').textContent =
  `Demo sample: ${SAMPLE.clustersRepresented} casts represented as ${CLUSTERS.length} anonymized clusters, aggregated from ${SAMPLE.usableCasts} classified casts across ${SAMPLE.series} GRID series (${SAMPLE.totalCasts} casts sampled). Full build will aggregate across more series and load GRID data from the official starter repository instead of bundling it.`;

render();
