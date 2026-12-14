// Starweave web — astronomy. JavaScript port of Starweave/Astronomy/*.swift
// (checked against astropy by tools/verify_astronomy.py).
// Local frame: x = true north, y = west, z = zenith.

export const DEG = Math.PI / 180;

// ---- small vector / matrix helpers (3-vectors as arrays, 3x3 as row arrays) ----
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const mulMV = (m, v) => [dot(m[0], v), dot(m[1], v), dot(m[2], v)];
export const mulMM = (a, b) => a.map((row) => [0, 1, 2].map((j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]));
export const transpose = (m) => [0, 1, 2].map((i) => [m[0][i], m[1][i], m[2][i]]);

export const normDeg = (x) => ((x % 360) + 360) % 360;

export function julianDay(date) { return date.getTime() / 86400000 + 2440587.5; }
const centuries = (jd) => (jd - 2451545.0) / 36525.0;

export function gmst(jd) {
  const t = centuries(jd);
  return normDeg(280.46061837 + 360.98564736629 * (jd - 2451545.0) + 0.000387933 * t * t - t * t * t / 38710000.0);
}

export function unitVector(raDeg, decDeg) {
  const ra = raDeg * DEG, dec = decDeg * DEG;
  return [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
}

export function precessionMatrix(jd) {
  const t = centuries(jd);
  const zeta = (2306.2181 * t + 0.30188 * t * t + 0.017998 * t ** 3) / 3600 * DEG;
  const z = (2306.2181 * t + 1.09468 * t * t + 0.018203 * t ** 3) / 3600 * DEG;
  const th = (2004.3109 * t - 0.42665 * t * t - 0.041833 * t ** 3) / 3600 * DEG;
  const cz = Math.cos(zeta), sz = Math.sin(zeta), cZ = Math.cos(z), sZ = Math.sin(z), ct = Math.cos(th), st = Math.sin(th);
  return [
    [cz * cZ * ct - sz * sZ, -sz * cZ * ct - cz * sZ, -cZ * st],
    [cz * sZ * ct + sz * cZ, -sz * sZ * ct + cz * cZ, -sZ * st],
    [cz * st, -sz * st, ct],
  ];
}

export function horizonMatrix(latDeg, lstDeg) {
  const p = latDeg * DEG, l = lstDeg * DEG;
  const rz = [[Math.cos(l), Math.sin(l), 0], [-Math.sin(l), Math.cos(l), 0], [0, 0, 1]];
  const lm = [[-Math.sin(p), 0, Math.cos(p)], [0, -1, 0], [Math.cos(p), 0, Math.sin(p)]];
  return mulMM(lm, rz);
}

export function altAz(v) {
  const n = norm(v);
  return { alt: Math.asin(Math.max(-1, Math.min(1, n[2]))) / DEG, az: normDeg(Math.atan2(-n[1], n[0]) / DEG) };
}

export function localVector(altDeg, azDeg) {
  const a = altDeg * DEG, z = azDeg * DEG;
  return [Math.cos(a) * Math.cos(z), -Math.cos(a) * Math.sin(z), Math.sin(a)];
}

export function refracted(v) {
  const { alt, az } = altAz(v);
  if (alt <= -1.5) return v;
  const r = 1.02 / Math.tan((alt + 10.3 / (alt + 5.11)) * DEG) / 60;
  return localVector(alt + r, az);
}

export function compassName(az) {
  const names = ['북', '북북동', '북동', '동북동', '동', '동남동', '남동', '남남동', '남', '남남서', '남서', '서남서', '서', '서북서', '북서', '북북서'];
  return names[Math.floor((normDeg(az) + 11.25) / 22.5) % 16];
}

// ---- Solar system (JPL Standish elements 1800–2050; Astronomical Almanac low-precision Moon) ----
const EL = {
  mercury: [0.38709927, 0.00000037, 0.20563593, 0.00001906, 7.00497902, -0.00594749, 252.25032350, 149472.67411175, 77.45779628, 0.16047689, 48.33076593, -0.12534081],
  venus: [0.72333566, 0.00000390, 0.00677672, -0.00004107, 3.39467605, -0.00078890, 181.97909950, 58517.81538729, 131.60246718, 0.00268329, 76.67984255, -0.27769418],
  earth: [1.00000261, 0.00000562, 0.01671123, -0.00004392, -0.00001531, -0.01294668, 100.46457166, 35999.37244981, 102.93768193, 0.32327364, 0.0, 0.0],
  mars: [1.52371034, 0.00001847, 0.09339410, 0.00007882, 1.84969142, -0.00813131, -4.55343205, 19140.30268499, -23.94362959, 0.44441088, 49.55953891, -0.29257343],
  jupiter: [5.20288700, -0.00011607, 0.04838624, -0.00013253, 1.30439695, -0.00183714, 34.39644051, 3034.74612775, 14.72847983, 0.21252668, 100.47390909, 0.20469106],
  saturn: [9.53667594, -0.00125060, 0.05386179, -0.00050991, 2.48599187, 0.00193609, 49.95424423, 1222.49362201, 92.59887831, -0.41897216, 113.66242448, -0.28867794],
  uranus: [19.18916464, -0.00196176, 0.04725744, -0.00004397, 0.77263783, -0.00242939, 313.23810451, 428.48202785, 170.95427630, 0.40805281, 74.01692503, 0.04240589],
  neptune: [30.06992276, 0.00026291, 0.00859048, 0.00005105, 1.77004347, 0.00035372, -55.12002969, 218.45945325, 44.96476227, -0.32241464, 131.78422574, -0.00508664],
};
export const PLANETS = [
  ['mercury', '수성', 'Mercury'], ['venus', '금성', 'Venus'], ['mars', '화성', 'Mars'], ['jupiter', '목성', 'Jupiter'],
  ['saturn', '토성', 'Saturn'], ['uranus', '천왕성', 'Uranus'], ['neptune', '해왕성', 'Neptune'],
];
const OBL = 23.43928 * DEG;

function helio(id, t) {
  const e0 = EL[id];
  const a = e0[0] + e0[1] * t, e = e0[2] + e0[3] * t, i = (e0[4] + e0[5] * t) * DEG;
  const L = e0[6] + e0[7] * t, wbar = e0[8] + e0[9] * t, node = e0[10] + e0[11] * t;
  const w = (wbar - node) * DEG;
  const M = (normDeg(L - wbar + 180) - 180) * DEG;
  let E = M + e * Math.sin(M);
  for (let k = 0; k < 8; k++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  const xp = a * (Math.cos(E) - e), yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const O = node * DEG;
  const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(O), sO = Math.sin(O), ci = Math.cos(i), si = Math.sin(i);
  return [
    (cw * cO - sw * sO * ci) * xp + (-sw * cO - cw * sO * ci) * yp,
    (cw * sO + sw * cO * ci) * xp + (-sw * sO + cw * cO * ci) * yp,
    (sw * si) * xp + (cw * si) * yp,
  ];
}

const eclToEq = (v, eps) => [v[0], Math.cos(eps) * v[1] - Math.sin(eps) * v[2], Math.sin(eps) * v[1] + Math.cos(eps) * v[2]];

function planetMag(id, r, d, i) {
  const b = 5 * Math.log10(r * d);
  switch (id) {
    case 'mercury': return -0.42 + b + 0.0380 * i - 0.000273 * i * i + 0.000002 * i ** 3;
    case 'venus': return -4.40 + b + 0.0009 * i + 0.000239 * i * i - 0.00000065 * i ** 3;
    case 'mars': return -1.52 + b + 0.016 * i;
    case 'jupiter': return -9.40 + b + 0.005 * i;
    case 'saturn': return -8.88 + b;
    case 'uranus': return -7.19 + b;
    default: return -6.87 + b;
  }
}

export function solarLongitude(jd) {
  const e = helio('earth', centuries(jd));
  return normDeg(Math.atan2(-e[1], -e[0]) / DEG);
}

function wrap180(d) { d %= 360; if (d > 180) d -= 360; if (d <= -180) d += 360; return d; }

export function dateForSolarLongitude(lambda, guess) {
  let jd = julianDay(guess);
  for (let k = 0; k < 6; k++) {
    const d = wrap180(lambda - solarLongitude(jd));
    jd += d / 0.98565;
    if (Math.abs(d) < 1e-5) break;
  }
  return new Date((jd - 2440587.5) * 86400000);
}

export function bodies(jd, latDeg, lstDeg) {
  const t = centuries(jd);
  const P = precessionMatrix(jd);
  const earth = helio('earth', t);
  const out = [];
  const sunGeo = scale(earth, -1);
  const sunEq = norm(mulMV(P, eclToEq(sunGeo, OBL)));
  out.push({ id: 'sun', ko: '태양', en: 'Sun', eq: sunEq, dist: len(sunGeo), mag: -26.7, illum: null });
  for (const [id, ko, en] of PLANETS) {
    const h = helio(id, t), g = sub(h, earth);
    const r = len(h), d = len(g), R = len(earth);
    const cosI = Math.max(-1, Math.min(1, (r * r + d * d - R * R) / (2 * r * d)));
    out.push({
      id, ko, en, eq: norm(mulMV(P, eclToEq(g, OBL))), dist: d,
      mag: planetMag(id, r, d, Math.acos(cosI) / DEG),
      illum: id === 'mercury' || id === 'venus' ? (1 + cosI) / 2 : null,
    });
  }
  // Moon
  const s = (x) => Math.sin(x * DEG), c = (x) => Math.cos(x * DEG);
  const lam = 218.32 + 481267.881 * t + 6.29 * s(135.0 + 477198.87 * t) - 1.27 * s(259.3 - 413335.36 * t)
    + 0.66 * s(235.7 + 890534.22 * t) + 0.21 * s(269.9 + 954397.74 * t) - 0.19 * s(357.5 + 35999.05 * t) - 0.11 * s(186.5 + 966404.03 * t);
  const bet = 5.13 * s(93.3 + 483202.02 * t) + 0.28 * s(228.2 + 960400.89 * t) - 0.28 * s(318.3 + 6003.15 * t) - 0.17 * s(217.6 - 407332.21 * t);
  const par = 0.9508 + 0.0518 * c(135.0 + 477198.87 * t) + 0.0095 * c(259.3 - 413335.36 * t)
    + 0.0078 * c(235.7 + 890534.22 * t) + 0.0028 * c(269.9 + 954397.74 * t);
  const rr = 1 / Math.sin(par * DEG);
  const eq = eclToEq([rr * c(bet) * c(lam), rr * c(bet) * s(lam), rr * s(bet)], (23.439291 - 0.0130042 * t) * DEG);
  const topo = sub(eq, [c(latDeg) * c(lstDeg), c(latDeg) * s(lstDeg), s(latDeg)]);
  const moonDir = norm(topo);
  const illum = (1 - dot(moonDir, sunEq)) / 2;
  out.push({ id: 'moon', ko: '달', en: 'Moon', eq: moonDir, dist: len(topo) * 6378.14 / 149597870.7, mag: -12.7 + 4 * (1 - illum), illum });
  return out;
}

// ---- Meteor showers (IMO calendar-style typical values; see README) ----
export const SHOWERS = [
  ['QUA', '사분의자리 유성우', 'Quadrantids', 230, 49, 275.9, 283.15, 291.2, 80, 41, 'Boo'],
  ['LYR', '거문고자리 유성우', 'Lyrids', 271, 34, 23.7, 32.32, 39.3, 18, 49, 'Lyr'],
  ['ETA', '물병자리 에타 유성우', 'Eta Aquariids', 338, -1, 28.6, 45.5, 66.3, 50, 66, 'Aqr'],
  ['CAP', '염소자리 알파 유성우', 'Alpha Capricornids', 307, -10, 100.7, 127, 141.8, 5, 23, 'Cap'],
  ['SDA', '남쪽 물병자리 델타 유성우', 'Southern Delta Aquariids', 340, -16, 109.3, 127, 149.5, 25, 41, 'Aqr'],
  ['PER', '페르세우스자리 유성우', 'Perseids', 48, 58, 114.1, 140.0, 150.5, 100, 59, 'Per'],
  ['DRA', '용자리 유성우', 'Draconids', 262, 54, 192.4, 195.4, 196.3, 10, 20, 'Dra'],
  ['STA', '남쪽 황소자리 유성우', 'Southern Taurids', 32, 9, 166.9, 197, 237.3, 5, 27, 'Cet'],
  ['ORI', '오리온자리 유성우', 'Orionids', 95, 16, 188.4, 208, 224.2, 20, 66, 'Ori'],
  ['NTA', '북쪽 황소자리 유성우', 'Northern Taurids', 58, 22, 206.2, 230, 257.6, 5, 29, 'Tau'],
  ['LEO', '사자자리 유성우', 'Leonids', 152, 22, 223.2, 235.27, 247.4, 15, 71, 'Leo'],
  ['GEM', '쌍둥이자리 유성우', 'Geminids', 112, 33, 251.5, 262.2, 267.7, 150, 35, 'Gem'],
  ['URS', '작은곰자리 유성우', 'Ursids', 217, 76, 264.7, 270.7, 273.8, 10, 33, 'UMi'],
].map(([id, ko, en, ra, dec, l0, lp, l1, zhr, speed, con]) => ({ id, ko, en, ra, dec, l0, lp, l1, zhr, speed, con, j2000: unitVector(ra, dec) }));

export const showerById = (id) => SHOWERS.find((s) => s.id === id);
export const isActive = (sh, l) => normDeg(l - sh.l0) <= normDeg(sh.l1 - sh.l0);
export const estimatedZHR = (sh, l) => (isActive(sh, l) ? Math.max(1, sh.zhr * 10 ** (-0.2 * Math.abs(wrap180(l - sh.lp)))) : 0);
export function daysToPeak(sh, l) {
  let d = wrap180(sh.lp - l);
  if (!isActive(sh, l) && d < 0) d += 360;
  return d / 0.98565;
}
export function peakDate(sh, now) {
  const l = solarLongitude(julianDay(now));
  return dateForSolarLongitude(sh.lp, new Date(now.getTime() + daysToPeak(sh, l) * 86400000));
}
export function windowDates(sh, now) {
  const p = peakDate(sh, now);
  const before = normDeg(sh.lp - sh.l0) / 0.98565, after = normDeg(sh.l1 - sh.lp) / 0.98565;
  return [dateForSolarLongitude(sh.l0, new Date(p.getTime() - before * 86400000)),
    dateForSolarLongitude(sh.l1, new Date(p.getTime() + after * 86400000))];
}

// Stateless illustrative meteors: each time slot hashes to at most one meteor.
function hash32(a, b) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16;
  return h >>> 0;
}
const rnd = (h, k) => hash32(h, k) / 4294967296;
export const displayRate = (zhr) => Math.min(30, Math.max(3, zhr / 5)); // meteors per minute on screen

export function meteors(sh, radiant, zhr, t) {
  const period = 60 / displayRate(zhr);
  const seed = [...sh.id].reduce((a, ch) => hash32(a, ch.charCodeAt(0)), 7);
  const duration = 1.6 - Math.min(1, sh.speed / 75);
  const u = norm(radiant);
  const helper = Math.abs(u[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const e1 = norm(cross(u, helper)), e2 = cross(u, e1);
  const out = [];
  const first = Math.floor((t - duration - period) / period), last = Math.floor(t / period);
  for (let slot = first; slot <= last; slot++) {
    const h = hash32(seed, slot | 0);
    if (rnd(h, 0) > 0.85) continue;
    const age = t - (slot * period + rnd(h, 1) * period);
    if (age < 0 || age > duration) continue;
    const pr = age / duration;
    const th = rnd(h, 2) * 2 * Math.PI;
    const d0 = (8 + rnd(h, 3) * 40) * DEG, L = (6 + rnd(h, 4) * 18) * DEG;
    const dir = add(scale(e1, Math.cos(th)), scale(e2, Math.sin(th)));
    const at = (d) => add(scale(u, Math.cos(d)), scale(dir, Math.sin(d)));
    out.push({ head: at(d0 + L * pr), tail: at(d0 + L * Math.max(0, pr - 0.45)), b: Math.sin(Math.min(1, pr) * Math.PI) * (0.5 + 0.5 * rnd(h, 5)) });
  }
  return out;
}
