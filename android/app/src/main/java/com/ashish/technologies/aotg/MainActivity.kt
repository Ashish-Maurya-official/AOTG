package com.ashish.technologies.aotg

import android.content.Intent
import android.os.Bundle
import android.view.KeyEvent
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveAssistantConfigStore
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveAudioModule
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveTalkCoordinator
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.github.kevinejohn.keyevent.KeyEventModule

class MainActivity : ReactActivity() {

  companion object {
    const val EXTRA_OPEN_LIVE_TALK = "aotg_open_live_talk"
    const val EXTRA_REQUEST_MIC_PERMISSION = "aotg_request_mic_permission"

    @Volatile
    var pendingOpenLiveTalkRequested: Boolean = false
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    LiveTalkCoordinator.init(applicationContext)
    handleAssistantIntent(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleAssistantIntent(intent)
  }

  override fun onResume() {
    super.onResume()
    LiveTalkCoordinator.init(applicationContext)
    if (LiveAssistantConfigStore.isEnabled(applicationContext) &&
      !LiveTalkCoordinator.isSessionOrStandbyActive() &&
      LiveTalkCoordinator.hasRecordAudioPermission() &&
      LiveTalkCoordinator.canStreamPipeStt()
    ) {
      LiveTalkCoordinator.startStandby()
    }
  }

  private fun handleAssistantIntent(intent: Intent?) {
    // Public ASSIST intents have no trusted caller. Only the user's confirmation may start audio.
    if (intent?.action == Intent.ACTION_ASSIST) {
      intent.action = null
      android.app.AlertDialog.Builder(this)
        .setTitle("Start AOTG voice assistant?")
        .setMessage("AOTG will use your microphone for voice commands. Use Stop in the notification to end all listening.")
        .setNegativeButton(android.R.string.cancel, null)
        .setPositiveButton("Start") { _, _ ->
          startActivity(Intent(this, AssistantLaunchActivity::class.java).apply {
            action = AssistantLaunchActivity.ACTION_ACTIVATE
            putExtra(AssistantLaunchActivity.EXTRA_TRIGGER, "default_assistant")
          })
        }.show()
      return
    }
    if (intent?.getBooleanExtra(EXTRA_OPEN_LIVE_TALK, false) == true) {
      pendingOpenLiveTalkRequested = true
      LiveAudioModule.notifyOpenLiveTalkRequested()
    }
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "AOTG"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  /**
   * dispatchKeyEvent fires before onKeyDown and gives us first shot at
   * consuming key combinations before the system processes them.
   */
  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    // Forward every key event to react-native-keyevent
    if (event.action == KeyEvent.ACTION_DOWN) {
      KeyEventModule.getInstance().onKeyDownEvent(event.keyCode, event)
    } else if (event.action == KeyEvent.ACTION_UP) {
      KeyEventModule.getInstance().onKeyUpEvent(event.keyCode, event)
    }

    // Consume bare Enter (without Shift) so TextInput doesn't insert a newline
    if (event.action == KeyEvent.ACTION_DOWN &&
        event.keyCode == KeyEvent.KEYCODE_ENTER &&
        !event.isShiftPressed) {
      return true
    }

    // Consume Ctrl+N and Ctrl+M to prevent system from handling them
    if (event.isCtrlPressed) {
      when (event.keyCode) {
        KeyEvent.KEYCODE_N, KeyEvent.KEYCODE_M -> return true
      }
    }

    return super.dispatchKeyEvent(event)
  }
}
