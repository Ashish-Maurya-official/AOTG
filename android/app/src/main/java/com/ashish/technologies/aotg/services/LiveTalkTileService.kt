package com.ashish.technologies.aotg.services

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import com.ashish.technologies.aotg.AssistantLaunchActivity
import com.ashish.technologies.aotg.R
import com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveTalkCoordinator

class LiveTalkTileService : TileService() {

    override fun onStartListening() {
        super.onStartListening()
        LiveTalkCoordinator.init(applicationContext)
        updateTileState()
    }

    override fun onClick() {
        super.onClick()
        LiveTalkCoordinator.init(applicationContext)
        if (isLocked) {
            unlockAndRun { handleTileClick() }
        } else {
            handleTileClick()
        }
    }

    private fun handleTileClick() {
        if (LiveTalkCoordinator.isActiveConversationOrLoading()) {
            LiveTalkCoordinator.stopActiveSession(stopCompletely = false)
            updateTileState()
            return
        }

        val launchIntent = Intent(this, AssistantLaunchActivity::class.java).apply {
            action = AssistantLaunchActivity.ACTION_ACTIVATE
            putExtra(AssistantLaunchActivity.EXTRA_TRIGGER, "quick_tile")
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            val pending = PendingIntent.getActivity(
                this,
                301,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            startActivityAndCollapse(pending)
        } else {
            @Suppress("DEPRECATION")
            startActivityAndCollapse(launchIntent)
        }
    }

    private fun updateTileState() {
        val tile = qsTile ?: return
        val mode = LiveTalkCoordinator.getAssistantMode()
        val tileLabel = getString(R.string.assistant_tile_label)
        when (mode) {
            LiveTalkCoordinator.MODE_ACTIVE_CONVERSATION,
            LiveTalkCoordinator.MODE_LOADING_MODEL -> {
                tile.state = Tile.STATE_ACTIVE
                tile.label = tileLabel
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    tile.subtitle = if (mode == LiveTalkCoordinator.MODE_LOADING_MODEL) {
                        getString(R.string.tile_subtitle_preparing)
                    } else {
                        getString(R.string.tile_subtitle_active)
                    }
                }
            }
            LiveTalkCoordinator.MODE_WAKE_LISTENING -> {
                tile.state = Tile.STATE_ACTIVE
                tile.label = tileLabel
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    tile.subtitle = getString(R.string.tile_subtitle_standby)
                }
            }
            else -> {
                tile.state = Tile.STATE_INACTIVE
                tile.label = tileLabel
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    tile.subtitle = getString(R.string.tile_subtitle_off)
                }
            }
        }
        tile.updateTile()
    }
}
