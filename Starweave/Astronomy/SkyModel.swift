import Foundation
import simd

/// Anything the user can select or search for.
enum SkyTarget: Hashable {
    case star(Int)          // index into catalog.stars
    case body(String)       // "sun", "moon", "mars", …
    case constellation(String)
    case shower(String)     // meteor-shower radiant, IMO code
}

/// Turns the catalog into local (north, west, up) vectors for a time and place.
/// Recomputed at most once a second; the renderer reads the cached arrays every frame.
final class SkyModel {
    let catalog: SkyCatalog

    private(set) var starLocal: [SIMD3<Double>] = []
    private(set) var constellationLines: [[[SIMD3<Double>]]] = []
    private(set) var constellationLabels: [SIMD3<Double>] = []
    private(set) var bodies: [SolarSystem.Body] = []
    private(set) var bodyLocal: [String: SIMD3<Double>] = [:]
    /// Radiant of every shower in local coordinates, keyed by IMO code.
    private(set) var radiantLocal: [String: SIMD3<Double>] = [:]
    /// Showers inside their activity window right now, with estimated ZHR.
    private(set) var activeShowers: [(shower: MeteorShower, zhr: Double)] = []
    private(set) var solarLongitude = 0.0
    private(set) var date = Date.distantPast
    private(set) var latitude = 0.0
    private(set) var longitude = 0.0

    init(catalog: SkyCatalog) {
        self.catalog = catalog
    }

    /// Recomputes positions if time or place moved enough to matter.
    func update(date newDate: Date, latitude lat: Double, longitude lon: Double) {
        if abs(newDate.timeIntervalSince(date)) < 1, abs(lat - latitude) < 0.01, abs(lon - longitude) < 0.01 {
            return
        }
        date = newDate
        latitude = lat
        longitude = lon

        let jd = AstroMath.julianDay(newDate)
        let lst = AstroMath.normalizeDegrees(AstroMath.gmst(jd) + lon)
        let horizon = AstroMath.horizonMatrix(latitudeDeg: lat, lstDeg: lst)
        let full = horizon * AstroMath.precessionMatrix(jd: jd)

        starLocal = catalog.stars.map { AstroMath.refracted(full * $0.j2000) }
        constellationLines = catalog.constellations.map { c in c.lines.map { seg in seg.map { full * $0 } } }
        constellationLabels = catalog.constellations.map { full * $0.labelJ2000 }

        bodies = SolarSystem.bodies(jd: jd, latitudeDeg: lat, lstDeg: lst)
        var local: [String: SIMD3<Double>] = [:]
        for b in bodies {
            local[b.id] = AstroMath.refracted(horizon * b.equatorialOfDate)
        }
        bodyLocal = local

        solarLongitude = SolarSystem.solarLongitude(jd: jd)
        var radiants: [String: SIMD3<Double>] = [:]
        for sh in MeteorShower.all {
            radiants[sh.id] = full * sh.radiantJ2000
        }
        radiantLocal = radiants
        let l = solarLongitude
        activeShowers = MeteorShower.all
            .filter { $0.isActive(solarLongitude: l) }
            .map { (shower: $0, zhr: $0.estimatedZHR(solarLongitude: l)) }
            .sorted { $0.zhr > $1.zhr }
    }

    func body(_ id: String) -> SolarSystem.Body? {
        bodies.first { $0.id == id }
    }

    func localVector(for target: SkyTarget) -> SIMD3<Double>? {
        switch target {
        case .star(let i): return i < starLocal.count ? starLocal[i] : nil
        case .body(let id): return bodyLocal[id]
        case .constellation(let id):
            guard let i = catalog.constellations.firstIndex(where: { $0.id == id }), i < constellationLabels.count else { return nil }
            return constellationLabels[i]
        case .shower(let id): return radiantLocal[id]
        }
    }

    func title(for target: SkyTarget) -> String {
        switch target {
        case .star(let i): return catalog.stars[i].displayName
        case .body(let id): return body(id)?.nameKo ?? id
        case .constellation(let id): return catalog.constellation(abbreviation: id)?.nameKo ?? id
        case .shower(let id): return MeteorShower.shower(id: id)?.nameKo ?? id
        }
    }
}
