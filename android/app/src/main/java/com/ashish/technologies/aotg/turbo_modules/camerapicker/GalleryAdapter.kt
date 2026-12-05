package com.ashish.technologies.aotg.turbo_modules.camerapicker

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.graphics.Bitmap
import android.graphics.Outline
import android.net.Uri
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.animation.AccelerateDecelerateInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.recyclerview.widget.RecyclerView
import com.ashish.technologies.aotg.R

data class MediaItem(
    val id: Long,
    val uri: Uri,
    val dateAdded: Long,
    val isVideo: Boolean,
    val duration: Long = 0L,
    var bitmap: Bitmap? = null
)

class GalleryAdapter(
    private val onItemClick: (MediaItem) -> Unit
) : RecyclerView.Adapter<GalleryAdapter.GalleryViewHolder>() {

    val items = mutableListOf<MediaItem>()

    private val roundedOutlineProvider = object : ViewOutlineProvider() {
        override fun getOutline(view: View, outline: Outline) {
            val radius = view.resources.displayMetrics.density * 8f
            outline.setRoundRect(0, 0, view.width, view.height, radius)
        }
    }

    fun addItems(newItems: List<MediaItem>) {
        val start = items.size
        items.addAll(newItems)
        notifyItemRangeInserted(start, newItems.size)
    }

    fun clearItems() {
        val count = items.size
        if (count > 0) {
            items.clear()
            notifyItemRangeRemoved(0, count)
        }
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): GalleryViewHolder {
        val view = LayoutInflater.from(parent.context)
            .inflate(R.layout.item_gallery_media, parent, false)
        return GalleryViewHolder(view)
    }

    override fun onBindViewHolder(holder: GalleryViewHolder, position: Int) {
        holder.bind(items[position])
    }

    override fun onViewRecycled(holder: GalleryViewHolder) {
        super.onViewRecycled(holder)
        holder.clear()
    }

    override fun getItemCount(): Int = items.size

    inner class GalleryViewHolder(itemView: View) : RecyclerView.ViewHolder(itemView) {

        private val cardContainer: FrameLayout = itemView.findViewById(R.id.cardContainer)
        private val imgMedia: ImageView = itemView.findViewById(R.id.imgMedia)
        private val imgPlayIcon: ImageView = itemView.findViewById(R.id.imgPlayIcon)
        private var pulseAnimator: ObjectAnimator? = null

        fun bind(item: MediaItem) {
            stopPulse()

            if (item.bitmap != null) {
                imgMedia.setImageBitmap(item.bitmap)
                imgMedia.alpha = 1f
                cardContainer.alpha = 1f
                imgMedia.scaleType = ImageView.ScaleType.CENTER_CROP
                cardContainer.clipToOutline = true
                cardContainer.outlineProvider = roundedOutlineProvider
            } else {
                imgMedia.setImageBitmap(null)
                imgMedia.alpha = 0f
                cardContainer.alpha = 0.5f
                startPulse()
            }

            imgPlayIcon.visibility = if (item.isVideo) View.VISIBLE else View.GONE
            itemView.setOnClickListener { onItemClick(item) }
        }

        fun clear() {
            imgMedia.setImageBitmap(null)
            stopPulse()
            cardContainer.animate().cancel()
        }

        private fun startPulse() {
            pulseAnimator = ObjectAnimator.ofFloat(cardContainer, "alpha", 0.5f, 1.0f).apply {
                duration = 800
                repeatCount = ValueAnimator.INFINITE
                repeatMode = ValueAnimator.REVERSE
                interpolator = AccelerateDecelerateInterpolator()
                start()
            }
        }

        private fun stopPulse() {
            pulseAnimator?.cancel()
            pulseAnimator = null
        }
    }
}
