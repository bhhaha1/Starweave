import SwiftUI

/// Starweave's visual language: deep indigo night, warm lantern-amber accents,
/// soft teal "threads" for constellation figures.
enum Theme {
    static let night = Color(red: 0.035, green: 0.043, blue: 0.11)
    static let nightTop = Color(red: 0.07, green: 0.08, blue: 0.20)
    static let lantern = Color(red: 1.00, green: 0.74, blue: 0.38)
    static let thread = Color(red: 0.45, green: 0.85, blue: 0.82)
    static let horizon = Color(red: 0.98, green: 0.55, blue: 0.40)
    static let label = Color.white.opacity(0.88)
    static let panel = Color(red: 0.08, green: 0.09, blue: 0.18).opacity(0.82)

    static func planetColor(_ id: String) -> Color {
        switch id {
        case "sun": return Color(red: 1.0, green: 0.85, blue: 0.4)
        case "moon": return Color(red: 0.92, green: 0.92, blue: 0.86)
        case "mercury": return Color(red: 0.75, green: 0.72, blue: 0.68)
        case "venus": return Color(red: 1.0, green: 0.95, blue: 0.78)
        case "mars": return Color(red: 1.0, green: 0.50, blue: 0.35)
        case "jupiter": return Color(red: 0.95, green: 0.82, blue: 0.65)
        case "saturn": return Color(red: 0.93, green: 0.85, blue: 0.58)
        case "uranus": return Color(red: 0.62, green: 0.90, blue: 0.92)
        default: return Color(red: 0.45, green: 0.60, blue: 1.0)
        }
    }

    /// Approximate star colour from the B−V index.
    static func starColor(bv: Double) -> Color {
        let t = max(-0.4, min(2.0, bv))
        if t < 0 {
            let u = t + 0.4
            return Color(red: min(1, 0.66 + 0.85 * u), green: min(1, 0.76 + 0.6 * u), blue: 1)
        } else if t < 0.4 {
            let u = t / 0.4
            return Color(red: 1, green: 1 - 0.1 * u, blue: 1 - 0.25 * u)
        } else if t < 1.0 {
            let u = (t - 0.4) / 0.6
            return Color(red: 1, green: 0.9 - 0.18 * u, blue: 0.75 - 0.3 * u)
        } else {
            let u = t - 1.0
            return Color(red: 1, green: 0.72 - 0.17 * u, blue: 0.45 - 0.2 * u)
        }
    }
}
