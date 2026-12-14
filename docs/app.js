// Starweave web app — sensors, sky model, rendering and UI.
import * as A from './astro.js';

const $ = (id) => document.getElementById(id);
const canvas = $('sky');
const ctx = canvas.getContext('2d');
const video = $('camera');

const C = {
  lantern: '#ffbd61', thread: '#73d9d1', horizon: '#fa8c66', label: 'rgba(255,255,255,0.9)',
  planet: { sun: '#ffd966', moon: '#ebebdb', mercury: '#bfb8ad', venus: '#fff2c7', mars: '#ff8059', jupiter: '#f2d1a6', saturn: '#edd994', uranus: '#9ee6eb', neptune: '#7399ff' },
};

// ---------------------------------------------------------------- state
const S = {
  lines: true, conNames: true, starNames: true, horizon: true, meteors: true, camera: true,
  limitMag: 5, cameraFov: 63, timeOffsetH: 0, manualFov: 70,
  mode: 'manual',              // 'sensor' | 'manual'
  manualAz: 180, manualAlt: 35,
  headingOffset: 0,            // user compass correction, degrees
  selection: null, guide: null, // {kind, id}
  lat: 37.5665, lon: 126.978, hasFix: false, locDenied: false,
  cameraOn: false,
};
const now = () => new Date(Date.now() + S.timeOffsetH * 3600000);

// ---------------------------------------------------------------- catalog
let stars = [], cons = [];
async function loadCatalog() {
  const [s, c] = await Promise.all([fetch('data/stars.json').then((r) => r.json()), fetch('data/constellations.json').then((r) => r.json())]);
  stars = s.map((x) => ({ ...x, j: A.unitVector(x.r, x.d), name: x.k || x.n || x.g || `HIP ${x.h}` }));
  cons = c.map((x) => ({ ...x, j: A.unitVector(x.r, x.d), lj: x.l.map((seg) => seg.map(([r, d]) => A.unitVector(r, d))) }));
}
const conByAbbr = (a) => cons.find((c) => c.id === a);

// ---------------------------------------------------------------- sky model (recomputed ~1/s)
const M = { t: 0, lat: NaN, lon: NaN, star: [], conLines: [], conLabel: [], bodies: [], body: {}, radiant: {}, active: [], solarL: 0 };
function updateModel(force) {
  const d = now();
  if (!force && Math.abs(d - M.t) < 1000 && M.lat === S.lat && M.lon === S.lon) return;
  M.t = d.getTime(); M.lat = S.lat; M.lon = S.lon;
  const jd = A.julianDay(d);
  const lst = A.normDeg(A.gmst(jd) + S.lon);
  const H = A.horizonMatrix(S.lat, lst);
  const F = A.mulMM(H, A.precessionMatrix(jd));
  M.star = stars.map((s) => A.refracted(A.mulMV(F, s.j)));
  M.conLines = cons.map((c) => c.lj.map((seg) => seg.map((v) => A.mulMV(F, v))));
  M.conLabel = cons.map((c) => A.mulMV(F, c.j));
  M.bodies = A.bodies(jd, S.lat, lst);
  M.body = {};
  for (const b of M.bodies) M.body[b.id] = A.refracted(A.mulMV(H, b.eq));
  M.solarL = A.solarLongitude(jd);
  M.radiant = {};
  for (const sh of A.SHOWERS) M.radiant[sh.id] = A.mulMV(F, sh.j2000);
  M.active = A.SHOWERS.filter((sh) => A.isActive(sh, M.solarL))
    .map((sh) => ({ sh, zhr: A.estimatedZHR(sh, M.solarL) })).sort((a, b) => b.zhr - a.zhr);
}

function targetVector(t) {
  if (!t) return null;
  if (t.kind === 'star') return M.star[t.id];
  if (t.kind === 'body') return M.body[t.id];
  if (t.kind === 'con') { const i = cons.findIndex((c) => c.id === t.id); return i >= 0 ? M.conLabel[i] : null; }
  if (t.kind === 'shower') return M.radiant[t.id];
  return null;
}
function targetTitle(t) {
  if (t.kind === 'star') return stars[t.id].name;
  if (t.kind === 'body') return M.bodies.find((b) => b.id === t.id)?.ko ?? t.id;
  if (t.kind === 'con') return conByAbbr(t.id)?.k ?? t.id;
  if (t.kind === 'shower') return A.showerById(t.id)?.ko ?? t.id;
  return '';
}

// ---------------------------------------------------------------- orientation
// Device frame (W3C): x right, y up the screen, z out of the screen. Back camera looks along −z.
// W3C deviceorientation: v_earth = Rz(α)·Rx(β)·Ry(γ)·v_device, earth = (east, north, up).
const O = { R: null, absolute: false, compassOffset: null, compassAccuracy: null, lastCompass: null };

function deviceToEarth(alpha, beta, gamma) {
  const a = alpha * A.DEG, b = beta * A.DEG, g = gamma * A.DEG;
  const Rz = [[Math.cos(a), -Math.sin(a), 0], [Math.sin(a), Math.cos(a), 0], [0, 0, 1]];
  const Rx = [[1, 0, 0], [0, Math.cos(b), -Math.sin(b)], [0, Math.sin(b), Math.cos(b)]];
  const Ry = [[Math.cos(g), 0, Math.sin(g)], [0, 1, 0], [-Math.sin(g), 0, Math.cos(g)]];
  return A.mulMM(Rz, A.mulMM(Rx, Ry));
}
const EARTH_FROM_LOCAL = [[0, -1, 0], [1, 0, 0], [0, 0, 1]]; // (E,N,U) from (N,W,U)
const azOfEarth = (v) => A.normDeg(Math.atan2(v[0], v[1]) / A.DEG); // clockwise from north

function onOrientation(e, absolute) {
  if (e.alpha == null) return;
  if (O.absolute && !absolute) return; // prefer the absolute stream when the browser has one
  if (absolute) O.absolute = true;
  const R = deviceToEarth(e.alpha, e.beta, e.gamma);
  O.R = R;
  if (!absolute && typeof e.webkitCompassHeading === 'number' && e.webkitCompassHeading >= 0) {
    // iOS: alpha is relative to an arbitrary start. Tie it to the compass, which reports the heading of the
    // camera direction when the phone is upright and of the top edge when it lies flat.
    const back = [-R[0][2], -R[1][2], -R[2][2]];
    const top = [R[0][1], R[1][1], R[2][1]];
    const dir = Math.abs(back[2]) < 0.8 ? back : top;
    const rel = azOfEarth(dir);
    const off = A.normDeg(e.webkitCompassHeading - rel);
    // circular low-pass
    if (O.compassOffset == null) O.compassOffset = off;
    else {
      const d = ((off - O.compassOffset + 540) % 360) - 180;
      O.compassOffset = A.normDeg(O.compassOffset + d * 0.08);
    }
    O.compassAccuracy = e.webkitCompassAccuracy;
  }
}

function screenAngle() {
  if (screen.orientation && typeof screen.orientation.angle === 'number') return screen.orientation.angle;
  return typeof window.orientation === 'number' ? window.orientation : 0;
}

function rotZ(deg) { const r = deg * A.DEG; return [[Math.cos(r), -Math.sin(r), 0], [Math.sin(r), Math.cos(r), 0], [0, 0, 1]]; }

function manualRotation(az, alt) {
  const f = A.localVector(alt, az), up = A.localVector(alt + 90, az), z = A.scale(f, -1);
  return [A.cross(up, z), up, z];
}

/** Rotation local (N,W,U) → screen camera frame for this frame. */
function currentRotation() {
  if (S.mode === 'sensor' && O.R) {
    // Local true-north frame → local frame of the sensor (rotate azimuth by the total offset) → earth → device.
    const offset = (O.absolute ? 0 : (O.compassOffset ?? 0)) + S.headingOffset;
    const localToSensor = rotZ(offset);
    const devFromEarth = A.transpose(O.R);
    let R = A.mulMM(devFromEarth, A.mulMM(EARTH_FROM_LOCAL, localToSensor));
    const ang = screenAngle();
    if (ang) R = A.mulMM(rotZ(ang), R);
    return R;
  }
  return manualRotation(S.manualAz, S.manualAlt);
}

function viewDirection(R) { return [-R[2][0], -R[2][1], -R[2][2]]; }

// ---------------------------------------------------------------- camera & location
async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) return false;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    video.srcObject = stream;
    await video.play().catch(() => {});
    S.cameraOn = true;
    video.classList.add('on');
    return true;
  } catch (err) {
    S.cameraOn = false;
    return false;
  }
}
function stopCamera() {
  const st = video.srcObject;
  if (st) st.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
  video.classList.remove('on');
  S.cameraOn = false;
}

function startLocation() {
  if (!navigator.geolocation) return;
  navigator.geolocation.watchPosition(
    (p) => { S.lat = p.coords.latitude; S.lon = p.coords.longitude; S.hasFix = true; S.locDenied = false; refreshHud(); },
    () => { S.locDenied = true; refreshHud(); },
    { enableHighAccuracy: false, maximumAge: 600000, timeout: 20000 },
  );
}

async function requestMotion() {
  const DOE = window.DeviceOrientationEvent;
  if (!DOE) return false;
  if (typeof DOE.requestPermission === 'function') {
    try { if ((await DOE.requestPermission()) !== 'granted') return false; } catch { return false; }
  }
  window.addEventListener('deviceorientationabsolute', (e) => onOrientation(e, true));
  window.addEventListener('deviceorientation', (e) => onOrientation(e, !!e.absolute && e.webkitCompassHeading === undefined));
  return true;
}

// ---------------------------------------------------------------- projection
let W = 0, Hh = 0, dpr = 1;
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 3);
  W = window.innerWidth; Hh = window.innerHeight;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(Hh * dpr);
}
window.addEventListener('resize', resize);

function focal() {
  if (S.cameraOn && video.videoWidth) {
    // object-fit: cover — the frame is scaled until it fills the screen; FOV slider is along the frame's long edge.
    const vw = video.videoWidth, vh = video.videoHeight;
    const k = Math.max(W / vw, Hh / vh);
    const shownLong = Math.max(vw, vh) * k;
    return shownLong / 2 / Math.tan(S.cameraFov * A.DEG / 2);
  }
  return Hh / 2 / Math.tan(S.manualFov * A.DEG / 2);
}

function makeProjector(R, f) {
  const cx = W / 2, cy = Hh / 2;
  const cam = (v) => A.mulMV(R, v);
  const screen = (c) => (c[2] < -1e-4 ? [cx + f * c[0] / -c[2], cy - f * c[1] / -c[2]] : null);
  const vis = (p, m = 40) => p && p[0] > -m && p[1] > -m && p[0] < W + m && p[1] < Hh + m;
  const segment = (a, b) => {
    const near = -0.02;
    let ca = cam(a), cb = cam(b);
    if (ca[2] > near && cb[2] > near) return null;
    if (ca[2] > near) ca = A.add(cb, A.scale(A.sub(ca, cb), (near - cb[2]) / (ca[2] - cb[2])));
    if (cb[2] > near) cb = A.add(ca, A.scale(A.sub(cb, ca), (near - ca[2]) / (cb[2] - ca[2])));
    const p = screen(ca), q = screen(cb);
    return p && q ? [p, q] : null;
  };
  return { R, f, cx, cy, cam, screen, project: (v) => screen(cam(v)), vis, segment, vfov: 2 * Math.atan(Hh / 2 / f) / A.DEG };
}

// ---------------------------------------------------------------- rendering
let hits = [];
function starColor(bv) {
  const t = Math.max(-0.4, Math.min(2, bv ?? 0.6));
  let r, g, b;
  if (t < 0) { const u = t + 0.4; r = 0.66 + 0.85 * u; g = 0.76 + 0.6 * u; b = 1; }
  else if (t < 0.4) { const u = t / 0.4; r = 1; g = 1 - 0.1 * u; b = 1 - 0.25 * u; }
  else if (t < 1) { const u = (t - 0.4) / 0.6; r = 1; g = 0.9 - 0.18 * u; b = 0.75 - 0.3 * u; }
  else { const u = t - 1; r = 1; g = 0.72 - 0.17 * u; b = 0.45 - 0.2 * u; }
  return [Math.min(1, r) * 255 | 0, Math.min(1, g) * 255 | 0, Math.min(1, b) * 255 | 0];
}
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
function text(str, x, y, { size = 12, weight = 600, color = C.label, align = 'center' } = {}) {
  ctx.font = `${weight} ${size}px ui-rounded, -apple-system, "Apple SD Gothic Neo", sans-serif`;
  ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}
function dotAt(x, y, r, fill) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); }

function draw(time) {
  updateModel(false);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, Hh);
  hits = [];
  if (S.cameraOn) { ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.fillRect(0, 0, W, Hh); }
  else {
    const g = ctx.createLinearGradient(0, 0, 0, Hh); g.addColorStop(0, '#121433'); g.addColorStop(1, '#090b1c');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, Hh);
  }
  const P = makeProjector(currentRotation(), focal());
  const zoom = Math.max(1, 60 / P.vfov);

  if (!S.cameraOn && S.horizon) drawGround(P);
  if (S.lines) drawConLines(P);
  drawStars(P, zoom);
  if (S.conNames) drawConNames(P);
  if (S.horizon) drawHorizon(P);
  drawBodies(P, zoom);
  if (S.meteors) drawShowers(P, time / 1000);
  if (S.selection) drawSelection(P, S.selection);
  if (S.guide) drawGuide(P, S.guide, time / 1000);
  requestAnimationFrame(draw);
}

function drawGround(P) {
  const up = P.cam([0, 0, 1]);
  const below = (x, y) => -(up[0] * (x - P.cx) - up[1] * (y - P.cy) - up[2] * P.f);
  const corners = [[0, 0], [W, 0], [W, Hh], [0, Hh]];
  const poly = [];
  for (let i = 0; i < 4; i++) {
    const p = corners[i], q = corners[(i + 1) % 4];
    const sp = below(...p), sq = below(...q);
    if (sp >= 0) poly.push(p);
    if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); poly.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  if (poly.length < 3) return;
  ctx.beginPath(); ctx.moveTo(...poly[0]); for (const p of poly.slice(1)) ctx.lineTo(...p); ctx.closePath();
  ctx.fillStyle = 'rgba(5,8,13,0.72)'; ctx.fill();
}

function drawHorizon(P) {
  ctx.beginPath();
  for (let i = 0; i < 120; i++) {
    const s = P.segment(A.localVector(0, i * 3), A.localVector(0, i * 3 + 3));
    if (s && P.vis(s[0], 2000)) { ctx.moveTo(...s[0]); ctx.lineTo(...s[1]); }
  }
  ctx.strokeStyle = 'rgba(250,140,102,0.7)'; ctx.lineWidth = 1.2; ctx.stroke();
  for (const [name, az] of [['북', 0], ['북동', 45], ['동', 90], ['남동', 135], ['남', 180], ['남서', 225], ['서', 270], ['북서', 315]]) {
    const p = P.project(A.localVector(0, az));
    if (!P.vis(p)) continue;
    const major = az % 90 === 0;
    text(name, p[0], p[1] + 14, { size: major ? 17 : 12, weight: major ? 800 : 600, color: C.horizon });
  }
}

function highlightCon() {
  const s = S.selection;
  if (!s) return null;
  if (s.kind === 'con') return s.id;
  if (s.kind === 'star') return stars[s.id].c;
  if (s.kind === 'shower') return A.showerById(s.id)?.con;
  return null;
}

function drawConLines(P) {
  const hl = highlightCon();
  const normal = new Path2D(), lit = new Path2D();
  M.conLines.forEach((fig, ci) => {
    const path = cons[ci].id === hl ? lit : normal;
    for (const line of fig) for (let k = 0; k < line.length - 1; k++) {
      const s = P.segment(line[k], line[k + 1]);
      if (!s || !(P.vis(s[0], 600) || P.vis(s[1], 600))) continue;
      path.moveTo(...s[0]); path.lineTo(...s[1]);
    }
  });
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(115,217,209,0.42)'; ctx.lineWidth = 1; ctx.stroke(normal);
  ctx.strokeStyle = 'rgba(255,189,97,0.9)'; ctx.lineWidth = 1.8; ctx.stroke(lit);
}

function drawConNames(P) {
  M.conLabel.forEach((v, i) => {
    const p = P.project(v);
    if (!P.vis(p, 0)) return;
    text(cons[i].k, p[0], p[1], { size: 12, weight: 700, color: `rgba(115,217,209,${v[2] < 0 ? 0.3 : 0.85})` });
    hits.push({ t: { kind: 'con', id: cons[i].id }, p, pr: 3 });
  });
}

function drawStars(P, zoom) {
  const limit = S.limitMag + Math.log2(zoom) * 0.8, labelLimit = 1.6 + Math.log2(zoom) * 1.2;
  const sz = Math.sqrt(Math.min(zoom, 3));
  for (let i = 0; i < M.star.length; i++) {
    const s = stars[i];
    if (s.m > limit) break; // sorted by magnitude
    const v = M.star[i], p = P.project(v);
    if (!P.vis(p, 10)) continue;
    const below = v[2] < 0;
    const r = Math.max(0.7, (limit + 1.2 - s.m) * 0.55 * sz);
    const c = starColor(s.b);
    if (s.m < 1.5 && !below) {
      const g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], r * 3.2);
      g.addColorStop(0, rgba(c, 0.35)); g.addColorStop(1, rgba(c, 0));
      dotAt(p[0], p[1], r * 3.2, g);
    }
    dotAt(p[0], p[1], r, rgba(c, below ? 0.3 : Math.min(1, 0.45 + (limit - s.m) * 0.18)));
    if (s.m < 4.5) hits.push({ t: { kind: 'star', id: i }, p, pr: s.m });
    if (S.starNames && s.m < labelLimit && (s.k || s.n)) {
      text(s.k || s.n, p[0] + r + 4, p[1], { size: 11, weight: 500, align: 'left', color: `rgba(255,255,255,${below ? 0.35 : 0.9})` });
    }
  }
}

function drawBodies(P, zoom) {
  const ppd = P.f * A.DEG;
  for (const b of M.bodies) {
    const v = M.body[b.id], p = P.project(v);
    if (!P.vis(p, 60)) continue;
    const below = v[2] < 0, col = C.planet[b.id];
    const r = b.id === 'sun' || b.id === 'moon' ? Math.max(9, 0.26 * ppd) : Math.max(2.6, (S.limitMag + 1.5 - b.mag) * 0.6 * Math.sqrt(Math.min(zoom, 3)));
    const glow = r * (b.id === 'sun' ? 3 : 2.4);
    const g = ctx.createRadialGradient(p[0], p[1], r * 0.5, p[0], p[1], glow);
    g.addColorStop(0, hexA(col, below ? 0.1 : 0.4)); g.addColorStop(1, hexA(col, 0));
    dotAt(p[0], p[1], glow, g);
    if (b.id === 'moon') drawMoon(P, p, r, b.illum, v, below);
    else dotAt(p[0], p[1], r, hexA(col, below ? 0.35 : 1));
    if (b.id === 'saturn') {
      ctx.beginPath(); ctx.ellipse(p[0], p[1], r * 2.1, r * 0.7, 0, 0, Math.PI * 2);
      ctx.strokeStyle = hexA(col, below ? 0.3 : 0.8); ctx.lineWidth = 1; ctx.stroke();
    }
    text(b.ko, p[0] + r + 6, p[1] - 1, { size: 13, weight: 800, align: 'left', color: hexA(C.lantern, below ? 0.4 : 1) });
    hits.push({ t: { kind: 'body', id: b.id }, p, pr: -2 });
  }
}
function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`;
}

function drawMoon(P, p, r, k, moonV, dim) {
  dotAt(p[0], p[1], r, `rgba(46,46,46,${dim ? 0.4 : 0.85})`);
  let angle = 0;
  const sun = M.body.sun;
  if (sun) {
    const q = P.project(A.norm(A.add(moonV, A.scale(A.sub(sun, moonV), 0.02))));
    if (q) angle = Math.atan2(q[1] - p[1], q[0] - p[0]);
    else { const cs = P.cam(sun); angle = Math.atan2(-cs[1], cs[0]); }
  }
  const w = r * Math.abs(2 * k - 1);
  ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(angle);
  ctx.beginPath(); ctx.moveTo(0, -r); ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2, false);
  for (let s = 0; s <= 24; s++) {
    const t = Math.PI / 2 - Math.PI * s / 24;
    ctx.lineTo((k >= 0.5 ? -w : w) * Math.cos(t), r * Math.sin(t));
  }
  ctx.closePath(); ctx.fillStyle = hexA(C.planet.moon, dim ? 0.4 : 1); ctx.fill();
  ctx.restore();
}

function drawShowers(P, t) {
  for (const { sh, zhr } of M.active) {
    const rad = M.radiant[sh.id];
    const below = rad[2] < 0;
    if (rad[2] > Math.sin(-10 * A.DEG)) {
      for (const m of A.meteors(sh, rad, zhr, t)) {
        if (m.head[2] <= 0) continue;
        const s = P.segment(m.tail, m.head);
        if (!s || !P.vis(s[1], 200)) continue;
        const g = ctx.createLinearGradient(s[0][0], s[0][1], s[1][0], s[1][1]);
        g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, `rgba(255,255,255,${m.b})`);
        ctx.beginPath(); ctx.moveTo(...s[0]); ctx.lineTo(...s[1]);
        ctx.strokeStyle = g; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.stroke();
        dotAt(s[1][0], s[1][1], 2.2, `rgba(255,247,217,${m.b})`);
      }
    }
    const p = P.project(rad);
    if (!P.vis(p)) continue;
    ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4, o = k % 2 === 0 ? 13 : 9;
      ctx.moveTo(p[0] + 5 * Math.cos(a), p[1] + 5 * Math.sin(a)); ctx.lineTo(p[0] + o * Math.cos(a), p[1] + o * Math.sin(a));
    }
    ctx.strokeStyle = hexA(C.lantern, below ? 0.35 : 0.95); ctx.lineWidth = 1.6; ctx.stroke();
    text(sh.ko, p[0], p[1] + 24, { size: 12, weight: 800, color: hexA(C.lantern, below ? 0.4 : 0.95) });
    hits.push({ t: { kind: 'shower', id: sh.id }, p, pr: -1 });
  }
}

function drawSelection(P, t) {
  const v = targetVector(t), p = v && P.project(v);
  if (!P.vis(p)) return;
  ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.arc(p[0], p[1], 16, 0, Math.PI * 2);
  ctx.strokeStyle = C.lantern; ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]);
}

function drawGuide(P, t, time) {
  const v = targetVector(t);
  if (!v) return;
  const c = P.cam(v), p = P.screen(c);
  if (p && P.vis(p, -30)) {
    const r = 22 + 6 * Math.sin(time * 4);
    ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2); ctx.strokeStyle = C.lantern; ctx.lineWidth = 2.5; ctx.stroke();
    return;
  }
  let dx = c[0], dy = -c[1];
  const l = Math.hypot(dx, dy);
  if (l < 1e-6) { dx = 0; dy = -1; } else { dx /= l; dy /= l; }
  const inset = 70;
  const tt = Math.min(dx ? (W / 2 - inset) / Math.abs(dx) : Infinity, dy ? (Hh / 2 - inset) / Math.abs(dy) : Infinity);
  const tip = [W / 2 + dx * tt, Hh / 2 + dy * tt];
  ctx.save(); ctx.translate(...tip); ctx.rotate(Math.atan2(dy, dx));
  ctx.beginPath(); ctx.moveTo(18, 0); ctx.lineTo(-10, -12); ctx.lineTo(-4, 0); ctx.lineTo(-10, 12); ctx.closePath();
  ctx.fillStyle = C.lantern; ctx.fill(); ctx.restore();
  text(targetTitle(t), tip[0] - dx * 34, tip[1] - dy * 34, { size: 13, weight: 700, color: C.lantern });
}

// ---------------------------------------------------------------- gestures
let drag = null, pinch = null, moved = false;
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  drag = drag || { id: e.pointerId, x: e.clientX, y: e.clientY, az: S.manualAz, alt: S.manualAlt, off: S.headingOffset, pts: new Map() };
  drag.pts.set(e.pointerId, [e.clientX, e.clientY]);
  if (drag.pts.size === 2) {
    const [a, b] = [...drag.pts.values()];
    pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), fov: S.manualFov };
  }
  moved = false;
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag || !drag.pts.has(e.pointerId)) return;
  drag.pts.set(e.pointerId, [e.clientX, e.clientY]);
  if (pinch && drag.pts.size === 2) {
    if (S.cameraOn) return;
    const [a, b] = [...drag.pts.values()];
    S.manualFov = Math.max(12, Math.min(110, pinch.fov * pinch.d / Math.max(10, Math.hypot(a[0] - b[0], a[1] - b[1]))));
    moved = true;
    return;
  }
  if (e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (Math.hypot(dx, dy) > 6) moved = true;
  if (!moved) return;
  const degPerPx = 2 * Math.atan(Hh / 2 / focal()) / A.DEG / Hh;
  if (S.mode === 'manual') {
    S.manualAz = A.normDeg(drag.az - dx * degPerPx);
    S.manualAlt = Math.max(-89, Math.min(89, drag.alt + dy * degPerPx));
  } else {
    S.headingOffset = drag.off - dx * degPerPx; // drag right → sky moves right
    refreshHud();
  }
});
function endPointer(e) {
  if (!drag) return;
  drag.pts.delete(e.pointerId);
  if (drag.pts.size < 2) pinch = null;
  if (drag.pts.size === 0) {
    if (!moved && e.type === 'pointerup') tap(e.clientX, e.clientY);
    drag = null;
  }
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);

function tap(x, y) {
  let best = null;
  for (const h of hits) {
    const d = Math.hypot(h.p[0] - x, h.p[1] - y);
    if (d > 36) continue;
    const score = d + h.pr * 6;
    if (!best || score < best.s) best = { t: h.t, s: score };
  }
  if (best) { S.selection = best.t; openInfo(best.t); } else { S.selection = null; closeSheets(); }
}

// ---------------------------------------------------------------- UI
const sheets = ['sheetInfo', 'sheetSearch', 'sheetShowers', 'sheetSettings'];
function openSheet(id) { sheets.forEach((s) => ($(s).hidden = s !== id)); $('scrim').hidden = false; }
function closeSheets() { sheets.forEach((s) => ($(s).hidden = true)); $('scrim').hidden = true; }
$('scrim').addEventListener('click', () => { S.selection = null; closeSheets(); });
document.querySelectorAll('.sheet .close').forEach((b) => b.addEventListener('click', closeSheets));

const fmt = (n, d = 0) => n.toFixed(d);
const fmtDateTime = (d) => d.toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const fmtDate = (d) => d.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });

function showerStatus(sh, l) {
  const days = A.daysToPeak(sh, l);
  if (A.isActive(sh, l)) {
    if (Math.abs(days) < 1) return '활동 중 · 극대 무렵';
    return days > 0 ? `활동 중 · 극대 ${fmt(days)}일 후` : `활동 중 · 극대 ${fmt(-days)}일 지남`;
  }
  return `극대까지 ${fmt(days)}일`;
}
function bestNightOffsetH(sh) {
  const peak = A.peakDate(sh, new Date());
  const day = new Date(peak); day.setHours(0, 0, 0, 0);
  if (peak.getHours() >= 12) day.setDate(day.getDate() + 1);
  day.setHours(2);
  return (day - Date.now()) / 3600000;
}

function openInfo(t) {
  updateModel(true);
  const v = targetVector(t);
  $('infoTitle').textContent = targetTitle(t);
  let sub = '';
  const rows = [];
  if (v) {
    const { alt, az } = A.altAz(v);
    rows.push(['고도', `${fmt(alt, 1)}°${alt < 0 ? ' (지평선 아래)' : ''}`], ['방위', `${fmt(az)}° ${A.compassName(az)}`]);
  }
  if (t.kind === 'star') {
    const s = stars[t.id];
    sub = [s.k ? s.n : null, s.g].filter(Boolean).join(' · ');
    rows.push(['겉보기 등급', fmt(s.m, 2)]);
    if (conByAbbr(s.c)) rows.push(['별자리', conByAbbr(s.c).k]);
    rows.push(['목록 번호', `HIP ${s.h}`]);
  } else if (t.kind === 'body') {
    const b = M.bodies.find((x) => x.id === t.id);
    sub = b.en;
    rows.push(['거리', b.id === 'moon' ? `${fmt(b.dist * 149597870.7)} km` : `${fmt(b.dist, 3)} AU`]);
    if (b.id !== 'sun' && b.id !== 'moon') rows.push(['밝기(추정)', `${fmt(b.mag, 1)} 등급`]);
    if (b.illum != null) rows.push(['밝은 면', `${fmt(b.illum * 100)}%`]);
    if (b.id === 'sun') rows.push(['주의', '태양을 직접 보지 마세요']);
  } else if (t.kind === 'con') {
    const c = conByAbbr(t.id);
    sub = c.n;
    rows.push(['약어', c.id], ['6등급까지 별', `${stars.filter((s) => s.c === c.id).length}개`]);
  } else if (t.kind === 'shower') {
    const sh = A.showerById(t.id), d = now(), l = A.solarLongitude(A.julianDay(d));
    const [w0, w1] = A.windowDates(sh, d);
    sub = `${sh.en} · 복사점`;
    rows.push(['상태', showerStatus(sh, l)], ['극대', `${fmtDateTime(A.peakDate(sh, d))} 무렵`], ['활동 기간', `${fmtDate(w0)} ~ ${fmtDate(w1)}`],
      ['극대 ZHR', `약 ${sh.zhr}개/시`]);
    if (A.isActive(sh, l)) rows.push(['지금 추정 ZHR', `약 ${fmt(A.estimatedZHR(sh, l))}개/시`]);
    rows.push(['속도', `${sh.speed} km/s`]);
    if (conByAbbr(sh.con)) rows.push(['복사점 위치', conByAbbr(sh.con).k]);
  }
  $('infoSub').textContent = sub;
  $('infoRows').innerHTML = '';
  for (const [k, val] of rows) {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = val;
    $('infoRows').append(dt, dd);
  }
  $('infoPeak').hidden = t.kind !== 'shower';
  $('infoGuide').onclick = () => { S.guide = t; S.selection = null; closeSheets(); refreshHud(); };
  $('infoPeak').onclick = () => { goToPeak(t.id); closeSheets(); };
  openSheet('sheetInfo');
}

function goToPeak(id) {
  S.timeOffsetH = bestNightOffsetH(A.showerById(id));
  S.guide = { kind: 'shower', id };
  S.selection = null;
  syncSettings(); updateModel(true); refreshHud();
}

function li(sym, title, detail, tagText, tagClass) {
  const el = document.createElement('li');
  el.innerHTML = `<span class="sym"></span><div class="main"><div class="t"></div><div class="d"></div></div><span class="tag"></span>`;
  el.querySelector('.sym').textContent = sym;
  el.querySelector('.t').textContent = title;
  el.querySelector('.d').textContent = detail;
  const tag = el.querySelector('.tag'); tag.textContent = tagText || ''; if (tagClass) tag.classList.add(tagClass);
  return el;
}

function renderSearch() {
  updateModel(true);
  const q = $('searchInput').value.trim().toLowerCase();
  const items = [];
  for (const b of M.bodies) items.push({ t: { kind: 'body', id: b.id }, title: b.ko, detail: b.en, sym: b.id === 'sun' ? '☀' : b.id === 'moon' ? '☾' : '●' });
  for (const sh of A.SHOWERS) items.push({ t: { kind: 'shower', id: sh.id }, title: sh.ko, detail: sh.en, sym: '✦' });
  for (const c of cons) items.push({ t: { kind: 'con', id: c.id }, title: c.k, detail: c.n, sym: '⋰' });
  stars.forEach((s, i) => { if (s.k || s.n) items.push({ t: { kind: 'star', id: i }, title: s.name, detail: [s.n, s.g].filter(Boolean).join(' · '), sym: '✧' }); });
  const list = $('searchList');
  list.innerHTML = '';
  items.filter((x) => !q || x.title.toLowerCase().includes(q) || x.detail.toLowerCase().includes(q)).slice(0, 150).forEach((x) => {
    const v = targetVector(x.t);
    const el = li(x.sym, x.title, x.detail, v ? (v[2] >= 0 ? '떠 있음' : '지평선 아래') : '', v && v[2] >= 0 ? 'up' : null);
    el.addEventListener('click', () => { S.guide = x.t; closeSheets(); refreshHud(); });
    list.append(el);
  });
}
$('searchInput').addEventListener('input', renderSearch);

function renderShowers() {
  const d = now(), l = A.solarLongitude(A.julianDay(d));
  const list = $('showerList');
  list.innerHTML = '';
  [...A.SHOWERS].sort((a, b) => {
    const aa = A.isActive(a, l), ba = A.isActive(b, l);
    if (aa !== ba) return aa ? -1 : 1;
    return Math.abs(A.daysToPeak(a, l)) - Math.abs(A.daysToPeak(b, l));
  }).forEach((sh) => {
    const active = A.isActive(sh, l);
    const el = li('✦', sh.ko, `극대 ${fmtDateTime(A.peakDate(sh, d))} 무렵 · 극대 ZHR 약 ${sh.zhr} · ${conByAbbr(sh.con)?.k ?? sh.con}`, showerStatus(sh, l), active ? 'on' : null);
    const acts = document.createElement('div'); acts.className = 'acts';
    const b1 = document.createElement('button'); b1.textContent = '복사점 찾기';
    b1.onclick = () => { S.guide = { kind: 'shower', id: sh.id }; closeSheets(); refreshHud(); };
    const b2 = document.createElement('button'); b2.textContent = '극대 밤으로 가 보기';
    b2.onclick = () => { goToPeak(sh.id); closeSheets(); };
    acts.append(b1, b2);
    el.querySelector('.main').append(acts);
    list.append(el);
  });
}

$('btnSearch').onclick = () => { $('searchInput').value = ''; renderSearch(); openSheet('sheetSearch'); };
$('btnShowers').onclick = () => { renderShowers(); openSheet('sheetShowers'); };
$('btnSettings').onclick = () => { syncSettings(); openSheet('sheetSettings'); };
$('btnRed').onclick = () => document.body.classList.toggle('red');
$('chipShower').onclick = () => { renderShowers(); openSheet('sheetShowers'); };
$('guideStop').onclick = () => { S.guide = null; refreshHud(); };
$('timeNow').onclick = () => { S.timeOffsetH = 0; syncSettings(); refreshHud(); };
$('chipOffset').onclick = () => { S.headingOffset = 0; refreshHud(); };

const bind = (id, key) => $(id).addEventListener('change', (e) => { S[key] = e.target.checked; refreshHud(); });
bind('optLines', 'lines'); bind('optConNames', 'conNames'); bind('optStarNames', 'starNames'); bind('optHorizon', 'horizon'); bind('optMeteors', 'meteors');
$('optCamera').addEventListener('change', async (e) => {
  S.camera = e.target.checked;
  if (S.camera && S.mode === 'sensor') await startCamera(); else stopCamera();
  refreshHud();
});
$('optMag').addEventListener('input', (e) => { S.limitMag = +e.target.value; syncSettings(); });
$('optFov').addEventListener('input', (e) => { S.cameraFov = +e.target.value; syncSettings(); save(); });
$('optTime').addEventListener('input', (e) => { S.timeOffsetH = +e.target.value; syncSettings(); refreshHud(); });
$('optManual').addEventListener('click', async () => {
  if (S.mode === 'sensor') {
    const { alt, az } = A.altAz(viewDirection(currentRotation()));
    S.manualAlt = alt; S.manualAz = az; S.mode = 'manual'; stopCamera();
  } else if (await requestMotion()) {
    S.mode = 'sensor'; if (S.camera) await startCamera();
  }
  syncSettings(); refreshHud();
});

function syncSettings() {
  $('magText').textContent = `${fmt(S.limitMag, 1)}등급까지`;
  $('fovText').textContent = `${S.cameraFov}°`;
  $('optTime').value = Math.max(-24, Math.min(24, S.timeOffsetH));
  $('travelText').textContent = S.timeOffsetH ? fmtDateTime(now()) : '지금';
  $('optManual').textContent = S.mode === 'sensor' ? '손으로 둘러보기로 바꾸기' : '휴대폰 방향 따라가기(AR)로 바꾸기';
}

function refreshHud() {
  const parts = [];
  if (S.hasFix) parts.push(`${fmt(Math.abs(S.lat), 1)}°${S.lat >= 0 ? 'N' : 'S'} ${fmt(Math.abs(S.lon), 1)}°${S.lon >= 0 ? 'E' : 'W'}`);
  else parts.push(S.locDenied ? '위치 꺼짐 · 서울 기준' : '위치 찾는 중 · 서울 기준');
  parts.push(S.mode === 'sensor' ? 'AR' : '손으로 둘러보기');
  $('status').textContent = parts.join(' · ');
  $('compassWarn').hidden = !(S.mode === 'sensor' && O.compassAccuracy != null && (O.compassAccuracy < 0 || O.compassAccuracy > 25));

  const l = A.solarLongitude(A.julianDay(now()));
  const active = A.SHOWERS.filter((sh) => A.isActive(sh, l)).sort((a, b) => A.estimatedZHR(b, l) - A.estimatedZHR(a, l));
  $('chipShower').hidden = !(S.meteors && active.length);
  if (active.length) $('chipShower').textContent = `✦ ${active[0].ko}${active.length > 1 ? ` 외 ${active.length - 1}개` : ''} 활동 중`;
  $('chipGuide').hidden = !S.guide;
  if (S.guide) $('guideText').textContent = `${targetTitle(S.guide)} 찾는 중`;
  $('chipTime').hidden = !S.timeOffsetH;
  $('timeText').textContent = fmtDateTime(now());
  $('chipOffset').hidden = !(S.mode === 'sensor' && Math.abs(S.headingOffset) >= 0.5);
  $('chipOffset').textContent = `나침반 보정 ${S.headingOffset > 0 ? '+' : ''}${fmt(S.headingOffset)}° · 초기화`;
}
setInterval(refreshHud, 5000);

function save() { try { localStorage.setItem('starweave.fov', String(S.cameraFov)); } catch {} }
function load() { try { const f = +localStorage.getItem('starweave.fov'); if (f >= 40 && f <= 85) S.cameraFov = f; } catch {} }

// ---------------------------------------------------------------- start
async function begin(ar) {
  $('start').hidden = true;
  startLocation();
  if (ar && (await requestMotion())) {
    S.mode = 'sensor';
    if (S.camera) await startCamera();
  } else {
    S.mode = 'manual';
  }
  syncSettings(); refreshHud();
}
$('startAR').addEventListener('click', () => begin(true));
$('startManual').addEventListener('click', () => begin(false));

load(); resize();
loadCatalog().then(() => { updateModel(true); refreshHud(); requestAnimationFrame(draw); });
window.starweaveDebug = { S, O, rotation: currentRotation, manualRotation };
