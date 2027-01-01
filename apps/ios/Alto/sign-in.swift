import AuthenticationServices

/// Sign-in in the system's browser sheet, where the person is already signed in to Google and has their passkeys (Google
/// refuses to sign in inside an app's web view). It is the hand-off an Alto on the Home Screen uses
/// (the dashboard Worker's hand-off): the sheet signs in and shows a code, and the person pastes it in the web view's page.
///
/// The code must not come back by an address of ours (alto://…): any app can open this sheet for a hand-off of its own
/// and catch that address, and would be signed in as the person. Only an https address Apple ties to this app
/// (Associated Domains) can carry it.
final class SignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
  private var session: ASWebAuthenticationSession?
  private let window: () -> UIWindow?

  init(window: @escaping () -> UIWindow?) { self.window = window }

  /// Opens the sheet over the page that takes the code. The person closes it once they have copied the code.
  func open(_ page: URL) {
    session?.cancel()
    let session = ASWebAuthenticationSession(url: page, callbackURLScheme: nil) { @Sendable _, _ in }
    session.presentationContextProvider = self
    self.session = session
    session.start()
  }

  /// Ends accounts' own sign-in, whose cookies are the browser's: with it left, the next sign-in goes straight through to
  /// the same account. accounts comes back to alto-os.com, an address iOS hands to this app alone, as alto-os.com and the
  /// app name each other (project.yml, associated-domains; the dashboard Worker's hand-off NATIVE_APPS). `done` runs then,
  /// or once the person closes the sheet.
  func signOut(at accounts: URL, done: @escaping @MainActor @Sendable () -> Void) {
    session?.cancel()
    let session = ASWebAuthenticationSession(url: accounts, callback: .https(host: "alto-os.com", path: "/api/auth/logout-complete")) { @Sendable _, _ in
      Task { @MainActor in done() }
    }
    session.presentationContextProvider = self
    self.session = session
    if !session.start() { done() }
  }

  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { window() ?? ASPresentationAnchor() }
}
