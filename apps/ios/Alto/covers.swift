import UIKit

/// The launch screen again, over the web view until the page has drawn.
final class LaunchCover: UIView {
  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = UIColor(named: "LaunchBackground")
    let logo = UIImageView(image: UIImage(named: "LaunchLogo"))
    logo.translatesAutoresizingMaskIntoConstraints = false
    addSubview(logo)
    NSLayoutConstraint.activate([logo.centerXAnchor.constraint(equalTo: centerXAnchor), logo.centerYAnchor.constraint(equalTo: centerYAnchor)])
  }
  required init?(coder: NSCoder) { fatalError() }

  func leave() {
    UIView.animate(withDuration: 0.2, animations: { self.alpha = 0 }) { _ in self.removeFromSuperview() }
  }
}

/// Nothing to show: no connection, or no answer from Alto.
final class OfflineView: UIView {
  private let title = UILabel()
  private let detail = UILabel()

  init(retry: @escaping () -> Void) {
    super.init(frame: .zero)
    backgroundColor = UIColor(named: "LaunchBackground")
    title.font = .preferredFont(forTextStyle: .headline)
    detail.font = .preferredFont(forTextStyle: .subheadline)
    detail.textColor = .secondaryLabel
    var look = UIButton.Configuration.filled()
    look.title = "Try again"
    look.cornerStyle = .capsule
    look.baseBackgroundColor = .label
    look.baseForegroundColor = .systemBackground
    let button = UIButton(configuration: look, primaryAction: UIAction { _ in retry() })
    let stack = UIStackView(arrangedSubviews: [UIImageView(image: UIImage(named: "LaunchLogo")), title, detail, button])
    stack.axis = .vertical
    stack.alignment = .center
    stack.spacing = 8
    stack.setCustomSpacing(24, after: stack.arrangedSubviews[0])
    stack.setCustomSpacing(24, after: detail)
    stack.translatesAutoresizingMaskIntoConstraints = false
    addSubview(stack)
    for label in [title, detail] {
      label.numberOfLines = 0
      label.textAlignment = .center
      label.adjustsFontForContentSizeCategory = true
    }
    NSLayoutConstraint.activate([
      stack.centerXAnchor.constraint(equalTo: centerXAnchor), stack.centerYAnchor.constraint(equalTo: centerYAnchor),
      stack.widthAnchor.constraint(lessThanOrEqualTo: widthAnchor, constant: -64),
    ])
  }
  required init?(coder: NSCoder) { fatalError() }

  func say(offline: Bool) {
    title.text = offline ? "You're offline" : "Alto isn't answering"
    detail.text = offline ? "Alto opens when you're connected again." : "Try again in a moment."
  }
}
