import Foundation

/// Which of Alto's addresses a link may open, in Alto here and in the chat app: Home, a page the shell lists for links, a
/// person's page, or a cloud file's address, as the shell itself decides (workers/dashboard/src/shell/shell-paths.ts linkedPage), by its own
/// lists (LinkRule, made of them as the Xcode project is). Any app and any site can send a link, and it opens signed in, so
/// what does something by its address alone (the API, sign-ins, consent, Settings) is refused.
nonisolated enum Linked {
  static func has(_ page: URL) -> Bool {
    let path = page.path(percentEncoded: true)
    // Two parsers read "/a/%2e%2e/api" in two ways.
    let parts = path.split(separator: "/").map(String.init)
    guard !["\\", "%5c", "%2e"].contains(where: path.lowercased().contains), !parts.contains(".."), !parts.contains(".") else { return false }
    guard let first = parts.first?.lowercased() else { return true }
    if LinkRule.pages.contains(first) { return LinkRule.linked.contains(first) }
    return isHandle(first)
  }

  /// handles.ts cleanHandle.
  private static func isHandle(_ word: String) -> Bool {
    let handle = word.hasPrefix("@") ? String(word.dropFirst()) : word
    return handle.range(of: LinkRule.handle, options: .regularExpression) != nil && !handle.contains("--") && !LinkRule.reserved.contains(handle)
  }
}
