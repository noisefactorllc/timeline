/**
 * One Noisemaker CanvasRenderer driven by the timeline instead of its own
 * clock. The timeline calls `renderAt(phase)` with an explicit engine phase
 * for every frame, so playback, scrubbing and export are frame exact.
 *
 * A program may read other canvases through `media()` steps: transitions
 * read the outgoing and incoming clips, the post chain reads the
 * composite. `setInputs()` uploads them in step order before each render.
 * Renderers always run on WebGL2, whose drawing buffer stays readable for
 * compositing and export.
 */

import {
    CanvasRenderer, CDN_BASE, extractEffectNamesFromDsl,
} from '../noisemaker/bundle.js'

// The engine's extractEffectNamesFromDsl reads the DSL with its language
// lexer, so comments and string literals already follow the language rules;
// a regex pre-pass would corrupt a string that holds // or /*.

function errorMessage(err) {
    if (!err) return 'Compile failed'
    if (typeof err === 'string') return err
    if (err.message) return err.message
    if (err.error) return String(err.error)
    if (Array.isArray(err.diagnostics) && err.diagnostics.length) {
        return err.diagnostics.map(d => d.message || String(d)).join('\n')
    }
    if (Array.isArray(err.errors) && err.errors.length) {
        return err.errors.map(d => d.message || String(d)).join('\n')
    }
    try { return JSON.stringify(err) } catch { return String(err) }
}

let manifestPromise = null

export class ProgramRenderer {
    constructor({ width, height, audioState }) {
        this.width = width
        this.height = height
        this._canvasEl = document.createElement('canvas')
        this._canvasEl.width = width
        this._canvasEl.height = height
        this.dsl = null
        this.status = 'idle'
        this.error = null
        this.mediaSteps = []
        this._sizes = []
        this._lastPhase = null
        this._renderer = new CanvasRenderer({
            canvas: this.canvas,
            width,
            height,
            basePath: CDN_BASE,
            useBundles: true,
            bundlePath: `${CDN_BASE}/effects`,
            preferWebGPU: false,
            onError: err => { this.lastRuntimeError = errorMessage(err) },
            // After a lost WebGL context the engine presents on a fresh
            // canvas, so `canvas` must follow it; the fresh pipeline also
            // needs its media() inputs' sizes applied again.
            onContextRestored: () => { this._sizes = []; this._lastPhase = null },
        })
        this._audioState = audioState
        this._ready = null
        this._loopSeconds = null
    }

    async _init() {
        if (!this._ready) {
            // Each renderer needs its own manifest; the first fetch warms the HTTP cache.
            this._ready = (async () => {
                if (manifestPromise) await manifestPromise.catch(() => {})
                const load = this._renderer.loadManifest()
                if (!manifestPromise) manifestPromise = load
                await load
                if (!this._renderer.manifest || !Object.keys(this._renderer.manifest).length) {
                    this._ready = null
                    throw new Error('The effect manifest did not load')
                }
            })()
        }
        return this._ready
    }

    /** Compile a program. Resolves to {success, error}. */
    async load(dsl) {
        // A disposed renderer has released its canvas and its WebGL2 context.
        // Compiling again would make the engine rebuild a pipeline on a fresh
        // canvas, taking a context that the pool no longer counts, so a late
        // load (a compile that outlived its entry) must not start one.
        if (this.disposed) return { success: false, error: 'The renderer was disposed' }
        this.status = 'compiling'
        this.error = null
        try {
            await this._init()
            const ids = extractEffectNamesFromDsl(dsl, this._renderer.manifest || {})
                .map(e => e.effectId)
            if (ids.length) await this._renderer.loadEffects(ids)
            await this._renderer.compile(dsl)
            await this._renderer.pipeline?.whenAsyncInitsSettled?.()
            if (this._audioState) this._renderer.setAudioState(this._audioState)
            this.mediaSteps = this._renderer.getMediaSteps?.() || []
            this._sizes = []
            this.dsl = dsl
            // A compile may rebuild the engine's state, so the loop is sent
            // again on the next render rather than assumed to have survived.
            this._loopSeconds = null
            this.status = 'ready'
            this._lastPhase = null
            return { success: true }
        } catch (err) {
            this.status = this.dsl ? 'ready' : 'error'
            this.error = errorMessage(err)
            return { success: false, error: this.error }
        }
    }

    get ready() {
        return this.status === 'ready'
    }

    /** True once dispose() released this renderer's canvas and context. */
    get disposed() {
        return this.status === 'disposed'
    }

    /**
     * The canvas the engine presents on. After a lost WebGL context the
     * engine rebuilds on a fresh canvas in the old one's place, so hosts
     * that composite, snapshot or export read this, never the element the
     * renderer was built with.
     */
    get canvas() {
        return this._renderer ? this._renderer.canvas : this._canvasEl
    }

    /**
     * True when the browser has taken this renderer's WebGL context away,
     * as it does to its oldest context when a page opens too many.
     */
    get contextLost() {
        if (!this.ready) return false
        return this.canvas.getContext('webgl2')?.isContextLost() ?? false
    }

    /** Upload input canvases into the program's media() steps, in order. */
    setInputs(sources) {
        for (let i = 0; i < this.mediaSteps.length; i++) {
            const step = this.mediaSteps[i]
            const src = sources[i] || sources[sources.length - 1]
            if (!src) continue
            let size
            try {
                // The engine reports the texture's real size, which is not
                // always the source element's width and height (a video
                // element reports its layout size, not its videoWidth), and
                // refuses a source it cannot upload with zero dimensions. No
                // texture is written in that case, so the size published for
                // the step must stay the one the texture already has.
                size = this._renderer.updateTextureFromSource(step.textureId, src, { flipY: false })
            } catch {
                // A recompile is in flight; the next frame uploads again.
                continue
            }
            if (!size || !size.width || !size.height) continue
            const previous = this._sizes[i]
            if (!previous || previous[0] !== size.width || previous[1] !== size.height) {
                this._renderer.applyStepParameterValues?.({ [`step_${step.stepIndex}`]: { imageSize: [size.width, size.height] } })
                this._sizes[i] = [size.width, size.height]
            }
        }
    }

    /**
     * Render at an engine phase (0..1). `seek` zeroes the time step so a
     * jump is not integrated by simulations.
     *
     * Returns the engine's render promise, and null when there is nothing
     * compiled to render. A program with no scene() has no await inside its
     * render, so the frame is already on the canvas when the promise returns.
     * A scene() program draws through an async path — shader compiles and GPU
     * backpressure land between the call and the frame — so hosts must await
     * the promise before they composite, snapshot or export the canvas. The
     * engine made render() async for scenes in release 1.5.
     */
    renderAt(phase, { seek = false, loopSeconds = null } = {}) {
        if (this.disposed) return null
        if (this.status !== 'ready' && !this.dsl) return null
        // The engine scales a scene() program's clock by its loop duration,
        // which is 10 s until a host sets another, and the scene renderer
        // reads that clock as its time. The phase wraps on the clip's loop,
        // so the engine's clock must cover the same span or a scene runs its
        // time at the wrong rate. A 2D program reads the phase itself and
        // does not use the clock.
        if (loopSeconds > 0 && loopSeconds !== this._loopSeconds) {
            this._loopSeconds = loopSeconds
            this._renderer.setLoopDuration?.(loopSeconds)
            // A scene renderer reads the engine's clock as its time, and the
            // clock anchors its start at the first frame it ticks. A clip can
            // be first shown at any phase — scrubbed into, or exported from the
            // middle — and anchoring there would offset every later frame by
            // that phase, so the same frame would differ between a scrub and an
            // export. Anchor at the loop's start instead: the clock then reads
            // phase × loop, the instant the frame is, in any order.
            const clock = this._renderer.clock
            if (clock) {
                clock.reset?.()
                clock.tick?.(0)
            }
        }
        if (seek || this._lastPhase === null) this._renderer.syncTime(phase)
        const done = this._renderer.render(phase)
        this._lastPhase = phase
        return done
    }

    /** Clear simulation and feedback state so the program starts fresh. */
    resetState() {
        const pipeline = this._renderer.pipeline
        if (!pipeline) return
        try {
            for (const name of pipeline.surfaces?.keys?.() || []) pipeline.clearSurface(name)
        } catch { /* nothing to clear yet */ }
        this._lastPhase = null
    }

    resize(width, height) {
        if (width === this.width && height === this.height) return
        this.width = width
        this.height = height
        this.canvas.width = width
        this.canvas.height = height
        this._renderer.resize(width, height)
        this._sizes = []
        this._lastPhase = null
    }

    async dispose() {
        // Mark it disposed before the engine tears the context down, so a load
        // that starts meanwhile refuses instead of compiling on a dying canvas.
        this.status = 'disposed'
        try {
            await this._renderer.dispose?.({ loseContext: true, resetCanvas: true })
        } catch { /* already gone */ }
        this.status = 'disposed'
    }
}
