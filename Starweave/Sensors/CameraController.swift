import AVFoundation
import CoreMedia
import Observation
import SwiftUI
import UIKit

/// Back-camera preview plus the optics needed to line the overlay up with the picture.
@Observable
final class CameraController {
    enum State { case idle, running, unavailable, denied }

    private(set) var state: State = .idle
    /// Field of view (degrees) along the sensor's long edge for the active format.
    private(set) var longEdgeFOV: Double = 65
    /// Active video size in pixels, long edge first.
    private(set) var videoLongEdge: Double = 1920
    private(set) var videoShortEdge: Double = 1080

    @ObservationIgnored let session = AVCaptureSession()
    @ObservationIgnored private let queue = DispatchQueue(label: "camera.session")
    @ObservationIgnored private var configured = false

    func start() {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            configureAndRun()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { granted in
                DispatchQueue.main.async {
                    if granted { self.configureAndRun() } else { self.state = .denied }
                }
            }
        default:
            state = .denied
        }
    }

    func stop() {
        queue.async { [session] in
            if session.isRunning { session.stopRunning() }
        }
        if state == .running { state = .idle }
    }

    private func configureAndRun() {
        queue.async { [weak self] in
            guard let self else { return }
            if !self.configured {
                guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
                      let input = try? AVCaptureDeviceInput(device: device) else {
                    DispatchQueue.main.async { self.state = .unavailable }
                    return
                }
                self.session.beginConfiguration()
                self.session.sessionPreset = .high
                if self.session.canAddInput(input) { self.session.addInput(input) }
                self.session.commitConfiguration()
                if (try? device.lockForConfiguration()) != nil {
                    device.videoZoomFactor = 1
                    device.unlockForConfiguration()
                }
                let dims = CMVideoFormatDescriptionGetDimensions(device.activeFormat.formatDescription)
                let fov = Double(device.activeFormat.videoFieldOfView)
                let long = Double(max(dims.width, dims.height)), short = Double(min(dims.width, dims.height))
                self.configured = true
                DispatchQueue.main.async {
                    if fov > 1 { self.longEdgeFOV = fov }
                    if long > 0, short > 0 {
                        self.videoLongEdge = long
                        self.videoShortEdge = short
                    }
                }
            }
            self.session.startRunning()
            DispatchQueue.main.async { self.state = .running }
        }
    }

    /// Focal length in points for a portrait view showing the preview with aspect-fill.
    func focalLength(for size: CGSize) -> Double {
        // In portrait the long edge of the sensor is vertical.
        let scale = max(Double(size.width) / videoShortEdge, Double(size.height) / videoLongEdge)
        let shownLongEdge = videoLongEdge * scale
        return (shownLongEdge / 2) / tan(longEdgeFOV * AstroMath.deg / 2)
    }
}

/// UIKit host for the preview layer.
struct CameraPreview: UIViewRepresentable {
    let session: AVCaptureSession

    final class PreviewView: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    }

    func makeUIView(context: Context) -> PreviewView {
        let view = PreviewView()
        view.previewLayer.session = session
        view.previewLayer.videoGravity = .resizeAspectFill
        view.backgroundColor = .black
        return view
    }

    func updateUIView(_ uiView: PreviewView, context: Context) {
        if let connection = uiView.previewLayer.connection {
            if #available(iOS 17.0, *), connection.isVideoRotationAngleSupported(90) {
                connection.videoRotationAngle = 90 // portrait
            }
            if connection.isVideoStabilizationSupported {
                connection.preferredVideoStabilizationMode = .off // stabilisation crops and shifts the view
            }
        }
    }
}
