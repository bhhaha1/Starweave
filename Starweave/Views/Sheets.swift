import SwiftUI

// MARK: - Detail

struct DetailSheet: View {
    let target: SkyTarget
    let model: SkyModel
    let state: AppState

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(model.title(for: target))
                        .font(.system(size: 28, weight: .heavy, design: .rounded))
                        .foregroundStyle(Theme.lantern)
                    if let sub = subtitle {
                        Text(sub)
                            .font(.system(.subheadline, design: .rounded))
                            .foregroundStyle(.secondary)
                    }
                }
                Spacer()
                Button {
                    state.guideTarget = target
                    state.selection = nil
                } label: {
                    Label("찾아가기", systemImage: "scope")
                        .font(.system(.subheadline, design: .rounded).weight(.semibold))
                        .padding(.horizontal, 14).padding(.vertical, 8)
                        .background(Theme.lantern.opacity(0.18), in: Capsule())
                }
                .foregroundStyle(Theme.lantern)
            }
            Grid(alignment: .leading, horizontalSpacing: 18, verticalSpacing: 8) {
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    GridRow {
                        Text(row.0).foregroundStyle(.secondary)
                        Text(row.1).monospacedDigit()
                    }
                }
            }
            .font(.system(.callout, design: .rounded))
            Spacer(minLength: 0)
        }
        .padding(22)
    }

    private var subtitle: String? {
        switch target {
        case .star(let i):
            let s = model.catalog.stars[i]
            let parts = [s.nameKo != nil ? s.nameEn : nil, s.designation].compactMap { $0 }
            return parts.isEmpty ? nil : parts.joined(separator: " · ")
        case .body(let id):
            return model.body(id)?.nameEn
        case .constellation(let id):
            return model.catalog.constellation(abbreviation: id)?.nameEn
        }
    }

    private var rows: [(String, String)] {
        var out: [(String, String)] = []
        if let v = model.localVector(for: target) {
            let (alt, az) = AstroMath.altAz(v)
            out.append(("고도", String(format: "%.1f°%@", alt, alt < 0 ? " (지평선 아래)" : "")))
            out.append(("방위", String(format: "%.0f° %@", az, AstroMath.compassName(az))))
        }
        switch target {
        case .star(let i):
            let s = model.catalog.stars[i]
            out.append(("겉보기 등급", String(format: "%.2f", s.magnitude)))
            if let con = model.catalog.constellation(abbreviation: s.constellation) {
                out.append(("별자리", con.nameKo))
            }
            out.append(("목록 번호", "HIP \(s.id)"))
        case .body(let id):
            if let b = model.body(id) {
                if id == "moon" {
                    out.append(("거리", String(format: "%.0f km", b.distanceAU * 149_597_870.7)))
                } else {
                    out.append(("거리", String(format: "%.3f AU", b.distanceAU)))
                }
                if id != "sun" && id != "moon" {
                    out.append(("밝기(추정)", String(format: "%.1f 등급", b.magnitude)))
                }
                if let k = b.illumination {
                    out.append(("밝은 면", String(format: "%.0f%%", k * 100)))
                }
            }
            if id == "sun" {
                out.append(("주의", "태양을 직접 보지 마세요"))
            }
        case .constellation(let id):
            if let c = model.catalog.constellation(abbreviation: id) {
                let count = model.catalog.stars.filter { $0.constellation == id && $0.magnitude < 6 }.count
                out.append(("약어", c.id))
                out.append(("6등급까지 별", "\(count)개"))
            }
        }
        return out
    }
}

// MARK: - Search

struct SearchSheet: View {
    let model: SkyModel
    let state: AppState
    @State private var query = ""
    @Environment(\.dismiss) private var dismiss

    private struct Entry: Identifiable {
        let target: SkyTarget
        let title: String
        let detail: String
        let symbol: String
        var id: SkyTarget { target }
    }

    private var entries: [Entry] {
        var list: [Entry] = []
        for b in model.bodies {
            list.append(Entry(target: .body(b.id), title: b.nameKo, detail: b.nameEn,
                              symbol: b.id == "sun" ? "sun.max.fill" : b.id == "moon" ? "moon.fill" : "circle.fill"))
        }
        for c in model.catalog.constellations {
            list.append(Entry(target: .constellation(c.id), title: c.nameKo, detail: c.nameEn, symbol: "point.3.connected.trianglepath.dotted"))
        }
        for (i, s) in model.catalog.stars.enumerated() where s.nameEn != nil || s.nameKo != nil {
            list.append(Entry(target: .star(i), title: s.displayName,
                              detail: [s.nameEn, s.designation].compactMap { $0 }.joined(separator: " · "), symbol: "sparkle"))
        }
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        guard !q.isEmpty else { return list }
        return list.filter { $0.title.lowercased().contains(q) || $0.detail.lowercased().contains(q) }
    }

    var body: some View {
        NavigationStack {
            List(entries) { e in
                Button {
                    state.guideTarget = e.target
                    dismiss()
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: e.symbol)
                            .foregroundStyle(Theme.lantern)
                            .frame(width: 24)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(e.title).foregroundStyle(.primary)
                            if !e.detail.isEmpty {
                                Text(e.detail).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        Spacer()
                        if let v = model.localVector(for: e.target) {
                            Text(v.z >= 0 ? "떠 있음" : "지평선 아래")
                                .font(.caption2)
                                .foregroundStyle(v.z >= 0 ? Theme.thread : .secondary)
                        }
                    }
                }
            }
            .searchable(text: $query, prompt: "별, 행성, 별자리 이름")
            .navigationTitle("하늘에서 찾기")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("닫기") { dismiss() } }
            }
        }
    }
}

// MARK: - Settings

struct SettingsSheet: View {
    @Bindable var state: AppState
    let orientation: OrientationController
    @Binding var sensorMode: Bool
    let sensorsAvailable: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section("보기") {
                    Toggle("별자리 선", isOn: $state.showConstellationLines)
                    Toggle("별자리 이름", isOn: $state.showConstellationNames)
                    Toggle("별 이름", isOn: $state.showStarNames)
                    Toggle("지평선과 방위", isOn: $state.showHorizon)
                    Toggle("밤눈 보호(붉은 화면)", isOn: $state.redNightMode)
                }
                Section {
                    Toggle("휴대폰 방향 따라가기(AR)", isOn: $sensorMode)
                        .disabled(!sensorsAvailable)
                    Toggle("카메라 화면 겹치기", isOn: $state.useCamera)
                        .disabled(!sensorMode)
                } header: {
                    Text("센서")
                } footer: {
                    Text("AR을 끄면 화면을 끌어 하늘을 둘러보고, 두 손가락으로 확대할 수 있어요. AR 중에 화면을 옆으로 끌면 나침반 오차를 직접 보정합니다.")
                }
                Section("가장 어두운 별") {
                    Slider(value: $state.limitingMagnitude, in: 2...6.5, step: 0.5) {
                        Text("등급")
                    }
                    Text(String(format: "%.1f등급까지 · 도시에서는 3~4, 시골 맑은 밤은 6", state.limitingMagnitude))
                        .font(.footnote).foregroundStyle(.secondary)
                }
                Section("시간 여행") {
                    Slider(value: $state.timeOffsetHours, in: -24...24, step: 0.25)
                    HStack {
                        Text(state.now.formatted(date: .abbreviated, time: .shortened))
                        Spacer()
                        Button("지금") { state.timeOffsetHours = 0 }
                    }
                    .font(.footnote)
                }
                Section("데이터 출처") {
                    Text("별: ESA Hipparcos 목록(1997), 6등급까지 약 5,000개\n별 이름·별자리 선: d3-celestial (© Olaf Frohn, BSD-3)\n행성: JPL Standish 근사 궤도요소 · 달: 천문연감 저정밀 식")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
            .navigationTitle("설정")
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}
