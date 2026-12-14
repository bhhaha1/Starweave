import Foundation
import simd

/// Sun, Moon and planets from public-domain low-precision formulas:
/// - Planets/Sun: E. M. Standish, "Keplerian Elements for Approximate Positions of the
///   Major Planets" (JPL), table valid 1800–2050 AD.
/// - Moon: low-precision series from the Astronomical Almanac, with topocentric parallax.
/// Checked against astropy (tools/verify_astronomy.py): errors ≲ 0.1°.
enum SolarSystem {
    struct Body {
        let id: String
        let nameKo: String
        let nameEn: String
        /// Unit vector, equator and equinox of date (topocentric for the Moon).
        let equatorialOfDate: SIMD3<Double>
        let distanceAU: Double
        let magnitude: Double
        /// Illuminated fraction 0...1 (Moon and inner planets), nil otherwise.
        let illumination: Double?
    }

    private struct Elements {
        let a0, aR, e0, eR, i0, iR, l0, lR, w0, wR, n0, nR: Double
    }

    private static let elements: [String: Elements] = [
        "mercury": .init(a0: 0.38709927, aR: 0.00000037, e0: 0.20563593, eR: 0.00001906, i0: 7.00497902, iR: -0.00594749,
                         l0: 252.25032350, lR: 149472.67411175, w0: 77.45779628, wR: 0.16047689, n0: 48.33076593, nR: -0.12534081),
        "venus": .init(a0: 0.72333566, aR: 0.00000390, e0: 0.00677672, eR: -0.00004107, i0: 3.39467605, iR: -0.00078890,
                       l0: 181.97909950, lR: 58517.81538729, w0: 131.60246718, wR: 0.00268329, n0: 76.67984255, nR: -0.27769418),
        "earth": .init(a0: 1.00000261, aR: 0.00000562, e0: 0.01671123, eR: -0.00004392, i0: -0.00001531, iR: -0.01294668,
                       l0: 100.46457166, lR: 35999.37244981, w0: 102.93768193, wR: 0.32327364, n0: 0, nR: 0),
        "mars": .init(a0: 1.52371034, aR: 0.00001847, e0: 0.09339410, eR: 0.00007882, i0: 1.84969142, iR: -0.00813131,
                      l0: -4.55343205, lR: 19140.30268499, w0: -23.94362959, wR: 0.44441088, n0: 49.55953891, nR: -0.29257343),
        "jupiter": .init(a0: 5.20288700, aR: -0.00011607, e0: 0.04838624, eR: -0.00013253, i0: 1.30439695, iR: -0.00183714,
                         l0: 34.39644051, lR: 3034.74612775, w0: 14.72847983, wR: 0.21252668, n0: 100.47390909, nR: 0.20469106),
        "saturn": .init(a0: 9.53667594, aR: -0.00125060, e0: 0.05386179, eR: -0.00050991, i0: 2.48599187, iR: 0.00193609,
                        l0: 49.95424423, lR: 1222.49362201, w0: 92.59887831, wR: -0.41897216, n0: 113.66242448, nR: -0.28867794),
        "uranus": .init(a0: 19.18916464, aR: -0.00196176, e0: 0.04725744, eR: -0.00004397, i0: 0.77263783, iR: -0.00242939,
                        l0: 313.23810451, lR: 428.48202785, w0: 170.95427630, wR: 0.40805281, n0: 74.01692503, nR: 0.04240589),
        "neptune": .init(a0: 30.06992276, aR: 0.00026291, e0: 0.00859048, eR: 0.00005105, i0: 1.77004347, iR: 0.00035372,
                         l0: -55.12002969, lR: 218.45945325, w0: 44.96476227, wR: -0.32241464, n0: 131.78422574, nR: -0.00508664),
    ]

    static let planetNames: [(id: String, ko: String, en: String)] = [
        ("mercury", "수성", "Mercury"), ("venus", "금성", "Venus"), ("mars", "화성", "Mars"),
        ("jupiter", "목성", "Jupiter"), ("saturn", "토성", "Saturn"),
        ("uranus", "천왕성", "Uranus"), ("neptune", "해왕성", "Neptune"),
    ]

    private static let j2000Obliquity = 23.43928 * AstroMath.deg

    /// Heliocentric ecliptic J2000 position (AU).
    private static func heliocentric(_ id: String, t: Double) -> SIMD3<Double> {
        let el = elements[id]!
        let d = AstroMath.deg
        let a = el.a0 + el.aR * t
        let e = el.e0 + el.eR * t
        let i = (el.i0 + el.iR * t) * d
        let l = el.l0 + el.lR * t
        let wbar = el.w0 + el.wR * t
        let node = el.n0 + el.nR * t
        let w = (wbar - node) * d
        var mDeg = (l - wbar + 180).truncatingRemainder(dividingBy: 360)
        if mDeg < 0 { mDeg += 360 }
        let m = (mDeg - 180) * d
        var ecc = m + e * sin(m)
        for _ in 0..<8 {
            ecc -= (ecc - e * sin(ecc) - m) / (1 - e * cos(ecc))
        }
        let xp = a * (cos(ecc) - e)
        let yp = a * sqrt(1 - e * e) * sin(ecc)
        let o = node * d
        let cw = cos(w), sw = sin(w), cO = cos(o), sO = sin(o), ci = cos(i), si = sin(i)
        return SIMD3(
            (cw * cO - sw * sO * ci) * xp + (-sw * cO - cw * sO * ci) * yp,
            (cw * sO + sw * cO * ci) * xp + (-sw * sO + cw * cO * ci) * yp,
            (sw * si) * xp + (cw * si) * yp
        )
    }

    private static func eclipticToEquatorial(_ v: SIMD3<Double>, obliquity eps: Double) -> SIMD3<Double> {
        SIMD3(v.x, cos(eps) * v.y - sin(eps) * v.z, sin(eps) * v.y + cos(eps) * v.z)
    }

    private static func planetMagnitude(_ id: String, r: Double, delta: Double, phaseDeg i: Double) -> Double {
        let base = 5 * log10(r * delta)
        switch id {
        case "mercury": return -0.42 + base + 0.0380 * i - 0.000273 * i * i + 0.000002 * i * i * i
        case "venus": return -4.40 + base + 0.0009 * i + 0.000239 * i * i - 0.00000065 * i * i * i
        case "mars": return -1.52 + base + 0.016 * i
        case "jupiter": return -9.40 + base + 0.005 * i
        case "saturn": return -8.88 + base
        case "uranus": return -7.19 + base
        default: return -6.87 + base
        }
    }

    /// All bodies for a moment and place. `lstDeg` and `latitudeDeg` are needed for the Moon's parallax.
    static func bodies(jd: Double, latitudeDeg: Double, lstDeg: Double) -> [Body] {
        let t = AstroMath.centuries(jd)
        let precession = AstroMath.precessionMatrix(jd: jd)
        let earth = heliocentric("earth", t: t)
        var result: [Body] = []

        let sunGeo = -earth
        let sunEq = simd_normalize(precession * eclipticToEquatorial(sunGeo, obliquity: j2000Obliquity))
        result.append(Body(id: "sun", nameKo: "태양", nameEn: "Sun", equatorialOfDate: sunEq,
                           distanceAU: simd_length(sunGeo), magnitude: -26.7, illumination: nil))

        for p in planetNames {
            let helio = heliocentric(p.id, t: t)
            let geo = helio - earth
            let r = simd_length(helio), delta = simd_length(geo), sunDist = simd_length(earth)
            let cosI = max(-1, min(1, (r * r + delta * delta - sunDist * sunDist) / (2 * r * delta)))
            let phase = acos(cosI) / AstroMath.deg
            let eq = simd_normalize(precession * eclipticToEquatorial(geo, obliquity: j2000Obliquity))
            let illum: Double? = (p.id == "mercury" || p.id == "venus") ? (1 + cosI) / 2 : nil
            result.append(Body(id: p.id, nameKo: p.ko, nameEn: p.en, equatorialOfDate: eq, distanceAU: delta,
                               magnitude: planetMagnitude(p.id, r: r, delta: delta, phaseDeg: phase), illumination: illum))
        }

        let moon = moonTopocentric(t: t, latitudeDeg: latitudeDeg, lstDeg: lstDeg)
        let elongationCos = simd_dot(moon.direction, sunEq)
        let moonIllum = (1 - elongationCos) / 2
        result.append(Body(id: "moon", nameKo: "달", nameEn: "Moon", equatorialOfDate: moon.direction,
                           distanceAU: moon.distanceKm / 149_597_870.7,
                           magnitude: -12.7 + 4 * (1 - moonIllum), illumination: moonIllum))
        return result
    }

    /// Geocentric ecliptic longitude of the Sun, degrees, J2000 equinox (the "solar longitude"
    /// used by meteor-shower calendars).
    static func solarLongitude(jd: Double) -> Double {
        let earth = heliocentric("earth", t: AstroMath.centuries(jd))
        return AstroMath.normalizeDegrees(atan2(-earth.y, -earth.x) / AstroMath.deg)
    }

    /// The moment the solar longitude equals `lambda`, searched from a guess within a few months.
    static func date(forSolarLongitude lambda: Double, near guess: Date) -> Date {
        var jd = AstroMath.julianDay(guess)
        for _ in 0..<6 {
            var d = (lambda - solarLongitude(jd: jd)).truncatingRemainder(dividingBy: 360)
            if d > 180 { d -= 360 }
            if d <= -180 { d += 360 }
            jd += d / 0.98565
            if abs(d) < 1e-5 { break }
        }
        return Date(timeIntervalSince1970: (jd - 2440587.5) * 86400)
    }

    /// Topocentric Moon direction (equator of date) and distance.
    private static func moonTopocentric(t: Double, latitudeDeg: Double, lstDeg: Double) -> (direction: SIMD3<Double>, distanceKm: Double) {
        let d = AstroMath.deg
        func s(_ x: Double) -> Double { sin(x * d) }
        func c(_ x: Double) -> Double { cos(x * d) }
        let lam = 218.32 + 481267.881 * t + 6.29 * s(135.0 + 477198.87 * t) - 1.27 * s(259.3 - 413335.36 * t)
            + 0.66 * s(235.7 + 890534.22 * t) + 0.21 * s(269.9 + 954397.74 * t)
            - 0.19 * s(357.5 + 35999.05 * t) - 0.11 * s(186.5 + 966404.03 * t)
        let bet = 5.13 * s(93.3 + 483202.02 * t) + 0.28 * s(228.2 + 960400.89 * t)
            - 0.28 * s(318.3 + 6003.15 * t) - 0.17 * s(217.6 - 407332.21 * t)
        let par = 0.9508 + 0.0518 * c(135.0 + 477198.87 * t) + 0.0095 * c(259.3 - 413335.36 * t)
            + 0.0078 * c(235.7 + 890534.22 * t) + 0.0028 * c(269.9 + 954397.74 * t)
        let r = 1.0 / sin(par * d) // Earth radii
        let ecl = SIMD3(r * c(bet) * c(lam), r * c(bet) * s(lam), r * s(bet))
        let eps = (23.439291 - 0.0130042 * t) * d
        let eq = eclipticToEquatorial(ecl, obliquity: eps)
        let observer = SIMD3(c(latitudeDeg) * c(lstDeg), c(latitudeDeg) * s(lstDeg), s(latitudeDeg))
        let topo = eq - observer
        return (simd_normalize(topo), simd_length(topo) * 6378.14)
    }
}
