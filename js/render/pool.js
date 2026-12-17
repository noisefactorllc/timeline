/**
 * A pool of program renderers, one WebGL2 context each.
 *
 * Browsers keep only a handful of WebGL contexts alive per page, so the
 * timeline never creates one per clip. Each on-screen clip, transition and
 * post chain borrows a renderer keyed by its instance; renderers that
 * were not used in the current frame are recycled for new keys, least
 * recently used first. Compiles run one at a time, the frame's own needs
 * before lookahead. The capacity bounds the preview; an exact frame
 * (export and snapshot) adds renderers past it rather than lose a layer.
 */

import { ProgramRenderer } from './programRenderer.js'

/** Delay before asking again for a failed compile, doubling to a ceiling. */
const FIRST_RETRY_MS = 400
const MAX_RETRY_MS = 5000

/**
 * A compile whose engine call never returns holds the whole queue: every
 * later program waits behind it, the frame that needs it never settles and
 * the preview freezes with no error. Bound the call, and drop that entry on
 * a timeout so the next frame compiles the program on a fresh renderer.
 */
const COMPILE_TIMEOUT_MS = 60_000

/** Marks the timeout that wins the race in `_load`. */
const STALLED = Symbol('stalled')

const errorText = err => err?.message || String(err || 'Compile failed')

export class RendererPool {
    constructor({ capacity = 12, width, height, audioState, compileTimeoutMs = COMPILE_TIMEOUT_MS }) {
        this.capacity = capacity
        this.width = width
        this.height = height
        this.audioState = audioState
        this.compileTimeoutMs = compileTimeoutMs
        this.entries = new Map()
        this.frame = 0
        this.dslErrors = new Map()
        this._queue = []
        this._busy = false
        this.compiledListeners = new Set()
    }

    /** Start a new frame; entries used before it become recyclable. */
    beginFrame() {
        this.frame++
        return this.frame
    }

    /**
     * The least recently used or requested entry not needed this frame.
     * A program still compiling has never been used, so its request is
     * what keeps it from being the next eviction.
     */
    _evictable() {
        const recency = entry => Math.max(entry.lastUsed, entry.requestedFrame)
        let victim = null
        for (const entry of this.entries.values()) {
            if (entry.lastUsed >= this.frame || entry.requestedFrame >= this.frame || entry.reservedFrame >= this.frame || entry.pinned) continue
            if (!victim || recency(entry) < recency(victim)) victim = entry
        }
        return victim
    }

    /**
     * The renderer entry for `key`, compiling `dsl` if it changed.
     * Returns null when every renderer is busy this frame, unless `grow`
     * asks for a new renderer past the capacity instead.
     */
    acquire(key, dsl, { priority = 1, grow = false } = {}) {
        let entry = this.entries.get(key)
        if (!entry) {
            let renderer = null
            if (this.entries.size >= this.capacity) {
                const victim = this._evictable()
                if (victim) {
                    this.entries.delete(victim.key)
                    renderer = victim.renderer
                    renderer.resetState()
                } else if (!grow) {
                    return null
                }
            }
            if (!renderer) {
                renderer = new ProgramRenderer({ width: this.width, height: this.height, audioState: this.audioState })
            }
            renderer.resize(this.width, this.height)
            entry = { key, renderer, wanted: null, compiled: null, lastUsed: -1, requestedFrame: -1, reservedFrame: -1, job: null }
            this.entries.set(key, entry)
        }
        entry.requestedFrame = this.frame
        if (entry.wanted !== dsl) {
            if (entry.failed !== undefined && entry.failed !== dsl) entry.failed = undefined
            entry.wanted = dsl
            this._enqueue(entry, priority)
        }
        return entry
    }

    /**
     * Ask again for a program whose compile failed, on a real-time clock, so a
     * transient failure (a lost context, a shader the GPU refused once, a
     * failed fetch) heals even while the timeline is paused and no frame
     * begins. The delay doubles to a ceiling: a program with a real error is
     * not recompiled in a tight loop.
     */
    _retryLater(entry, dsl) {
        const delay = entry.retryDelay || FIRST_RETRY_MS
        entry.retryDelay = Math.min(delay * 2, MAX_RETRY_MS)
        setTimeout(() => {
            if (this.entries.get(entry.key) !== entry || entry.failed !== dsl) return
            // A newer program was asked for while the retry was pending: that
            // request is already queued, and this one is moot.
            if (entry.wanted !== dsl) return
            entry.failed = undefined
            this._enqueue(entry, 1)
        }, delay)
    }

    /** Ready to render the program it was asked for (or a previous one while recompiling). */
    isReady(entry) {
        return !!entry && entry.compiled !== null && entry.renderer.ready
    }

    /**
     * Mark an entry used this frame. Returns true when it was not used in
     * the previous frame, meaning it just came on screen.
     */
    touch(entry) {
        const activated = entry.lastUsed < this.frame - 1
        entry.lastUsed = this.frame
        return activated
    }

    _enqueue(entry, priority) {
        this._queue = this._queue.filter(item => item.entry !== entry)
        this._queue.push({ entry, priority })
        this._queue.sort((a, b) => a.priority - b.priority)
        if (!entry.job) {
            entry.job = new Promise(resolve => { entry._resolve = resolve })
        }
        this._pump()
    }

    async _pump() {
        if (this._busy) return
        this._busy = true
        while (this._queue.length) {
            const { entry } = this._queue.shift()
            if (this.entries.get(entry.key) !== entry) {
                entry._resolve?.()
                entry.job = null
                continue
            }
            const dsl = entry.wanted
            const result = await this._load(entry, dsl)
            if (result.success) {
                entry.compiled = dsl
                entry.failed = undefined
                entry.retryDelay = undefined
                this.dslErrors.delete(dsl)
            } else {
                this.dslErrors.set(dsl, result.error)
                entry.failed = dsl
                this._retryLater(entry, dsl)
            }
            if (entry.wanted === dsl) {
                entry._resolve?.()
                entry.job = null
            }
            for (const fn of this.compiledListeners) fn(entry, result)
        }
        this._busy = false
    }

    /**
     * One renderer's compile, bounded. A load that never returns would keep
     * the queue busy forever, so it loses the race: its entry leaves the pool,
     * its renderer loses its WebGL2 context at once instead of holding one
     * that the pool no longer counts, and the next frame asks again on a fresh
     * renderer. A load that rejects counts as a failed compile.
     */
    async _load(entry, dsl) {
        const run = Promise.resolve()
            .then(() => entry.renderer.load(dsl))
            .then(result => result, err => ({ success: false, error: errorText(err) }))
        let timer
        const expired = new Promise(resolve => {
            timer = setTimeout(resolve, this.compileTimeoutMs, STALLED)
        })
        const result = await Promise.race([run, expired])
        clearTimeout(timer)
        if (result !== STALLED) return result
        if (this.entries.get(entry.key) === entry) this.entries.delete(entry.key)
        // The load may never return, and its renderer holds a WebGL2 context that
        // the pool no longer counts against its capacity. Release it now: a
        // context that waits for a load that never settles is a context leak.
        entry.renderer.dispose().catch(() => {})
        return { success: false, error: 'The program did not finish compiling. It is compiled again the next time it is shown.' }
    }

    /**
     * Drop the entry that holds `renderer`: a render that stops answering
     * leaves a renderer the pool must not wait on again, so the next frame
     * compiles a fresh one. The renderer is released now, not when the
     * abandoned render settles.
     */
    discard(renderer) {
        for (const [key, entry] of this.entries) {
            if (entry.renderer !== renderer) continue
            this.entries.delete(key)
            entry.renderer.dispose().catch(() => {})
            return key
        }
        return null
    }

    /** Wait until an entry has compiled what it was last asked for. */
    async settle(entry) {
        while (entry.job) await entry.job
        return this.isReady(entry) && entry.compiled === entry.wanted
    }

    errorFor(dsl) {
        return this.dslErrors.get(dsl) || null
    }

    /** Clear every renderer's state, so each program starts fresh when next shown. */
    resetAll() {
        for (const entry of this.entries.values()) {
            entry.renderer.resetState()
            entry.lastUsed = -1
        }
    }

    resizeAll(width, height) {
        this.width = width
        this.height = height
        for (const entry of this.entries.values()) entry.renderer.resize(width, height)
    }

    /** Forget an instance key (its renderer is disposed). */
    async release(key) {
        const entry = this.entries.get(key)
        if (!entry) return
        this.entries.delete(key)
        await entry.renderer.dispose()
    }

    async disposeAll() {
        const all = [...this.entries.values()]
        this.entries.clear()
        await Promise.all(all.map(e => e.renderer.dispose()))
    }
}
