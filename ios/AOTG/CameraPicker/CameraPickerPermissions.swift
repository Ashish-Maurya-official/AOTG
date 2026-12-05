import AVFoundation
import Foundation
import Photos
import UIKit

@objc(AOTGCameraPickerPermissions)
@objcMembers
final class CameraPickerPermissions: NSObject {

  private static let tempMaxAgeSeconds: TimeInterval = 3600

  static func checkPermissions() -> [String: Any] {
    let cameraGranted = AVCaptureDevice.authorizationStatus(for: .video) == .authorized
    let microphoneGranted = AVCaptureDevice.authorizationStatus(for: .audio) == .authorized

    let photoStatus: String
    switch PHPhotoLibrary.authorizationStatus(for: .readWrite) {
    case .authorized:
      photoStatus = "granted"
    case .limited:
      photoStatus = "limited"
    default:
      photoStatus = "denied"
    }

    return [
      "camera": cameraGranted,
      "microphone": microphoneGranted,
      "photoLibrary": photoStatus,
    ]
  }

  static func requestPermissions(
    includeAudio: Bool,
    includeGallery: Bool,
    completion: @escaping ([String: Any]) -> Void
  ) {
    let requestGalleryStep: () -> Void = {
      guard includeGallery,
            PHPhotoLibrary.authorizationStatus(for: .readWrite) == .notDetermined
      else {
        completion(checkPermissions())
        return
      }
      PHPhotoLibrary.requestAuthorization(for: .readWrite) { _ in
        completion(checkPermissions())
      }
    }

    let requestAudioStep: () -> Void = {
      guard includeAudio,
            AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined
      else {
        requestGalleryStep()
        return
      }
      AVCaptureDevice.requestAccess(for: .audio) { _ in
        requestGalleryStep()
      }
    }

    if AVCaptureDevice.authorizationStatus(for: .video) == .notDetermined {
      AVCaptureDevice.requestAccess(for: .video) { _ in
        requestAudioStep()
      }
    } else {
      requestAudioStep()
    }
  }

  static func cleanupTempMedia() -> Bool {
    let tempDir = NSTemporaryDirectory()
    let fileManager = FileManager.default
    let now = Date()

    do {
      let files = try fileManager.contentsOfDirectory(atPath: tempDir)
      for file in files {
        let isManaged =
          file.hasPrefix("photo_") ||
          file.hasPrefix("video_") ||
          file.hasPrefix("gallery_")
        guard isManaged else { continue }

        let filePath = (tempDir as NSString).appendingPathComponent(file)
        if let attributes = try? fileManager.attributesOfItem(atPath: filePath),
           let modDate = attributes[.modificationDate] as? Date,
           now.timeIntervalSince(modDate) > tempMaxAgeSeconds {
          try? fileManager.removeItem(atPath: filePath)
        }
      }
      return true
    } catch {
      return false
    }
  }

  static func openAppSettings(completion: @escaping (Bool) -> Void) {
    DispatchQueue.main.async {
      guard let url = URL(string: UIApplication.openSettingsURLString) else {
        completion(false)
        return
      }
      UIApplication.shared.open(url, options: [:]) { success in
        completion(success)
      }
    }
  }
}
