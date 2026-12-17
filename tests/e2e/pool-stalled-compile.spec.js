import { test, expect } from '@playwright/test'

// A program whose compile outlives the pool's bound leaves the pool at once and
// its renderer loses its WebGL2 context. The abandoned load must not compile on
// that renderer afterwards: the engine would rebuild a pipeline on a fresh
// canvas and take a context the pool no longer counts. The frame compiles the
// program again on a different renderer and draws it.
test('a compile that outlives the pool bound releases its context and recompiles', async ({ page }) => {
    await page.goto('/index.html')
    await page.waitForFunction(() => window.__timeline?.ready === true, null, { timeout: 180_000 })
    const result = await page.evaluate(async () => {
        const tl = window.__timeline
        await tl.actions.openDemo()
        const clip = tl.store.seq.tracks.flatMap(t => t.clips || [])
            .find(c => c.type === 'program' && (c.dsl || '').trim())
        if (!clip) return { error: 'the demo has no program clip' }
        const key = `root/${clip.id}`
        tl.actions.seek(clip.start + Math.min(0.5, clip.duration / 2))
        const pool = tl.pool
        pool.compileTimeoutMs = 200
        const wait = ms => new Promise(r => setTimeout(r, ms))
        for (let i = 0; i < 200 && !pool.isReady(pool.entries.get(key)); i++) await wait(100)
        const shown = pool.entries.get(key)
        if (!pool.isReady(shown)) return { error: 'the program never compiled' }
        // The renderer that owns a live context: the one the frame shows.
        const canvas = shown.renderer.canvas
        const lostBefore = canvas.getContext('webgl2')?.isContextLost() ?? null

        // Ask that renderer for another program through a load that outlives the
        // pool's bound, so the pool drops it while the load is pending. The load
        // then runs after the browser delivered the loss, which is the window
        // where a late compile would rebuild on a fresh canvas and take a new
        // context.
        pool._busy = true
        const slow = pool.acquire(key, `${clip.dsl}\n// stalled request`)
        const realLoad = slow.renderer.load.bind(slow.renderer)
        let lossSignal = null
        const lossDelivered = new Promise(resolve => {
            if (canvas.getContext('webgl2')?.isContextLost()) return resolve()
            canvas.addEventListener('webglcontextlost', () => { lossSignal = 'event'; resolve() }, { once: true })
            setTimeout(() => { lossSignal = lossSignal || 'timeout'; resolve() }, 1500)
        })
        slow.renderer.load = async dsl => { await lossDelivered; await wait(150); return realLoad(dsl) }
        pool._busy = false
        pool._pump()

        for (let i = 0; i < 100 && pool.entries.get(key) === slow; i++) await wait(50)
        const dropped = pool.entries.get(key) !== slow
        const lostAtDrop = canvas.getContext('webgl2')?.isContextLost() ?? null
        // The abandoned load settles here; it must not revive the context.
        await wait(1600)
        const lostLater = canvas.getContext('webgl2')?.isContextLost() ?? null
        const sameCanvas = slow.renderer.canvas === canvas

        let settled = false
        for (let i = 0; i < 300 && !settled; i++) {
            const entries = [...pool.entries.values()]
            settled = !entries.some(e => e.job) && tl.renderer.lastMissing === 0 && !tl.previewStale
            if (!settled) await wait(100)
        }
        return {
            lostBefore,
            lossSignal,
            dropped,
            lostAtDrop,
            lostLater,
            sameCanvas,
            settled,
            fresh: pool.entries.get(key) !== slow && pool.isReady(pool.entries.get(key)),
        }
    })
    expect(result.error ?? null, 'setup').toBeNull()
    expect(result.lostBefore, 'the program had a live context to release').toBe(false)
    expect(result.dropped, 'the pool dropped the stalled compile').toBe(true)
    expect(result.lostAtDrop, 'the dropped renderer lost its context at the bound').toBe(true)
    expect(result.lostLater, 'the abandoned load must not revive the context').toBe(true)
    expect(result.sameCanvas, 'the abandoned load must not take a fresh canvas').toBe(true)
    expect(result.fresh, 'the program compiled again on a different renderer').toBe(true)
    expect(result.settled, 'the preview settled with the program drawn').toBe(true)
})
