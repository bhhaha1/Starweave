import CoreMotion
import Foundation
import Observation
import simd

/// Supplies the rotation that turns a local sky vector (north, west, up) into device coordinates
/// (x right, y up, z out of the screen; the back camera looks along −z).
///
/// - Sensor mode: CoreMotion attitude in the `.xTrueNorthZVertical` frame, smoothed with slerp,
///   plus a user heading offset to correct compass error.
/// - Manual mode (simulator, no motion hardware, or user choice): drag to look around.
@Observable
final class OrientationController {
    enum Mode { case sensor, manual }

    private(set) var mode: Mode = .manual
    private(set) var usesTrueNorth = false
    /// Extra rotation about the zenith, in degrees, applied in sensor mode (compass correction).
    var headingOffset: Double = 0

    // Manual view direction.
    var manualAzimuth: Double = 180
    var manualAltitude: Double = 35

    @ObservationIgnored private let motion = CMMotionManager()
    @ObservationIgnored private var smoothed: simd_quatd?

    var sensorsAvailable: Bool { motion.isDeviceMotionAvailable }

    func start() {
        guard motion.isDeviceMotionAvailable else {
            mode = .manual
            return
        }
        let frames = CMMotionManager.availableAttitudeReferenceFrames()
        let frame: CMAttitudeReferenceFrame
        if frames.contains(.xTrueNorthZVertical) {
            frame = .xTrueNorthZVertical
            usesTrueNorth = true
        } else {
            frame = .xMagneticNorthZVertical
            usesTrueNorth = false
        }
        motion.deviceMotionUpdateInterval = 1.0 / 60.0
        motion.showsDeviceMovementDisplay = true // lets iOS ask for figure-eight calibration
        motion.startDeviceMotionUpdates(using: frame, to: .main) { [weak self] data, _ in
            guard let self, let m = data?.attitude.rotationMatrix else { return }
            // v_device = M · v_reference, rows of M as CoreMotion reports them.
            let matrix = simd_double3x3(rows: [
                SIMD3(m.m11, m.m12, m.m13),
                SIMD3(m.m21, m.m22, m.m23),
                SIMD3(m.m31, m.m32, m.m33),
            ])
            let q = simd_quatd(matrix)
            if let prev = self.smoothed {
                // Pick the closer hemisphere, then ease toward the new reading.
                let target = simd_dot(prev.vector, q.vector) < 0 ? simd_quatd(vector: -q.vector) : q
                self.smoothed = simd_slerp(prev, target, 0.35)
            } else {
                self.smoothed = q
            }
        }
        mode = .sensor
    }

    func stop() {
        motion.stopDeviceMotionUpdates()
    }

    func setMode(_ newMode: Mode) {
        if newMode == .sensor, !motion.isDeviceMotionAvailable { return }
        if newMode == .manual, mode == .sensor, let dir = currentViewDirection() {
            // Continue looking where the phone was pointing.
            let (alt, az) = AstroMath.altAz(dir)
            manualAltitude = alt
            manualAzimuth = az
        }
        mode = newMode
    }

    /// Rotation local → device for this frame.
    func rotation() -> simd_double3x3 {
        switch mode {
        case .sensor:
            guard let q = smoothed else { return Self.manualRotation(azimuth: manualAzimuth, altitude: manualAltitude) }
            let offset = headingOffset * AstroMath.deg
            // Rotating the sky about the zenith by +offset moves objects toward the west.
            let rz = simd_double3x3(rows: [
                SIMD3(cos(offset), -sin(offset), 0),
                SIMD3(sin(offset), cos(offset), 0),
                SIMD3(0, 0, 1),
            ])
            return simd_double3x3(q) * rz
        case .manual:
            return Self.manualRotation(azimuth: manualAzimuth, altitude: manualAltitude)
        }
    }

    /// Local direction the back camera is looking at.
    func currentViewDirection() -> SIMD3<Double>? {
        let r = rotation()
        // Device −z expressed in local coordinates is −(third row of R).
        let back = -SIMD3(r[0][2], r[1][2], r[2][2])
        return simd_length(back) > 0 ? simd_normalize(back) : nil
    }

    /// Phone held upright (no roll), camera toward the given azimuth/altitude.
    static func manualRotation(azimuth: Double, altitude: Double) -> simd_double3x3 {
        let forward = AstroMath.localVector(altDeg: altitude, azDeg: azimuth)
        let up = AstroMath.localVector(altDeg: altitude + 90, azDeg: azimuth)
        let zAxis = -forward
        let xAxis = simd_cross(up, zAxis)
        // Rows are the device axes written in local coordinates.
        return simd_double3x3(rows: [xAxis, up, zAxis])
    }
}
