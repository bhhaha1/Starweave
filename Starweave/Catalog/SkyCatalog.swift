import Foundation
import simd

/// Star and constellation data bundled with the app.
/// Source: Hipparcos catalogue (ESA 1997) to V≈6, names and constellation figures
/// via d3-celestial (© Olaf Frohn, BSD-3-Clause). Built by tools/build_catalog.py.
struct Star: Identifiable {
    let id: Int            // Hipparcos number
    let j2000: SIMD3<Double>
    let magnitude: Double
    let colorIndex: Double // B−V
    let nameEn: String?
    let nameKo: String?
    let designation: String?
    let constellation: String?

    var displayName: String {
        nameKo ?? nameEn ?? designation ?? "HIP \(id)"
    }
}

struct Constellation: Identifiable {
    let id: String         // IAU abbreviation, e.g. "Ori"
    let nameEn: String     // Latin name
    let nameKo: String
    let labelJ2000: SIMD3<Double>
    let lines: [[SIMD3<Double>]]
}

final class SkyCatalog {
    let stars: [Star]
    let constellations: [Constellation]
    private let constellationIndex: [String: Int]

    init(bundle: Bundle = .main) {
        stars = Self.loadStars(bundle: bundle)
        constellations = Self.loadConstellations(bundle: bundle)
        constellationIndex = Dictionary(uniqueKeysWithValues: constellations.enumerated().map { ($1.id, $0) })
    }

    func constellation(abbreviation: String?) -> Constellation? {
        guard let abbreviation, let i = constellationIndex[abbreviation] else { return nil }
        return constellations[i]
    }

    private struct RawStar: Decodable {
        let h: Int
        let r: Double
        let d: Double
        let m: Double
        let b: Double?
        let n: String?
        let k: String?
        let g: String?
        let c: String?
    }

    private struct RawConstellation: Decodable {
        let id: String
        let n: String
        let k: String
        let r: Double
        let d: Double
        let l: [[[Double]]]
    }

    private static func loadStars(bundle: Bundle) -> [Star] {
        guard let url = bundle.url(forResource: "stars", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let raw = try? JSONDecoder().decode([RawStar].self, from: data) else {
            assertionFailure("stars.json missing from bundle")
            return []
        }
        return raw.map {
            Star(id: $0.h, j2000: AstroMath.unitVector(raDeg: $0.r, decDeg: $0.d), magnitude: $0.m,
                 colorIndex: $0.b ?? 0.6, nameEn: $0.n, nameKo: $0.k, designation: $0.g, constellation: $0.c)
        }
    }

    private static func loadConstellations(bundle: Bundle) -> [Constellation] {
        guard let url = bundle.url(forResource: "constellations", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let raw = try? JSONDecoder().decode([RawConstellation].self, from: data) else {
            assertionFailure("constellations.json missing from bundle")
            return []
        }
        return raw.map { c in
            Constellation(
                id: c.id, nameEn: c.n, nameKo: c.k,
                labelJ2000: AstroMath.unitVector(raDeg: c.r, decDeg: c.d),
                lines: c.l.map { seg in seg.compactMap { p in p.count >= 2 ? AstroMath.unitVector(raDeg: p[0], decDeg: p[1]) : nil } }
            )
        }
    }
}
