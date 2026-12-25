import UIKit
import WebKit

/// Both iPhone apps' (apps/ios, apps/ios-chat): a file an app hands the person: downloaded, then offered in the share sheet (Save to Files, AirDrop, another app).
final class Downloads: NSObject, WKDownloadDelegate {
  private var folders: [ObjectIdentifier: URL] = [:]
  private let window: () -> UIWindow?
  private var host: UIViewController? { window()?.rootViewController?.topmost }

  init(window: @escaping () -> UIWindow?) { self.window = window }

  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
    // A folder of its own, so the file keeps its name.
    let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    do { try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) } catch { return nil }
    let file = folder.appending(path: (suggestedFilename as NSString).lastPathComponent)
    folders[ObjectIdentifier(download)] = file
    return file
  }

  func downloadDidFinish(_ download: WKDownload) {
    guard let file = folders.removeValue(forKey: ObjectIdentifier(download)), let host else { return }
    let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
    sheet.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
    sheet.popoverPresentationController?.sourceView = host.view
    sheet.popoverPresentationController?.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.maxY, width: 0, height: 0)
    host.present(sheet, animated: true)
  }

  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    if let file = folders.removeValue(forKey: ObjectIdentifier(download)) { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
    let alert = UIAlertController(title: "The file didn't download", message: "Try again.", preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "OK", style: .default))
    host?.present(alert, animated: true)
  }
}

extension UIViewController {
  /// The one on top, which can present: this, or the last sheet or alert over it.
  var topmost: UIViewController {
    var top = self
    while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
    return top
  }
}
