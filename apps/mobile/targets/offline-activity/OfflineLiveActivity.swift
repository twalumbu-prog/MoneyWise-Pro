import ActivityKit
import SwiftUI
import WidgetKit

/// The "MoneyWise is offline" Live Activity: the Dynamic Island on iPhones that have one, a banner on the lock screen on the rest.
/// The app starts it when the phone loses its connection and ends it when the connection is back (see OfflineActivityModule).

private let amber = Color(red: 0.96, green: 0.65, blue: 0.14)
private let green = Color(red: 0.20, green: 0.78, blue: 0.35)

private func tint(_ s: OfflineActivityAttributes.ContentState) -> Color { s.online ? green : amber }
private func symbol(_ s: OfflineActivityAttributes.ContentState) -> String { s.online ? "checkmark" : "wifi.slash" }
private func title(_ s: OfflineActivityAttributes.ContentState) -> String { s.online ? "Back online" : "You’re offline" }
private func count(_ s: OfflineActivityAttributes.ContentState) -> Int { s.online ? s.synced : s.waiting }
private func detail(_ s: OfflineActivityAttributes.ContentState, stale: Bool) -> String {
    if stale && !s.online { return "Open MoneyWise to check the connection" }
    let n = count(s)
    let entries = n == 1 ? "1 entry" : "\(n) entries"
    if s.online { return n > 0 ? "\(entries) sent" : "Everything is up to date" }
    return n > 0 ? "\(entries) safe on your phone" : "Keep going. It all saves on your phone"
}

/// The round mark: the signal state in a ringed disc.
private struct Disc: View {
    let state: OfflineActivityAttributes.ContentState
    var size: CGFloat = 40
    var body: some View {
        ZStack {
            Circle().fill(tint(state).opacity(0.14))
            Circle().strokeBorder(tint(state), lineWidth: size > 30 ? 1.5 : 1)
            Image(systemName: symbol(state)).font(.system(size: size * 0.42, weight: .bold)).foregroundColor(tint(state))
        }
        .frame(width: size, height: size)
    }
}

/// The large figure on the right: how many entries are waiting (or were sent).
private struct Figure: View {
    let state: OfflineActivityAttributes.ContentState
    var body: some View {
        if count(state) > 0 {
            VStack(spacing: 0) {
                Text("\(count(state))").font(.system(size: 24, weight: .bold, design: .rounded)).foregroundColor(tint(state))
                Text(state.online ? "sent" : "to send").font(.system(size: 9, weight: .bold)).foregroundColor(.white.opacity(0.55))
            }
        } else {
            Image(systemName: "icloud.and.arrow.up").font(.system(size: 20, weight: .semibold)).foregroundColor(tint(state))
        }
    }
}

/// Eight coins: outlined while they wait on the phone, filled once sent.
private struct Coins: View {
    let state: OfflineActivityAttributes.ContentState
    var body: some View {
        HStack(spacing: 5) {
            ForEach(0..<8, id: \.self) { i in
                let used = i < min(count(state), 8)
                Capsule()
                    .fill(used ? tint(state).opacity(state.online ? 1 : 0.25) : Color.white.opacity(0.08))
                    .overlay(Capsule().strokeBorder(used ? tint(state) : Color.white.opacity(0.16), lineWidth: 1))
                    .frame(height: 6)
            }
        }
    }
}

struct OfflineLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: OfflineActivityAttributes.self) { context in
            // Lock screen / notification banner.
            VStack(spacing: 12) {
                HStack(spacing: 12) {
                    Disc(state: context.state)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title(context.state)).font(.headline).foregroundColor(.white)
                        Text(detail(context.state, stale: context.isStale)).font(.subheadline).foregroundColor(.white.opacity(0.7))
                    }
                    Spacer()
                    Figure(state: context.state)
                }
                Coins(state: context.state)
            }
            .padding(16)
            .activityBackgroundTint(Color.black.opacity(0.9))
            .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Disc(state: context.state).padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Figure(state: context.state).padding(.trailing, 6)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(title(context.state)).font(.system(size: 15, weight: .bold)).foregroundColor(.white)
                        Text(detail(context.state, stale: context.isStale)).font(.system(size: 12)).foregroundColor(.white.opacity(0.7)).lineLimit(2)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    Coins(state: context.state).padding(.horizontal, 6).padding(.top, 4)
                }
            } compactLeading: {
                Disc(state: context.state, size: 22)
            } compactTrailing: {
                if count(context.state) > 0 {
                    Text("\(count(context.state))")
                        .font(.system(size: 13, weight: .bold, design: .rounded))
                        .foregroundColor(.black)
                        .padding(.horizontal, 7).padding(.vertical, 2)
                        .background(Capsule().fill(tint(context.state)))
                } else {
                    Circle().fill(tint(context.state)).frame(width: 8, height: 8)
                }
            } minimal: {
                Disc(state: context.state, size: 22)
            }
            .keylineTint(tint(context.state))
        }
    }
}
