import SwiftUI
import simd

/// Gnomonic (pinhole-camera) projection from local sky vectors to screen points.
/// Great circles — constellation lines, the horizon — stay straight lines in this projection.
struct Projector {
    let rotation: simd_double3x3 // local → device
    let focal: Double
    let size: CGSize

    var center: CGPoint { CGPoint(x: size.width / 2, y: size.height / 2) }

    func camera(_ v: SIMD3<Double>) -> SIMD3<Double> { rotation * v }

    /// Screen point for a camera-space vector in front of the lens.
    func screen(camera c: SIMD3<Double>) -> CGPoint? {
        guard c.z < -1e-4 else { return nil }
        return CGPoint(x: Double(center.x) + focal * c.x / -c.z,
                       y: Double(center.y) - focal * c.y / -c.z)
    }

    func project(_ v: SIMD3<Double>) -> CGPoint? { screen(camera: camera(v)) }

    func isVisible(_ p: CGPoint, margin: CGFloat = 40) -> Bool {
        p.x > -margin && p.y > -margin && p.x < size.width + margin && p.y < size.height + margin
    }

    /// Segment clipped against the plane just in front of the camera.
    func segment(_ a: SIMD3<Double>, _ b: SIMD3<Double>) -> (CGPoint, CGPoint)? {
        let near = -0.02
        var ca = camera(a), cb = camera(b)
        if ca.z > near && cb.z > near { return nil }
        if ca.z > near { ca = cb + (ca - cb) * ((near - cb.z) / (ca.z - cb.z)) }
        if cb.z > near { cb = ca + (cb - ca) * ((near - ca.z) / (cb.z - ca.z)) }
        guard let p = screen(camera: ca), let q = screen(camera: cb) else { return nil }
        return (p, q)
    }

    /// Vertical field of view in degrees.
    var verticalFOV: Double { 2 * atan(Double(size.height) / 2 / focal) / AstroMath.deg }
}

/// Things drawn this frame that a tap can pick, nearest first.
final class HitIndex {
    struct Entry { let target: SkyTarget; let point: CGPoint; let priority: Double }
    private(set) var entries: [Entry] = []

    func reset() { entries.removeAll(keepingCapacity: true) }
    func add(_ target: SkyTarget, at point: CGPoint, priority: Double) {
        entries.append(Entry(target: target, point: point, priority: priority))
    }

    func pick(at point: CGPoint, radius: CGFloat = 36) -> SkyTarget? {
        var best: (SkyTarget, Double)?
        for e in entries {
            let d = hypot(e.point.x - point.x, e.point.y - point.y)
            guard d <= radius else { continue }
            // Brighter / more important objects win ties.
            let score = Double(d) + e.priority * 6
            if best == nil || score < best!.1 { best = (e.target, score) }
        }
        return best?.0
    }
}

/// Draws one frame of the sky.
struct SkyRenderer {
    let model: SkyModel
    let state: AppState
    let projector: Projector
    let cameraOn: Bool
    let hits: HitIndex
    let time: Double

    func draw(_ ctx: inout GraphicsContext) {
        hits.reset()
        let size = projector.size
        if cameraOn {
            ctx.fill(Path(CGRect(origin: .zero, size: size)), with: .color(.black.opacity(0.28)))
        } else {
            ctx.fill(Path(CGRect(origin: .zero, size: size)),
                     with: .linearGradient(Gradient(colors: [Theme.nightTop, Theme.night]),
                                           startPoint: .zero, endPoint: CGPoint(x: 0, y: size.height)))
        }
        let zoom = max(1, 60 / projector.verticalFOV)

        if !cameraOn && state.showHorizon { drawGround(&ctx) }
        if state.showConstellationLines { drawConstellationLines(&ctx) }
        drawStars(&ctx, zoom: zoom)
        if state.showConstellationNames { drawConstellationNames(&ctx) }
        if state.showHorizon { drawHorizon(&ctx) }
        drawBodies(&ctx, zoom: zoom)
        if state.showMeteors { drawShowers(&ctx) }
        if let sel = state.selection { drawSelection(&ctx, target: sel) }
        if let guide = state.guideTarget { drawGuide(&ctx, target: guide) }
    }

    // MARK: Layers

    private func drawGround(_ ctx: inout GraphicsContext) {
        // The horizon is a great circle, so on screen it is a straight line. A pixel is below the
        // horizon when its camera ray d = (x, y, -f) satisfies up·d < 0, with `up` in camera space.
        let up = projector.camera(SIMD3(0, 0, 1))
        let c = projector.center, f = projector.focal
        func below(_ p: CGPoint) -> Double {
            -(up.x * Double(p.x - c.x) - up.y * Double(p.y - c.y) - up.z * f)
        }
        let size = projector.size
        let corners = [CGPoint.zero, CGPoint(x: size.width, y: 0),
                       CGPoint(x: size.width, y: size.height), CGPoint(x: 0, y: size.height)]
        var poly: [CGPoint] = []
        for i in 0..<4 {
            let p = corners[i], q = corners[(i + 1) % 4]
            let sp = below(p), sq = below(q)
            if sp >= 0 { poly.append(p) }
            if (sp >= 0) != (sq >= 0) {
                let t = CGFloat(sp / (sp - sq))
                poly.append(CGPoint(x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t))
            }
        }
        guard poly.count >= 3 else { return }
        var path = Path()
        path.addLines(poly)
        path.closeSubpath()
        ctx.fill(path, with: .color(Color(red: 0.02, green: 0.03, blue: 0.05).opacity(0.72)))
    }

    private func drawHorizon(_ ctx: inout GraphicsContext) {
        var path = Path()
        for i in 0..<120 {
            let a = AstroMath.localVector(altDeg: 0, azDeg: Double(i) * 3)
            let b = AstroMath.localVector(altDeg: 0, azDeg: Double(i + 1) * 3)
            if let seg = projector.segment(a, b), projector.isVisible(seg.0, margin: 2000) {
                path.move(to: seg.0)
                path.addLine(to: seg.1)
            }
        }
        ctx.stroke(path, with: .color(Theme.horizon.opacity(0.7)), lineWidth: 1.2)

        let cardinals: [(String, Double)] = [("북", 0), ("북동", 45), ("동", 90), ("남동", 135),
                                              ("남", 180), ("남서", 225), ("서", 270), ("북서", 315)]
        for (name, az) in cardinals {
            guard let p = projector.project(AstroMath.localVector(altDeg: 0, azDeg: az)), projector.isVisible(p) else { continue }
            let major = Int(az) % 90 == 0
            let text = Text(name)
                .font(.system(size: major ? 17 : 12, weight: major ? .bold : .medium, design: .rounded))
                .foregroundColor(Theme.horizon)
            ctx.draw(text, at: CGPoint(x: p.x, y: p.y + 14))
        }
    }

    private func drawConstellationLines(_ ctx: inout GraphicsContext) {
        var path = Path()
        var highlighted = Path()
        let highlightID: String? = {
            switch state.selection {
            case .constellation(let id): return id
            case .star(let i): return model.catalog.stars[i].constellation
            default: return nil
            }
        }()
        for (ci, figure) in model.constellationLines.enumerated() {
            let isHighlighted = model.catalog.constellations[ci].id == highlightID
            for polyline in figure where polyline.count > 1 {
                for k in 0..<(polyline.count - 1) {
                    guard let seg = projector.segment(polyline[k], polyline[k + 1]),
                          projector.isVisible(seg.0, margin: 600) || projector.isVisible(seg.1, margin: 600) else { continue }
                    if isHighlighted {
                        highlighted.move(to: seg.0); highlighted.addLine(to: seg.1)
                    } else {
                        path.move(to: seg.0); path.addLine(to: seg.1)
                    }
                }
            }
        }
        ctx.stroke(path, with: .color(Theme.thread.opacity(0.42)), style: StrokeStyle(lineWidth: 1, lineCap: .round))
        ctx.stroke(highlighted, with: .color(Theme.lantern.opacity(0.9)), style: StrokeStyle(lineWidth: 1.8, lineCap: .round))
    }

    private func drawConstellationNames(_ ctx: inout GraphicsContext) {
        for (i, v) in model.constellationLabels.enumerated() {
            guard let p = projector.project(v), projector.isVisible(p, margin: 0) else { continue }
            let c = model.catalog.constellations[i]
            let below = v.z < 0
            let text = Text(c.nameKo)
                .font(.system(size: 12, weight: .semibold, design: .rounded))
                .tracking(1.2)
                .foregroundColor(Theme.thread.opacity(below ? 0.3 : 0.85))
            ctx.draw(text, at: p)
            hits.add(.constellation(c.id), at: p, priority: 3)
        }
    }

    private func drawStars(_ ctx: inout GraphicsContext, zoom: Double) {
        let stars = model.catalog.stars
        let limit = state.limitingMagnitude + log2(zoom) * 0.8
        let labelLimit = 1.6 + log2(zoom) * 1.2
        for (i, v) in model.starLocal.enumerated() {
            let star = stars[i]
            if star.magnitude > limit { break } // catalog is sorted by magnitude
            guard let p = projector.project(v), projector.isVisible(p, margin: 10) else { continue }
            let below = v.z < 0
            let r = CGFloat(max(0.7, (limit + 1.2 - star.magnitude) * 0.55 * min(zoom, 3).squareRoot()))
            let color = Theme.starColor(bv: star.colorIndex)
            let alpha: Double = below ? 0.3 : min(1, 0.45 + (limit - star.magnitude) * 0.18)
            if star.magnitude < 1.5 && !below {
                let g: CGFloat = r * 3.2
                ctx.fill(Path(ellipseIn: CGRect(x: p.x - g, y: p.y - g, width: g * 2, height: g * 2)),
                         with: .radialGradient(Gradient(colors: [color.opacity(0.35), color.opacity(0)]),
                                               center: p, startRadius: 0, endRadius: g))
            }
            ctx.fill(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2)),
                     with: .color(color.opacity(alpha)))
            if star.magnitude < 4.5 {
                hits.add(.star(i), at: p, priority: star.magnitude)
            }
            if state.showStarNames, star.magnitude < labelLimit, let name = star.nameKo ?? star.nameEn {
                let text = Text(name)
                    .font(.system(size: 11, weight: .medium, design: .rounded))
                    .foregroundColor(Theme.label.opacity(below ? 0.35 : 0.9))
                ctx.draw(text, at: CGPoint(x: p.x + r + 4, y: p.y), anchor: .leading)
            }
        }
    }

    private func drawBodies(_ ctx: inout GraphicsContext, zoom: Double) {
        let pointsPerDegree = projector.focal * AstroMath.deg
        for body in model.bodies {
            guard let v = model.bodyLocal[body.id], let p = projector.project(v), projector.isVisible(p, margin: 60) else { continue }
            let below = v.z < 0
            let color = Theme.planetColor(body.id)
            let r: CGFloat
            switch body.id {
            case "sun", "moon": r = CGFloat(max(9, 0.26 * pointsPerDegree))
            default: r = CGFloat(max(2.6, (state.limitingMagnitude + 1.5 - body.magnitude) * 0.6 * min(zoom, 3).squareRoot()))
            }
            let glow: CGFloat = r * (body.id == "sun" ? 3 : 2.4)
            ctx.fill(Path(ellipseIn: CGRect(x: p.x - glow, y: p.y - glow, width: glow * 2, height: glow * 2)),
                     with: .radialGradient(Gradient(colors: [color.opacity(below ? 0.1 : 0.4), color.opacity(0)]),
                                           center: p, startRadius: r * 0.5, endRadius: glow))
            if body.id == "moon", let k = body.illumination {
                drawMoon(&ctx, at: p, radius: r, illumination: k, sunLocal: model.bodyLocal["sun"], moonLocal: v, dim: below)
            } else {
                ctx.fill(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2)),
                         with: .color(color.opacity(below ? 0.35 : 1)))
            }
            if body.id == "saturn" {
                let ring = Path(ellipseIn: CGRect(x: p.x - r * 2.1, y: p.y - r * 0.7, width: r * 4.2, height: r * 1.4))
                ctx.stroke(ring, with: .color(color.opacity(below ? 0.3 : 0.8)), lineWidth: 1)
            }
            let label = Text(body.nameKo)
                .font(.system(size: 13, weight: .bold, design: .rounded))
                .foregroundColor(Theme.lantern.opacity(below ? 0.4 : 1))
            ctx.draw(label, at: CGPoint(x: p.x + r + 6, y: p.y - 1), anchor: .leading)
            hits.add(.body(body.id), at: p, priority: -2)
        }
    }

    /// Radiant markers for active showers and illustrative meteors streaming out of them.
    private func drawShowers(_ ctx: inout GraphicsContext) {
        for (shower, zhr) in model.activeShowers {
            guard let radiant = model.radiantLocal[shower.id] else { continue }
            let below = radiant.z < 0

            // Meteors appear only while the radiant is up (or just below the horizon).
            if radiant.z > sin(-10 * AstroMath.deg) {
                for m in MeteorField.meteors(showerID: shower.id, radiant: radiant, zhr: zhr,
                                             speedKmS: shower.speed, time: time) {
                    guard m.head.z > 0, let seg = projector.segment(m.tail, m.head),
                          projector.isVisible(seg.1, margin: 200) else { continue }
                    var streak = Path()
                    streak.move(to: seg.0)
                    streak.addLine(to: seg.1)
                    ctx.stroke(streak,
                               with: .linearGradient(Gradient(colors: [Color.white.opacity(0), Color.white.opacity(m.brightness)]),
                                                     startPoint: seg.0, endPoint: seg.1),
                               style: StrokeStyle(lineWidth: 2, lineCap: .round))
                    let h: CGFloat = 2.2
                    ctx.fill(Path(ellipseIn: CGRect(x: seg.1.x - h, y: seg.1.y - h, width: h * 2, height: h * 2)),
                             with: .color(Color(red: 1, green: 0.97, blue: 0.85).opacity(m.brightness)))
                }
            }

            guard let p = projector.project(radiant), projector.isVisible(p) else { continue }
            var burst = Path()
            for k in 0..<8 {
                let a = CGFloat(k) * .pi / 4
                let inner: CGFloat = 5, outer: CGFloat = k % 2 == 0 ? 13 : 9
                burst.move(to: CGPoint(x: p.x + inner * cos(a), y: p.y + inner * sin(a)))
                burst.addLine(to: CGPoint(x: p.x + outer * cos(a), y: p.y + outer * sin(a)))
            }
            ctx.stroke(burst, with: .color(Theme.lantern.opacity(below ? 0.35 : 0.95)),
                       style: StrokeStyle(lineWidth: 1.6, lineCap: .round))
            let label = Text(shower.nameKo)
                .font(.system(size: 12, weight: .bold, design: .rounded))
                .foregroundColor(Theme.lantern.opacity(below ? 0.4 : 0.95))
            ctx.draw(label, at: CGPoint(x: p.x, y: p.y + 24))
            hits.add(.shower(shower.id), at: p, priority: -1)
        }
    }

    /// Moon disc with the lit side facing the Sun.
    private func drawMoon(_ ctx: inout GraphicsContext, at p: CGPoint, radius r: CGFloat, illumination k: Double,
                          sunLocal: SIMD3<Double>?, moonLocal: SIMD3<Double>, dim: Bool) {
        let disc = CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2)
        ctx.fill(Path(ellipseIn: disc), with: .color(Color(white: 0.18).opacity(dim ? 0.4 : 0.85)))
        // Screen direction toward the Sun from the Moon.
        var angle: Double = 0
        if let s = sunLocal {
            let toward = simd_normalize(moonLocal + (s - moonLocal) * 0.02)
            if let q = projector.screen(camera: projector.camera(toward)) {
                angle = Double(atan2(q.y - p.y, q.x - p.x))
            } else {
                let cs = projector.camera(s)
                angle = atan2(-cs.y, cs.x)
            }
        }
        // Lit region = half disc toward the Sun ± an ellipse for the terminator.
        let w: CGFloat = r * CGFloat(abs(2 * k - 1))
        var shape = Path()
        shape.move(to: CGPoint(x: 0, y: -r))
        shape.addArc(center: .zero, radius: r, startAngle: .degrees(-90), endAngle: .degrees(90), clockwise: false)
        // Terminator: half-ellipse back to the top; bulges outward when gibbous, inward when crescent.
        let steps = 24
        for s in 0...steps {
            let t = CGFloat.pi / 2 - CGFloat.pi * CGFloat(s) / CGFloat(steps) // +90° … −90°
            let x: CGFloat = (k >= 0.5 ? -w : w) * cos(t)
            shape.addLine(to: CGPoint(x: x, y: r * sin(t)))
        }
        shape.closeSubpath()
        let transform = CGAffineTransform(translationX: p.x, y: p.y).rotated(by: CGFloat(angle))
        ctx.fill(shape.applying(transform), with: .color(Theme.planetColor("moon").opacity(dim ? 0.4 : 1)))
    }

    private func drawSelection(_ ctx: inout GraphicsContext, target: SkyTarget) {
        guard let v = model.localVector(for: target), let p = projector.project(v), projector.isVisible(p) else { return }
        let r: CGFloat = 16
        ctx.stroke(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2)),
                   with: .color(Theme.lantern), style: StrokeStyle(lineWidth: 1.5, dash: [4, 3]))
    }

    /// Pulsing ring on the target, or an arrow at the screen edge pointing toward it.
    private func drawGuide(_ ctx: inout GraphicsContext, target: SkyTarget) {
        guard let v = model.localVector(for: target) else { return }
        let c = projector.camera(v)
        let size = projector.size
        if let p = projector.screen(camera: c), projector.isVisible(p, margin: -30) {
            let pulse = CGFloat(22 + 6 * sin(time * 4))
            ctx.stroke(Path(ellipseIn: CGRect(x: p.x - pulse, y: p.y - pulse, width: pulse * 2, height: pulse * 2)),
                       with: .color(Theme.lantern), lineWidth: 2.5)
            return
        }
        var dir = CGVector(dx: CGFloat(c.x), dy: CGFloat(-c.y))
        let len = hypot(dir.dx, dir.dy)
        if len < 1e-6 { dir = CGVector(dx: 0, dy: -1) } else { dir = CGVector(dx: dir.dx / len, dy: dir.dy / len) }
        let center = projector.center
        let inset: CGFloat = 70
        let tx = dir.dx != 0 ? (size.width / 2 - inset) / abs(dir.dx) : .infinity
        let ty = dir.dy != 0 ? (size.height / 2 - inset) / abs(dir.dy) : .infinity
        let t = min(tx, ty)
        let tip = CGPoint(x: center.x + dir.dx * t, y: center.y + dir.dy * t)
        let angle = atan2(dir.dy, dir.dx)
        var arrow = Path()
        arrow.move(to: CGPoint(x: 18, y: 0))
        arrow.addLine(to: CGPoint(x: -10, y: -12))
        arrow.addLine(to: CGPoint(x: -4, y: 0))
        arrow.addLine(to: CGPoint(x: -10, y: 12))
        arrow.closeSubpath()
        ctx.fill(arrow.applying(CGAffineTransform(translationX: tip.x, y: tip.y).rotated(by: angle)),
                 with: .color(Theme.lantern))
        let label = Text(model.title(for: target))
            .font(.system(size: 13, weight: .semibold, design: .rounded))
            .foregroundColor(Theme.lantern)
        ctx.draw(label, at: CGPoint(x: tip.x - dir.dx * 34, y: tip.y - dir.dy * 34))
    }
}
