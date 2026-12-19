import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'

// The real ProgramRenderer loads the engine from the CDN; the stub's
// render() spans an await, the way the engine renders a scene() program
// since release 1.5. Every canvas in this file is a plain object with a
// 2d context stub, so no DOM and no WebGL are needed.
const STUB = pathToFileURL(new URL('./stubs/engine-stub.js', import.meta.url).pathname).href
registerHooks({
    resolve(specifier, context, next) {
        if (specifier === '../noisemaker/bundle.js' && context.parentURL?.endsWith('/js/render/programRenderer.js')) {
            return { url: STUB, shortCircuit: true }
        }
        return next(specifier, context)
    },
})

// ProgramRenderer and the sequence renderer build canvases at construct
// time, so the stub document must exist before they are imported.
const draws = []
function fake2d(canvas) {
    return {
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        fillStyle: '',
        fillRect() {},
        drawImage(src) {
            draws.push({ src, settled: typeof src?.present === 'boolean' ? src.present : undefined })
        },
        save() {},
        restore() {},
        translate() {},
        rotate() {},
        scale() {},
    }
}
globalThis.document = {
    createElement() {
        return {
            width: 0,
            height: 0,
            getContext(kind) {
                return kind === '2d' ? fake2d(this) : null
            },
        }
    },
}

const { ProgramRenderer } = await import('../../js/render/programRenderer.js')
const { SequenceRenderer, presentPreviewFrame } = await import('../../js/render/sequenceRenderer.js')
const { RendererPool } = await import('../../js/render/pool.js')
const { created } = await import('./stubs/engine-stub.js')

function sequence() {
    return {
        name: 'main',
        fps: 30,
        width: 320,
        height: 180,
        duration: 1,
        tracks: [{
            hidden: false,
            transitions: [],
            clips: [{ id: 'p1', type: 'program', dsl: 'osc().out(o0)', start: 0, duration: 1, offset: 0, loop: 1 }],
        }],
    }
}

test('renderAt returns the engine render promise, present only after it settles', async () => {
    const before = created.length
    const pr = new ProgramRenderer({ width: 64, height: 36 })
    assert.equal(pr.renderAt(0), null, 'nothing compiled, nothing renders')

    const loaded = await pr.load('osc().out(o0)')
    assert.equal(loaded.success, true)
    const engine = created[created.length - 1]
    assert.equal(created.length, before + 1)

    const done = pr.renderAt(0.25)
    assert.equal(typeof done?.then, 'function', 'renderAt hands back the engine render promise')
    assert.equal(engine.canvas.present, false, 'the frame is not on the canvas yet')
    await done
    assert.equal(engine.canvas.present, true, 'awaiting the promise lands on the rendered frame')
})

test('a compile failure in the engine error-object shape surfaces its messages', async () => {
    const pr = new ProgramRenderer({ width: 64, height: 36 })
    const engine = created[created.length - 1]
    engine.compileError = {
        code: 'ERR_VOLUME_ATLAS_SIZE',
        errors: [{ message: 'volume() on surface o3 needs volumeSize 64', surface: 'o3', volumeSize: 64 }],
    }
    const loaded = await pr.load('scene(scene(mesh())).volume().out(o0)')
    assert.equal(loaded.success, false)
    assert.match(pr.error, /volume\(\) on surface o3 needs volumeSize 64/, 'the engine message shows')
    assert.doesNotMatch(pr.error, /^\{/, 'no raw JSON object reaches the user')

    engine.compileError = null
    assert.equal((await pr.load('osc().out(o0)')).success, true, 'a later compile without the failure recovers')
})

test('an exact frame composites a program canvas only after its render settles', async () => {
    draws.length = 0
    const pool = new RendererPool({ capacity: 4, width: 320, height: 180 })
    const seq = sequence()
    const seqRenderer = new SequenceRenderer({
        pool,
        audio: { feed() {} },
        getProject: () => ({ sequences: {} }),
        graphics: null,
    })

    const { canvas, missing } = await seqRenderer.renderFrameExact(seq, 0.5)
    assert.equal(missing, 0)
    assert.ok(canvas)

    const engine = created[created.length - 1]
    assert.equal(engine.phase, 0.5, 'the program rendered at the exact phase')
    const programDraws = draws.filter(d => typeof d.settled === 'boolean')
    assert.ok(programDraws.length > 0, 'the composite drew the program canvas')
    assert.equal(engine.canvas.present, true)
    for (const d of programDraws) {
        assert.equal(d.settled, true, 'every composite read of a program canvas saw the settled frame')
    }
})

test('the preview tick draws a settled scene frame and marks a dropped frame dirty', async () => {
    // The request settles after the frame becomes presentable, the way an
    // engine render of a scene() program does.
    let present = null
    const canvas = { present: false }
    const request = new Promise(resolve => {
        present = () => {
            canvas.present = true
            resolve({ canvas, missing: 0 })
        }
    })
    const calls = []
    const presented = presentPreviewFrame(request, {
        draw: c => calls.push(['draw', c.present]),
        onDrawn: () => calls.push(['drawn']),
        setCompiling: compiling => calls.push(['compiling', compiling]),
        onDropped: () => calls.push(['dropped']),
    })
    assert.equal(calls.length, 0, 'nothing draws before the render settles')
    present()
    await presented
    assert.deepEqual(calls, [['draw', true], ['drawn'], ['compiling', false]])

    const droppedCalls = []
    await presentPreviewFrame(Promise.resolve(null), {
        draw: () => droppedCalls.push('draw'),
        onDrawn: () => droppedCalls.push('drawn'),
        setCompiling: () => droppedCalls.push('compiling'),
        onDropped: () => droppedCalls.push('dropped'),
    })
    assert.deepEqual(droppedCalls, ['dropped'], 'a dropped frame redraws on the next tick and draws nothing')
})

test('a media step publishes the engine-reported texture size, and none for a refused upload', async () => {
    const pr = new ProgramRenderer({ width: 64, height: 36 })
    const engine = created[created.length - 1]
    engine.mediaSteps = [{ textureId: 'imageTex_step_0', stepIndex: 0, uniform: 'imageTex', effect: 'synth/media' }]
    assert.equal((await pr.load('search synth\nmedia().out(o0)')).success, true)

    // The engine returns the uploaded texture's real size. It need not equal
    // the source's own width and height: a video element reports its
    // layout width, not its videoWidth.
    const src = { width: 64, height: 36 }
    engine.uploadResult = { width: 32, height: 18 }
    pr.setInputs([src])
    assert.deepEqual(engine.stepValues, [{ step_0: { imageSize: [32, 18] } }], 'the returned size is published')
    assert.deepEqual(engine.uploads[0].options, { flipY: false })

    // A refused source (zero dimensions) writes no texture, so a size must
    // not be published for it; the texture keeps the size already published.
    engine.uploadResult = { width: 0, height: 0 }
    pr.setInputs([{ width: 0, height: 0 }])
    assert.equal(engine.stepValues.length, 1, 'a refused upload publishes no imageSize')

    engine.uploadResult = { width: 32, height: 18 }
    pr.setInputs([src])
    assert.equal(engine.stepValues.length, 1, 'an unchanged texture size is not republished')

    engine.uploadResult = { width: 48, height: 27 }
    pr.setInputs([src])
    assert.deepEqual(engine.stepValues[1], { step_0: { imageSize: [48, 27] } }, 'a new texture size is published')
})

test('preview drops a frame while another preview frame is in flight', async () => {
    draws.length = 0
    const pool = new RendererPool({ capacity: 4, width: 320, height: 180 })
    const seq = sequence()
    const seqRenderer = new SequenceRenderer({
        pool,
        audio: { feed() {} },
        getProject: () => ({ sequences: {} }),
        graphics: null,
    })

    // Compile the program first, the way a settled preview frame has.
    await seqRenderer.renderFrame(seq, 0)
    assert.equal(await pool.settle(pool.entries.get('root/p1')), true)

    const first = seqRenderer.renderFrame(seq, 0.1)
    assert.equal(await seqRenderer.renderFrame(seq, 0.4), null, 'a frame in flight drops the second preview frame')
    const result = await first
    assert.equal(result.missing, 0)

    // Once the frame settles, the next one renders again.
    const next = await seqRenderer.renderFrame(seq, 0.7)
    assert.equal(next.missing, 0)
})

test('a preview frame the engine never finishes is dropped, not awaited forever', async () => {
    const pool = new RendererPool({ capacity: 4, width: 320, height: 180 })
    const seq = sequence()
    const seqRenderer = new SequenceRenderer({
        pool,
        audio: { feed() {} },
        getProject: () => ({ sequences: {} }),
        graphics: null,
        previewTimeoutMs: 60,
    })

    await seqRenderer.renderFrame(seq, 0)
    assert.equal(await pool.settle(pool.entries.get('root/p1')), true, 'the program compiled')
    const stalled = pool.entries.get('root/p1').renderer
    const enginesBefore = created.length
    for (const engine of created) engine.holdRender = true

    const outcome = await Promise.race([
        seqRenderer.renderFrame(seq, 0.5).then(result => (result === null ? 'dropped' : 'drawn')),
        new Promise(resolve => setTimeout(resolve, 2000, 'still waiting')),
    ])
    assert.equal(outcome, 'dropped', 'a render that never settles drops the frame instead of holding the slot')
    assert.equal(seqRenderer._rendering, null, 'the one-frame slot is free for the next frame')
    assert.equal(pool.entries.has('root/p1'), false, 'the stalled renderer left the pool')
    assert.equal(stalled.disposed, true, 'the stalled renderer released its context')

    // The frame after the dropped one compiles a fresh renderer and renders.
    for (const engine of created) engine.holdRender = false
    const compiling = await seqRenderer.renderFrame(seq, 0.7)
    assert.equal(compiling.missing, 1, 'the frame reports the layer that is still compiling')
    assert.equal(await pool.settle(pool.entries.get('root/p1')), true, 'the fresh renderer compiled')
    assert.equal(created.length > enginesBefore, true, 'a fresh engine replaced the stalled one')
    const next = await seqRenderer.renderFrame(seq, 0.8)
    assert.equal(next.missing, 0, 'the preview renders again')
})

/** The engine a pool entry renders through. */
function engineOf(pool, key) {
    const entry = pool.entries.get(key)
    return created.find(e => e.canvas === entry?.renderer.canvas) || null
}

test('a program clip tells the engine the loop its phase wraps on', async () => {
    const pool = new RendererPool({ capacity: 4, width: 320, height: 180 })
    const seq = sequence()
    seq.tracks[0].clips[0].loop = 4
    seq.tracks[0].clips[0].duration = 4
    const seqRenderer = new SequenceRenderer({
        pool,
        audio: { feed() {} },
        getProject: () => ({ sequences: {} }),
        graphics: null,
    })

    await seqRenderer.renderFrameExact(seq, 1.5)
    const engine = engineOf(pool, 'root/p1')
    // The engine's scene clock spans its loop duration, 10 s unless a host
    // sets another, and a scene renderer reads that clock as its time. The
    // phase wraps on the clip's loop, so the clock must span the same loop.
    assert.equal(engine.loopDuration, 4, 'the engine clock spans the clip loop')
    assert.equal(engine.phase, 0.375, 'the phase is the local time within that loop')
})

test('a post chain tells the engine the loop its phase wraps on', async () => {
    const pool = new RendererPool({ capacity: 4, width: 320, height: 180 })
    const seq = sequence()
    seq.post = { enabled: true, dsl: 'osc().out(o0)', loop: 2 }
    const seqRenderer = new SequenceRenderer({
        pool,
        audio: { feed() {} },
        getProject: () => ({ sequences: {} }),
        graphics: null,
    })

    await seqRenderer.renderFrameExact(seq, 3)
    const engine = engineOf(pool, 'root/post')
    assert.equal(engine.loopDuration, 2, 'the engine clock spans the post loop')
    assert.equal(engine.phase, 0.5, 'the phase is the time within that loop')
})

test('a scene clock reads the frame instant, not the first frame shown', async () => {
    const pr = new ProgramRenderer({ width: 64, height: 36 })
    const engine = created[created.length - 1]
    engine.isScene = true
    const dsl = 'search synth\nscene(camera(fov: 60), mesh("sphere")).out(o0)'
    assert.equal((await pr.load(dsl)).success, true)
    await pr.renderAt(0.75, { loopSeconds: 4 })
    assert.equal(engine.clock.elapsed, 3, 'a 0.75 phase of a 4 s loop is 3 s into the scene')
    await pr.renderAt(0.25, { loopSeconds: 4 })
    assert.equal(engine.clock.elapsed, 1, 'a later frame at 0.25 is 1 s into the scene')
    await pr.renderAt(0.75, { loopSeconds: 4 })
    assert.equal(engine.clock.elapsed, 3, 'the frame at 0.75 renders the same instant again')
})

test('a 2D program has no scene clock to move', async () => {
    const pr = new ProgramRenderer({ width: 64, height: 36 })
    const engine = created[created.length - 1]
    assert.equal((await pr.load('osc().out(o0)')).success, true)
    await pr.renderAt(0.75, { loopSeconds: 4 })
    assert.equal(engine.phase, 0.75, 'the 2D program reads the phase itself')
    assert.equal(engine.clock, null, 'the engine gives a 2D program no clock')
})

test('a reloaded program sends its loop again before it renders', async () => {
    const pr = new ProgramRenderer({ width: 64, height: 36 })
    const engine = created[created.length - 1]
    assert.equal((await pr.load('osc().out(o0)')).success, true)
    await pr.renderAt(0.25, { loopSeconds: 4 })
    // A compile may rebuild the engine's state, so a second load at the same
    // loop must send it again rather than trust the value it cached before.
    assert.equal((await pr.load('osc().out(o0)')).success, true)
    await pr.renderAt(0.5, { loopSeconds: 4 })
    assert.deepEqual(engine.loopHistory, [4, 4], 'each load is followed by its loop')
})

test('a transition tells the engine the loop its phase wraps on', async () => {
    const pool = new RendererPool({ capacity: 6, width: 320, height: 180 })
    const seq = sequence()
    const clip = (id, start) => ({ id, type: 'program', dsl: 'osc().out(o0)', start, duration: 2, offset: 0, loop: 8 })
    seq.tracks[0].clips = [clip('a', 0), clip('b', 2)]
    seq.tracks[0].transitions = [{ id: 't1', from: 'a', to: 'b', duration: 1, dsl: 'osc().out(o0)' }]
    const seqRenderer = new SequenceRenderer({
        pool,
        audio: { feed() {} },
        getProject: () => ({ sequences: {} }),
        graphics: null,
    })

    // The transition spans 1.5 s to 2.5 s; its phase runs over that span.
    await seqRenderer.renderFrameExact(seq, 2)
    const engine = engineOf(pool, 'root/t1')
    assert.equal(engine.loopDuration, 1, 'the engine clock spans the transition')
    assert.equal(engine.phase, 0.5, 'the phase is the progress through the transition')
})

test('a nested sequence clip whose id names an object property renders nothing', async () => {
    draws.length = 0
    const pool = new RendererPool({ capacity: 4, width: 320, height: 180 })
    const seq = sequence()
    seq.tracks[0].clips = [{
        id: 'n1', type: 'sequence', sequenceId: 'constructor', start: 0, duration: 1, offset: 0, loopSequence: true,
    }]
    const seqRenderer = new SequenceRenderer({
        pool,
        audio: { feed() {} },
        getProject: () => ({ sequences: { main: seq }, media: {} }),
        graphics: null,
    })
    const { canvas, missing } = await seqRenderer.renderFrameExact(seq, 0.5)
    assert.ok(canvas)
    assert.equal(missing, 0)
    assert.deepEqual(draws, [])
})
