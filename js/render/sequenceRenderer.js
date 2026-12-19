/**
 * Renders one frame of a sequence: every visible layer at its local time,
 * transitions through their DSL mixers, a 2D composite of the layers in
 * track order with each clip's opacity and blend mode, then the
 * sequence's post chain over the composite. Nested sequences render the
 * same way into their own composite and become a layer of their parent.
 * Text, image and video clips draw through the graphics renderer.
 *
 * A program clip that reads `media()` reads the composite of the tracks
 * beneath it, the way the post chain reads the whole frame, so a program
 * can run a title or a logo through its effects.
 *
 * Audio analysis is fed once per frame at the root sequence's time, so
 * every program, nested or not, and the post chain read the same values.
 *
 * Every program frame is awaited before its canvas is composited. A program
 * with no scene() renders synchronously, so the await costs one microtask;
 * a scene() program draws through an async path and needs the wait, or the
 * composite would take the previous frame's canvas. Only one frame renders
 * at a time: preview drops a frame while one is in flight, and an exact
 * frame waits for the one in flight.
 */

import { activeLayers, upcoming } from '../model/evaluate.js'
import { isGraphic } from '../model/project.js'
import { ownEntry } from '../model/normalize.js'
import { keyValue } from '../model/automation.js'
import { loopPhase } from '../model/time.js'
import { transitionPreset } from '../data/presets.js'

const MAX_DEPTH = 4

const COMPOSITE_OPS = {
    normal: 'source-over',
    add: 'lighter',
    screen: 'screen',
    multiply: 'multiply',
    overlay: 'overlay',
    lighten: 'lighten',
    darken: 'darken',
    difference: 'difference',
    exclusion: 'exclusion',
    'color-dodge': 'color-dodge',
    'color-burn': 'color-burn',
    'hard-light': 'hard-light',
    'soft-light': 'soft-light',
    hue: 'hue',
    saturation: 'saturation',
    color: 'color',
    luminosity: 'luminosity',
}

const ease = x => (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, x)))) / 2

/**
 * How long one preview frame may take. A frame that outlasts this is dropped
 * rather than awaited: the engine's render for a scene() program can stop
 * answering, and a frame that is never awaited again would leave the preview
 * stale for the rest of the session. The bound is far above any frame the
 * preview draws, including a software-rendered one.
 */
const PREVIEW_TIMEOUT_MS = 30_000
const EXPIRED = Symbol('expired')

export function presentPreviewFrame(request, { draw, onDrawn, setCompiling, onDropped }) {
    return request.then(result => {
        if (!result) {
            onDropped()
            return null
        }
        draw(result.canvas)
        onDrawn()
        setCompiling(result.missing > 0)
        return result
    })
}

/**
 * A clip's opacity and, for a program or nested sequence, its placement at
 * a local time: its own values or its keys. Graphics place themselves.
 */
function layerOf(clip, localTime, canvas, fade = 1) {
    const t = localTime - (clip.offset || 0)
    const keys = clip.keys || {}
    const layer = { canvas, opacity: keyValue(keys.opacity, t, clip.opacity ?? 1) * fade, blend: clip.blend }
    if (!isGraphic(clip)) {
        const x = keyValue(keys.x, t, clip.x ?? 0.5)
        const y = keyValue(keys.y, t, clip.y ?? 0.5)
        const scale = keyValue(keys.scale, t, clip.scale ?? 1)
        const rotation = keyValue(keys.rotation, t, clip.rotation ?? 0)
        if (x !== 0.5 || y !== 0.5 || scale !== 1 || rotation !== 0) layer.transform = { x, y, scale, rotation }
    }
    return layer
}

export function transitionDsl(transition) {
    return transition.dsl && transition.dsl.trim() ? transition.dsl : transitionPreset(transition.preset).dsl
}

export class SequenceRenderer {
    constructor({ pool, audio, getProject, graphics, previewTimeoutMs = PREVIEW_TIMEOUT_MS }) {
        this.pool = pool
        this.audio = audio
        this.getProject = getProject
        this.graphics = graphics
        this.previewTimeoutMs = previewTimeoutMs
        this.composites = new Map()
        this.lastMissing = 0
        this.dropped = 0
        this.exporting = false
        this._rendering = null
    }

    _composite(path) {
        let entry = this.composites.get(path)
        const { width, height } = this.pool
        if (!entry) {
            const canvas = document.createElement('canvas')
            const ctx = canvas.getContext('2d', { alpha: false })
            entry = { canvas, ctx }
            this.composites.set(path, entry)
        }
        if (entry.canvas.width !== width || entry.canvas.height !== height) {
            entry.canvas.width = width
            entry.canvas.height = height
        }
        return entry
    }

    _black() {
        return this._composite('__black').canvas
    }

    /**
     * Render a frame for preview. Programs still compiling are skipped.
     * Returns null, and draws nothing, while another preview frame is in
     * flight; the caller marks the frame dirty and the next tick retries.
     * A frame the engine does not finish within the bound returns null the
     * same way, so one stalled render cannot hold the slot.
     */
    renderFrame(seq, t, { seek = false } = {}) {
        if (this._rendering) return Promise.resolve(null)
        const run = this._preview(seq, t, seek)
        return this._slot(this._bounded(run))
    }

    /**
     * `run`, or a dropped frame once its bound expires. A preview frame holds
     * the one-frame slot until it settles, so an engine render that never
     * answers would stop the preview from ever drawing again. On expiry the
     * frame is dropped and every renderer's state is reset, so a late write
     * from the abandoned render cannot pass for the frame that replaces it.
     */
    async _bounded(run) {
        const settled = run.then(result => result, () => null)
        let timer
        const expired = new Promise(resolve => { timer = setTimeout(resolve, this.previewTimeoutMs, EXPIRED) })
        const result = await Promise.race([settled, expired])
        clearTimeout(timer)
        if (result !== EXPIRED) return result
        // The engine did not answer for this frame. Drop its renderer so the
        // frame that replaces this one compiles a fresh one, instead of waiting
        // again on a render that no longer returns.
        const stalled = this._inflight
        this._inflight = null
        this.pool.resetAll()
        if (stalled) this.pool.discard(stalled)
        this.lastMissing = 0
        this.dropped++
        return null
    }

    async _preview(seq, t, seek) {
        this.pool.beginFrame()
        this.audio.feed(seq, t)
        const ctx = { mode: 'render', seek, missing: 0, rootFps: seq.fps, exact: false }
        const canvas = await this._renderSeq(seq, t, 'root', 0, ctx)
        this.lastMissing = ctx.missing
        return { canvas, missing: ctx.missing }
    }

    /**
     * Render a frame with every program compiled first: export uses this,
     * so no frame is ever missing a layer. The pool adds renderers past its
     * capacity when the frame needs them, and the frame fails rather than
     * draw without a layer whose WebGL context the browser took away.
     * Waits for a preview frame still in flight before it starts.
     */
    async renderFrameExact(seq, t, { seek = false } = {}) {
        while (this._rendering) await this._rendering.catch(() => {})
        const run = (async () => {
            await this.prepareFrame(seq, t, undefined, { exact: true })
            this.audio.feed(seq, t)
            const ctx = { mode: 'render', seek, missing: 0, rootFps: seq.fps, exact: true, time: t }
            const canvas = await this._renderSeq(seq, t, 'root', 0, ctx)
            return { canvas, missing: ctx.missing }
        })()
        return this._slot(run)
    }

    /** Hold the one-frame-at-a-time slot while `run` renders. */
    _slot(run) {
        this._rendering = run
        return run.finally(() => {
            if (this._rendering === run) this._rendering = null
        })
    }

    /**
     * Compile everything the frame at `t` needs, reporting
     * onProgress(compiled, total) as each program settles. The frame's
     * renderers stay reserved until the next frame begins. An exact frame
     * gets a renderer for every layer, past the pool's capacity.
     */
    async prepareFrame(seq, t, onProgress = () => {}, { exact = false } = {}) {
        const frame = this.pool.beginFrame()
        const collect = { mode: 'collect', entries: [], assets: [], frame, missing: 0, exact }
        await this._renderSeq(seq, t, 'root', 0, collect)
        const total = collect.entries.length + collect.assets.length
        let compiled = 0
        onProgress(0, total)
        await Promise.all([
            ...collect.entries.map(e => this.pool.settle(e).then(() => onProgress(++compiled, total))),
            ...collect.assets.map(job => job.then(() => onProgress(++compiled, total))),
        ])
        return { total, missing: collect.missing }
    }

    /** Compile what plays in the next few seconds before it is needed. */
    prefetch(seq, t0, t1) {
        const { clips, transitions } = upcoming(seq, t0, t1)
        for (const clip of clips) {
            if (clip.type === 'program') this.pool.acquire(`root/${clip.id}`, clip.dsl, { priority: 2 })
            else if (isGraphic(clip)) this.graphics?.prefetch(clip)
        }
        for (const transition of transitions) {
            if (transition.from && transition.to) {
                this.pool.acquire(`root/${transition.id}`, transitionDsl(transition), { priority: 2 })
            }
        }
    }

    _entry(key, dsl, ctx, priority = 0) {
        const entry = this.pool.acquire(key, dsl, { priority, grow: !!ctx.exact })
        if (!entry) {
            ctx.missing++
            return null
        }
        if (ctx.mode === 'collect') {
            entry.reservedFrame = ctx.frame
            ctx.entries.push(entry)
            return null
        }
        if (!this.pool.isReady(entry)) {
            ctx.missing++
            return null
        }
        if (ctx.exact && entry.renderer.contextLost) {
            throw new Error(`The frame at ${+ctx.time.toFixed(3)} s needs more WebGL renderers than the browser keeps open at once`)
        }
        return entry
    }

    /**
     * The canvas a clip contributes at its local time. `below()` gives the
     * composite of the layers beneath it, which a program's media() reads.
     */
    async _clipSource(clip, localTime, path, depth, ctx, seq, below) {
        if (isGraphic(clip)) {
            if (!this.graphics) return null
            if (ctx.mode === 'collect') {
                ctx.assets.push(this.graphics.prepare(clip, localTime).catch(() => null))
                return null
            }
            const { width, height } = this.pool
            return this.graphics.draw(clip, localTime, `${path}/${clip.id}`, width, height, { pixel: width / seq.width, exact: ctx.exact })
        }
        if (clip.type === 'sequence') {
            const child = ownEntry(this.getProject()?.sequences, clip.sequenceId)
            if (!child || depth >= MAX_DEPTH) return null
            const d = child.duration
            let local = localTime
            if (clip.loopSequence !== false && d > 0) {
                local = ((localTime % d) + d) % d
            } else {
                local = Math.max(0, Math.min(d - 1 / child.fps, localTime))
            }
            return this._renderSeq(child, local, `${path}/${clip.id}`, depth + 1, ctx)
        }
        const entry = this._entry(`${path}/${clip.id}`, clip.dsl, ctx)
        if (!entry) return null
        const activated = this.pool.touch(entry)
        if (activated) entry.renderer.resetState()
        if (entry.renderer.mediaSteps.length && below) entry.renderer.setInputs([below()])
        await this._render(entry, loopPhase(localTime, clip.loop), { seek: ctx.seek || activated, loopSeconds: clip.loop })
        return entry.renderer.canvas
    }

    /** Await one program frame, remembering the renderer it waits on. */
    async _render(entry, phase, opts) {
        this._inflight = entry.renderer
        try {
            await entry.renderer.renderAt(phase, opts)
        } finally {
            if (this._inflight === entry.renderer) this._inflight = null
        }
    }

    /** Paint layers over black into a 2D composite. */
    _paint(comp, drawn) {
        const g = comp.ctx
        g.globalCompositeOperation = 'source-over'
        g.globalAlpha = 1
        g.fillStyle = '#000'
        g.fillRect(0, 0, comp.canvas.width, comp.canvas.height)
        const { width: W, height: H } = comp.canvas
        for (const layer of drawn) {
            if (layer.opacity <= 0) continue
            g.globalAlpha = Math.min(1, layer.opacity)
            g.globalCompositeOperation = COMPOSITE_OPS[layer.blend] || 'source-over'
            const tf = layer.transform
            if (!tf) {
                g.drawImage(layer.canvas, 0, 0, W, H)
                continue
            }
            g.save()
            g.translate(tf.x * W, tf.y * H)
            g.rotate((tf.rotation * Math.PI) / 180)
            g.scale(tf.scale, tf.scale)
            g.drawImage(layer.canvas, -W / 2, -H / 2, W, H)
            g.restore()
        }
        g.globalAlpha = 1
        g.globalCompositeOperation = 'source-over'
        return comp.canvas
    }

    async _renderSeq(seq, t, path, depth, ctx) {
        const layers = activeLayers(seq, t)
        const drawn = []
        // The layers so far, composited once per layer that asks for them.
        const belowFor = key => () => this._paint(this._composite(`${path}/${key}/below`), drawn)
        for (const layer of layers) {
            if (layer.kind === 'clip') {
                const src = await this._clipSource(layer.clip, layer.localTime, path, depth, ctx, seq, belowFor(layer.clip.id))
                if (src) drawn.push(layerOf(layer.clip, layer.localTime, src))
                continue
            }
            const { transition, progress, a, b } = layer
            if (!a || !b) {
                const side = a || b
                const src = await this._clipSource(side.clip, side.localTime, path, depth, ctx, seq, belowFor(side.clip.id))
                const fade = a ? 1 - ease(progress) : ease(progress)
                if (src) drawn.push(layerOf(side.clip, side.localTime, src, fade))
                continue
            }
            const opacity = (a.clip.opacity ?? 1) * (1 - progress) + (b.clip.opacity ?? 1) * progress
            const blend = progress < 0.5 ? a.clip.blend : b.clip.blend
            if (isGraphic(a.clip) || isGraphic(b.clip)) {
                // Graphics are see-through, so they cross-fade over the tracks beneath instead of mixing to an opaque frame.
                const srcA = await this._clipSource(a.clip, a.localTime, path, depth, ctx, seq, belowFor(a.clip.id))
                const srcB = await this._clipSource(b.clip, b.localTime, path, depth, ctx, seq, belowFor(b.clip.id))
                if (srcA) drawn.push(layerOf(a.clip, a.localTime, srcA, 1 - ease(progress)))
                if (srcB) drawn.push(layerOf(b.clip, b.localTime, srcB, ease(progress)))
                continue
            }
            const srcA = await this._clipSource(a.clip, a.localTime, path, depth, ctx, seq, belowFor(a.clip.id)) || (ctx.mode === 'render' ? this._black() : null)
            const srcB = await this._clipSource(b.clip, b.localTime, path, depth, ctx, seq, belowFor(b.clip.id)) || (ctx.mode === 'render' ? this._black() : null)
            const entry = this._entry(`${path}/${transition.id}`, transitionDsl(transition), ctx)
            if (!entry) {
                // Fall back to a plain dissolve while the transition compiles.
                if (srcA) drawn.push({ canvas: srcA, opacity: opacity, blend })
                if (srcB) drawn.push({ canvas: srcB, opacity: opacity * ease(progress), blend })
                continue
            }
            this.pool.touch(entry)
            entry.renderer.setInputs([srcA, srcB])
            await this._render(entry, Math.min(progress, 0.99999), { seek: true, loopSeconds: transition.duration })
            drawn.push({ canvas: entry.renderer.canvas, opacity, blend })
        }

        if (ctx.mode === 'collect') {
            if (seq.post?.enabled && seq.post.dsl?.trim()) this._entry(`${path}/post`, seq.post.dsl, ctx)
            return null
        }

        const comp = this._composite(path)
        this._paint(comp, drawn)

        if (seq.post?.enabled && seq.post.dsl?.trim()) {
            const entry = this._entry(`${path}/post`, seq.post.dsl, ctx)
            if (entry) {
                const activated = this.pool.touch(entry)
                entry.renderer.setInputs([comp.canvas])
                await this._render(entry, loopPhase(t, seq.post.loop || 8), { seek: ctx.seek || activated, loopSeconds: seq.post.loop || 8 })
                return entry.renderer.canvas
            }
        }
        return comp.canvas
    }
}
