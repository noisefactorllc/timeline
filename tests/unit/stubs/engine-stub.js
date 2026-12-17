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

/** Every CanvasRenderer the stub built, so tests can reach the latest one. */
export const created = []

export class CanvasRenderer {
    constructor() {
        this.manifest = { 'test-effect': {} }
        this.pipeline = null
        this.mediaSteps = []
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
        if (this.holdRender) return new Promise(() => {})
        return new Promise(resolve => {
            setTimeout(() => {
                this.canvas.present = true
                resolve()
            }, 2)
        })
    }
}
