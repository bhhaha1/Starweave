import SwiftUI

struct ContentView: View {
    @State private var state = AppState()
    @State private var location = LocationProvider()
    @State private var camera = CameraController()
    @State private var orientation = OrientationController()
    @State private var model = SkyModel(catalog: SkyCatalog())
    @State private var hits = HitIndex()
    @State private var sensorMode = true
    @State private var dragStart: (az: Double, alt: Double, offset: Double)?
    @State private var pinchStartFOV: Double?
    @Environment(\.scenePhase) private var scenePhase

    private var cameraOn: Bool { state.useCamera && camera.state == .running && sensorMode }

    var body: some View {
        GeometryReader { geo in
            ZStack {
                Theme.night.ignoresSafeArea()
                if cameraOn {
                    CameraPreview(session: camera.session).ignoresSafeArea()
                }
                skyLayer(size: geo.size)
                    .ignoresSafeArea()
                    .gesture(dragGesture(size: geo.size))
                    .simultaneousGesture(pinchGesture)
                    .onTapGesture(coordinateSpace: .local) { point in
                        state.selection = hits.pick(at: point)
                    }
                overlayControls
            }
        }
        .colorMultiply(state.redNightMode ? Color(red: 1, green: 0.22, blue: 0.18) : .white)
        .preferredColorScheme(.dark)
        .statusBarHidden()
        .sheet(item: selectionBinding) { item in
            DetailSheet(target: item.target, model: model, state: state)
                .presentationDetents([.fraction(0.38), .medium])
                .presentationBackground(.ultraThinMaterial)
        }
        .sheet(isPresented: $state.showShowers) {
            ShowerSheet(model: model, state: state)
        }
        .sheet(isPresented: $state.showSearch) {
            SearchSheet(model: model, state: state)
        }
        .sheet(isPresented: $state.showSettings) {
            SettingsSheet(state: state, orientation: orientation, sensorMode: $sensorMode,
                          sensorsAvailable: orientation.sensorsAvailable)
                .presentationDetents([.medium, .large])
        }
        .onAppear(perform: start)
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { start() } else { stop() }
        }
        .onChange(of: sensorMode) { _, on in
            orientation.setMode(on ? .sensor : .manual)
        }
        .onChange(of: state.useCamera) { _, on in
            if on { camera.start() } else { camera.stop() }
        }
    }

    // MARK: Sky

    private func focal(for size: CGSize) -> Double {
        if cameraOn { return camera.focalLength(for: size) }
        return (Double(size.height) / 2) / tan(state.manualFieldOfView * AstroMath.deg / 2)
    }

    private func skyLayer(size: CGSize) -> some View {
        TimelineView(.animation) { timeline in
            Canvas { ctx, canvasSize in
                model.update(date: state.now, latitude: location.coordinate.latitude, longitude: location.coordinate.longitude)
                let projector = Projector(rotation: orientation.rotation(), focal: focal(for: canvasSize), size: canvasSize)
                SkyRenderer(model: model, state: state, projector: projector, cameraOn: cameraOn, hits: hits,
                            time: timeline.date.timeIntervalSinceReferenceDate)
                    .draw(&ctx)
            }
        }
    }

    private func dragGesture(size: CGSize) -> some Gesture {
        DragGesture(minimumDistance: 6)
            .onChanged { value in
                if dragStart == nil {
                    dragStart = (orientation.manualAzimuth, orientation.manualAltitude, orientation.headingOffset)
                }
                guard let start = dragStart else { return }
                let degPerPoint = (2 * atan(Double(size.height) / 2 / focal(for: size)) / AstroMath.deg) / Double(size.height)
                if orientation.mode == .manual {
                    orientation.manualAzimuth = AstroMath.normalizeDegrees(start.az - Double(value.translation.width) * degPerPoint)
                    orientation.manualAltitude = max(-89, min(89, start.alt + Double(value.translation.height) * degPerPoint))
                } else {
                    // In AR mode a sideways drag nudges the compass if the sky looks shifted.
                    orientation.headingOffset = start.offset - Double(value.translation.width) * degPerPoint
                }
            }
            .onEnded { _ in dragStart = nil }
    }

    private var pinchGesture: some Gesture {
        MagnifyGesture()
            .onChanged { value in
                guard !cameraOn else { return }
                if pinchStartFOV == nil { pinchStartFOV = state.manualFieldOfView }
                state.manualFieldOfView = max(12, min(110, pinchStartFOV! / Double(value.magnification)))
            }
            .onEnded { _ in pinchStartFOV = nil }
    }

    // MARK: Controls

    private var overlayControls: some View {
        VStack(spacing: 10) {
            HStack(alignment: .top) {
                statusPill
                Spacer()
                VStack(spacing: 10) {
                    roundButton("magnifyingglass") { state.showSearch = true }
                    roundButton("sparkles") { state.showShowers = true }
                    roundButton("slider.horizontal.3") { state.showSettings = true }
                    roundButton(state.redNightMode ? "eye.fill" : "eye") { state.redNightMode.toggle() }
                }
            }
            Spacer()
            if state.showMeteors, let active = activeShowerNames {
                Button {
                    state.showShowers = true
                } label: {
                    Label(active, systemImage: "sparkles")
                        .font(.system(.footnote, design: .rounded).weight(.semibold))
                        .padding(.horizontal, 14).padding(.vertical, 8)
                        .background(Theme.panel, in: Capsule())
                }
                .foregroundStyle(Theme.lantern)
            }
            if let guide = state.guideTarget {
                HStack {
                    Image(systemName: "location.north.line.fill")
                    Text("\(model.title(for: guide)) 찾는 중")
                    Spacer()
                    Button("그만") { state.guideTarget = nil }
                        .fontWeight(.semibold)
                }
                .font(.system(.subheadline, design: .rounded))
                .foregroundStyle(Theme.lantern)
                .padding(.horizontal, 16).padding(.vertical, 10)
                .background(Theme.panel, in: Capsule())
            }
            if state.timeOffsetHours != 0 {
                timeBar
            }
            if orientation.mode == .sensor, orientation.headingOffset != 0 {
                Button {
                    orientation.headingOffset = 0
                } label: {
                    Label(String(format: "나침반 보정 %+.0f° · 초기화", orientation.headingOffset), systemImage: "safari")
                        .font(.system(.footnote, design: .rounded))
                        .padding(.horizontal, 12).padding(.vertical, 7)
                        .background(Theme.panel, in: Capsule())
                }
                .foregroundStyle(Theme.thread)
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 12)
    }

    /// "쌍둥이자리 유성우 활동 중" when any shower is in its activity window.
    private var activeShowerNames: String? {
        let l = SolarSystem.solarLongitude(jd: AstroMath.julianDay(state.now))
        let active = MeteorShower.all
            .filter { $0.isActive(solarLongitude: l) }
            .sorted { $0.estimatedZHR(solarLongitude: l) > $1.estimatedZHR(solarLongitude: l) }
        guard let top = active.first else { return nil }
        let extra = active.count > 1 ? " 외 \(active.count - 1)개" : ""
        return "\(top.nameKo)\(extra) 활동 중"
    }

    private var statusPill: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("별결")
                .font(.system(size: 22, weight: .heavy, design: .rounded))
                .foregroundStyle(Theme.lantern)
            Text(statusText)
                .font(.system(size: 11, weight: .medium, design: .rounded))
                .foregroundStyle(.white.opacity(0.7))
            if location.headingAccuracy > 20 && orientation.mode == .sensor {
                Text("나침반이 부정확해요 · 휴대폰을 8자로 흔들어 주세요")
                    .font(.system(size: 11, weight: .semibold, design: .rounded))
                    .foregroundStyle(Theme.horizon)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .background(Theme.panel, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private var statusText: String {
        var parts: [String] = []
        if location.hasFix {
            parts.append(String(format: "%.1f°%@ %.1f°%@",
                                abs(location.coordinate.latitude), location.coordinate.latitude >= 0 ? "N" : "S",
                                abs(location.coordinate.longitude), location.coordinate.longitude >= 0 ? "E" : "W"))
        } else {
            parts.append(location.denied ? "위치 꺼짐 · 서울 기준" : "위치 찾는 중 · 서울 기준")
        }
        parts.append(orientation.mode == .sensor ? "AR" : "손으로 둘러보기")
        return parts.joined(separator: " · ")
    }

    private var timeBar: some View {
        HStack {
            Image(systemName: "clock.arrow.circlepath")
            Text(state.now.formatted(date: .abbreviated, time: .shortened))
            Spacer()
            Button("지금으로") { state.timeOffsetHours = 0 }
                .fontWeight(.semibold)
        }
        .font(.system(.subheadline, design: .rounded))
        .foregroundStyle(Theme.thread)
        .padding(.horizontal, 16).padding(.vertical, 10)
        .background(Theme.panel, in: Capsule())
    }

    private func roundButton(_ symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 17, weight: .semibold))
                .frame(width: 44, height: 44)
                .background(Theme.panel, in: Circle())
                .overlay(Circle().stroke(Theme.lantern.opacity(0.35), lineWidth: 1))
        }
        .foregroundStyle(Theme.lantern)
    }

    // MARK: Lifecycle

    private func start() {
        location.start()
        orientation.start()
        if !orientation.sensorsAvailable { sensorMode = false }
        orientation.setMode(sensorMode ? .sensor : .manual)
        if state.useCamera { camera.start() }
    }

    private func stop() {
        orientation.stop()
        camera.stop()
    }

    private var selectionBinding: Binding<SelectionItem?> {
        Binding(
            get: { state.selection.map(SelectionItem.init) },
            set: { state.selection = $0?.target }
        )
    }
}

struct SelectionItem: Identifiable {
    let target: SkyTarget
    var id: SkyTarget { target }
}
