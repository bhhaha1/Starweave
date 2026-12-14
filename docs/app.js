// Starweave web app — sensors, sky model, rendering and UI.
import * as A from './astro.js';

const $ = (id) => document.getElementById(id);
const canvas = $('sky');
const ctx = canvas.getContext('2d');
const video = $('camera');

const C = {
  lantern: '#ffc477', thread: '#8fd8d2', horizon: '#f29a7a', label: 'rgba(255,255,255,0.9)',
  planet: { sun: '#ffd966', moon: '#ebebdb', mercury: '#bfb8ad', venus: '#fff2c7', mars: '#ff8059', jupiter: '#f2d1a6', saturn: '#edd994', uranus: '#9ee6eb', neptune: '#7399ff' },
};

// ---------------------------------------------------------------- state
const S = {
  lines: true, conNames: true, starNames: true, horizon: true, meteors: true, camera: true,
  milkyWay: true, dsos: true, mountains: true, art: true, artLevel: 0.2, camLevel: 1,
  limitMag: 5.5, cameraFov: 63, timeOffsetH: 0, manualFov: 70,
  mode: 'manual',              // 'sensor' | 'manual'
  manualAz: 180, manualAlt: 35,
  headingOffset: 0,            // user compass correction, degrees
  selection: null, guide: null, // {kind, id}
  lat: 37.5665, lon: 126.978, hasFix: false, locDenied: false,
  cameraOn: false,
};
const now = () => new Date(Date.now() + S.timeOffsetH * 3600000);

// ---------------------------------------------------------------- catalog
let stars = [], cons = [], dsos = [], galactic = [], arts = [];
async function loadCatalog() {
  const [s, c] = await Promise.all([fetch('data/stars.json').then((r) => r.json()), fetch('data/constellations.json').then((r) => r.json())]);
  stars = s.map((x) => ({ ...x, j: A.unitVector(x.r, x.d), name: x.k || x.n || x.g || `HIP ${x.h}` }));
  cons = c.map((x) => ({ ...x, j: A.unitVector(x.r, x.d), lj: x.l.map((seg) => seg.map(([r, d]) => A.unitVector(r, d))) }));
  try {
    const d = await fetch('data/dsos.json').then((r) => r.json());
    dsos = d.map((x) => ({ ...x, j: A.unitVector(x.r, x.d), name: x.k || x.e || x.id }));
  } catch { dsos = []; }
  galactic = galacticBand();
  galDust = galacticDust();
  try {
    const a = await fetch('data/art.json').then((r) => r.json());
    arts = a.map((x) => {
      const img = new Image();
      img.decoding = 'async';
      img.src = x.file;
      return { ...x, img, j: x.a.map((an) => A.unitVector(an.r, an.d)) };
    });
  } catch { arts = []; }
}

// Fine "dust" of faint points concentrated toward the galactic plane — decoration that gives the band texture.
let galDust = [];
function galacticDust() {
  let seed = 12345;
  const rnd = () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822519) + 0x9e3779b9 | 0) >>> 0) / 4294967296;
  const out = [];
  for (let k = 0; k < 2600; k++) {
    const l = rnd() * 360;
    const dl = ((l + 180) % 360) - 180;
    const spread = 4 + 6 * Math.exp(-((dl / 45) ** 2));
    const gauss = (rnd() + rnd() + rnd() - 1.5) * 1.4;
    const b = gauss * spread;
    if (rnd() > 0.35 + 0.65 * Math.exp(-((dl / 70) ** 2)) + 0.2) continue;
    const g = [Math.cos(b * A.DEG) * Math.cos(l * A.DEG), Math.cos(b * A.DEG) * Math.sin(l * A.DEG), Math.sin(b * A.DEG)];
    out.push({ j: A.mulMV(GAL_TO_EQ, g), a: 0.15 + rnd() * 0.35, r: 0.35 + rnd() * 0.45 });
  }
  return out;
}

// Milky Way as a band along the galactic equator. Galactic → equatorial (J2000) rotation (Hipparcos A_G transposed).
const GAL_TO_EQ = [[-0.0548755604, 0.4941094279, -0.8676661490], [-0.8734370902, -0.4448296300, -0.1980763734], [-0.4838350155, 0.7469822445, 0.4559837762]];
function galacticBand() {
  const out = [];
  for (let l = 0; l < 360; l += 2.5) {
    const dl = ((l + 180) % 360) - 180;                                  // distance from the galactic centre
    const glow = 0.22 + 0.78 * Math.exp(-((dl / 55) ** 2)) + 0.3 * Math.exp(-(((l - 75) / 22) ** 2)); // bright core + Cygnus
    const width = 7 + 7 * Math.exp(-((dl / 45) ** 2));
    for (const b of [-width * 0.35, 0, width * 0.35]) {
      const g = [Math.cos(b * A.DEG) * Math.cos(l * A.DEG), Math.cos(b * A.DEG) * Math.sin(l * A.DEG), Math.sin(b * A.DEG)];
      out.push({ j: A.mulMV(GAL_TO_EQ, g), glow: glow * (b === 0 ? 1 : 0.6), width: width * (b === 0 ? 0.75 : 0.55), core: b === 0 });
    }
  }
  return out;
}
const conByAbbr = (a) => cons.find((c) => c.id === a);

// ---------------------------------------------------------------- sky model (recomputed ~1/s)
const M = { t: 0, lat: NaN, lon: NaN, dso: [], gal: [], star: [], conLines: [], conLabel: [], bodies: [], body: {}, radiant: {}, active: [], solarL: 0 };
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
  M.dso = dsos.map((o) => A.refracted(A.mulMV(F, o.j)));
  M.gal = galactic.map((g) => A.mulMV(F, g.j));
  M.dust = galDust.map((g) => A.mulMV(F, g.j));
  M.art = arts.map((x) => x.j.map((v) => A.mulMV(F, v)));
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
  if (t.kind === 'dso') return M.dso[t.id];
  return null;
}
function targetTitle(t) {
  if (t.kind === 'star') return stars[t.id].name;
  if (t.kind === 'body') return M.bodies.find((b) => b.id === t.id)?.ko ?? t.id;
  if (t.kind === 'con') return conByAbbr(t.id)?.k ?? t.id;
  if (t.kind === 'shower') return A.showerById(t.id)?.ko ?? t.id;
  if (t.kind === 'dso') return dsos[t.id].k || dsos[t.id].e || dsos[t.id].id;
  return '';
}

// ---------------------------------------------------------------- orientation
// Device frame (W3C): x right, y up the screen, z out of the screen. Back camera looks along −z.
// W3C deviceorientation: v_earth = Rz(α)·Rx(β)·Ry(γ)·v_device, earth = (east, north, up).
const O = { speed: 0, badCount: 0, Rs: null, lastT: 0, R: null, absolute: false, compassOffset: null, compassAccuracy: null, lastCompass: null };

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
    // Between "upright" and "flat" (camera pointed 35°–65° up or down) it is unclear which of the two the
    // compass reports, and the reading there can flip, so the offset is only refined in the two clear poses
    // and held from the gyro in between.
    const bz = Math.abs(back[2]);
    const clear = bz < 0.55 || bz > 0.92;
    const dir = bz < 0.75 ? back : top;
    const rel = azOfEarth(dir);
    const off = A.normDeg(e.webkitCompassHeading - rel);
    const acc = e.webkitCompassAccuracy;
    O.compassAccuracy = acc;
    if (O.compassOffset == null) O.compassOffset = off;
    else if (clear && !(acc > 30)) {
      // circular low-pass; ignore single readings that disagree wildly (magnetic glitches)
      const d = ((off - O.compassOffset + 540) % 360) - 180;
      if (Math.abs(d) < 60 || O.badCount++ > 30) { O.compassOffset = A.normDeg(O.compassOffset + d * 0.03); if (Math.abs(d) < 60) O.badCount = 0; }
    }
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

/** Sensor jitter filter: exponential smoothing of the rotation, re-orthonormalised. Fast turns catch up quickly. */
function smoothRotation(raw, t) {
  if (S.mode !== 'sensor' || !O.R) { O.Rs = null; return raw; }
  const dt = O.lastT ? Math.min(0.1, Math.max(0.001, (t - O.lastT) / 1000)) : 0.016;
  O.lastT = t;
  if (!O.Rs) { O.Rs = raw.map((r) => r.slice()); return raw; }
  const dot = A.dot(O.Rs[2], raw[2]);
  const ang = Math.acos(Math.max(-1, Math.min(1, dot))) / A.DEG;
  O.speed = O.speed * 0.8 + 0.2 * (ang / dt);        // deg/s, for fading art while the phone moves
  const tau = ang > 12 ? 0.05 : ang > 3 ? 0.15 : 0.35; // seconds: hold still when the jitter is small
  const k = 1 - Math.exp(-dt / tau);
  const m = O.Rs.map((r, i) => r.map((v, j) => v + (raw[i][j] - v) * k));
  const z = A.norm(m[2]);
  const x = A.norm(A.sub(m[0], A.scale(z, A.dot(m[0], z))));
  O.Rs = [x, A.cross(z, x), z];
  return O.Rs;
}

const camShown = () => S.cameraOn && S.camLevel > 0;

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
const FONT = 'Pretendard, -apple-system, "Apple SD Gothic Neo", sans-serif';
function starColor(bv) {
  // Gentle, slightly desaturated blackbody-ish tint from B−V.
  const t = Math.max(-0.4, Math.min(2, bv ?? 0.6));
  let r, g, b;
  if (t < 0) { const u = t + 0.4; r = 0.72 + 0.7 * u; g = 0.82 + 0.45 * u; b = 1; }
  else if (t < 0.4) { const u = t / 0.4; r = 1; g = 1 - 0.06 * u; b = 1 - 0.16 * u; }
  else if (t < 1) { const u = (t - 0.4) / 0.6; r = 1; g = 0.94 - 0.14 * u; b = 0.84 - 0.24 * u; }
  else { const u = t - 1; r = 1; g = 0.8 - 0.14 * u; b = 0.6 - 0.18 * u; }
  return [Math.min(1, r) * 255 | 0, Math.min(1, g) * 255 | 0, Math.min(1, b) * 255 | 0];
}
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
let placed = [];
function text(str, x, y, { size = 12, weight = 600, color = C.label, align = 'center', spacing = 0, shadow = true, avoid = false } = {}) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  if (avoid) {
    // Skip a label that would overlap one already drawn this frame (important labels are drawn first).
    const w = ctx.measureText(str).width + spacing * str.length, h = size + 2;
    const x0 = align === 'left' ? x : align === 'right' ? x - w : x - w / 2, y0 = y - h / 2;
    for (const r of placed) if (x0 < r[2] && x0 + w > r[0] && y0 < r[3] && y0 + h > r[1]) return false;
    placed.push([x0, y0, x0 + w, y0 + h]);
  }
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
  if (shadow) { ctx.shadowColor = 'rgba(0,0,0,0.65)'; ctx.shadowBlur = 6; }
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
  ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  return true;
}
function dotAt(x, y, r, fill) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); }
function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`;
}

let lastReadout = 0;
function draw(time) {
  updateModel(false);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, Hh);
  hits = []; placed = [];
  const P = makeProjector(smoothRotation(currentRotation(), time || performance.now()), focal());
  const zoom = Math.max(1, 60 / P.vfov);

  if (camShown()) { ctx.fillStyle = 'rgba(2,3,10,0.32)'; ctx.fillRect(0, 0, W, Hh); }
  else drawSkyBackground(P);
  if (S.milkyWay && !camShown()) drawMilkyWay(P);
  if (S.art) drawArt(P);
  if (S.lines) drawConLines(P);
  drawStars(P, zoom);
  if (S.dsos) drawDSOs(P, zoom);
  if (S.horizon) drawGround(P);
  if (S.horizon && S.mountains && !camShown()) drawMountains(P);
  if (S.conNames) drawConNames(P);
  if (S.horizon) drawHorizon(P);
  drawBodies(P, zoom);
  if (S.meteors) drawShowers(P, time / 1000);
  if (S.selection) drawSelection(P, S.selection);
  drawReticle();
  if (S.guide) drawGuide(P, S.guide, time / 1000);
  drawVignette();
  if (time - lastReadout > 120) { lastReadout = time; updateReadout(P); }
  requestAnimationFrame(draw);
}

function drawSkyBackground(P) {
  // Deep blue that warms slightly toward the horizon, like real twilight air glow.
  const up = P.cam([0, 0, 1]);
  const l = Math.hypot(up[0], up[1]) || 1;
  const dir = [up[0] / l, -up[1] / l];               // screen direction toward the zenith
  const s0 = up[2] * P.f / l;                          // distance from centre to the horizon line
  const hx = P.cx + dir[0] * s0, hy = P.cy + dir[1] * s0;
  const g = ctx.createLinearGradient(hx, hy, hx + dir[0] * Hh * 1.2, hy + dir[1] * Hh * 1.2);
  g.addColorStop(0, '#2c2150'); g.addColorStop(0.16, '#1b1640'); g.addColorStop(0.55, '#0e0c27'); g.addColorStop(1, '#060612');
  ctx.fillStyle = Number.isFinite(hx + hy) ? g : '#0e0c27';
  ctx.fillRect(0, 0, W, Hh);
}


// Constellation illustrations (Stellarium "modern" sky culture, art by Johan Meuris, Free Art License).
// Each image carries three anchor stars; the affine map image → screen is fixed by their projected positions.
function drawArt(P) {
  const hl = highlightCon();
  arts.forEach((art, i) => {
    if (!art.img.complete || !art.img.naturalWidth) return;
    const loc = M.art[i];
    if (!loc) return;
    const pts = loc.map((v) => P.project(v));
    if (pts.some((p) => !p)) return;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const span = Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys);
    if (Math.max(...xs) < -span || Math.min(...xs) > W + span || Math.max(...ys) < -span || Math.min(...ys) > Hh + span) return;
    if (span > Math.max(W, Hh) * 6) return; // too close to the edge of the projection: would be wildly stretched
    // Solve u = a·x + c·y + e, v = b·x + d·y + f through the three anchors.
    const [p0, p1, p2] = art.a;
    const det = (p1.x - p0.x) * (p2.y - p0.y) - (p2.x - p0.x) * (p1.y - p0.y);
    if (Math.abs(det) < 1e-6) return;
    const solve = (u0, u1, u2) => {
      const a = ((u1 - u0) * (p2.y - p0.y) - (u2 - u0) * (p1.y - p0.y)) / det;
      const c = ((u2 - u0) * (p1.x - p0.x) - (u1 - u0) * (p2.x - p0.x)) / det;
      return [a, c, u0 - a * p0.x - c * p0.y];
    };
    const [a, c, e] = solve(xs[0], xs[1], xs[2]);
    const [b, d, f] = solve(ys[0], ys[1], ys[2]);
    const up = (loc[0][2] + loc[1][2] + loc[2][2]) / 3;
    const on = art.con === hl;
    if (!(S.artLevel > 0)) return;
    const base = 0.35 * S.artLevel;
    let alpha = on ? Math.min(0.7, base * 2 + 0.1) : base;
    if (S.mode === 'sensor') alpha *= Math.max(0.2, 1 - O.speed / 80); // fade while the phone is moving
    if (!(alpha > 0.005)) return;
    if (up < 0) alpha *= 0.35;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.setTransform(dpr * a, dpr * b, dpr * c, dpr * d, dpr * e, dpr * f);
    ctx.drawImage(art.img, 0, 0, art.w, art.h);
    ctx.restore();
  });
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawMilkyWay(P) {
  const ppd = P.f * A.DEG;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  M.gal.forEach((v, i) => {
    const g0 = galactic[i];
    const p = P.project(v);
    const r = g0.width * ppd;
    if (!p || !P.vis(p, r)) return;
    const fade = v[2] < 0 ? 0.15 : Math.min(1, 0.45 + v[2] * 2.5);      // dimmer near the horizon (extinction)
    const a = g0.glow * fade;
    const grad = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], r);
    if (g0.core) {
      grad.addColorStop(0, `rgba(214,200,240,${0.2 * a})`); grad.addColorStop(0.5, `rgba(160,150,220,${0.09 * a})`);
    } else {
      grad.addColorStop(0, `rgba(150,140,215,${0.09 * a})`); grad.addColorStop(0.5, `rgba(120,110,195,${0.04 * a})`);
    }
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(p[0] - r, p[1] - r, r * 2, r * 2);
  });
  ctx.restore();
  (M.dust || []).forEach((v, i) => {
    if (v[2] < 0) return;
    const p = P.project(v);
    if (!P.vis(p, 2)) return;
    const d = galDust[i];
    ctx.fillStyle = `rgba(225,222,255,${d.a})`;
    ctx.fillRect(p[0], p[1], d.r * 1.6, d.r * 1.6);
  });
}

const DSO_KIND = (t) => (t === 'oc' ? '산개성단' : t === 'gc' ? '구상성단' : t === 'pn' ? '행성상성운' : t === 'snr' ? '초신성 잔해'
  : ['en', 'rn', 'bn', 'sfr', 'dn', 'en+oc', 'oc+en'].includes(t) ? '성운' : t === 'as' || t === 'ds' ? '별 무리' : '은하');
function drawDSOs(P, zoom) {
  const ppd = P.f * A.DEG;
  const magLimit = 6.5 + Math.log2(zoom) * 2;
  dsos.forEach((o, i) => {
    if (o.m > magLimit && !o.k) return;
    const v = M.dso[i], p = P.project(v);
    if (!P.vis(p, 30)) return;
    const below = v[2] < 0;
    const a = below ? 0.25 : 0.8;
    const r = Math.max(5, Math.min(40, (o.s || 5) / 60 * ppd * 0.5));
    const kind = DSO_KIND(o.t);
    ctx.save();
    ctx.strokeStyle = `rgba(222,178,255,${a})`; ctx.lineWidth = 1;
    if (kind === '은하') {
      ctx.beginPath(); ctx.ellipse(p[0], p[1], r, r * 0.45, -0.5, 0, Math.PI * 2); ctx.stroke();
    } else if (kind === '성운' || kind === '초신성 잔해') {
      const g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], r * 1.4);
      g.addColorStop(0, `rgba(255,150,200,${a * 0.35})`); g.addColorStop(1, 'rgba(255,150,200,0)');
      dotAt(p[0], p[1], r * 1.4, g);
      ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2); ctx.stroke();
    } else if (kind === '구상성단') {
      ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p[0] - r, p[1]); ctx.lineTo(p[0] + r, p[1]); ctx.moveTo(p[0], p[1] - r); ctx.lineTo(p[0], p[1] + r); ctx.stroke();
    } else if (kind === '행성상성운') {
      ctx.beginPath(); ctx.arc(p[0], p[1], Math.max(4, r * 0.6), 0, Math.PI * 2); ctx.stroke();
    } else {
      ctx.setLineDash([1.5, 3]); ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
    if (o.k || zoom > 1.6) {
      text(o.k ? `${o.k}` : o.id, p[0], p[1] + r + 10, { size: 10.5, weight: 600, avoid: true, color: `rgba(222,178,255,${below ? 0.3 : 0.85})` });
    }
    hits.push({ t: { kind: 'dso', id: i }, p, pr: 2 });
  });
}

// A quiet mountain ridge along the horizon (procedural, two layers for depth). Only drawn without the camera.
function ridge(az, phase, amp) {
  const r = az * A.DEG;
  const h = 1.1 + 1.0 * Math.sin(r * 3 + 0.7 + phase) + 0.7 * Math.sin(r * 7 + 2.1 + phase * 2)
    + 0.35 * Math.sin(r * 17 + 0.3 + phase) + 0.15 * Math.sin(r * 41 + 1.7 + phase * 3);
  return Math.max(0.25, h * amp);
}
function drawMountains(P) {
  for (const [phase, amp, fill, rim] of [[0, 2.2, '#171029', 'rgba(170,140,240,0.3)'], [2.4, 1.15, '#08060f', 'rgba(120,100,180,0.2)']]) {
    const body = new Path2D(), edge = new Path2D();
    let prev = null;
    for (let az = 0; az <= 360; az += 1) {
      const top = P.project(A.localVector(ridge(az, phase, amp), az));
      const bot = P.project(A.localVector(-25, az));
      if (top && bot && prev && P.vis(top, 300)) {
        body.moveTo(...prev.top); body.lineTo(...top); body.lineTo(...bot); body.lineTo(...prev.bot); body.closePath();
        edge.moveTo(...prev.top); edge.lineTo(...top);
      }
      prev = top && bot ? { top, bot } : null;
    }
    ctx.fillStyle = fill; ctx.fill(body);
    ctx.strokeStyle = fill; ctx.lineWidth = 1; ctx.stroke(body); // hide seams between slices
    ctx.strokeStyle = rim; ctx.lineWidth = 1; ctx.stroke(edge);
  }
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
  const l = Math.hypot(up[0], up[1]) || 1;
  const down = [-up[0] / l, up[1] / l];
  const s0 = up[2] * P.f / l;
  const hx = P.cx - down[0] * s0, hy = P.cy - down[1] * s0;
  let fill = camShown() ? 'rgba(4,5,12,0.35)' : 'rgba(4,5,12,0.9)';
  if (Number.isFinite(hx + hy)) {
    const g = ctx.createLinearGradient(hx, hy, hx + down[0] * 220, hy + down[1] * 220);
    if (camShown()) { g.addColorStop(0, 'rgba(10,8,20,0.15)'); g.addColorStop(1, 'rgba(4,5,12,0.55)'); }
    else { g.addColorStop(0, 'rgba(22,15,34,0.96)'); g.addColorStop(0.3, 'rgba(9,7,17,0.98)'); g.addColorStop(1, 'rgba(4,3,9,1)'); }
    fill = g;
  }
  ctx.beginPath(); ctx.moveTo(...poly[0]); for (const p of poly.slice(1)) ctx.lineTo(...p); ctx.closePath();
  ctx.fillStyle = fill; ctx.fill();
}

function drawHorizon(P) {
  const path = new Path2D();
  for (let i = 0; i < 120; i++) {
    const s = P.segment(A.localVector(0, i * 3), A.localVector(0, i * 3 + 3));
    if (s && P.vis(s[0], 2000)) { path.moveTo(...s[0]); path.lineTo(...s[1]); }
  }
  ctx.strokeStyle = 'rgba(242,154,122,0.16)'; ctx.lineWidth = 5; ctx.stroke(path);
  ctx.strokeStyle = 'rgba(242,154,122,0.7)'; ctx.lineWidth = 1; ctx.stroke(path);
  // Small ticks every 15°, names on the cardinal and intercardinal points.
  const names = { 0: '북', 45: '북동', 90: '동', 135: '남동', 180: '남', 225: '남서', 270: '서', 315: '북서' };
  for (let az = 0; az < 360; az += 15) {
    const a = P.project(A.localVector(0, az)), b = P.project(A.localVector(-0.9, az));
    if (!a || !b || !P.vis(a)) continue;
    ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b);
    ctx.strokeStyle = 'rgba(242,154,122,0.6)'; ctx.lineWidth = 1; ctx.stroke();
    if (names[az] !== undefined) {
      const major = az % 90 === 0;
      text(names[az], a[0], a[1] - 14, { size: major ? 15 : 11, weight: major ? 700 : 600, spacing: 1,
        color: az === 0 ? C.lantern : major ? 'rgba(255,214,196,0.95)' : 'rgba(242,154,122,0.8)' });
    }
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
  const gap = 5; // lines stop short of the stars, like thread pulled between beads
  M.conLines.forEach((fig, ci) => {
    const path = cons[ci].id === hl ? lit : normal;
    for (const line of fig) for (let k = 0; k < line.length - 1; k++) {
      const s = P.segment(line[k], line[k + 1]);
      if (!s || !(P.vis(s[0], 600) || P.vis(s[1], 600))) continue;
      const dx = s[1][0] - s[0][0], dy = s[1][1] - s[0][1], L = Math.hypot(dx, dy);
      if (L < gap * 2.5) continue;
      const ux = dx / L * gap, uy = dy / L * gap;
      path.moveTo(s[0][0] + ux, s[0][1] + uy); path.lineTo(s[1][0] - ux, s[1][1] - uy);
    }
  });
  ctx.lineCap = 'round';
  ctx.strokeStyle = camShown() ? 'rgba(160,226,220,0.45)' : 'rgba(143,216,210,0.30)'; ctx.lineWidth = 0.9; ctx.stroke(normal);
  ctx.strokeStyle = 'rgba(255,196,119,0.22)'; ctx.lineWidth = 5; ctx.stroke(lit);
  ctx.strokeStyle = 'rgba(255,206,140,0.95)'; ctx.lineWidth = 1.4; ctx.stroke(lit);
}

function drawConNames(P) {
  const hl = highlightCon();
  M.conLabel.forEach((v, i) => {
    const p = P.project(v);
    if (!P.vis(p, 0)) return;
    const below = v[2] < 0, on = cons[i].id === hl;
    text(cons[i].k, p[0], p[1], { size: on ? 13 : 11, weight: on ? 700 : 500, spacing: 0.6, avoid: !on,
      color: on ? C.lantern : `rgba(158,222,216,${below ? 0.25 : 0.7})` });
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
    const k = limit + 1 - s.m;                       // brightness above the cutoff
    const r = Math.max(0.55, 0.32 * k * sz + 0.05 * k * k);
    const c = starColor(s.b);
    const a = below ? 0.25 : Math.min(1, 0.35 + k * 0.16);
    if (s.m < 2.6 && !below) {
      const h = r * (s.m < 1 ? 5 : 3.6);
      const g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], h);
      g.addColorStop(0, rgba(c, 0.32)); g.addColorStop(0.35, rgba(c, 0.1)); g.addColorStop(1, rgba(c, 0));
      dotAt(p[0], p[1], h, g);
    }
    dotAt(p[0], p[1], r, rgba(c, a));
    if (r > 1.6 && !below) dotAt(p[0], p[1], r * 0.45, `rgba(255,255,255,${a})`); // hot white core
    if (s.m < 4.5) hits.push({ t: { kind: 'star', id: i }, p, pr: s.m });
    if (S.starNames && s.m < labelLimit && (s.k || s.n)) {
      text(s.k || s.n, p[0] + r + 6, p[1] + 0.5, { size: 11.5, weight: 500, align: 'left', avoid: true,
        color: `rgba(236,236,255,${below ? 0.3 : 0.82})` });
    }
  }
}

function drawBodies(P, zoom) {
  const ppd = P.f * A.DEG;
  for (const b of M.bodies) {
    const v = M.body[b.id], p = P.project(v);
    if (!P.vis(p, 60)) continue;
    const below = v[2] < 0, col = C.planet[b.id];
    const big = b.id === 'sun' || b.id === 'moon';
    const r = big ? Math.max(10, 0.26 * ppd) : Math.max(2.8, (S.limitMag + 1.5 - b.mag) * 0.55 * Math.sqrt(Math.min(zoom, 3)));
    const glow = r * (b.id === 'sun' ? 4 : big ? 2.6 : 3.4);
    const g = ctx.createRadialGradient(p[0], p[1], r * 0.4, p[0], p[1], glow);
    g.addColorStop(0, hexA(col, below ? 0.08 : 0.38)); g.addColorStop(1, hexA(col, 0));
    dotAt(p[0], p[1], glow, g);
    if (b.id === 'moon') drawMoon(P, p, r, b.illum, v, below);
    else {
      const body = ctx.createRadialGradient(p[0] - r * 0.3, p[1] - r * 0.3, 0, p[0], p[1], r);
      body.addColorStop(0, hexA('#ffffff', below ? 0.35 : 1)); body.addColorStop(1, hexA(col, below ? 0.35 : 1));
      dotAt(p[0], p[1], r, body);
    }
    if (b.id === 'saturn') {
      ctx.beginPath(); ctx.ellipse(p[0], p[1], r * 2.2, r * 0.65, -0.35, 0, Math.PI * 2);
      ctx.strokeStyle = hexA(col, below ? 0.3 : 0.75); ctx.lineWidth = 1; ctx.stroke();
    }
    // Planet tag: small caps-style label with a hairline leader.
    const lx = p[0] + r + 10, ly = p[1] - r - 6;
    ctx.beginPath(); ctx.moveTo(p[0] + r * 0.8, p[1] - r * 0.8); ctx.lineTo(lx - 2, ly + 4);
    ctx.strokeStyle = hexA(C.lantern, below ? 0.25 : 0.55); ctx.lineWidth = 0.8; ctx.stroke();
    text(b.ko, lx, ly, { size: 13, weight: 700, align: 'left', color: hexA(C.lantern, below ? 0.4 : 1) });
    hits.push({ t: { kind: 'body', id: b.id }, p, pr: -2 });
  }
}

function drawMoon(P, p, r, k, moonV, dim) {
  dotAt(p[0], p[1], r, `rgba(40,40,46,${dim ? 0.4 : 0.9})`);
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
  ctx.closePath();
  const g = ctx.createRadialGradient(r * 0.3, -r * 0.2, 0, 0, 0, r);
  g.addColorStop(0, `rgba(255,252,240,${dim ? 0.4 : 1})`); g.addColorStop(1, `rgba(214,212,196,${dim ? 0.4 : 1})`);
  ctx.fillStyle = g; ctx.fill();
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
        g.addColorStop(0, 'rgba(180,220,255,0)'); g.addColorStop(0.7, `rgba(220,236,255,${m.b * 0.6})`); g.addColorStop(1, `rgba(255,255,255,${m.b})`);
        ctx.beginPath(); ctx.moveTo(...s[0]); ctx.lineTo(...s[1]);
        ctx.strokeStyle = g; ctx.lineWidth = 1.8; ctx.lineCap = 'round'; ctx.stroke();
        const hg = ctx.createRadialGradient(s[1][0], s[1][1], 0, s[1][0], s[1][1], 7);
        hg.addColorStop(0, `rgba(255,255,255,${m.b})`); hg.addColorStop(1, 'rgba(255,255,255,0)');
        dotAt(s[1][0], s[1][1], 7, hg);
      }
    }
    const p = P.project(rad);
    if (!P.vis(p)) continue;
    // Radiant: soft ring with short rays.
    const a = below ? 0.35 : 0.95;
    ctx.beginPath(); ctx.arc(p[0], p[1], 7, 0, Math.PI * 2);
    ctx.strokeStyle = hexA(C.lantern, a * 0.8); ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath();
    for (let k = 0; k < 12; k++) {
      const ang = k * Math.PI / 6, o = k % 3 === 0 ? 17 : 12;
      ctx.moveTo(p[0] + 10 * Math.cos(ang), p[1] + 10 * Math.sin(ang)); ctx.lineTo(p[0] + o * Math.cos(ang), p[1] + o * Math.sin(ang));
    }
    ctx.strokeStyle = hexA(C.lantern, a); ctx.lineWidth = 1.2; ctx.stroke();
    text(sh.ko, p[0], p[1] - 28, { size: 12, weight: 700, color: hexA(C.lantern, a) });
    hits.push({ t: { kind: 'shower', id: sh.id }, p, pr: -1 });
  }
}

function drawSelection(P, t) {
  const v = targetVector(t), p = v && P.project(v);
  if (!P.vis(p)) return;
  ctx.beginPath(); ctx.arc(p[0], p[1], 15, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,196,119,0.9)'; ctx.lineWidth = 1.2; ctx.stroke();
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2;
    ctx.beginPath(); ctx.moveTo(p[0] + 19 * Math.cos(a), p[1] + 19 * Math.sin(a)); ctx.lineTo(p[0] + 25 * Math.cos(a), p[1] + 25 * Math.sin(a));
    ctx.stroke();
  }
}

function drawReticle() {
  const x = W / 2, y = Hh / 2;
  ctx.beginPath(); ctx.arc(x, y, 22, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 1; ctx.stroke();
  dotAt(x, y, 1.5, 'rgba(255,255,255,0.5)');
}

function drawVignette() {
  const g = ctx.createRadialGradient(W / 2, Hh / 2, Math.min(W, Hh) * 0.45, W / 2, Hh / 2, Math.hypot(W, Hh) * 0.62);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,6,0.45)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, Hh);
}

function updateReadout(P) {
  const { alt, az } = A.altAz(viewDirection(P.R));
  $('readout').innerHTML = `<b>${A.compassName(az)} ${Math.round(az)}°</b><span>고도 ${Math.round(alt)}°</span>`;
}

function drawGuide(P, t, time) {
  const v = targetVector(t);
  if (!v) return;
  const c = P.cam(v), p = P.screen(c);
  if (p && P.vis(p, -30)) {
    const r = 24 + 5 * Math.sin(time * 3.5);
    ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,196,119,0.25)'; ctx.lineWidth = 7; ctx.stroke();
    ctx.strokeStyle = C.lantern; ctx.lineWidth = 1.6; ctx.stroke();
    return;
  }
  let dx = c[0], dy = -c[1];
  const l = Math.hypot(dx, dy);
  if (l < 1e-6) { dx = 0; dy = -1; } else { dx /= l; dy /= l; }
  const inset = 64;
  const tt = Math.min(dx ? (W / 2 - inset) / Math.abs(dx) : Infinity, dy ? (Hh / 2 - inset * 2) / Math.abs(dy) : Infinity);
  const tip = [W / 2 + dx * tt, Hh / 2 + dy * tt];
  ctx.save(); ctx.translate(...tip); ctx.rotate(Math.atan2(dy, dx));
  ctx.beginPath(); ctx.arc(0, 0, 20, 0, Math.PI * 2); ctx.fillStyle = 'rgba(13,15,30,0.7)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,196,119,0.5)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(8, 0); ctx.lineTo(-5, -7); ctx.lineTo(-2, 0); ctx.lineTo(-5, 7); ctx.closePath();
  ctx.fillStyle = C.lantern; ctx.fill(); ctx.restore();
  text(targetTitle(t), tip[0] - dx * 44, tip[1] - dy * 44, { size: 12.5, weight: 700, color: C.lantern });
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
    if (camShown()) return;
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
  $('infoKind').textContent = t.kind === 'dso' ? DSO_KIND(dsos[t.id].t) : { star: '별', body: t.id === 'sun' ? '항성' : t.id === 'moon' ? '위성' : '행성', con: '별자리', shower: '유성우' }[t.kind];
  let sub = '';
  const rows = [];
  if (v) {
    const { alt, az } = A.altAz(v);
    rows.push(['고도', `${fmt(alt, 1)}°${alt < 0 ? ' (지평선 아래)' : ''}`], ['방위', `${fmt(az)}° ${A.compassName(az)}`]);
  }
  if (t.kind === 'star') {
    const s = stars[t.id];
    sub = [s.a, s.k ? s.n : null, s.g].filter(Boolean).join(' · ');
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
  } else if (t.kind === 'dso') {
    const o = dsos[t.id];
    sub = [o.k ? o.e : null, o.id].filter(Boolean).join(' · ');
    rows.push(['종류', DSO_KIND(o.t)], ['밝기', `${fmt(+o.m, 1)} 등급`]);
    if (o.s) rows.push(['크기', `약 ${fmt(o.s)}′`]);
    rows.push(['보는 방법', o.m < 5 ? '맨눈으로도 보여요 (어두운 곳)' : o.m < 8 ? '쌍안경이 있으면 좋아요' : '망원경이 필요해요']);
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
  // Everyday Korean names, searchable only.
  const ALIAS = { body: { sun: '해', venus: '샛별 개밥바라기' }, con: { UMa: '북두칠성', UMi: '작은북두칠성' }, dso: { M45: '좀생이별' } };
  for (const b of M.bodies) items.push({ t: { kind: 'body', id: b.id }, title: b.ko, detail: b.en, extra: ALIAS.body[b.id], sym: b.id === 'sun' ? '☀' : b.id === 'moon' ? '☾' : '◉' });
  for (const sh of A.SHOWERS) items.push({ t: { kind: 'shower', id: sh.id }, title: sh.ko, detail: sh.en, sym: '⁂' });
  for (const c of cons) items.push({ t: { kind: 'con', id: c.id }, title: c.k, detail: c.n, extra: [ALIAS.con[c.id], c.a].filter(Boolean).join(' '), sym: '⋰' });
  dsos.forEach((o, i) => items.push({ t: { kind: 'dso', id: i }, title: o.k || o.e || o.id, detail: [o.id, o.k ? o.e : null, DSO_KIND(o.t)].filter(Boolean).join(' · '), extra: ALIAS.dso[o.id], sym: '◌' }));
  stars.forEach((s, i) => { if (s.k || s.n) items.push({ t: { kind: 'star', id: i }, title: s.name, detail: [s.a, s.n, s.g].filter(Boolean).join(' · '), sym: '✧' }); });
  const list = $('searchList');
  list.innerHTML = '';
  items.filter((x) => !q || x.title.toLowerCase().includes(q) || x.detail.toLowerCase().includes(q) || (x.extra || '').includes(q)).slice(0, 150).forEach((x) => {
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
    const el = document.createElement('li');
    if (active) el.classList.add('on');
    el.innerHTML = `<div class="top"><span class="t"></span><span class="badge"></span></div>
      <div class="meta"><div>극대<b class="m1"></b></div><div>극대 ZHR<b class="m2"></b></div><div>복사점<b class="m3"></b></div></div>
      <div class="acts"><button class="a1">복사점 찾기</button><button class="a2">극대 밤으로 가 보기</button></div>`;
    el.querySelector('.t').textContent = sh.ko;
    el.querySelector('.badge').textContent = showerStatus(sh, l);
    const pk = A.peakDate(sh, d);
    el.querySelector('.m1').textContent = `${pk.getMonth() + 1}/${pk.getDate()} ${pk.getHours()}시`;
    el.querySelector('.m2').textContent = `약 ${sh.zhr}개/시`;
    el.querySelector('.m3').textContent = conByAbbr(sh.con)?.k ?? sh.con;
    el.querySelector('.a1').onclick = () => { S.guide = { kind: 'shower', id: sh.id }; closeSheets(); refreshHud(); };
    el.querySelector('.a2').onclick = () => { goToPeak(sh.id); closeSheets(); };
    list.append(el);
  });
}

$('btnSearch').onclick = () => { $('searchInput').value = ''; renderSearch(); openSheet('sheetSearch'); };
$('btnShowers').onclick = () => { renderShowers(); openSheet('sheetShowers'); };
$('btnSettings').onclick = () => { syncSettings(); openSheet('sheetSettings'); };
$('btnRed').onclick = () => { const on = document.body.classList.toggle('red'); $('btnRed').classList.toggle('on', on); };
$('chipShower').onclick = () => { renderShowers(); openSheet('sheetShowers'); };
$('guideStop').onclick = () => { S.guide = null; refreshHud(); };
$('timeNow').onclick = () => { S.timeOffsetH = 0; syncSettings(); refreshHud(); };
$('chipOffset').onclick = () => { S.headingOffset = 0; refreshHud(); };

const bind = (id, key) => $(id).addEventListener('change', (e) => { S[key] = e.target.checked; refreshHud(); });
bind('optLines', 'lines'); bind('optConNames', 'conNames'); bind('optStarNames', 'starNames'); bind('optHorizon', 'horizon'); bind('optMeteors', 'meteors'); bind('optMilky', 'milkyWay'); bind('optArt', 'art'); bind('optDso', 'dsos'); bind('optMountains', 'mountains');
$('optCamera').addEventListener('change', async (e) => {
  S.camera = e.target.checked;
  if (S.camera && S.mode === 'sensor') await startCamera(); else stopCamera();
  refreshHud();
});
$('optCamLevel').addEventListener('input', (e) => { S.camLevel = +e.target.value / 100; syncSettings(); save(); });
$('optArtLevel').addEventListener('input', (e) => { S.artLevel = +e.target.value / 100; syncSettings(); save(); });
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
  $('camText').textContent = `${Math.round(S.camLevel * 100)}%`;
  $('optCamLevel').value = Math.round(S.camLevel * 100);
  video.style.opacity = String(S.camLevel);
  $('artText').textContent = `${Math.round(S.artLevel * 100)}%`;
  $('optArtLevel').value = Math.round(S.artLevel * 100);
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

function save() { try { localStorage.setItem('starweave.fov', String(S.cameraFov)); localStorage.setItem('starweave.art2', String(S.artLevel)); localStorage.setItem('starweave.cam', String(S.camLevel)); } catch {} }
function load() { try { const f = +localStorage.getItem('starweave.fov'); if (f >= 40 && f <= 85) S.cameraFov = f; const c = localStorage.getItem('starweave.cam'); if (c !== null && +c >= 0 && +c <= 1) S.camLevel = +c; const a = localStorage.getItem('starweave.art2'); if (a !== null && +a >= 0 && +a <= 1) S.artLevel = +a; } catch {} }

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

function startStarfield() {
  const c = $('startSky'), g = c.getContext('2d');
  const pts = Array.from({ length: 160 }, () => [Math.random(), Math.random() ** 1.4, Math.random() ** 3, Math.random() * 6.28]);
  const tick = (t) => {
    if ($('start').hidden) return;
    const w = c.clientWidth, h = c.clientHeight, r = Math.min(window.devicePixelRatio || 1, 2);
    if (c.width !== w * r) { c.width = w * r; c.height = h * r; }
    g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h);
    for (const [x, y, m, ph] of pts) {
      const a = 0.25 + 0.6 * m + 0.15 * Math.sin(t / 900 + ph);
      g.beginPath(); g.arc(x * w, y * h * 0.75, 0.5 + m * 1.6, 0, 6.283); g.fillStyle = `rgba(235,235,255,${a})`; g.fill();
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
startStarfield();
load(); resize();
loadCatalog().then(() => { updateModel(true); refreshHud(); requestAnimationFrame(draw); });
window.starweaveDebug = { S, O, rotation: currentRotation, manualRotation, onOrientation };
