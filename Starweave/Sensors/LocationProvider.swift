import CoreLocation
import Foundation
import Observation

/// Observer position and compass health. Falls back to Seoul until a fix arrives.
@Observable
final class LocationProvider: NSObject, CLLocationManagerDelegate {
    static let fallback = CLLocationCoordinate2D(latitude: 37.5665, longitude: 126.9780)

    private(set) var coordinate: CLLocationCoordinate2D = LocationProvider.fallback
    private(set) var hasFix = false
    private(set) var denied = false
    /// Compass accuracy in degrees (negative = invalid). Large values mean the user should calibrate.
    private(set) var headingAccuracy: Double = -1

    @ObservationIgnored private let manager = CLLocationManager()

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyKilometer
        manager.headingFilter = 1
    }

    func start() {
        switch manager.authorizationStatus {
        case .notDetermined:
            manager.requestWhenInUseAuthorization()
        case .authorizedAlways, .authorizedWhenInUse:
            begin()
        default:
            denied = true
        }
    }

    private func begin() {
        manager.startUpdatingLocation()
        if CLLocationManager.headingAvailable() {
            manager.startUpdatingHeading()
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        switch manager.authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse:
            denied = false
            begin()
        case .denied, .restricted:
            denied = true
        default:
            break
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let loc = locations.last else { return }
        coordinate = loc.coordinate
        hasFix = true
    }

    func locationManager(_ manager: CLLocationManager, didUpdateHeading newHeading: CLHeading) {
        headingAccuracy = newHeading.headingAccuracy
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}
}
