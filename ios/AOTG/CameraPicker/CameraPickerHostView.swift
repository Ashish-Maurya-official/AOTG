import AVFoundation
import Photos
import UIKit

@objc(AOTGCameraPickerHostViewDelegate)
protocol AOTGCameraPickerHostViewDelegate: AnyObject {
  func cameraPickerDidCaptureMedia(
    path: String,
    name: String,
    type: String,
    mediaType: String,
    duration: Double
  )
  func cameraPickerDidRequestGalleryPicker()
  func cameraPickerDidRequestClose()
  func cameraPickerDidFail(code: String, message: String)
}

@objc(AOTGCameraPickerHostView)
@objcMembers
final class CameraPickerHostView: UIView {

  enum CameraMode: Int {
    case video = 0
    case photo = 1
    case videoNote = 2

    var label: String {
      switch self {
      case .video: return "Video"
      case .photo: return "Photo"
      case .videoNote: return "Video note"
      }
    }
  }

  weak var delegate: AOTGCameraPickerHostViewDelegate?

  // Configurable props from Fabric
  var lockedMode: String?
  var enablePhoto: Bool = true
  var enableVideo: Bool = true
  var enableVideoNote: Bool = true
  var isActive: Bool = true

  // Camera Session
  private let captureSession = AVCaptureSession()
  private let sessionQueue = DispatchQueue(label: "com.aotg.camerapicker.session")
  private var videoDeviceInput: AVCaptureDeviceInput?
  private var audioDeviceInput: AVCaptureDeviceInput?
  private let photoOutput = AVCapturePhotoOutput()
  private let movieOutput = AVCaptureMovieFileOutput()
  private var previewLayer: AVCaptureVideoPreviewLayer?
  private var currentCameraPosition: AVCaptureDevice.Position = .back
  private var isSessionConfigured = false

  // State
  private var currentMode: CameraMode = .photo
  private var availableModes: [CameraMode] = [.video, .photo, .videoNote]
  private var isRecording = false
  private var isClosingOrInactive = false
  private var isFlashOn = false
  private var recordingTimer: Timer?
  private var recordingSeconds: Int = 0
  private var recordingMode: CameraMode = .video
  private var isGalleryStripVisible = true
  private var lastLayoutSize: CGSize = .zero

  // UI Elements
  private let previewContainerView = UIView()
  private let topBar = UIView()
  private let bottomContainer = UIView()

  private let btnClose = UIButton(type: .system)
  private let btnFlash = UIButton(type: .system)
  private let txtTimer = UILabel()

  private let btnGallery = UIButton(type: .system)
  private let captureOuterRing = UIView()
  private let captureInnerDot = UIView()
  private let recordingIndicator = UIView()
  private let btnSwitch = UIButton(type: .system)

  private let modeScrollView = UIScrollView()
  private let modeContainer = UIStackView()
  private var modeLabels: [UILabel] = []
  private let modeSpacerLeft = UIView()
  private let modeSpacerRight = UIView()
  private var singleModeSpacer: UIView?
  private var modeScrollTopConstraint: NSLayoutConstraint?

  private let dragIndicatorView = UIView()
  private let dragIndicatorLine = UIImageView()

  private let galleryStripContainer = UIView()
  private let galleryStrip = GalleryStripView()

  // Haptics
  private let selectionFeedback = UISelectionFeedbackGenerator()
  private let notificationFeedback = UINotificationFeedbackGenerator()
  private let impactLight = UIImpactFeedbackGenerator(style: .light)
  private let impactMedium = UIImpactFeedbackGenerator(style: .medium)
  private let impactHeavy = UIImpactFeedbackGenerator(style: .heavy)
  private let impactRigid = UIImpactFeedbackGenerator(style: .rigid)
  private let impactSoft = UIImpactFeedbackGenerator(style: .soft)

  // Animated constraints
  private var previewHeightConstraint: NSLayoutConstraint!
  private var previewWidthConstraint: NSLayoutConstraint!
  private var previewCenterYConstraint: NSLayoutConstraint!
  private var galleryStripHeightConstraint: NSLayoutConstraint!
  private var captureInnerWidthConstraint: NSLayoutConstraint!
  private var captureInnerHeightConstraint: NSLayoutConstraint!
  private var captureInnerExpandedSize: CGFloat = 53
  private var captureInnerCompactSize: CGFloat = 36

  override init(frame: CGRect) {
    super.init(frame: frame)
    commonInit()
  }

  required init?(coder: NSCoder) {
    super.init(coder: coder)
    commonInit()
  }

  deinit {
    NotificationCenter.default.removeObserver(self)
    recordingTimer?.invalidate()
    let session = captureSession
    sessionQueue.async {
      if session.isRunning {
        session.stopRunning()
      }
    }
  }

  private func commonInit() {
    backgroundColor = .black
    determineModes()
    setupUI()
    updateGalleryFilter()

    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleAppResigningActive),
      name: UIApplication.willResignActiveNotification,
      object: nil
    )
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleAppDidBecomeActive),
      name: UIApplication.didBecomeActiveNotification,
      object: nil
    )

    selectionFeedback.prepare()
    notificationFeedback.prepare()
    impactLight.prepare()
    impactMedium.prepare()
    impactHeavy.prepare()
    impactRigid.prepare()
    impactSoft.prepare()

    selectMode(currentMode, animated: false)
    _ = CameraPickerPermissions.cleanupTempMedia()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil && isActive {
      isClosingOrInactive = false
      startCameraIfPermitted()
      galleryStrip.loadRecentMedia()
    } else {
      stopCameraSession()
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()

    if bounds.size != lastLayoutSize && bounds.width > 0 && bounds.height > 0 {
      lastLayoutSize = bounds.size
      updateModeSpacers()
      applyPreviewGeometry(for: currentMode, animated: false)
      scrollToSelectedMode(animated: false)
    }

    previewLayer?.frame = previewContainerView.bounds
  }

  func applyPropsUpdate(
    lockedMode: String?,
    enablePhoto: Bool,
    enableVideo: Bool,
    enableVideoNote: Bool,
    active: Bool
  ) {
    let modesChanged =
      self.lockedMode != lockedMode ||
      self.enablePhoto != enablePhoto ||
      self.enableVideo != enableVideo ||
      self.enableVideoNote != enableVideoNote

    let activeChanged = self.isActive != active

    self.lockedMode = lockedMode
    self.enablePhoto = enablePhoto
    self.enableVideo = enableVideo
    self.enableVideoNote = enableVideoNote
    self.isActive = active

    if modesChanged {
      determineModes()
      rebuildModeCarouselItems()
      updateGalleryFilter()
      if isActive && window != nil {
        galleryStrip.loadRecentMedia()
      }
      selectMode(currentMode, animated: false)
    }

    if activeChanged || (active && isClosingOrInactive) {
      if active && window != nil {
        isClosingOrInactive = false
        startCameraIfPermitted()
        galleryStrip.loadRecentMedia()
      } else if !active {
        isClosingOrInactive = true
        if isRecording {
          stopRecording()
        }
        setTorch(enabled: false)
        stopCameraSession()
      }
    }
  }

  func prepareForRecycle() {
    isClosingOrInactive = true
    if isRecording {
      stopRecording()
    }
    recordingTimer?.invalidate()
    recordingTimer = nil
    recordingSeconds = 0
    recordingMode = .video
    lockedMode = nil
    enablePhoto = true
    enableVideo = true
    enableVideoNote = true
    isActive = true
    currentMode = .photo
    isFlashOn = false
    updateFlashIcon()
    currentCameraPosition = .back
    btnSwitch.transform = CGAffineTransform(rotationAngle: -.pi)
    btnSwitch.alpha = 1.0
    btnSwitch.isUserInteractionEnabled = true
    captureInnerDot.alpha = 1.0
    recordingIndicator.isHidden = true
    isGalleryStripVisible = true
    isSessionConfigured = false
    lastLayoutSize = .zero
    galleryStrip.resetState()
    determineModes()
    rebuildModeCarouselItems()
    updateGalleryFilter()
    selectMode(currentMode, animated: false)
    toggleGalleryStrip(visible: true, animated: false)
    setTorch(enabled: false)
    stopCameraSession()
  }

  @objc private func handleAppResigningActive() {
    if isRecording {
      stopRecording()
    }
  }

  @objc private func handleAppDidBecomeActive() {
    if window != nil && isActive && !isClosingOrInactive {
      startCameraIfPermitted()
    }
  }

  // MARK: - Mode Resolution

  private func determineModes() {
    if let locked = lockedMode?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
       !locked.isEmpty {
      if locked == "photo" {
        availableModes = [.photo]
        currentMode = .photo
        return
      } else if locked == "video" {
        availableModes = enableVideoNote ? [.video, .videoNote] : [.video]
        currentMode = .video
        return
      }
    }

    var modes: [CameraMode] = []
    if enableVideo { modes.append(.video) }
    if enablePhoto { modes.append(.photo) }
    if enableVideoNote { modes.append(.videoNote) }

    if modes.isEmpty {
      modes = [.photo]
    }

    availableModes = modes
    if !modes.contains(currentMode) {
      currentMode = modes.contains(.photo) ? .photo : (modes.first ?? .photo)
    }
  }

  private func updateGalleryFilter() {
    if !availableModes.contains(.video) && !availableModes.contains(.videoNote) {
      galleryStrip.mediaTypeFilter = .photos
    } else if !availableModes.contains(.photo) {
      galleryStrip.mediaTypeFilter = .videos
    } else {
      galleryStrip.mediaTypeFilter = .all
    }
  }

  // MARK: - UI Setup

  private func adaptiveValue(_ base: CGFloat, min: CGFloat? = nil, max: CGFloat? = nil) -> CGFloat {
    let referenceWidth: CGFloat = 375.0
    let screenWidth = UIScreen.main.bounds.width
    let currentWidth = bounds.width > 0 ? Swift.min(bounds.width, 500) : Swift.min(screenWidth, 500)
    let factor = currentWidth / referenceWidth
    var result = base * factor
    if let minVal = min, result < minVal { result = minVal }
    if let maxVal = max, result > maxVal { result = maxVal }
    return result
  }

  private func setupUI() {
    setupPreview()
    setupTopBar()
    setupBottomContainer()
    setupGestures()
  }

  private func setupPreview() {
    previewContainerView.backgroundColor = .black
    previewContainerView.clipsToBounds = true
    previewContainerView.layer.cornerRadius = 0
    previewContainerView.translatesAutoresizingMaskIntoConstraints = false
    addSubview(previewContainerView)

    previewWidthConstraint = previewContainerView.widthAnchor.constraint(equalToConstant: 0)
    previewHeightConstraint = previewContainerView.heightAnchor.constraint(equalToConstant: 0)
    previewCenterYConstraint = previewContainerView.centerYAnchor.constraint(equalTo: centerYAnchor)

    NSLayoutConstraint.activate([
      previewContainerView.centerXAnchor.constraint(equalTo: centerXAnchor),
      previewCenterYConstraint,
      previewWidthConstraint,
      previewHeightConstraint,
    ])
  }

  private func setupTopBar() {
    topBar.translatesAutoresizingMaskIntoConstraints = false
    addSubview(topBar)

    let closeConfig = UIImage.SymbolConfiguration(pointSize: 16, weight: .bold)
    btnClose.setImage(UIImage(systemName: "xmark", withConfiguration: closeConfig), for: .normal)
    btnClose.tintColor = .white
    btnClose.backgroundColor = UIColor.black.withAlphaComponent(0.3)
    btnClose.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)
    btnClose.translatesAutoresizingMaskIntoConstraints = false

    updateFlashIcon()
    btnFlash.tintColor = .white
    btnFlash.backgroundColor = UIColor.black.withAlphaComponent(0.3)
    btnFlash.addTarget(self, action: #selector(flashTapped), for: .touchUpInside)
    btnFlash.translatesAutoresizingMaskIntoConstraints = false

    txtTimer.text = " 00:00 "
    txtTimer.textColor = .white
    txtTimer.textAlignment = .center
    txtTimer.backgroundColor = UIColor.black.withAlphaComponent(0.2)
    txtTimer.layer.masksToBounds = true
    txtTimer.alpha = 0
    txtTimer.translatesAutoresizingMaskIntoConstraints = false

    topBar.addSubview(btnClose)
    topBar.addSubview(txtTimer)
    topBar.addSubview(btnFlash)

    let topMargin = adaptiveValue(30, min: 25, max: 40)
    let sidePadding = adaptiveValue(16, min: 10, max: 24)
    let btnSize = adaptiveValue(40, min: 36, max: 48)
    let timerHeight = adaptiveValue(28, min: 24, max: 32)

    btnClose.layer.cornerRadius = btnSize / 2
    btnFlash.layer.cornerRadius = btnSize / 2
    txtTimer.layer.cornerRadius = timerHeight / 2
    txtTimer.font = .systemFont(ofSize: adaptiveValue(14, min: 12, max: 18), weight: .bold)

    NSLayoutConstraint.activate([
      topBar.topAnchor.constraint(equalTo: safeAreaLayoutGuide.topAnchor, constant: topMargin),
      topBar.leadingAnchor.constraint(equalTo: leadingAnchor, constant: sidePadding),
      topBar.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -sidePadding),
      topBar.heightAnchor.constraint(equalToConstant: btnSize),

      btnClose.leadingAnchor.constraint(equalTo: topBar.leadingAnchor),
      btnClose.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),
      btnClose.widthAnchor.constraint(equalToConstant: btnSize),
      btnClose.heightAnchor.constraint(equalToConstant: btnSize),

      txtTimer.centerXAnchor.constraint(equalTo: topBar.centerXAnchor),
      txtTimer.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),
      txtTimer.widthAnchor.constraint(greaterThanOrEqualToConstant: adaptiveValue(70, min: 60, max: 100)),
      txtTimer.heightAnchor.constraint(equalToConstant: timerHeight),

      btnFlash.trailingAnchor.constraint(equalTo: topBar.trailingAnchor),
      btnFlash.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),
      btnFlash.widthAnchor.constraint(equalToConstant: btnSize),
      btnFlash.heightAnchor.constraint(equalToConstant: btnSize),
    ])
  }

  private func setupBottomContainer() {
    bottomContainer.translatesAutoresizingMaskIntoConstraints = false
    addSubview(bottomContainer)

    NSLayoutConstraint.activate([
      bottomContainer.leadingAnchor.constraint(equalTo: leadingAnchor),
      bottomContainer.trailingAnchor.constraint(equalTo: trailingAnchor),
      bottomContainer.bottomAnchor.constraint(equalTo: safeAreaLayoutGuide.bottomAnchor, constant: 0),
    ])

    setupDragIndicator()
    setupGalleryStrip()
    setupControlsRow()
    setupModeCarousel()
  }

  private func setupDragIndicator() {
    dragIndicatorView.translatesAutoresizingMaskIntoConstraints = false
    dragIndicatorLine.translatesAutoresizingMaskIntoConstraints = false

    let config = UIImage.SymbolConfiguration(pointSize: 14, weight: .bold)
    dragIndicatorLine.image = UIImage(systemName: "chevron.up", withConfiguration: config)
    dragIndicatorLine.tintColor = UIColor.white.withAlphaComponent(0.6)
    dragIndicatorLine.contentMode = .center

    bottomContainer.addSubview(dragIndicatorView)
    dragIndicatorView.addSubview(dragIndicatorLine)

    let tap = UITapGestureRecognizer(target: self, action: #selector(dragIndicatorTapped))
    dragIndicatorView.addGestureRecognizer(tap)

    let swipeUp = UISwipeGestureRecognizer(target: self, action: #selector(handleGallerySwipe(_:)))
    swipeUp.direction = .up
    dragIndicatorView.addGestureRecognizer(swipeUp)

    let swipeDown = UISwipeGestureRecognizer(target: self, action: #selector(handleGallerySwipe(_:)))
    swipeDown.direction = .down
    dragIndicatorView.addGestureRecognizer(swipeDown)

    NSLayoutConstraint.activate([
      dragIndicatorView.topAnchor.constraint(equalTo: bottomContainer.topAnchor),
      dragIndicatorView.leadingAnchor.constraint(equalTo: bottomContainer.leadingAnchor),
      dragIndicatorView.trailingAnchor.constraint(equalTo: bottomContainer.trailingAnchor),
      dragIndicatorView.heightAnchor.constraint(equalToConstant: 30),

      dragIndicatorLine.centerXAnchor.constraint(equalTo: dragIndicatorView.centerXAnchor),
      dragIndicatorLine.centerYAnchor.constraint(equalTo: dragIndicatorView.centerYAnchor),
      dragIndicatorLine.widthAnchor.constraint(equalToConstant: 24),
      dragIndicatorLine.heightAnchor.constraint(equalToConstant: 24),
    ])
  }

  private func setupGalleryStrip() {
    galleryStripContainer.translatesAutoresizingMaskIntoConstraints = false
    galleryStripContainer.clipsToBounds = true

    galleryStrip.translatesAutoresizingMaskIntoConstraints = false
    galleryStrip.onMediaSelected = { [weak self] result in
      guard let self = self, !self.isClosingOrInactive else { return }
      self.delegate?.cameraPickerDidCaptureMedia(
        path: (result["path"] as? String) ?? "",
        name: (result["name"] as? String) ?? "",
        type: (result["type"] as? String) ?? "image/jpeg",
        mediaType: (result["mediaType"] as? String) ?? "image",
        duration: (result["duration"] as? Double) ?? 0.0
      )
    }
    galleryStrip.onMediaCountChanged = { [weak self] count in
      guard let self = self else { return }
      let shouldShow = count > 0 && self.currentMode == .photo && self.isGalleryStripVisible
      self.toggleGalleryStrip(visible: shouldShow, animated: false)
    }

    bottomContainer.addSubview(galleryStripContainer)
    galleryStripContainer.addSubview(galleryStrip)

    galleryStripHeightConstraint = galleryStripContainer.heightAnchor.constraint(equalToConstant: 80)

    NSLayoutConstraint.activate([
      galleryStripContainer.topAnchor.constraint(equalTo: dragIndicatorView.bottomAnchor),
      galleryStripContainer.leadingAnchor.constraint(equalTo: bottomContainer.leadingAnchor),
      galleryStripContainer.trailingAnchor.constraint(equalTo: bottomContainer.trailingAnchor),
      galleryStripHeightConstraint,

      galleryStrip.topAnchor.constraint(equalTo: galleryStripContainer.topAnchor),
      galleryStrip.leadingAnchor.constraint(equalTo: galleryStripContainer.leadingAnchor),
      galleryStrip.trailingAnchor.constraint(equalTo: galleryStripContainer.trailingAnchor),
      galleryStrip.heightAnchor.constraint(equalToConstant: 70),
    ])
  }

  private func setupControlsRow() {
    let controlsRow = UIView()
    controlsRow.translatesAutoresizingMaskIntoConstraints = false
    bottomContainer.addSubview(controlsRow)

    let gallerySize = adaptiveValue(54, min: 48, max: 64)
    let captureSize = adaptiveValue(72, min: 64, max: 84)
    let switchSize = adaptiveValue(50, min: 44, max: 60)
    let rowSpacing = adaptiveValue(8, min: 4, max: 12)

    captureInnerExpandedSize = captureSize * (53.0 / 72.0)
    captureInnerCompactSize = adaptiveValue(36, min: 32, max: 44)

    btnGallery.layer.cornerRadius = gallerySize / 2
    captureOuterRing.layer.cornerRadius = captureSize / 2
    captureInnerDot.layer.cornerRadius = captureInnerExpandedSize / 2
    btnSwitch.layer.cornerRadius = switchSize / 2

    let iconSize = adaptiveValue(22, min: 18, max: 28)
    let galleryConfig = UIImage.SymbolConfiguration(pointSize: iconSize, weight: .bold)
    btnGallery.setImage(UIImage(systemName: "photo.fill", withConfiguration: galleryConfig), for: .normal)
    btnGallery.tintColor = .white
    btnGallery.backgroundColor = UIColor.black.withAlphaComponent(0.3)
    btnGallery.addTarget(self, action: #selector(galleryTapped), for: .touchUpInside)
    btnGallery.translatesAutoresizingMaskIntoConstraints = false

    captureOuterRing.backgroundColor = .clear
    captureOuterRing.layer.borderWidth = adaptiveValue(4, min: 3, max: 5)
    captureOuterRing.layer.borderColor = UIColor.white.cgColor
    captureOuterRing.translatesAutoresizingMaskIntoConstraints = false

    captureInnerDot.backgroundColor = .white
    captureInnerDot.translatesAutoresizingMaskIntoConstraints = false

    captureInnerWidthConstraint = captureInnerDot.widthAnchor.constraint(equalToConstant: captureInnerExpandedSize)
    captureInnerHeightConstraint = captureInnerDot.heightAnchor.constraint(equalToConstant: captureInnerExpandedSize)

    recordingIndicator.backgroundColor = .red
    recordingIndicator.layer.cornerRadius = adaptiveValue(5, min: 4, max: 6)
    recordingIndicator.isHidden = true
    recordingIndicator.translatesAutoresizingMaskIntoConstraints = false

    let captureTap = UITapGestureRecognizer(target: self, action: #selector(captureTapped))
    captureOuterRing.addGestureRecognizer(captureTap)
    captureOuterRing.isUserInteractionEnabled = true

    let switchConfig = UIImage.SymbolConfiguration(pointSize: iconSize, weight: .bold)
    btnSwitch.setImage(UIImage(systemName: "arrow.2.circlepath", withConfiguration: switchConfig), for: .normal)
    btnSwitch.tintColor = .white
    btnSwitch.backgroundColor = UIColor.black.withAlphaComponent(0.3)
    btnSwitch.transform = CGAffineTransform(rotationAngle: -.pi)
    btnSwitch.addTarget(self, action: #selector(switchCameraTapped), for: .touchUpInside)
    btnSwitch.translatesAutoresizingMaskIntoConstraints = false

    controlsRow.addSubview(btnGallery)
    controlsRow.addSubview(captureOuterRing)
    captureOuterRing.addSubview(captureInnerDot)
    captureOuterRing.addSubview(recordingIndicator)
    controlsRow.addSubview(btnSwitch)

    NSLayoutConstraint.activate([
      controlsRow.topAnchor.constraint(equalTo: galleryStripContainer.bottomAnchor, constant: rowSpacing),
      controlsRow.leadingAnchor.constraint(equalTo: bottomContainer.leadingAnchor, constant: 24),
      controlsRow.trailingAnchor.constraint(equalTo: bottomContainer.trailingAnchor, constant: -24),
      controlsRow.heightAnchor.constraint(equalToConstant: captureSize),

      btnGallery.leadingAnchor.constraint(equalTo: controlsRow.leadingAnchor),
      btnGallery.centerYAnchor.constraint(equalTo: controlsRow.centerYAnchor),
      btnGallery.widthAnchor.constraint(equalToConstant: gallerySize),
      btnGallery.heightAnchor.constraint(equalToConstant: gallerySize),

      captureOuterRing.centerXAnchor.constraint(equalTo: controlsRow.centerXAnchor),
      captureOuterRing.centerYAnchor.constraint(equalTo: controlsRow.centerYAnchor),
      captureOuterRing.widthAnchor.constraint(equalToConstant: captureSize),
      captureOuterRing.heightAnchor.constraint(equalToConstant: captureSize),

      captureInnerDot.centerXAnchor.constraint(equalTo: captureOuterRing.centerXAnchor),
      captureInnerDot.centerYAnchor.constraint(equalTo: captureOuterRing.centerYAnchor),
      captureInnerWidthConstraint,
      captureInnerHeightConstraint,

      recordingIndicator.centerXAnchor.constraint(equalTo: captureOuterRing.centerXAnchor),
      recordingIndicator.centerYAnchor.constraint(equalTo: captureOuterRing.centerYAnchor),
      recordingIndicator.widthAnchor.constraint(equalToConstant: adaptiveValue(30, min: 24, max: 36)),
      recordingIndicator.heightAnchor.constraint(equalToConstant: adaptiveValue(30, min: 24, max: 36)),

      btnSwitch.trailingAnchor.constraint(equalTo: controlsRow.trailingAnchor),
      btnSwitch.centerYAnchor.constraint(equalTo: controlsRow.centerYAnchor),
      btnSwitch.widthAnchor.constraint(equalToConstant: switchSize),
      btnSwitch.heightAnchor.constraint(equalToConstant: switchSize),
    ])
  }

  private func setupModeCarousel() {
    modeScrollView.translatesAutoresizingMaskIntoConstraints = false
    modeScrollView.showsHorizontalScrollIndicator = false
    modeScrollView.isScrollEnabled = false
    modeScrollView.decelerationRate = .fast
    bottomContainer.addSubview(modeScrollView)

    modeContainer.axis = .horizontal
    modeContainer.spacing = 0
    modeContainer.alignment = .center
    modeContainer.translatesAutoresizingMaskIntoConstraints = false
    modeScrollView.addSubview(modeContainer)

    let modeTopMargin = adaptiveValue(95, min: 75, max: 115)
    let modeHeight = adaptiveValue(30, min: 25, max: 35)

    modeScrollTopConstraint = modeScrollView.topAnchor.constraint(
      equalTo: galleryStripContainer.bottomAnchor,
      constant: modeTopMargin
    )

    NSLayoutConstraint.activate([
      modeScrollTopConstraint!,
      modeScrollView.leadingAnchor.constraint(equalTo: bottomContainer.leadingAnchor),
      modeScrollView.trailingAnchor.constraint(equalTo: bottomContainer.trailingAnchor),
      modeScrollView.heightAnchor.constraint(equalToConstant: modeHeight),
      modeScrollView.bottomAnchor.constraint(equalTo: bottomContainer.bottomAnchor, constant: 0),

      modeContainer.topAnchor.constraint(equalTo: modeScrollView.topAnchor),
      modeContainer.bottomAnchor.constraint(equalTo: modeScrollView.bottomAnchor),
      modeContainer.leadingAnchor.constraint(equalTo: modeScrollView.leadingAnchor),
      modeContainer.trailingAnchor.constraint(equalTo: modeScrollView.trailingAnchor),
      modeContainer.heightAnchor.constraint(equalTo: modeScrollView.heightAnchor),
    ])

    rebuildModeCarouselItems()
  }

  private func rebuildModeCarouselItems() {
    modeLabels.forEach { $0.removeFromSuperview() }
    modeLabels.removeAll()
    modeSpacerLeft.removeFromSuperview()
    modeSpacerRight.removeFromSuperview()
    singleModeSpacer?.removeFromSuperview()
    singleModeSpacer = nil

    let showCarousel = availableModes.count > 1
    modeScrollView.isHidden = !showCarousel
    if !showCarousel {
      return
    }

    modeContainer.addArrangedSubview(modeSpacerLeft)
    for mode in availableModes {
      let label = UILabel()
      label.text = mode.label
      label.textColor = .white
      label.font = .systemFont(ofSize: 14, weight: .bold)
      label.textAlignment = .center
      label.alpha = 0.5
      label.isUserInteractionEnabled = true
      label.translatesAutoresizingMaskIntoConstraints = false

      NSLayoutConstraint.activate([
        label.widthAnchor.constraint(greaterThanOrEqualToConstant: 80),
        label.heightAnchor.constraint(equalToConstant: 30),
      ])

      let tap = UITapGestureRecognizer(target: self, action: #selector(modeLabelTapped(_:)))
      label.addGestureRecognizer(tap)
      modeContainer.addArrangedSubview(label)
      modeLabels.append(label)
    }
    modeContainer.addArrangedSubview(modeSpacerRight)
    setNeedsLayout()
  }

  private func updateModeSpacers() {
    bottomContainer.layoutIfNeeded()
    guard let firstLabel = modeLabels.first,
          let lastLabel = modeLabels.last,
          bounds.width > 0 else { return }

    let viewWidth = bounds.width
    let leftPadding = max(0, (viewWidth / 2) - (firstLabel.bounds.width / 2))
    let rightPadding = max(0, (viewWidth / 2) - (lastLabel.bounds.width / 2))

    modeSpacerLeft.constraints.forEach { if $0.firstAttribute == .width { $0.isActive = false } }
    modeSpacerRight.constraints.forEach { if $0.firstAttribute == .width { $0.isActive = false } }

    NSLayoutConstraint.activate([
      modeSpacerLeft.widthAnchor.constraint(equalToConstant: leftPadding),
      modeSpacerRight.widthAnchor.constraint(equalToConstant: rightPadding),
    ])
  }

  private func setupGestures() {
    let swipeLeft = UISwipeGestureRecognizer(target: self, action: #selector(handleSwipe(_:)))
    swipeLeft.direction = .left
    addGestureRecognizer(swipeLeft)

    let swipeRight = UISwipeGestureRecognizer(target: self, action: #selector(handleSwipe(_:)))
    swipeRight.direction = .right
    addGestureRecognizer(swipeRight)
  }

  // MARK: - Camera Session

  private func startCameraIfPermitted() {
    guard !isClosingOrInactive, isActive else { return }
    let videoStatus = AVCaptureDevice.authorizationStatus(for: .video)
    guard videoStatus == .authorized else {
      delegate?.cameraPickerDidFail(code: "PERMISSION_DENIED", message: "Camera permission is required")
      return
    }

    sessionQueue.async { [weak self] in
      guard let self = self, !self.isClosingOrInactive, self.isActive else { return }
      if !self.isSessionConfigured {
        self.configureCaptureSession()
      }
      if !self.captureSession.isRunning {
        self.captureSession.startRunning()
      }
      DispatchQueue.main.async { [weak self] in
        guard let self = self, !self.isClosingOrInactive, self.isActive else { return }
        if self.isFlashOn {
          self.setTorch(enabled: true)
        }
      }
    }
  }

  private func stopCameraSession() {
    sessionQueue.async { [weak self] in
      guard let self = self else { return }
      if self.captureSession.isRunning {
        self.captureSession.stopRunning()
      }
    }
  }

  private func configureCaptureSession() {
    captureSession.beginConfiguration()
    captureSession.sessionPreset = .high

    if let oldVideo = videoDeviceInput {
      captureSession.removeInput(oldVideo)
      videoDeviceInput = nil
    }
    if let oldAudio = audioDeviceInput {
      captureSession.removeInput(oldAudio)
      audioDeviceInput = nil
    }

    if let videoDevice = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: currentCameraPosition),
       let videoInput = try? AVCaptureDeviceInput(device: videoDevice),
       captureSession.canAddInput(videoInput) {
      captureSession.addInput(videoInput)
      videoDeviceInput = videoInput
    } else {
      captureSession.commitConfiguration()
      DispatchQueue.main.async { [weak self] in
        self?.delegate?.cameraPickerDidFail(code: "CAMERA_UNAVAILABLE", message: "Unable to initialize camera device")
      }
      return
    }

    if AVCaptureDevice.authorizationStatus(for: .audio) == .authorized,
       let audioDevice = AVCaptureDevice.default(for: .audio),
       let audioInput = try? AVCaptureDeviceInput(device: audioDevice),
       captureSession.canAddInput(audioInput) {
      captureSession.addInput(audioInput)
      audioDeviceInput = audioInput
    }

    if !captureSession.outputs.contains(photoOutput), captureSession.canAddOutput(photoOutput) {
      captureSession.addOutput(photoOutput)
    }

    if !captureSession.outputs.contains(movieOutput), captureSession.canAddOutput(movieOutput) {
      captureSession.addOutput(movieOutput)
    }

    captureSession.commitConfiguration()
    isSessionConfigured = true
    let hasFlash = (videoDeviceInput?.device.hasFlash ?? false) || (videoDeviceInput?.device.hasTorch ?? false)

    DispatchQueue.main.async { [weak self] in
      guard let self = self else { return }
      if self.previewLayer == nil {
        let layer = AVCaptureVideoPreviewLayer(session: self.captureSession)
        layer.videoGravity = .resizeAspectFill
        if let conn = layer.connection, conn.isVideoOrientationSupported {
          conn.videoOrientation = .portrait
        }
        self.previewLayer = layer
        self.previewContainerView.layer.insertSublayer(layer, at: 0)
      }
      self.previewLayer?.frame = self.previewContainerView.bounds
      self.checkFlashCapability(hasFlash: hasFlash)
    }
  }

  private func checkFlashCapability(hasFlash: Bool) {
    btnFlash.isHidden = !hasFlash
    if !hasFlash && isFlashOn {
      isFlashOn = false
      updateFlashIcon()
    }
  }

  private func setTorch(enabled: Bool) {
    sessionQueue.async { [weak self] in
      guard let self = self,
            let device = self.videoDeviceInput?.device,
            device.hasTorch else { return }
      let targetMode: AVCaptureDevice.TorchMode = enabled ? .on : .off
      guard device.isTorchAvailable, device.isTorchModeSupported(targetMode) else { return }
      do {
        try device.lockForConfiguration()
        device.torchMode = targetMode
        device.unlockForConfiguration()
      } catch {
        // Ignore torch lock failures
      }
    }
  }

  // MARK: - Mode Selection & Layout Animations

  private func selectMode(_ mode: CameraMode, animated: Bool) {
    guard !isRecording else { return }
    let changed = currentMode != mode
    currentMode = mode

    if animated && changed {
      performSelectionHaptic()
    }

    for (index, label) in modeLabels.enumerated() where index < availableModes.count {
      let isSelected = availableModes[index] == mode
      UIView.animate(withDuration: animated ? 0.25 : 0) {
        label.alpha = isSelected ? 1.0 : 0.5
        if isSelected {
          label.backgroundColor = UIColor(red: 0.325, green: 0.325, blue: 0.325, alpha: 0.4)
          label.layer.cornerRadius = 15
          label.layer.masksToBounds = true
        } else {
          label.backgroundColor = .clear
        }
      }
    }

    scrollToSelectedMode(animated: animated)
    applyPreviewGeometry(for: mode, animated: animated)

    UIView.animate(withDuration: animated ? 0.35 : 0) {
      if mode == .photo {
        self.captureInnerWidthConstraint.constant = self.captureInnerExpandedSize
        self.captureInnerHeightConstraint.constant = self.captureInnerExpandedSize
        self.captureInnerDot.layer.cornerRadius = self.captureInnerExpandedSize / 2
      } else {
        self.captureInnerWidthConstraint.constant = self.captureInnerCompactSize
        self.captureInnerHeightConstraint.constant = self.captureInnerCompactSize
        self.captureInnerDot.layer.cornerRadius = self.captureInnerCompactSize / 2
      }
      self.captureOuterRing.layoutIfNeeded()
    }

    let shouldShowGallery = (mode == .photo) && galleryStrip.itemCount > 0
    let shouldShowDragIndicator = (mode != .videoNote)
    toggleGalleryStrip(visible: shouldShowGallery, animated: animated)

    UIView.animate(withDuration: animated ? 0.35 : 0) {
      self.dragIndicatorView.alpha = shouldShowDragIndicator ? 1.0 : 0.0
      self.btnGallery.alpha = (mode == .videoNote) ? 0.0 : 1.0
      self.btnGallery.isUserInteractionEnabled = (mode != .videoNote)
    }

    UIView.animate(withDuration: animated ? 0.35 : 0) {
      if mode == .video || mode == .videoNote {
        self.txtTimer.alpha = 1.0
        self.txtTimer.text = " 00:00 "
        self.recordingSeconds = 0
        self.txtTimer.backgroundColor = (mode == .videoNote)
          ? UIColor(red: 0.325, green: 0.325, blue: 0.325, alpha: 0.4)
          : UIColor.black.withAlphaComponent(0.2)
      } else {
        self.txtTimer.alpha = 0
      }
    }
  }

  private func scrollToSelectedMode(animated: Bool) {
    guard let idx = availableModes.firstIndex(of: currentMode),
          idx < modeLabels.count,
          modeScrollView.bounds.width > 0 else { return }

    let label = modeLabels[idx]
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.02) { [weak self] in
      guard let self = self, self.modeScrollView.bounds.width > 0 else { return }
      let labelCenter = label.convert(CGPoint(x: label.bounds.midX, y: 0), to: self.modeScrollView)
      let scrollWidth = self.modeScrollView.bounds.width
      let maxOffset = max(0, self.modeScrollView.contentSize.width - scrollWidth)
      let offsetX = max(0, min(labelCenter.x - scrollWidth / 2, maxOffset))
      self.modeScrollView.setContentOffset(CGPoint(x: offsetX, y: 0), animated: animated)
    }
  }

  private func applyPreviewGeometry(for mode: CameraMode, animated: Bool) {
    let viewWidth = bounds.width > 0 ? bounds.width : UIScreen.main.bounds.width
    let viewHeight = bounds.height > 0 ? bounds.height : UIScreen.main.bounds.height
    let duration: TimeInterval = animated ? 0.35 : 0

    if animated {
      UIView.animate(withDuration: duration / 2) {
        self.previewContainerView.alpha = 0.7
      } completion: { _ in
        UIView.animate(withDuration: duration / 2) {
          self.previewContainerView.alpha = 1.0
        }
      }
    }

    let applyBlock = {
      if mode == .videoNote {
        let circleSize = min(viewWidth, viewHeight) * 0.85
        self.previewWidthConstraint.constant = circleSize
        self.previewHeightConstraint.constant = circleSize
        self.previewContainerView.layer.cornerRadius = circleSize / 2
        self.previewCenterYConstraint.constant = -10
      } else {
        var targetW = viewWidth
        var targetH = viewWidth * (16.0 / 9.0)
        if targetH > viewHeight {
          targetH = viewHeight
          targetW = viewHeight * (9.0 / 16.0)
        }
        self.previewWidthConstraint.constant = targetW
        self.previewHeightConstraint.constant = targetH
        self.previewContainerView.layer.cornerRadius = 0
        self.previewCenterYConstraint.constant = 0
      }
      self.updateButtonBackgrounds(isNote: mode == .videoNote)
      self.layoutIfNeeded()
      self.previewLayer?.frame = self.previewContainerView.bounds
    }

    if animated {
      UIView.animate(
        withDuration: duration,
        delay: 0,
        usingSpringWithDamping: 0.8,
        initialSpringVelocity: 0.5,
        animations: applyBlock
      )
    } else {
      applyBlock()
    }
  }

  private func updateButtonBackgrounds(isNote: Bool) {
    let color = isNote
      ? UIColor(red: 0.325, green: 0.325, blue: 0.325, alpha: 0.4)
      : UIColor.black.withAlphaComponent(0.3)
    btnClose.backgroundColor = color
    btnFlash.backgroundColor = color
    btnSwitch.backgroundColor = color
    btnGallery.backgroundColor = color

    if isRecording {
      txtTimer.backgroundColor = .red
    } else if isNote {
      txtTimer.backgroundColor = UIColor(red: 0.325, green: 0.325, blue: 0.325, alpha: 0.4)
    } else {
      txtTimer.backgroundColor = UIColor.black.withAlphaComponent(0.2)
    }
  }

  private func toggleGalleryStrip(visible: Bool, animated: Bool) {
    isGalleryStripVisible = visible
    let stripHeight: CGFloat = visible ? 80 : 0

    let pointSize: CGFloat = visible ? 16 : 14
    let config = UIImage.SymbolConfiguration(pointSize: pointSize, weight: .bold)
    let iconName = visible ? "minus" : "chevron.up"
    let iconImage = UIImage(systemName: iconName, withConfiguration: config)

    if animated {
      UIView.animate(withDuration: 0.2, delay: 0, options: .curveEaseInOut) {
        self.galleryStripHeightConstraint.constant = stripHeight
        self.galleryStripContainer.alpha = visible ? 1 : 0
        self.layoutIfNeeded()
      }
      UIView.transition(with: dragIndicatorLine, duration: 0.2, options: .transitionCrossDissolve) {
        self.dragIndicatorLine.image = iconImage
      }
    } else {
      galleryStripHeightConstraint.constant = stripHeight
      galleryStripContainer.alpha = visible ? 1 : 0
      dragIndicatorLine.image = iconImage
    }
  }

  // MARK: - Actions

  @objc private func handleGallerySwipe(_ gesture: UISwipeGestureRecognizer) {
    guard galleryStrip.itemCount > 0 else { return }
    if gesture.direction == .up && !isGalleryStripVisible {
      performSelectionHaptic()
      toggleGalleryStrip(visible: true, animated: true)
    } else if gesture.direction == .down && isGalleryStripVisible {
      performSelectionHaptic()
      toggleGalleryStrip(visible: false, animated: true)
    }
  }

  @objc private func dragIndicatorTapped() {
    guard galleryStrip.itemCount > 0 else { return }
    performSelectionHaptic()
    toggleGalleryStrip(visible: !isGalleryStripVisible, animated: true)
  }

  @objc private func closeTapped() {
    guard !isClosingOrInactive else { return }
    isClosingOrInactive = true
    if isRecording {
      stopRecording()
    }
    setTorch(enabled: false)
    stopCameraSession()
    delegate?.cameraPickerDidRequestClose()
  }

  @objc private func flashTapped() {
    isFlashOn.toggle()
    updateFlashIcon()
    setTorch(enabled: isFlashOn)
    performSelectionHaptic()
  }

  private func updateFlashIcon() {
    let flashConfig = UIImage.SymbolConfiguration(pointSize: 16, weight: .bold)
    let iconName = isFlashOn ? "bolt.fill" : "bolt.slash.fill"
    btnFlash.setImage(UIImage(systemName: iconName, withConfiguration: flashConfig), for: .normal)
  }

  @objc private func galleryTapped() {
    guard !isRecording, !isClosingOrInactive else { return }
    performSelectionHaptic()
    delegate?.cameraPickerDidRequestGalleryPicker()
  }

  @objc private func captureTapped() {
    guard !isClosingOrInactive, isActive else { return }
    switch currentMode {
    case .photo:
      capturePhoto()
    case .video, .videoNote:
      if isRecording {
        stopRecording()
      } else {
        startRecording()
      }
    }
  }

  @objc private func switchCameraTapped() {
    guard !isRecording, !isClosingOrInactive else { return }
    performSelectionHaptic()
    let previousPosition = currentCameraPosition
    let targetPosition: AVCaptureDevice.Position = (previousPosition == .back) ? .front : .back
    currentCameraPosition = targetPosition

    let rotation: CGFloat = (targetPosition == .back) ? .pi : -.pi
    UIView.animate(withDuration: 0.3, delay: 0, options: .curveEaseInOut) {
      self.btnSwitch.transform = self.btnSwitch.transform.rotated(by: rotation)
    }

    UIView.transition(
      with: previewContainerView,
      duration: 0.3,
      options: .transitionFlipFromLeft,
      animations: nil
    )

    sessionQueue.async { [weak self] in
      guard let self = self else { return }
      guard let newDevice = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: targetPosition),
            let newInput = try? AVCaptureDeviceInput(device: newDevice) else {
        DispatchQueue.main.async { [weak self] in
          self?.currentCameraPosition = previousPosition
        }
        return
      }

      self.captureSession.beginConfiguration()

      let previousInput = self.videoDeviceInput
      if let input = previousInput {
        if input.device.hasTorch && input.device.torchMode != .off {
          try? input.device.lockForConfiguration()
          input.device.torchMode = .off
          input.device.unlockForConfiguration()
        }
        self.captureSession.removeInput(input)
        self.videoDeviceInput = nil
      }

      if self.captureSession.canAddInput(newInput) {
        self.captureSession.addInput(newInput)
        self.videoDeviceInput = newInput
      } else if let fallback = previousInput, self.captureSession.canAddInput(fallback) {
        self.captureSession.addInput(fallback)
        self.videoDeviceInput = fallback
        DispatchQueue.main.async { [weak self] in
          self?.currentCameraPosition = previousPosition
        }
      }

      self.captureSession.commitConfiguration()
      let hasFlash = (self.videoDeviceInput?.device.hasFlash ?? false) || (self.videoDeviceInput?.device.hasTorch ?? false)
      let hasTorch = self.videoDeviceInput?.device.hasTorch ?? false
      DispatchQueue.main.async { [weak self] in
        guard let self = self else { return }
        self.checkFlashCapability(hasFlash: hasFlash)
        if self.isFlashOn && hasTorch {
          self.setTorch(enabled: true)
        }
      }
    }
  }

  @objc private func modeLabelTapped(_ gesture: UITapGestureRecognizer) {
    guard let label = gesture.view as? UILabel,
          let index = modeLabels.firstIndex(of: label),
          index < availableModes.count else { return }
    selectMode(availableModes[index], animated: true)
  }

  @objc private func handleSwipe(_ gesture: UISwipeGestureRecognizer) {
    guard availableModes.count > 1, !isRecording,
          let currentIndex = availableModes.firstIndex(of: currentMode) else { return }

    let newIndex = (gesture.direction == .left) ? currentIndex + 1 : currentIndex - 1
    guard newIndex >= 0, newIndex < availableModes.count else { return }
    selectMode(availableModes[newIndex], animated: true)
  }

  // MARK: - Capture

  private func capturePhoto() {
    let flashEnabled = isFlashOn
    sessionQueue.async { [weak self] in
      guard let self = self else { return }
      guard self.captureSession.isRunning,
            let videoInput = self.videoDeviceInput,
            let connection = self.photoOutput.connection(with: .video),
            connection.isEnabled else {
        DispatchQueue.main.async { [weak self] in
          self?.delegate?.cameraPickerDidFail(code: "CAMERA_NOT_READY", message: "Camera is not ready yet")
        }
        return
      }

      let settings = AVCapturePhotoSettings()
      let desiredFlash: AVCaptureDevice.FlashMode = flashEnabled ? .on : .off
      if videoInput.device.hasFlash && self.photoOutput.supportedFlashModes.contains(desiredFlash) {
        settings.flashMode = desiredFlash
      }

      if connection.isVideoOrientationSupported {
        connection.videoOrientation = .portrait
      }

      self.photoOutput.capturePhoto(with: settings, delegate: self)

      DispatchQueue.main.async { [weak self] in
        guard let self = self else { return }
        self.performImpactHaptic(style: .rigid)
        UIView.animate(withDuration: 0.1) {
          self.previewContainerView.alpha = 0.7
        } completion: { _ in
          UIView.animate(withDuration: 0.1) {
            self.previewContainerView.alpha = 1.0
          }
        }
      }
    }
  }

  private func startRecording() {
    let audioStatus = AVCaptureDevice.authorizationStatus(for: .audio)
    guard audioStatus == .authorized else {
      delegate?.cameraPickerDidFail(
        code: "MICROPHONE_DENIED",
        message: "Microphone permission is required to record videos"
      )
      return
    }

    guard !isRecording else { return }

    let fileName = "video_\(Int(Date().timeIntervalSince1970 * 1000)).mp4"
    let tempPath = (NSTemporaryDirectory() as NSString).appendingPathComponent(fileName)
    let outputURL = URL(fileURLWithPath: tempPath)
    if FileManager.default.fileExists(atPath: tempPath) {
      try? FileManager.default.removeItem(at: outputURL)
    }

    recordingMode = currentMode
    isRecording = true

    if isFlashOn {
      setTorch(enabled: true)
    }

    performImpactHaptic(style: .medium)
    UIView.animate(withDuration: 0.2) {
      self.captureInnerDot.alpha = 0
      self.recordingIndicator.isHidden = false
      self.txtTimer.backgroundColor = .red
      self.txtTimer.alpha = 1.0
    }

    toggleGalleryStrip(visible: false, animated: true)

    UIView.animate(withDuration: 0.2) {
      self.dragIndicatorView.alpha = 0.0
      self.btnGallery.alpha = 0.4
      self.btnSwitch.alpha = 0.4
    }
    dragIndicatorView.isUserInteractionEnabled = false
    btnGallery.isUserInteractionEnabled = false
    btnSwitch.isUserInteractionEnabled = false

    recordingSeconds = 0
    updateTimerLabel()
    recordingTimer?.invalidate()
    recordingTimer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
      self?.recordingSeconds += 1
      self?.updateTimerLabel()
    }

    updateButtonBackgrounds(isNote: currentMode == .videoNote)

    sessionQueue.async { [weak self] in
      guard let self = self else { return }
      guard self.captureSession.isRunning,
            !self.movieOutput.isRecording,
            let connection = self.movieOutput.connection(with: .video),
            connection.isEnabled else {
        DispatchQueue.main.async { [weak self] in
          guard let self = self else { return }
          self.stopRecording()
          self.delegate?.cameraPickerDidFail(code: "CAMERA_NOT_READY", message: "Video connection unavailable")
        }
        return
      }
      if connection.isVideoOrientationSupported {
        connection.videoOrientation = .portrait
      }
      self.movieOutput.startRecording(to: outputURL, recordingDelegate: self)
    }
  }

  private func stopRecording() {
    sessionQueue.async { [weak self] in
      guard let self = self else { return }
      if self.movieOutput.isRecording {
        self.movieOutput.stopRecording()
      }
    }
    isRecording = false
    recordingTimer?.invalidate()
    recordingTimer = nil

    UIView.animate(withDuration: 0.2) {
      self.captureInnerDot.alpha = 1
      self.recordingIndicator.isHidden = true
      self.txtTimer.text = " 00:00 "
      self.recordingSeconds = 0
      self.txtTimer.backgroundColor = (self.currentMode == .videoNote)
        ? UIColor(red: 0.325, green: 0.325, blue: 0.325, alpha: 0.4)
        : UIColor.black.withAlphaComponent(0.2)
    }

    if currentMode == .photo && galleryStrip.itemCount > 0 {
      toggleGalleryStrip(visible: true, animated: true)
    }

    let shouldShowDragIndicator = (currentMode != .videoNote)
    UIView.animate(withDuration: 0.2) {
      self.dragIndicatorView.alpha = shouldShowDragIndicator ? 1.0 : 0.0
      self.btnGallery.alpha = (self.currentMode == .videoNote) ? 0.0 : 1.0
      self.btnSwitch.alpha = 1.0
    }
    dragIndicatorView.isUserInteractionEnabled = shouldShowDragIndicator
    btnGallery.isUserInteractionEnabled = (currentMode != .videoNote)
    btnSwitch.isUserInteractionEnabled = true

    if !isClosingOrInactive {
      performNotificationHaptic(type: .success)
    }
    updateButtonBackgrounds(isNote: currentMode == .videoNote)
  }

  private func updateTimerLabel() {
    let mins = recordingSeconds / 60
    let secs = recordingSeconds % 60
    txtTimer.text = String(format: " %02d:%02d ", mins, secs)
  }

  // MARK: - Haptics

  private func performImpactHaptic(style: UIImpactFeedbackGenerator.FeedbackStyle) {
    let generator: UIImpactFeedbackGenerator
    switch style {
    case .light: generator = impactLight
    case .medium: generator = impactMedium
    case .heavy: generator = impactHeavy
    case .rigid: generator = impactRigid
    case .soft: generator = impactSoft
    @unknown default: generator = impactMedium
    }
    generator.impactOccurred()
    generator.prepare()
  }

  private func performNotificationHaptic(type: UINotificationFeedbackGenerator.FeedbackType) {
    notificationFeedback.notificationOccurred(type)
    notificationFeedback.prepare()
  }

  private func performSelectionHaptic() {
    selectionFeedback.selectionChanged()
    selectionFeedback.prepare()
  }
}

extension CameraPickerHostView: AVCapturePhotoCaptureDelegate {

  func photoOutput(
    _ output: AVCapturePhotoOutput,
    didFinishProcessingPhoto photo: AVCapturePhoto,
    error: Error?
  ) {
    guard error == nil, let imageData = photo.fileDataRepresentation() else {
      let msg = error?.localizedDescription ?? "Photo capture failed"
      DispatchQueue.main.async { [weak self] in
        self?.delegate?.cameraPickerDidFail(code: "CAPTURE_FAILED", message: msg)
      }
      return
    }

    let fileName = "photo_\(Int(Date().timeIntervalSince1970 * 1000)).jpg"
    let tempPath = (NSTemporaryDirectory() as NSString).appendingPathComponent(fileName)
    let fileURL = URL(fileURLWithPath: tempPath)

    do {
      try imageData.write(to: fileURL)
      DispatchQueue.main.async { [weak self] in
        guard let self = self, !self.isClosingOrInactive else { return }
        self.delegate?.cameraPickerDidCaptureMedia(
          path: fileURL.absoluteString,
          name: fileName,
          type: "image/jpeg",
          mediaType: "image",
          duration: 0.0
        )
      }
    } catch {
      let msg = error.localizedDescription
      DispatchQueue.main.async { [weak self] in
        self?.delegate?.cameraPickerDidFail(code: "WRITE_FAILED", message: msg)
      }
    }
  }
}

extension CameraPickerHostView: AVCaptureFileOutputRecordingDelegate {

  func fileOutput(
    _ output: AVCaptureFileOutput,
    didFinishRecordingTo outputFileURL: URL,
    from connections: [AVCaptureConnection],
    error: Error?
  ) {
    if let error = error {
      try? FileManager.default.removeItem(at: outputFileURL)
      let msg = error.localizedDescription
      DispatchQueue.main.async { [weak self] in
        guard let self = self, !self.isClosingOrInactive else { return }
        self.delegate?.cameraPickerDidFail(code: "VIDEO_CAPTURE_FAILED", message: msg)
      }
      return
    }

    let fileName = outputFileURL.lastPathComponent
    let asset = AVURLAsset(url: outputFileURL)
    let rawDuration = CMTimeGetSeconds(asset.duration) * 1000.0
    let durationMs = rawDuration.isNaN ? 0.0 : max(0.0, rawDuration)

    DispatchQueue.main.async { [weak self] in
      guard let self = self else { return }
      if self.isClosingOrInactive {
        try? FileManager.default.removeItem(at: outputFileURL)
        return
      }
      let mediaType = (self.recordingMode == .videoNote) ? "videoNote" : "video"
      self.delegate?.cameraPickerDidCaptureMedia(
        path: outputFileURL.absoluteString,
        name: fileName,
        type: "video/mp4",
        mediaType: mediaType,
        duration: durationMs
      )
    }
  }
}
