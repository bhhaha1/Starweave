import Foundation
import Observation

/// UI state shared by the views. Heavy per-frame data lives in SkyModel / OrientationController.
@Observable
final class AppState {
    var showConstellationLines = true
    var showConstellationNames = true
    var showStarNames = true
    var showHorizon = true
    var showMeteors = true
    var redNightMode = false
    var useCamera = true
    /// Faintest magnitude drawn.
    var limitingMagnitude = 5.0
    /// Time travel, in hours from now.
    var timeOffsetHours = 0.0
    /// Field of view (vertical, degrees) when the camera is off.
    var manualFieldOfView = 70.0

    var selection: SkyTarget?
    var guideTarget: SkyTarget?
    var showSearch = false
    var showSettings = false
    var showShowers = false

    var now: Date { Date().addingTimeInterval(timeOffsetHours * 3600) }
}
