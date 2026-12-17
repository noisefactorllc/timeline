import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// The real ProgramRenderer loads the engine from the CDN and needs a DOM.
// The pool only needs its load/ready/reset surface, so a stub stands in.
const STUB = `export class ProgramRenderer {
    constructor() { this.status = 'idle'; this.dsl = null }
    get ready() { return this.status === 'ready' }
    async load(dsl) {
        await new Promise(r => setTimeout(r, 1))
        if (dsl.includes('hold')) await new Promise(r => { this.release = r })
        if (dsl.includes('fail once') && !this.retried) {
            this.retried = true
            return { success: false, error: 'shader compile failed' }
        }
        this.dsl = dsl; this.status = 'ready'; return { success: true }
    }
    resetState() {}
    resize() {}
    async dispose() { this.status = 'disposed' }
}`
registerHooks({
    resolve(specifier, context, next) {
        if (specifier === './programRenderer.js' && context.parentURL?.endsWith('/js/render/pool.js')) {
            return { url: `data:text/javascript,${encodeURIComponent(STUB)}`, shortCircuit: true }
        }
        return next(specifier, context)
    },
})
const { RendererPool } = await import('../../js/render/pool.js')

async function idle(pool) {
    while ([...pool.entries.values()].some(e => e.job)) {
        await Promise.all([...pool.entries.values()].map(e => e.job).filter(Boolean))
    }
}

/** One preview frame: acquire each key, touch the ready ones, like SequenceRenderer. */
function frame(pool, keys) {
    pool.beginFrame()
    const ready = []
    for (const key of keys) {
        const entry = pool.acquire(key, `dsl ${key}`)
        if (entry && pool.isReady(entry)) {
            pool.touch(entry)
            ready.push(key)
        }
    }
    return ready
}

test('a full pool compiles two programs that come on screen in the same frame', async () => {
    const pool = new RendererPool({ capacity: 4, width: 16, height: 9 })
    // Fill the pool with programs that played earlier.
    for (const key of ['old1', 'old2', 'old3', 'old4']) {
        frame(pool, [key])
        await idle(pool)
        frame(pool, [key])
    }
    assert.equal(pool.entries.size, 4)

    // Two new programs at once, as when a cut lands on a clip with an overlay.
    let ready = []
    for (let i = 0; i < 8 && ready.length < 2; i++) {
        ready = frame(pool, ['incoming', 'overlay'])
        await idle(pool)
    }
    assert.deepEqual(ready.sort(), ['incoming', 'overlay'])
})

test('a full pool compiles three programs that come on screen in the same frame', async () => {
    const pool = new RendererPool({ capacity: 4, width: 16, height: 9 })
    for (const key of ['old1', 'old2', 'old3', 'old4']) {
        frame(pool, [key])
        await idle(pool)
        frame(pool, [key])
    }
    // Outgoing clip, incoming clip and the transition between them.
    let ready = []
    for (let i = 0; i < 8 && ready.length < 3; i++) {
        ready = frame(pool, ['outgoing', 'incoming', 'transition'])
        await idle(pool)
    }
    assert.deepEqual(ready.sort(), ['incoming', 'outgoing', 'transition'])
})

test('programs requested earlier outrank programs that played long ago', async () => {
    const pool = new RendererPool({ capacity: 3, width: 16, height: 9 })
    for (const key of ['old1', 'old2', 'old3']) {
        frame(pool, [key])
        await idle(pool)
        frame(pool, [key])
    }
    // A prefetch asks for an upcoming program; a later frame needs another new one first.
    pool.beginFrame()
    pool.acquire('upcoming', 'dsl upcoming', { priority: 2 })
    frame(pool, ['now'])
    assert.ok(pool.entries.has('upcoming'), 'the requested program was evicted before a program that played long ago')
    assert.ok(pool.entries.has('now'))
})

test('an exact frame gets a renderer past the capacity instead of losing a layer', async () => {
    const pool = new RendererPool({ capacity: 3, width: 16, height: 9 })
    const frameNumber = pool.beginFrame()
    // Every renderer is reserved by the frame being prepared.
    for (const key of ['a', 'b', 'c']) pool.acquire(key, `dsl ${key}`).reservedFrame = frameNumber
    assert.equal(pool.acquire('post', 'dsl post'), null, 'the preview goes without a layer when every renderer is busy')
    const post = pool.acquire('post', 'dsl post', { grow: true })
    assert.ok(post, 'the exact frame got no renderer for its fourth layer')
    assert.equal(pool.entries.size, 4)
    await pool.settle(post)
    assert.ok(pool.isReady(post))
    // A later frame recycles instead of growing again.
    pool.beginFrame()
    assert.ok(pool.acquire('next', 'dsl next', { grow: true }))
    assert.equal(pool.entries.size, 4)
})

// A compile can fail for a reason that later passes: a lost context, a shader
// the GPU refused once, a fetch that failed. Caching that failure as final
// leaves the layer missing for the rest of the session, and a frame that needs
// it never settles. The retry must not depend on a new frame beginning: a
// paused timeline begins none.
test('a compile that failed once is asked again with no new frame, so a transient failure heals', async () => {
    const pool = new RendererPool({ capacity: 2, width: 16, height: 9 })
    pool.beginFrame()
    const dsl = 'dsl clip fail once'
    const entry = pool.acquire('clip', dsl)
    await idle(pool)
    assert.equal(pool.isReady(entry), false, 'the failed compile must not count as ready')
    assert.equal(pool.errorFor(dsl), 'shader compile failed')

    // No beginFrame() from here: only the pool's own clock can ask again.
    let ready = false
    for (let i = 0; i < 100 && !ready; i++) {
        await new Promise(r => setTimeout(r, 20))
        await idle(pool)
        ready = pool.isReady(entry)
    }
    assert.ok(ready, 'the program was never compiled again after one failure')
    assert.equal(entry.compiled, dsl)
    assert.equal(pool.errorFor(dsl), null, 'the stale error must be cleared once the compile passes')
})

// A replacement program can fail while an earlier one still draws. The layer
// keeps its prior frame, and the failed replacement must still be asked again.
test('a replacement that fails keeps the prior program drawing and is asked again', async () => {
    const pool = new RendererPool({ capacity: 2, width: 16, height: 9 })
    pool.beginFrame()
    const first = 'dsl clip'
    const entry = pool.acquire('clip', first)
    await idle(pool)
    assert.equal(entry.compiled, first)

    const replacement = 'dsl clip fail once'
    pool.beginFrame()
    pool.acquire('clip', replacement)
    await idle(pool)
    assert.equal(pool.errorFor(replacement), 'shader compile failed')
    assert.equal(entry.compiled, first, 'the prior program must keep drawing')
    assert.ok(pool.isReady(entry), 'the layer must not go missing')

    let settled = false
    for (let i = 0; i < 100 && !settled; i++) {
        await new Promise(r => setTimeout(r, 20))
        await idle(pool)
        settled = entry.compiled === replacement
    }
    assert.ok(settled, 'the failed replacement was never compiled again')
    assert.equal(pool.errorFor(replacement), null)
})

// A compile whose engine call never returns used to hold the queue: the pool
// stayed busy forever, so every later program waited behind it, the frame that
// needed it never settled and the preview froze with no error. The pool bounds
// the call, drops that renderer and compiles the program again on a fresh one.
test('a compile that never returns does not hold the queue or the frame', async () => {
    const pool = new RendererPool({ capacity: 3, width: 16, height: 9, compileTimeoutMs: 50 })
    pool.beginFrame()
    const stalled = pool.acquire('slow', 'dsl hold')
    await idle(pool)
    assert.equal(pool.isReady(stalled), false, 'a stalled compile must not count as ready')
    assert.match(pool.errorFor('dsl hold'), /did not finish compiling/)
    assert.equal(pool.entries.has('slow'), false, 'the stalled renderer must leave the pool')
    // Its context must go at once: a renderer the pool no longer counts that
    // still holds a WebGL2 context leaks one context per timeout.
    await new Promise(r => setTimeout(r, 10))
    assert.equal(stalled.renderer.status, 'disposed', 'the stalled renderer kept its WebGL2 context')

    // A later program still compiles, and the frame that needs the program
    // asks for it again on a different renderer.
    pool.beginFrame()
    const other = pool.acquire('other', 'dsl other')
    await idle(pool)
    assert.equal(other.compiled, 'dsl other', 'a stalled compile held the queue')
    const again = pool.acquire('slow', 'dsl slow')
    assert.notEqual(again, stalled)
    await idle(pool)
    assert.equal(again.compiled, 'dsl slow', 'the program was never compiled again')
})

test('a program requested during a retry window is the one that compiles', async () => {
    const pool = new RendererPool({ capacity: 4, width: 16, height: 9 })
    pool.beginFrame()
    const entry = pool.acquire('clip', 'dsl clip fail once')
    await idle(pool)
    assert.equal(pool.errorFor('dsl clip fail once'), 'shader compile failed')

    // Hold the compile queue, so the edited program is still queued when the
    // retry falls due.
    pool.beginFrame()
    const holder = pool.acquire('other', 'dsl hold')
    await new Promise(r => setTimeout(r, 20))
    const edited = 'dsl edited'
    pool.acquire('clip', edited)
    await new Promise(r => setTimeout(r, 600))

    assert.equal(entry.wanted, edited, 'the retry replaced the requested program')
    holder.renderer.release?.()
    await idle(pool)
    assert.equal(entry.compiled, edited, 'the edited program must be what compiles')
})
