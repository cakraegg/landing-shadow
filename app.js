import { CLUSTERS, SAMPLE } from './data.js';
import {
  CLASS_MODELS, WALLS, WALKABLE_SEGMENTS, SPAWN, SITE_A, SITE_B, LEVELS,
  SCORE_WEIGHTS, SEGMENT_WEIGHTS, VERDICT_THRESHOLDS, SEGMENT_THRESHOLDS,
  landingCone, routeRisk, presetRoutes, missionStatus, resolveMapClick, filterSelection,
  sampleRoute,
} from './logic.js';

const W = 1000, H = 760;
const svg = document.getElementById('map');
const NS = 'http://www.w3.org/2000/svg';
const COLORS = { trap:'#f472b6', screen:'#38bdf8', smoke:'#a78bfa', recon:'#4ade80', flash:'#facc15', mobility:'#fb923c' };
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let selected = CLUSTERS[0];
let route = [];
let uncertainty = 1;
let classFilter = 'all';
let mode = 'select'; // 'select' picks clusters, 'draw' adds route points — never both
let level = 1;
let progress = {};
try { progress = JSON.parse(localStorage.getItem('landingShadowProgress') ?? '{}'); } catch { progress = {}; }
let soundOn = false;
let audioCtx = null;
let playerT = 0; // 0..1 along route
let playing = false;
let rafId = null;
let timerStart = null;
let timerFinal = null;
let lastAccomplishedKey = '';

const el = (tag, attrs = {}, text) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text) n.textContent = text;
  return n;
};
const X = (x) => x * W;
const Y = (y) => y * H;

function beep(freq = 660, ms = 70) {
  if (!soundOn) return;
  audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.06, audioCtx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + ms / 1000);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start(); osc.stop(audioCtx.currentTime + ms / 1000);
}

// Original schematic map drawn from the same geometry logic.js
// validates against: walkable corridors, walls, spawn, sites.
// Deliberately not a recreation of any game map.
function drawMap() {
  svg.append(el('rect', { x: 18, y: 18, width: W - 36, height: H - 36, rx: 22, fill: '#0d1626', stroke: '#26365c', 'stroke-width': 2 }));
  for (const [a, b] of WALKABLE_SEGMENTS) {
    svg.append(el('line', { x1: X(a.x), y1: Y(a.y), x2: X(b.x), y2: Y(b.y), stroke: '#182a49', 'stroke-width': 156, 'stroke-linecap': 'round', opacity: 0.55 }));
  }
  for (const [a, b] of WALKABLE_SEGMENTS) {
    svg.append(el('line', { x1: X(a.x), y1: Y(a.y), x2: X(b.x), y2: Y(b.y), stroke: '#1d2c4d', 'stroke-width': 74, 'stroke-linecap': 'round' }));
    svg.append(el('line', { x1: X(a.x), y1: Y(a.y), x2: X(b.x), y2: Y(b.y), stroke: '#2b4170', 'stroke-width': 2, 'stroke-dasharray': '10 12' }));
  }
  for (const wall of WALLS) {
    svg.append(el('rect', { x: X(wall.x), y: Y(wall.y), width: wall.w * W, height: wall.h * H, rx: 10, fill: '#16233d', stroke: '#2b4170' }));
  }
  for (const [p, label] of [[SITE_A, 'SITE A'], [SITE_B, 'SITE B'], [SPAWN, 'SPAWN']]) {
    svg.append(el('circle', { cx: X(p.x), cy: Y(p.y), r: 34, fill: 'none', stroke: '#3b548c', 'stroke-width': 2, 'stroke-dasharray': '6 7' }));
    svg.append(el('text', { x: X(p.x) - 30, y: Y(p.y) + 5, fill: '#7d93bd', 'font-size': 17, 'font-weight': 700 }, label));
  }
}

function drawCone() {
  const cone = landingCone(selected, uncertainty);
  const pts = cone.points.map((p) => `${X(p.x)},${Y(p.y)}`).join(' ');
  svg.append(el('polygon', { class: 'cone-shape', points: pts, fill: COLORS[selected.cls], opacity: 0.28, stroke: COLORS[selected.cls], 'stroke-width': 2, 'stroke-dasharray': '9 7' }));
  svg.append(el('ellipse', { cx: X(cone.center.x), cy: Y(cone.center.y), rx: 46, ry: 32, fill: 'none', stroke: COLORS[selected.cls], 'stroke-width': 2.5 }));
  const labelX = Math.min(W - 150, Math.max(24, X(cone.center.x) - 58));
  const labelY = Math.max(28, Y(cone.center.y) - 44);
  svg.append(el('text', { x: labelX, y: labelY, fill: COLORS[selected.cls], 'font-size': 17, 'font-weight': 800 }, 'LANDING ZONE?'));
  if (cone.clipped) {
    svg.append(el('text', { x: labelX, y: labelY + 20, fill: '#fbbf24', 'font-size': 13, 'font-weight': 700 }, 'shadow clipped by map edge'));
  }
  svg.append(el('line', {
    x1: X(selected.x), y1: Y(selected.y),
    x2: X(selected.x + selected.aimX * 0.07), y2: Y(selected.y + selected.aimY * 0.07),
    stroke: '#f8fafc', 'stroke-width': 3.5, 'stroke-linecap': 'round',
  }));
  return cone;
}

function drawClusters() {
  const visible = CLUSTERS.filter((c) => classFilter === 'all' || c.cls === classFilter);
  // Selected cluster is always drawn (even when filtered out, marked
  // as such) and always last, so neighbours never hide it.
  const ordered = [...visible.filter((c) => c !== selected).sort((a, b) => a.count - b.count), selected];
  for (const c of ordered) {
    const isSel = c === selected;
    const filteredOut = isSel && !visible.includes(c);
    const g = el('g', { class: 'cluster-dot', 'pointer-events': 'none', opacity: filteredOut ? 0.55 : 1 });
    const r = 7 + Math.min(13, c.count * 0.55);
    g.append(el('title', {}, `${c.id} — ${CLASS_MODELS[c.cls].label}, ${c.count} casts`));
    g.append(el('circle', { cx: X(c.x), cy: Y(c.y), r: r + 9, fill: COLORS[c.cls], opacity: isSel ? 0.35 : 0.14 }));
    g.append(el('circle', { class: 'core', cx: X(c.x), cy: Y(c.y), r, fill: COLORS[c.cls], stroke: isSel ? '#fff' : '#0b1220', 'stroke-width': isSel ? 3.5 : 1.5 }));
    if (isSel) {
      g.append(el('circle', { class: 'selected-ring', cx: X(c.x), cy: Y(c.y), r: r + 16, fill: 'none', stroke: filteredOut ? '#fbbf24' : '#fff', 'stroke-width': 2, 'stroke-dasharray': '5 5', opacity: 0.9 }));
    }
    g.append(el('text', {
      x: X(c.x), y: Y(c.y) + 5, 'text-anchor': 'middle', fill: '#0b1220',
      'font-size': isSel ? 15 : 13, 'font-weight': 800,
      stroke: isSel ? '#fff' : 'none', 'stroke-width': isSel ? 3 : 0, 'paint-order': 'stroke',
    }, String(c.count)));
    svg.append(g);
  }
}

const SEGMENT_COLORS = { safe: '#4ade80', caution: '#fbbf24', danger: '#f87171', wall: '#e879f9', outside: '#fb923c' };

function playerPoint() {
  if (route.length < 2) return null;
  const { points } = sampleRoute(route, 0.004);
  const idx = Math.min(points.length - 1, Math.floor(playerT * (points.length - 1)));
  return points[idx];
}

function drawRoute(risk) {
  if (route.length === 0) return;
  if (route.length > 1 && risk.segments.length) {
    for (const seg of risk.segments) {
      const invalid = seg.level === 'wall' || seg.level === 'outside';
      svg.append(el('line', {
        x1: X(seg.a.x), y1: Y(seg.a.y), x2: X(seg.b.x), y2: Y(seg.b.y),
        stroke: SEGMENT_COLORS[seg.level], 'stroke-width': invalid ? 7 : 5,
        'stroke-dasharray': invalid ? '4 7' : '13 9',
        'stroke-linecap': 'round',
      }));
      if (invalid) {
        const mx = X((seg.a.x + seg.b.x) / 2), my = Y((seg.a.y + seg.b.y) / 2);
        for (const [dx1, dy1, dx2, dy2] of [[-11, -11, 11, 11], [-11, 11, 11, -11]]) {
          svg.append(el('line', { x1: mx + dx1, y1: my + dy1, x2: mx + dx2, y2: my + dy2, stroke: SEGMENT_COLORS[seg.level], 'stroke-width': 4.5, 'stroke-linecap': 'round' }));
        }
        svg.append(el('text', { x: mx + 16, y: my - 12, fill: SEGMENT_COLORS[seg.level], 'font-size': 16, 'font-weight': 800 },
          seg.level === 'wall' ? 'WALL' : 'OUTSIDE'));
      }
    }
  }
  for (const p of route) svg.append(el('circle', { cx: X(p.x), cy: Y(p.y), r: 7, fill: '#f8fafc', stroke: '#0b1220', 'stroke-width': 2 }));
  const pp = playerPoint();
  if (pp) {
    svg.append(el('circle', { cx: X(pp.x), cy: Y(pp.y), r: 13, fill: '#22d3ee', stroke: '#082f3a', 'stroke-width': 3 }));
    svg.append(el('text', { x: X(pp.x), y: Y(pp.y) + 5, 'text-anchor': 'middle', fill: '#082f3a', 'font-size': 13, 'font-weight': 900 }, 'P'));
  }
}

function fmtTimer(ms) {
  if (ms === null) return '0:00';
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function renderPanels(cone, risk) {
  const m = CLASS_MODELS[selected.cls];
  const { filteredOut } = filterSelection(selected, classFilter);
  document.getElementById('filterNotice').innerHTML = filteredOut
    ? `Selected cluster <b>${selected.id}</b> (${m.label}) is hidden by the class filter — it stays selected and drawn with an amber ring. <button id="selectVisible" type="button">Select first visible cluster instead</button>`
    : '';
  const selectVisible = document.getElementById('selectVisible');
  if (selectVisible) selectVisible.addEventListener('click', () => {
    selected = CLUSTERS.find((c) => classFilter === 'all' || c.cls === classFilter) ?? selected;
    render();
  });
  document.getElementById('shadowBody').innerHTML = `
    <table>
      <tr><td>Cluster (GRID data)</td><td><b>${selected.id}</b> — ${m.label}, ${selected.side} side</td></tr>
      <tr><td>Evidence (GRID data)</td><td>${selected.count} similar casts (spread ${selected.spreadM} m)</td></tr>
      <tr><td>Inferred range (model)</td><td>${Math.round(cone.range * 120)} m along aim, pitch-adjusted prior</td></tr>
      <tr><td>Uncertainty (model)</td><td>±${Math.round(cone.halfAngleDeg)}° probability cone${cone.clipped ? ' — shadow clipped by map edge; scoring uses the clipped cone shown' : ''}</td></tr>
    </table>`;
  const mission = missionStatus(route, risk, level);
  if (mission.accomplished) {
    const key = `${level}:${selected.id}:${route.length}:${risk.score}`;
    if (key !== lastAccomplishedKey) {
      lastAccomplishedKey = key;
      progress[level] = Math.max(progress[level] ?? 0, mission.points);
      try { localStorage.setItem('landingShadowProgress', JSON.stringify(progress)); } catch { /* private mode */ }
      if (timerStart !== null && timerFinal === null) timerFinal = Date.now() - timerStart;
      beep(880, 140);
    }
  }
  const check = (ok, label) => `<li>${ok ? '✓' : '○'} ${label}</li>`;
  document.getElementById('missionBody').innerHTML = `
    <div class="level-toggle" role="group" aria-label="Mission level">
      ${LEVELS.map((l) => `<button type="button" data-level="${l.level}" aria-pressed="${level === l.level}">Level ${l.level} (&lt;${l.riskThreshold})${progress[l.level] ? ` ✓ ${progress[l.level]} pts` : ''}</button>`).join('')}
    </div>
    <p>Start at <b>spawn</b>, reach <b>site A</b> inside the walkable corridors, risk under <b>${mission.threshold}</b>. Points reward low risk and short routes; the round timer is display-only.</p>
    <ul class="mission-checks">
      ${check(mission.startsAtSpawn, 'Route starts at spawn')}
      ${check(mission.reachesSite, 'Route ends at site A')}
      ${check(mission.walkable, 'Walkable: no wall, never outside corridors')}
      ${check(mission.underThreshold, `Risk under ${mission.threshold}`)}
    </ul>
    <p class="verdict ${mission.accomplished ? 'safe' : 'cautious'}">${mission.accomplished ? `Mission accomplished — ${mission.points} points` : 'Mission not yet accomplished'}</p>`;
  for (const btn of document.querySelectorAll('[data-level]')) {
    btn.addEventListener('click', () => { level = Number(btn.dataset.level); render(); });
  }
  const body = document.getElementById('riskBody');
  if (risk.score === null) {
    body.innerHTML = 'Switch to <b>Draw route</b> and click the map: the route always starts at spawn, point by point — or use a preset.';
    return;
  }
  const cls = risk.invalid ? 'wall' : risk.score >= VERDICT_THRESHOLDS.likelyCaught ? 'caught'
    : risk.score >= VERDICT_THRESHOLDS.risky ? 'risky'
    : risk.score >= VERDICT_THRESHOLDS.cautious ? 'cautious' : 'safe';
  const levelLabel = { safe: 'Safe', caution: 'Caution', danger: 'Danger', wall: 'Crosses wall', outside: 'Outside corridors' };
  body.innerHTML = `
    <div class="score ${cls}">${risk.score}<span style="font-size:22px;color:var(--muted)">/100</span></div>
    <div class="verdict ${cls}">${risk.verdict}</div>
    ${risk.invalid ? '<p class="wall-warning">This route is not walkable: a flagged segment crosses a wall or leaves the walkable corridors. The score never calls an invalid route safe.</p>' : ''}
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
    ? 'Mode: select a cast cluster' : 'Mode: draw route from spawn (clicks always add points)';
  svg.style.cursor = mode === 'draw' ? 'crosshair' : 'pointer';
}
document.getElementById('modeSelect').addEventListener('click', () => setMode('select'));
document.getElementById('modeDraw').addEventListener('click', () => setMode('draw'));

// Single click handler for the whole map. Clusters have
// pointer-events:none, so a draw-mode click can never be stolen by a
// cluster — resolveMapClick (unit-tested) decides purely by mode.
svg.addEventListener('click', (ev) => {
  const rect = svg.getBoundingClientRect();
  // SVG uses preserveAspectRatio="xMidYMid meet": undo letterboxing.
  const scale = Math.min(rect.width / W, rect.height / H);
  const ox = (rect.width - W * scale) / 2, oy = (rect.height - H * scale) / 2;
  const point = {
    x: (ev.clientX - rect.left - ox) / (W * scale),
    y: (ev.clientY - rect.top - oy) / (H * scale),
  };
  if (point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return;
  const visible = CLUSTERS.filter((c) => classFilter === 'all' || c.cls === classFilter || c === selected);
  const decision = resolveMapClick(mode, point, visible);
  if (decision.action === 'select-cluster') {
    selected = decision.cluster;
    setMode('draw');
    beep(520);
    render();
  } else if (decision.action === 'add-point') {
    if (route.length === 0) {
      route = [SPAWN];
      timerStart = Date.now(); timerFinal = null; playerT = 0;
      if (Math.hypot(point.x - SPAWN.x, point.y - SPAWN.y) > 0.02) route.push(point);
    } else {
      route.push(point);
    }
    beep(660);
    render();
  }
});

const filter = document.getElementById('classFilter');
for (const [key, m] of Object.entries(CLASS_MODELS)) {
  const opt = document.createElement('option');
  opt.value = key; opt.textContent = m.label;
  filter.append(opt);
}
filter.addEventListener('change', () => {
  // Keep the selected cluster; renderPanels flags it when filtered out.
  classFilter = filter.value;
  render();
});

const unc = document.getElementById('uncertainty');
unc.addEventListener('input', () => {
  uncertainty = Number(unc.value) / 100;
  document.getElementById('uncertaintyVal').textContent = `${unc.value}%`;
  render();
});

function applyPreset(which) {
  route = presetRoutes(selected, uncertainty)[which];
  timerStart = Date.now(); timerFinal = null; playerT = 0;
  setMode('draw');
  beep(740);
  render();
}
document.getElementById('presetStraight').addEventListener('click', () => applyPreset('straight'));
document.getElementById('presetFlank').addEventListener('click', () => applyPreset('flank'));
document.getElementById('undoRoute').addEventListener('click', () => {
  route.pop();
  if (route.length <= 1) { route = []; timerStart = null; timerFinal = null; }
  render();
});
document.getElementById('clearRoute').addEventListener('click', () => {
  route = []; timerStart = null; timerFinal = null; playerT = 0;
  render();
});

// Player marker animation along the route (play/pause; step when the
// user prefers reduced motion).
const playBtn = document.getElementById('playRoute');
function stopPlayer() {
  playing = false;
  if (rafId) cancelAnimationFrame(rafId);
  rafId = null;
  playBtn.textContent = '▶ Walk route';
}
playBtn.addEventListener('click', () => {
  if (route.length < 2) return;
  if (reducedMotion) {
    playerT = playerT >= 1 ? 0 : Math.min(1, playerT + 0.1);
    render();
    return;
  }
  if (playing) { stopPlayer(); return; }
  playing = true;
  playBtn.textContent = '⏸ Pause walk';
  if (playerT >= 1) playerT = 0;
  let last = performance.now();
  const step = (now) => {
    if (!playing) return;
    playerT += (now - last) / 4500;
    last = now;
    if (playerT >= 1) { playerT = 1; render(); stopPlayer(); return; }
    render();
    rafId = requestAnimationFrame(step);
  };
  rafId = requestAnimationFrame(step);
});

const soundBtn = document.getElementById('soundToggle');
soundBtn.addEventListener('click', () => {
  soundOn = !soundOn;
  soundBtn.setAttribute('aria-pressed', String(soundOn));
  soundBtn.textContent = soundOn ? 'Sound: on' : 'Sound: off';
  if (soundOn) beep(880);
});

setInterval(() => {
  const elTimer = document.getElementById('roundTimer');
  if (timerFinal !== null) elTimer.textContent = `Round ${fmtTimer(timerFinal)}`;
  else if (timerStart !== null) elTimer.textContent = `Round ${fmtTimer(Date.now() - timerStart)}`;
  else elTimer.textContent = 'Round 0:00';
}, 500);

// Formula panel rendered from the same constants logic.js scores with.
document.getElementById('formulaList').innerHTML = `
  <li><b>${Math.round(SCORE_WEIGHTS.exposure * 100)}%</b> — cone exposure: share of the route inside the landing cone, square-rooted so partial exposure still counts.</li>
  <li><b>${Math.round(SCORE_WEIGHTS.heat * 100)}%</b> — landing heat: a Gaussian falloff around the inferred landing centre; skirting the shadow earns a middle score, not zero.</li>
  <li><b>${Math.round(SCORE_WEIGHTS.proximity * 100)}%</b> — closest approach to the inferred landing centre (softened curve).</li>
  <li><b>${Math.round(SCORE_WEIGHTS.evidence * 100)}%</b> — evidence: cluster cast count, counted only when the route is actually exposed.</li>
  <li><b>Verdict bands:</b> ≥${VERDICT_THRESHOLDS.likelyCaught} Likely caught, ≥${VERDICT_THRESHOLDS.risky} Risky, ≥${VERDICT_THRESHOLDS.cautious} Cautious, below that Probably safe. Per segment: ≥${SEGMENT_THRESHOLDS.danger} danger, ≥${SEGMENT_THRESHOLDS.caution} caution (segment weights ${Math.round(SEGMENT_WEIGHTS.exposure * 100)}/${Math.round(SEGMENT_WEIGHTS.heat * 100)}/${Math.round(SEGMENT_WEIGHTS.proximity * 100)}).</li>
  <li><b>Honesty:</b> weights and bands are hand-set heuristics for this prototype, not fitted or calibrated against landing ground truth (none exists in the feed). The 0–100 score is a heuristic risk index for comparing routes, not a probability of being caught.</li>
  <li><b>Walkable rule:</b> any segment crossing a wall or leaving the walkable corridors makes the route invalid, whatever the number says. Uncertainty widens the cone via the slider, which raises exposure.</li>`;

document.getElementById('sampleNote').textContent =
  `Demo sample pipeline: ${SAMPLE.totalCasts.toLocaleString('en-US')} casts sampled across ${SAMPLE.series} GRID series → ${SAMPLE.usableCasts.toLocaleString('en-US')} classified and joined to the feed → ${SAMPLE.clustersRepresented} of those fall in the ${CLUSTERS.length} anonymized clusters bundled here (the rest fall in smaller clusters not included in this demo excerpt). Full build will aggregate across more series and load GRID data from the official starter repository instead of bundling it.`;

const tutorial = document.getElementById('tutorial');
try {
  if (localStorage.getItem('landingShadowTutorialDismissed')) tutorial.hidden = true;
} catch { /* private mode */ }
document.getElementById('tutorialClose').addEventListener('click', () => {
  tutorial.hidden = true;
  try { localStorage.setItem('landingShadowTutorialDismissed', '1'); } catch { /* private mode */ }
});

setMode('select');
render();
