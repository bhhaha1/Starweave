import Foundation
import simd

/// Coordinate conventions used throughout the app
/// - Equatorial vectors: x → RA 0h, y → RA 6h, z → north celestial pole.
/// - Local (horizon) vectors: x → true north, y → west, z → zenith.
///   This is exactly CoreMotion's `.xTrueNorthZVertical` reference frame, so a local
///   vector can be multiplied straight into the device frame with the attitude matrix.
enum AstroMath {
    static let deg = Double.pi / 180

    /// Julian Day (UT) for a Date.
    static func julianDay(_ date: Date) -> Double {
        date.timeIntervalSince1970 / 86400.0 + 2440587.5
    }

    /// Julian centuries since J2000.0.
    static func centuries(_ jd: Double) -> Double {
        (jd - 2451545.0) / 36525.0
    }

    /// Greenwich mean sidereal time in degrees (IAU 1982 expression).
    static func gmst(_ jd: Double) -> Double {
        let t = centuries(jd)
        let g = 280.46061837 + 360.98564736629 * (jd - 2451545.0) + 0.000387933 * t * t - t * t * t / 38710000.0
        return normalizeDegrees(g)
    }

    static func normalizeDegrees(_ x: Double) -> Double {
        let r = x.truncatingRemainder(dividingBy: 360)
        return r < 0 ? r + 360 : r
    }

    /// Unit vector from RA/Dec in degrees.
    static func unitVector(raDeg: Double, decDeg: Double) -> SIMD3<Double> {
        let ra = raDeg * deg, dec = decDeg * deg
        return SIMD3(cos(dec) * cos(ra), cos(dec) * sin(ra), sin(dec))
    }

    /// Precession matrix J2000 → mean equator of date (IAU 1976, Meeus ch. 21).
    static func precessionMatrix(jd: Double) -> simd_double3x3 {
        let t = centuries(jd)
        let zeta = (2306.2181 * t + 0.30188 * t * t + 0.017998 * t * t * t) / 3600 * deg
        let z = (2306.2181 * t + 1.09468 * t * t + 0.018203 * t * t * t) / 3600 * deg
        let th = (2004.3109 * t - 0.42665 * t * t - 0.041833 * t * t * t) / 3600 * deg
        let cz = cos(zeta), sz = sin(zeta), cZ = cos(z), sZ = sin(z), ct = cos(th), st = sin(th)
        return simd_double3x3(rows: [
            SIMD3(cz * cZ * ct - sz * sZ, -sz * cZ * ct - cz * sZ, -cZ * st),
            SIMD3(cz * sZ * ct + sz * cZ, -sz * sZ * ct + cz * cZ, -sZ * st),
            SIMD3(cz * st, -sz * st, ct),
        ])
    }

    /// Equatorial (of date) → local frame (north, west, up) for latitude and local sidereal time.
    static func horizonMatrix(latitudeDeg: Double, lstDeg: Double) -> simd_double3x3 {
        let p = latitudeDeg * deg, l = lstDeg * deg
        let rz = simd_double3x3(rows: [
            SIMD3(cos(l), sin(l), 0),
            SIMD3(-sin(l), cos(l), 0),
            SIMD3(0, 0, 1),
        ])
        let lm = simd_double3x3(rows: [
            SIMD3(-sin(p), 0, cos(p)),
            SIMD3(0, -1, 0),
            SIMD3(cos(p), 0, sin(p)),
        ])
        return lm * rz
    }

    /// Altitude and azimuth (degrees, azimuth from north through east) of a local vector.
    static func altAz(_ v: SIMD3<Double>) -> (alt: Double, az: Double) {
        let n = simd_normalize(v)
        let alt = asin(max(-1, min(1, n.z))) / deg
        let az = normalizeDegrees(atan2(-n.y, n.x) / deg)
        return (alt, az)
    }

    /// Local vector from altitude/azimuth in degrees.
    static func localVector(altDeg: Double, azDeg: Double) -> SIMD3<Double> {
        let a = altDeg * deg, z = azDeg * deg
        return SIMD3(cos(a) * cos(z), -cos(a) * sin(z), sin(a))
    }

    /// Lifts a local vector by atmospheric refraction (Bennett 1982, standard conditions).
    static func refracted(_ v: SIMD3<Double>) -> SIMD3<Double> {
        let (alt, az) = altAz(v)
        guard alt > -1.5 else { return v }
        let r = 1.02 / tan((alt + 10.3 / (alt + 5.11)) * deg) / 60.0
        return localVector(altDeg: alt + r, azDeg: az)
    }

    /// Angular separation in degrees between two vectors.
    static func separation(_ a: SIMD3<Double>, _ b: SIMD3<Double>) -> Double {
        acos(max(-1, min(1, simd_dot(simd_normalize(a), simd_normalize(b))))) / deg
    }

    /// Compass direction in Korean for an azimuth.
    static func compassName(_ az: Double) -> String {
        let names = ["북", "북북동", "북동", "동북동", "동", "동남동", "남동", "남남동",
                     "남", "남남서", "남서", "서남서", "서", "서북서", "북서", "북북서"]
        return names[Int((normalizeDegrees(az) + 11.25) / 22.5) % 16]
    }
}
