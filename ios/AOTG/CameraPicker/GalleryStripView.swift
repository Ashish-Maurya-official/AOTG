import AVFoundation
import Photos
import UIKit

/// Horizontal strip showing recent photos and videos from the user's library.
final class GalleryStripView: UIView {

  struct MediaItem {
    let asset: PHAsset
    let isVideo: Bool
    let duration: TimeInterval
  }

  enum MediaTypeFilter {
    case all
    case photos
    case videos
  }

  var onMediaSelected: (([String: Any]) -> Void)?
  var onMediaCountChanged: ((Int) -> Void)?
  var mediaTypeFilter: MediaTypeFilter = .all

  private var mediaItems: [MediaItem] = []
  private let imageManager = PHCachingImageManager()
  private let thumbnailSize = CGSize(width: 140, height: 140)
  private let fetchLimit = 30
  private var isResolving = false

  private lazy var collectionView: UICollectionView = {
    let layout = UICollectionViewFlowLayout()
    layout.scrollDirection = .horizontal
    layout.itemSize = CGSize(width: 64, height: 64)
    layout.minimumInteritemSpacing = 6
    layout.minimumLineSpacing = 6
    layout.sectionInset = UIEdgeInsets(top: 0, left: 12, bottom: 0, right: 12)

    let cv = UICollectionView(frame: .zero, collectionViewLayout: layout)
    cv.backgroundColor = .clear
    cv.showsHorizontalScrollIndicator = false
    cv.register(GalleryCell.self, forCellWithReuseIdentifier: GalleryCell.reuseId)
    cv.delegate = self
    cv.dataSource = self
    cv.translatesAutoresizingMaskIntoConstraints = false
    return cv
  }()

  override init(frame: CGRect) {
    super.init(frame: frame)
    setup()
  }

  required init?(coder: NSCoder) {
    super.init(coder: coder)
    setup()
  }

  private func setup() {
    addSubview(collectionView)
    NSLayoutConstraint.activate([
      collectionView.topAnchor.constraint(equalTo: topAnchor),
      collectionView.leadingAnchor.constraint(equalTo: leadingAnchor),
      collectionView.trailingAnchor.constraint(equalTo: trailingAnchor),
      collectionView.bottomAnchor.constraint(equalTo: bottomAnchor),
    ])
  }

  var itemCount: Int {
    return mediaItems.count
  }

  func resetState() {
    isResolving = false
  }

  func loadRecentMedia() {
    let status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    if status == .authorized || status == .limited {
      fetchMedia()
    } else {
      DispatchQueue.main.async { [weak self] in
        self?.mediaItems = []
        self?.collectionView.reloadData()
        self?.onMediaCountChanged?(0)
      }
    }
  }

  private func fetchMedia() {
    let filter = mediaTypeFilter
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      guard let self = self else { return }

      let fetchOptions = PHFetchOptions()
      fetchOptions.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
      fetchOptions.fetchLimit = self.fetchLimit

      switch filter {
      case .photos:
        fetchOptions.predicate = NSPredicate(format: "mediaType == %d", PHAssetMediaType.image.rawValue)
      case .videos:
        fetchOptions.predicate = NSPredicate(format: "mediaType == %d", PHAssetMediaType.video.rawValue)
      case .all:
        break
      }

      let assets = PHAsset.fetchAssets(with: fetchOptions)
      var items: [MediaItem] = []
      assets.enumerateObjects { asset, _, _ in
        items.append(
          MediaItem(
            asset: asset,
            isVideo: asset.mediaType == .video,
            duration: asset.duration
          )
        )
      }

      DispatchQueue.main.async { [weak self] in
        guard let self = self else { return }
        self.mediaItems = items
        self.collectionView.reloadData()
        self.onMediaCountChanged?(items.count)
      }
    }
  }

  private func resolveAsset(_ asset: PHAsset) {
    guard !isResolving else { return }
    isResolving = true
    if asset.mediaType == .video {
      resolveVideoAsset(asset)
    } else {
      resolveImageAsset(asset)
    }
  }

  private func resolveImageAsset(_ asset: PHAsset) {
    let options = PHImageRequestOptions()
    options.deliveryMode = .highQualityFormat
    options.isNetworkAccessAllowed = true
    options.isSynchronous = false

    imageManager.requestImage(
      for: asset,
      targetSize: PHImageManagerMaximumSize,
      contentMode: .aspectFit,
      options: options
    ) { [weak self] image, _ in
      guard let self = self else { return }
      guard let image = image,
            let data = image.jpegData(compressionQuality: 0.9) else {
        DispatchQueue.main.async { self.isResolving = false }
        return
      }

      let fileName = "gallery_\(Int(Date().timeIntervalSince1970 * 1000)).jpg"
      let tempPath = (NSTemporaryDirectory() as NSString).appendingPathComponent(fileName)
      let fileURL = URL(fileURLWithPath: tempPath)

      do {
        try data.write(to: fileURL)
        let result: [String: Any] = [
          "path": fileURL.absoluteString,
          "name": fileName,
          "type": "image/jpeg",
          "mediaType": "image",
          "duration": 0.0,
        ]
        DispatchQueue.main.async {
          self.isResolving = false
          self.onMediaSelected?(result)
        }
      } catch {
        DispatchQueue.main.async { self.isResolving = false }
      }
    }
  }

  private func resolveVideoAsset(_ asset: PHAsset) {
    let options = PHVideoRequestOptions()
    options.isNetworkAccessAllowed = true
    options.deliveryMode = .highQualityFormat

    imageManager.requestAVAsset(forVideo: asset, options: options) { [weak self] avAsset, _, _ in
      guard let self = self else { return }
      let fileName = "gallery_\(Int(Date().timeIntervalSince1970 * 1000)).mp4"
      let tempPath = (NSTemporaryDirectory() as NSString).appendingPathComponent(fileName)
      let destURL = URL(fileURLWithPath: tempPath)

      if let urlAsset = avAsset as? AVURLAsset {
        do {
          if FileManager.default.fileExists(atPath: tempPath) {
            try FileManager.default.removeItem(at: destURL)
          }
          try FileManager.default.copyItem(at: urlAsset.url, to: destURL)
          let durationMs = max(0.0, CMTimeGetSeconds(urlAsset.duration) * 1000.0)
          let result: [String: Any] = [
            "path": destURL.absoluteString,
            "name": fileName,
            "type": "video/mp4",
            "mediaType": "video",
            "duration": durationMs.isNaN ? 0.0 : durationMs,
          ]
          DispatchQueue.main.async {
            self.isResolving = false
            self.onMediaSelected?(result)
          }
        } catch {
          DispatchQueue.main.async { self.isResolving = false }
        }
      } else if let avAsset = avAsset,
                let exporter = AVAssetExportSession(asset: avAsset, presetName: AVAssetExportPresetHighestQuality) {
        if FileManager.default.fileExists(atPath: tempPath) {
          try? FileManager.default.removeItem(at: destURL)
        }
        exporter.outputURL = destURL
        exporter.outputFileType = .mp4
        exporter.exportAsynchronously {
          DispatchQueue.main.async {
            self.isResolving = false
            guard exporter.status == .completed else { return }
            let durationMs = max(0.0, CMTimeGetSeconds(avAsset.duration) * 1000.0)
            let result: [String: Any] = [
              "path": destURL.absoluteString,
              "name": fileName,
              "type": "video/mp4",
              "mediaType": "video",
              "duration": durationMs.isNaN ? 0.0 : durationMs,
            ]
            self.onMediaSelected?(result)
          }
        }
      } else {
        DispatchQueue.main.async { self.isResolving = false }
      }
    }
  }
}

extension GalleryStripView: UICollectionViewDelegate, UICollectionViewDataSource {

  func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int {
    return mediaItems.count
  }

  func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
    let cell = collectionView.dequeueReusableCell(withReuseIdentifier: GalleryCell.reuseId, for: indexPath) as! GalleryCell
    let item = mediaItems[indexPath.item]
    cell.configure(with: item, imageManager: imageManager, targetSize: thumbnailSize)
    return cell
  }

  func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
    let item = mediaItems[indexPath.item]
    let generator = UIImpactFeedbackGenerator(style: .light)
    generator.impactOccurred()
    resolveAsset(item.asset)
  }
}

private final class GalleryCell: UICollectionViewCell {

  static let reuseId = "GalleryCell"

  private let imageView: UIImageView = {
    let iv = UIImageView()
    iv.contentMode = .scaleAspectFill
    iv.clipsToBounds = true
    iv.layer.cornerRadius = 8
    iv.backgroundColor = UIColor.white.withAlphaComponent(0.1)
    iv.translatesAutoresizingMaskIntoConstraints = false
    return iv
  }()

  private let videoIcon: UIImageView = {
    let iv = UIImageView()
    let config = UIImage.SymbolConfiguration(pointSize: 12, weight: .bold)
    iv.image = UIImage(systemName: "play.fill", withConfiguration: config)
    iv.tintColor = .white
    iv.translatesAutoresizingMaskIntoConstraints = false
    iv.isHidden = true
    return iv
  }()

  private let durationLabel: UILabel = {
    let label = UILabel()
    label.font = .systemFont(ofSize: 10, weight: .bold)
    label.textColor = .white
    label.translatesAutoresizingMaskIntoConstraints = false
    label.isHidden = true
    return label
  }()

  private var requestId: PHImageRequestID?

  override init(frame: CGRect) {
    super.init(frame: frame)
    contentView.addSubview(imageView)
    contentView.addSubview(videoIcon)
    contentView.addSubview(durationLabel)

    NSLayoutConstraint.activate([
      imageView.topAnchor.constraint(equalTo: contentView.topAnchor),
      imageView.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
      imageView.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
      imageView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),

      videoIcon.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 4),
      videoIcon.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -4),

      durationLabel.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -4),
      durationLabel.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -4),
    ])
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func prepareForReuse() {
    super.prepareForReuse()
    imageView.image = nil
    videoIcon.isHidden = true
    durationLabel.isHidden = true
    if let rid = requestId {
      PHCachingImageManager.default().cancelImageRequest(rid)
      requestId = nil
    }
  }

  func configure(with item: GalleryStripView.MediaItem, imageManager: PHCachingImageManager, targetSize: CGSize) {
    let options = PHImageRequestOptions()
    options.deliveryMode = .opportunistic
    options.isNetworkAccessAllowed = true

    requestId = imageManager.requestImage(
      for: item.asset,
      targetSize: targetSize,
      contentMode: .aspectFill,
      options: options
    ) { [weak self] image, _ in
      self?.imageView.image = image
    }

    if item.isVideo {
      videoIcon.isHidden = false
      durationLabel.isHidden = false
      let totalSeconds = max(0, Int(item.duration))
      let mins = totalSeconds / 60
      let secs = totalSeconds % 60
      durationLabel.text = String(format: "%d:%02d", mins, secs)
    }
  }
}
