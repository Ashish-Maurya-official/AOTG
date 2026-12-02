package com.ashish.technologies.aotg.turbo_modules.agenttools

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.os.SystemClock
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import java.util.UUID

/** A single durable slot. A new lease fences out JS and HTTP calls from a stopped run. */
class ResearchJob : JobService() {
    companion object {
        private const val JOB = 0x415752
        private const val MAX_BYTES = 20 * 1024 * 1024
        private val main = Handler(Looper.getMainLooper())
        private fun state(c: Context) = c.getSharedPreferences("research_state_v1", Context.MODE_PRIVATE)
        private fun budget(c: Context) = c.getSharedPreferences("research_budget_v1", Context.MODE_PRIVATE)
        private fun scheduler(c: Context) = requireNotNull(c.getSystemService(JobScheduler::class.java))
        @Volatile private var lease: String? = null
        private var completion: ((Boolean) -> Unit)? = null
        @Volatile internal var cancelRequests: ((String) -> Unit)? = null

        internal fun ownsModelTurn(id: String) = lease?.let { id == "research:$it" } == true

        @Synchronized fun current(c: Context): String = state(c).getString("id", "").orEmpty()

        @Synchronized fun schedule(c: Context, id: String, initial: String, expires: Long): Boolean {
            require(id.matches(Regex("[a-zA-Z0-9_-]{1,100}")) && initial.length <= 32768)
            val existing = current(c)
            if (existing.isNotEmpty() && existing != id) return false
            if (existing == id && scheduler(c).getPendingJob(JOB) != null) return true
            if (existing.isEmpty()) {
                val remaining = (expires - System.currentTimeMillis()).coerceIn(0, 1800000L)
                if (remaining == 0L) return false
                check(budget(c).edit().clear().putLong("expires", expires)
                    .putLong("deadline", SystemClock.elapsedRealtime() + remaining).commit())
                check(state(c).edit().putString("id", id).putString("checkpoint", initial).commit())
            }
            val info = JobInfo.Builder(JOB, ComponentName(c, ResearchJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true)
                .setOverrideDeadline((budget(c).getLong("expires", 0) - System.currentTimeMillis()).coerceIn(0L, 1800000L))
                .setExtras(PersistableBundle().apply { putString("id", id) }).build()
            if (scheduler(c).schedule(info) == JobScheduler.RESULT_SUCCESS) return true
            cancel(c, id)
            return false
        }

        private fun expired(c: Context): Boolean = budget(c).let {
            System.currentTimeMillis() >= it.getLong("expires", 0) ||
                SystemClock.elapsedRealtime() >= it.getLong("deadline", 0)
        }

        @Synchronized fun checkpoint(c: Context, id: String, token: String, value: String): String {
            check(lease == token && current(c) == id) { "Research stopped" }
            if (value.isEmpty()) return requireNotNull(state(c).getString("checkpoint", null))
            require(value.length <= 650000)
            check(state(c).edit().putString("checkpoint", value).commit())
            val quota = budget(c)
            return if (expired(c) || quota.getInt("bytes", 0) >= MAX_BYTES ||
                quota.getInt("requests", 0) >= 250) "exhausted" else ""
        }

        // Reserve in chunks before reading. Interrupted transfers keep their reservation.
        @Synchronized fun reserve(c: Context, token: String, bytes: Int): Int {
            check(lease == token && !expired(c))
            val quota = budget(c)
            val used = quota.getInt("bytes", 0)
            check(used < MAX_BYTES)
            if (bytes == 0) {
                val count = quota.getInt("requests", 0)
                check(count < 250)
                check(quota.edit().putInt("requests", count + 1).commit())
                return 0
            }
            val grant = minOf(bytes, MAX_BYTES - used)
            check(quota.edit().putInt("bytes", used + grant).commit())
            return grant
        }

        @Synchronized fun finish(c: Context, id: String, token: String, retry: Boolean): Boolean {
            if (lease != token || current(c) != id) return false
            val again = retry && !expired(c)
            if (!again) check(state(c).edit().clear().commit())
            val callback = completion
            invalidateLease()
            main.post { callback?.invoke(again) }
            return true
        }

        @Synchronized fun cancel(c: Context, id: String): Boolean {
            if (id.isNotEmpty() && current(c) != id) return false
            invalidateLease()
            check(state(c).edit().clear().commit())
            scheduler(c).cancel(JOB)
            return true
        }

        @Synchronized private fun invalidateLease() {
            lease?.let {
                val owner = "research:$it"
                cancelRequests?.invoke(owner)
                com.ashish.technologies.aotg.turbo_modules.llm.LLMModule.activeInstance?.let { model ->
                    if (model.ownsAgentSession(owner)) {
                        model.cancelAgentGeneration(owner)
                        model.releaseAgentSessionAfterService(owner)
                    }
                }
            }
            lease = null
            completion = null
        }
    }

    private val host get() = (application as ReactApplication).reactHost
    private var listener: ReactInstanceEventListener? = null
    private var activeToken: String? = null
    private var activeId: String? = null
    private var watchdog: Runnable? = null

    private fun detach() {
        listener?.let { host?.removeReactInstanceEventListener(it) }
        listener = null
        watchdog?.let(main::removeCallbacks)
        watchdog = null
        synchronized(Companion) { if (lease == activeToken) invalidateLease() }
        activeToken = null
        activeId = null
    }

    override fun onStartJob(params: JobParameters): Boolean {
        val id = params.extras.getString("id") ?: return false
        val reactHost = host ?: return false
        detach()
        val token = UUID.randomUUID().toString()
        synchronized(Companion) {
            if (current(this) != id) return false
            lease = token
            activeToken = token
            activeId = id
            completion = { retry -> if (activeToken == token) { detach(); jobFinished(params, retry) } }
        }
        fun launch(context: ReactContext) {
            main.post {
                if (lease != token) return@post
                runCatching {
                    HeadlessJsTaskContext.getInstance(context).startTask(HeadlessJsTaskConfig(
                        "AOTGBackgroundResearch", Arguments.createMap().apply {
                            putString("id", id)
                            putString("lease", token)
                        }, 240000L, true))
                }.onFailure { finish(this, id, token, true) }
            }
        }
        watchdog = Runnable { finish(this, id, token, true) }.also { main.postDelayed(it, 225000L) }
        val context = reactHost.currentReactContext
        if (context != null) launch(context) else {
            listener = object : ReactInstanceEventListener {
                override fun onReactContextInitialized(context: ReactContext) {
                    reactHost.removeReactInstanceEventListener(this)
                    launch(context)
                }
            }.also { reactHost.addReactInstanceEventListener(it) }
            runCatching { reactHost.start() }.onFailure { finish(this, id, token, true) }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        val id = params.extras.getString("id")
        if (activeId != id) return false
        detach()
        return current(this) == id
    }

    override fun onDestroy() {
        detach()
        super.onDestroy()
    }
}
