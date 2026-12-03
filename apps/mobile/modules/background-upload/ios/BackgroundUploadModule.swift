import ExpoModulesCore
import Foundation

/// Uploads on a background URLSession, which the system continues after the app is gone.
/// The outcome is stored in UserDefaults so the next launch can read it.
final class Uploader: NSObject, URLSessionDataDelegate {
  static let shared = Uploader()
  private lazy var session = URLSession(
    configuration: .background(withIdentifier: "dev.kitty.upload"), delegate: self, delegateQueue: nil)

  private func key(_ id: String) -> String { "upload-\(id)" }

  func enqueue(id: String, url: URL, fields: [String: String], file: URL) throws {
    let boundary = "kitty-\(UUID().uuidString)"
    var body = Data()
    for (name, value) in fields {
      body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".data(using: .utf8)!)
    }
    body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"receipt.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n".data(using: .utf8)!)
    body.append(try Data(contentsOf: file))
    body.append("\r\n--\(boundary)--\r\n".data(using: .utf8)!)

    // Background sessions can only upload from a file.
    let temporary = file.deletingPathExtension().appendingPathExtension("upload")
    try body.write(to: temporary)
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
    let task = session.uploadTask(with: request, fromFile: temporary)
    task.taskDescription = "\(id)\n\(temporary.path)"
    UserDefaults.standard.set("pending", forKey: key(id))
    task.resume()
  }

  func status(_ id: String) -> String {
    UserDefaults.standard.string(forKey: key(id)) ?? "unknown"
  }

  func cancel(_ id: String) {
    session.getAllTasks { tasks in
      tasks.filter { $0.taskDescription?.hasPrefix(id) == true }.forEach { $0.cancel() }
    }
    UserDefaults.standard.removeObject(forKey: key(id))
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    let parts = (task.taskDescription ?? "").components(separatedBy: "\n")
    guard parts.count == 2 else { return }
    try? FileManager.default.removeItem(atPath: parts[1])
    let code = (task.response as? HTTPURLResponse)?.statusCode ?? 0
    let done = error == nil && (200..<300).contains(code)
    UserDefaults.standard.set(done ? "succeeded" : "failed", forKey: key(parts[0]))
  }
}

public class BackgroundUploadModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BackgroundUpload")

    AsyncFunction("enqueue") { (id: String, url: URL, fields: [String: String], path: URL) in
      try Uploader.shared.enqueue(id: id, url: url, fields: fields, file: path)
    }
    AsyncFunction("status") { (id: String) -> String in Uploader.shared.status(id) }
    AsyncFunction("cancel") { (id: String) in Uploader.shared.cancel(id) }
  }
}
