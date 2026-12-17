/**
 * A stand-in for the Noisemaker engine bundle, for unit tests of the
 * renderer plumbing. The real bundle loads from the CDN and needs a DOM
 * and WebGL2; these tests only need the shape of the engine's API and a
 * render() that spans awaits, the way a scene() render does.
 */

export const CDN_BASE = 'https://engine.test/1'

export function extractEffectNamesFromDsl() {
    return []
}

/**
 * The engine's scene clock, as the scene renderer reads it: `elapsed` is the
 * seconds from the clock's first tick to the tick it was handed, and a reset
 * makes the next tick the new start. `delta` clamps a backwards step to zero.
 */
export function createClock() {
    return {
        elapsed: 0,
        delta: 0,
        frame: 0,
        startTime: null,
        lastTime: null,
        tick(timeMs) {
            if (this.startTime === null) {
                this.startTime = timeMs
                this.lastTime = timeMs
                this.frame = 1
                this.delta = 0
                this.elapsed = 0
                return
            }
            const delta = (timeMs - this.lastTime) / 1000
            this.delta = delta > 0 ? delta : 0
            this.elapsed = (timeMs - this.startTime) / 1000
            this.lastTime = timeMs
            this.frame++
        },
        reset() {
            this.elapsed = 0
            this.delta = 0
            this.frame = 0
            this.startTime = null
            this.lastTime = null
        },
    }
}

/** Every CanvasRenderer the stub built, so tests can reach the latest one. */
export const created = []

export class CanvasRenderer {
    constructor() {
        this.manifest = { 'test-effect': {} }
        this.pipeline = null
        this.mediaSteps = []
        // A scene() program has a clock; a 2D program has none, and reads the
        // phase itself, so only a scene's render advances this one.
        this.isScene = false
        this._clock = createClock()
        this.loopDuration = 10
        this.uploads = []
        this.stepValues = []
        // The engine refuses some sources and reports zero dimensions.
        this.uploadResult = null
        this.canvas = {
            width: 0,
            height: 0,
            // Drives the stub frame's readiness; the composite must read the
            // canvas only while this is true.
            present: true,
            getContext() {
                return null
            },
        }
        created.push(this)
    }

    async loadManifest() {
        return this.manifest
    }

    async loadEffects() {}

    compileError = null

    async compile() {
        if (this.compileError) throw this.compileError
        this.pipeline = {
            surfaces: new Map(),
            async whenAsyncInitsSettled() {},
        }
    }

    setAudioState() {}

    /** The scene clock, on a scene() program only. */
    get clock() {
        return this.isScene ? this._clock : null
    }

    getMediaSteps() {
        return this.mediaSteps
    }

    /** Uploads a step's media source, returning the texture's real size. */
    updateTextureFromSource(texId, source, options) {
        this.uploads.push({ texId, source, options })
        if (this.uploadResult) return this.uploadResult
        return { width: source?.width ?? 0, height: source?.height ?? 0 }
    }

    applyStepParameterValues(stepParameterValues) {
        this.stepValues.push(stepParameterValues)
    }

    syncTime(phase) {
        this.syncedPhase = phase
    }

    /** The engine's scene clock covers this many seconds of one phase wrap. */
    setLoopDuration(seconds) {
        this.loopDuration = seconds
        if (!this.loopHistory) this.loopHistory = []
        this.loopHistory.push(seconds)
    }

    resize() {}

    async dispose() {}

    /** Set to hold a render open, the way an engine render that stops answering does. */
    holdRender = false

    /** One frame whose presentable moment lands after an await, like a scene render. */
    render(phase) {
        this.canvas.present = false
        this.phase = phase
        // A scene render moves the scene clock to the instant the phase is.
        if (this.isScene) this._clock.tick(phase * this.loopDuration * 1000)
        if (this.holdRender) return new Promise(() => {})
        return new Promise(resolve => {
            setTimeout(() => {
                this.canvas.present = true
                resolve()
            }, 2)
        })
    }
}
