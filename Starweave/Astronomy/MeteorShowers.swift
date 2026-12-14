import Foundation
import simd

/// Major annual meteor showers.
///
/// Values follow the IMO (International Meteor Organization) Meteor Shower Calendar convention:
/// activity window and peak given as solar longitude λ☉ (J2000), radiant RA/Dec at the peak,
/// ZHR at the peak and atmospheric entry speed. Solar longitudes repeat every year, so dates are
/// computed for any year. The radiant's daily drift is ignored: away from the peak the true radiant
/// can sit a few degrees from the marker. Check the current year's IMO calendar before relying on
/// a peak time; variable showers (Draconids, Ursids…) can differ a lot from these typical numbers.
struct MeteorShower: Identifiable {
    let id: String          // IMO code
    let nameKo: String
    let nameEn: String
    let radiantRA: Double   // degrees
    let radiantDec: Double  // degrees
    let lambdaStart: Double
    let lambdaPeak: Double
    let lambdaEnd: Double
    let zhr: Double
    let speed: Double       // km/s
    let constellation: String

    var radiantJ2000: SIMD3<Double> { AstroMath.unitVector(raDeg: radiantRA, decDeg: radiantDec) }

    static let all: [MeteorShower] = [
        .init(id: "QUA", nameKo: "사분의자리 유성우", nameEn: "Quadrantids", radiantRA: 230, radiantDec: 49,
              lambdaStart: 275.9, lambdaPeak: 283.15, lambdaEnd: 291.2, zhr: 80, speed: 41, constellation: "Boo"),
        .init(id: "LYR", nameKo: "거문고자리 유성우", nameEn: "Lyrids", radiantRA: 271, radiantDec: 34,
              lambdaStart: 23.7, lambdaPeak: 32.32, lambdaEnd: 39.3, zhr: 18, speed: 49, constellation: "Lyr"),
        .init(id: "ETA", nameKo: "물병자리 에타 유성우", nameEn: "Eta Aquariids", radiantRA: 338, radiantDec: -1,
              lambdaStart: 28.6, lambdaPeak: 45.5, lambdaEnd: 66.3, zhr: 50, speed: 66, constellation: "Aqr"),
        .init(id: "CAP", nameKo: "염소자리 알파 유성우", nameEn: "Alpha Capricornids", radiantRA: 307, radiantDec: -10,
              lambdaStart: 100.7, lambdaPeak: 127, lambdaEnd: 141.8, zhr: 5, speed: 23, constellation: "Cap"),
        .init(id: "SDA", nameKo: "남쪽 물병자리 델타 유성우", nameEn: "Southern Delta Aquariids", radiantRA: 340, radiantDec: -16,
              lambdaStart: 109.3, lambdaPeak: 127, lambdaEnd: 149.5, zhr: 25, speed: 41, constellation: "Aqr"),
        .init(id: "PER", nameKo: "페르세우스자리 유성우", nameEn: "Perseids", radiantRA: 48, radiantDec: 58,
              lambdaStart: 114.1, lambdaPeak: 140.0, lambdaEnd: 150.5, zhr: 100, speed: 59, constellation: "Per"),
        .init(id: "DRA", nameKo: "용자리 유성우", nameEn: "Draconids", radiantRA: 262, radiantDec: 54,
              lambdaStart: 192.4, lambdaPeak: 195.4, lambdaEnd: 196.3, zhr: 10, speed: 20, constellation: "Dra"),
        .init(id: "STA", nameKo: "남쪽 황소자리 유성우", nameEn: "Southern Taurids", radiantRA: 32, radiantDec: 9,
              lambdaStart: 166.9, lambdaPeak: 197, lambdaEnd: 237.3, zhr: 5, speed: 27, constellation: "Cet"),
        .init(id: "ORI", nameKo: "오리온자리 유성우", nameEn: "Orionids", radiantRA: 95, radiantDec: 16,
              lambdaStart: 188.4, lambdaPeak: 208, lambdaEnd: 224.2, zhr: 20, speed: 66, constellation: "Ori"),
        .init(id: "NTA", nameKo: "북쪽 황소자리 유성우", nameEn: "Northern Taurids", radiantRA: 58, radiantDec: 22,
              lambdaStart: 206.2, lambdaPeak: 230, lambdaEnd: 257.6, zhr: 5, speed: 29, constellation: "Tau"),
        .init(id: "LEO", nameKo: "사자자리 유성우", nameEn: "Leonids", radiantRA: 152, radiantDec: 22,
              lambdaStart: 223.2, lambdaPeak: 235.27, lambdaEnd: 247.4, zhr: 15, speed: 71, constellation: "Leo"),
        .init(id: "GEM", nameKo: "쌍둥이자리 유성우", nameEn: "Geminids", radiantRA: 112, radiantDec: 33,
              lambdaStart: 251.5, lambdaPeak: 262.2, lambdaEnd: 267.7, zhr: 150, speed: 35, constellation: "Gem"),
        .init(id: "URS", nameKo: "작은곰자리 유성우", nameEn: "Ursids", radiantRA: 217, radiantDec: 76,
              lambdaStart: 264.7, lambdaPeak: 270.7, lambdaEnd: 273.8, zhr: 10, speed: 33, constellation: "UMi"),
    ]

    static func shower(id: String) -> MeteorShower? { all.first { $0.id == id } }

    /// Signed degrees from a to b in (−180, 180].
    private static func delta(_ a: Double, _ b: Double) -> Double {
        var d = (b - a).truncatingRemainder(dividingBy: 360)
        if d > 180 { d -= 360 }
        if d <= -180 { d += 360 }
        return d
    }

    func isActive(solarLongitude l: Double) -> Bool {
        let span = AstroMath.normalizeDegrees(lambdaEnd - lambdaStart)
        return AstroMath.normalizeDegrees(l - lambdaStart) <= span
    }

    /// Estimated ZHR now: peak value falling off by a factor of 10 per 5° of solar longitude (≈5 days).
    /// A deliberately simple profile, not the IMO's per-shower fit.
    func estimatedZHR(solarLongitude l: Double) -> Double {
        guard isActive(solarLongitude: l) else { return 0 }
        let d = abs(Self.delta(lambdaPeak, l))
        return max(1, zhr * pow(10, -0.2 * d))
    }

    /// Days from now to the peak (negative = peak already passed), for the current activity window
    /// or, outside it, the next one.
    func daysToPeak(solarLongitude l: Double) -> Double {
        var d = Self.delta(l, lambdaPeak)
        if !isActive(solarLongitude: l), d < 0 { d += 360 }
        return d / 0.98565
    }

    /// The instant the Sun reaches the peak solar longitude, the nearest such time to `date`
    /// inside or after the current window.
    func peakDate(near date: Date) -> Date {
        let l = SolarSystem.solarLongitude(jd: AstroMath.julianDay(date))
        return SolarSystem.date(forSolarLongitude: lambdaPeak, near: date.addingTimeInterval(daysToPeak(solarLongitude: l) * 86400))
    }

    func windowDates(near date: Date) -> (start: Date, end: Date) {
        let peak = peakDate(near: date)
        let before = AstroMath.normalizeDegrees(lambdaPeak - lambdaStart) / 0.98565
        let after = AstroMath.normalizeDegrees(lambdaEnd - lambdaPeak) / 0.98565
        return (SolarSystem.date(forSolarLongitude: lambdaStart, near: peak.addingTimeInterval(-before * 86400)),
                SolarSystem.date(forSolarLongitude: lambdaEnd, near: peak.addingTimeInterval(after * 86400)))
    }
}

/// Stateless illustrative meteors. Time is cut into slots; each slot may hold one meteor whose
/// start, direction and length come from a hash of (shower, slot), so every frame agrees without
/// storing anything. Rates are boosted well above real ZHR so the effect is visible on screen.
enum MeteorField {
    struct Meteor {
        let head: SIMD3<Double>  // local vectors
        let tail: SIMD3<Double>
        let brightness: Double   // 0...1
    }

    /// Meteors per minute shown on screen for a ZHR (illustration, not a forecast).
    static func displayRate(zhr: Double) -> Double { min(30, max(3, zhr / 5)) }

    private static func hash(_ a: UInt64, _ b: UInt64) -> UInt64 {
        var x = a &* 0x9E3779B97F4A7C15 ^ (b &+ 0xBF58476D1CE4E5B9)
        x ^= x >> 30; x = x &* 0xBF58476D1CE4E5B9
        x ^= x >> 27; x = x &* 0x94D049BB133111EB
        x ^= x >> 31
        return x
    }

    private static func unitRandom(_ h: UInt64, _ k: UInt64) -> Double {
        Double(hash(h, k) >> 11) / Double(1 << 53)
    }

    /// Meteors visible at time `t` (seconds) streaming away from `radiant` (local unit vector).
    static func meteors(showerID: String, radiant: SIMD3<Double>, zhr: Double, speedKmS: Double, time t: Double) -> [Meteor] {
        let period = 60 / displayRate(zhr: zhr)
        let seed = showerID.utf8.reduce(UInt64(1469598103934665603)) { ($0 ^ UInt64($1)) &* 1099511628211 }
        // Faster showers make shorter-lived, longer streaks.
        let duration = 1.6 - min(1.0, speedKmS / 75)
        let u = simd_normalize(radiant)
        let helper = abs(u.z) < 0.9 ? SIMD3<Double>(0, 0, 1) : SIMD3<Double>(1, 0, 0)
        let e1 = simd_normalize(simd_cross(u, helper))
        let e2 = simd_cross(u, e1)

        var out: [Meteor] = []
        let first = Int64(floor((t - duration - period) / period))
        let last = Int64(floor(t / period))
        guard last >= first else { return out }
        for slot in first...last {
            let h = hash(seed, UInt64(bitPattern: slot))
            if unitRandom(h, 0) > 0.85 { continue } // some slots stay empty: irregular rhythm
            let start = Double(slot) * period + unitRandom(h, 1) * period
            let age = t - start
            guard age >= 0, age <= duration else { continue }
            let progress = age / duration
            let theta = unitRandom(h, 2) * 2 * .pi
            let d0 = (8 + unitRandom(h, 3) * 40) * AstroMath.deg
            let length = (6 + unitRandom(h, 4) * 18) * AstroMath.deg
            let dHead = d0 + length * progress
            let dTail = d0 + length * max(0, progress - 0.45)
            let dir = cos(theta) * e1 + sin(theta) * e2
            let head = cos(dHead) * u + sin(dHead) * dir
            let tail = cos(dTail) * u + sin(dTail) * dir
            let fade = sin(min(1, progress) * .pi) // brighten then fade
            out.append(Meteor(head: head, tail: tail, brightness: fade * (0.5 + 0.5 * unitRandom(h, 5))))
        }
        return out
    }
}
