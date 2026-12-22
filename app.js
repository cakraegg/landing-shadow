import { CLUSTERS, SAMPLE } from './data.js';
import { CLASS_MODELS, landingCone, routeRisk } from './logic.js';

const W = 1000, H = 760;
const svg = document.getElementById('map');
const NS = 'http://www.w3.org/2000/svg';
const COLORS = { trap:'#f472b6', screen:'#38bdf8', smoke:'#a78bfa', recon:'#4ade80', flash:'#facc15', mobility:'#fb923c' };

let selected = CLUSTERS[0];
let route = [];
let uncertainty = 1;
let classFilter = 'all';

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
  const blocks = [[180,300,120,64],[620,120,150,70],[250,540,140,60],[640,500,120,84],[430,300,90,90]];
  for (const [x,y,w,h] of blocks) svg.append(el('rect', { x, y, width: w, height: h, rx: 10, fill: '#16233d', stroke: '#2b4170' }));
  for (const [x,y,label] of [[880,235,'SITE A'],[880,605,'SITE B'],[105,650,'SPAWN']]) {
    svg.append(el('circle', { cx: x, cy: y, r: 34, fill: 'none', stroke: '#3b548c', 'stroke-width': 2, 'stroke-dasharray': '6 7' }));
    svg.append(el('text', { x: x - 30, y: y + 5, fill: '#7d93bd', 'font-size': 17, 'font-weight': 700 }, label));
  }
}

function drawCone() {
  const cone = landingCone(selected, uncertainty);
  const pts = cone.points.map((p) => `${X(p.x)},${Y(p.y)}`).join(' ');
  svg.append(el('polygon', { points: pts, fill: COLORS[selected.cls], opacity: 0.28, stroke: COLORS[selected.cls], 'stroke-width': 2, 'stroke-dasharray': '9 7' }));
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
  for (const c of CLUSTERS) {
    if (classFilter !== 'all' && c.cls !== classFilter) continue;
    const g = el('g', { class: 'cluster-dot' });
    const r = 7 + Math.min(13, c.count * 0.55);
    g.append(el('circle', { cx: X(c.x), cy: Y(c.y), r: r + 9, fill: COLORS[c.cls], opacity: c === selected ? 0.35 : 0.14 }));
    g.append(el('circle', { class: 'core', cx: X(c.x), cy: Y(c.y), r, fill: COLORS[c.cls], stroke: c === selected ? '#fff' : '#0b1220', 'stroke-width': c === selected ? 3 : 1.5 }));
    g.append(el('text', { x: X(c.x) - 6, y: Y(c.y) + 5, fill: '#0b1220', 'font-size': 13, 'font-weight': 800 }, String(c.count)));
    g.addEventListener('click', (ev) => { ev.stopPropagation(); selected = c; render(); });
    svg.append(g);
  }
}

function drawRoute(risk) {
  if (route.length === 0) return;
  const color = risk.score === null ? '#fbbf24' : risk.score >= 65 ? '#f87171' : risk.score >= 38 ? '#fbbf24' : '#4ade80';
  if (route.length > 1) {
    svg.append(el('polyline', {
      points: route.map((p) => `${X(p.x)},${Y(p.y)}`).join(' '),
      fill: 'none', stroke: color, 'stroke-width': 5, 'stroke-dasharray': '13 9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    }));
  }
  for (const p of route) svg.append(el('circle', { cx: X(p.x), cy: Y(p.y), r: 7, fill: color, stroke: '#0b1220', 'stroke-width': 2 }));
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
  const body = document.getElementById('riskBody');
  if (risk.score === null) {
    body.innerHTML = 'Click on the map to draw your clear route, point by point — or use a preset.';
    return;
  }
  const cls = risk.score >= 65 ? 'caught' : risk.score >= 38 ? 'risky' : risk.score >= 15 ? 'cautious' : 'safe';
  body.innerHTML = `
    <div class="score ${cls}">${risk.score}<span style="font-size:22px;color:var(--muted)">/100</span></div>
    <div class="verdict ${cls}">${risk.verdict}</div>
    <table>${risk.factors.map((f) => `<tr><td>${f.name}</td><td>${f.value}</td></tr>`).join('')}</table>`;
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

svg.addEventListener('click', (ev) => {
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
  route = [
    { x: Math.max(0.04, selected.x - selected.aimX * 0.22), y: Math.min(0.96, Math.max(0.04, selected.y - selected.aimY * 0.22)) },
    { x: Math.min(0.96, Math.max(0.04, selected.x + selected.aimX * 0.3)), y: Math.min(0.96, Math.max(0.04, selected.y + selected.aimY * 0.3)) },
  ];
  render();
});
document.getElementById('presetFlank').addEventListener('click', () => {
  const px = -selected.aimY, py = selected.aimX;
  route = [
    { x: Math.max(0.04, selected.x - selected.aimX * 0.22 + px * 0.05), y: Math.min(0.96, Math.max(0.04, selected.y - selected.aimY * 0.22 + py * 0.05)) },
    { x: Math.min(0.96, Math.max(0.04, selected.x + px * 0.36)), y: Math.min(0.96, Math.max(0.04, selected.y + py * 0.36)) },
    { x: Math.min(0.96, Math.max(0.04, selected.x + selected.aimX * 0.3 + px * 0.2)), y: Math.min(0.96, Math.max(0.04, selected.y + selected.aimY * 0.3 + py * 0.2)) },
  ];
  render();
});
document.getElementById('undoRoute').addEventListener('click', () => { route.pop(); render(); });
document.getElementById('clearRoute').addEventListener('click', () => { route = []; render(); });

document.getElementById('sampleNote').textContent =
  `Demo sample: ${SAMPLE.clustersRepresented} casts represented as ${CLUSTERS.length} anonymized clusters, aggregated from ${SAMPLE.usableCasts} classified casts across ${SAMPLE.series} GRID series (${SAMPLE.totalCasts} casts sampled). Full build will aggregate across more series and load GRID data from the official starter repository instead of bundling it.`;

render();
