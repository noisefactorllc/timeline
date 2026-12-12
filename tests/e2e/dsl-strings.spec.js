import { test, expect } from '@playwright/test'
import { boot, settleAt, monitorStats } from './helpers.js'

// A string literal may hold // or /*: the engine's lexer keeps both inside
// the string, so effect-name extraction must see the DSL unmodified.
const DSL = [
    'search synth, filter',
    'noise(octaves: 3)',
    '  .bloom(intensity: midi(name: "pad // take 7 /* rough", channel: 1, min: 0.1, max: 0.5))',
    '  .write(o0)',
    'render(o0)',
].join('\n')

test('a program whose string holds // and /* compiles through the app renderer', async ({ page }) => {
    await boot(page, { demo: false })
    const result = await page.evaluate(async dsl => {
        const { ProgramRenderer } = await import('/js/render/programRenderer.js')
        const r = new ProgramRenderer({ width: 64, height: 36, audioState: window.__timeline.audio.state })
        const res = await r.load(dsl)
        const inputs = r.mediaSteps.length
        await r.dispose()
        return { ok: res.success, error: res.error || null, inputs }
    }, DSL)
    expect(result.error).toBeNull()
    expect(result.ok).toBe(true)
})

test('a program clip whose string holds // plays and renders', async ({ page }) => {
    const errors = await boot(page, { demo: false })
    await page.evaluate(dsl => {
        const tl = window.__timeline
        tl.store.edit('plain', s => { s.post.enabled = false })
        tl.store.edit('program', s => {
            const track = tl.edits.addTrack(s, 'visual')
            tl.edits.insertClip(track, tl.model.createProgramClip({ start: 0, duration: 4, dsl }))
        })
    }, DSL)
    await settleAt(page, 1)
    const dslErrors = await page.evaluate(() => [...window.__timeline.pool.dslErrors.values()])
    expect(dslErrors).toEqual([])
    const stats = await monitorStats(page)
    expect(stats.max - stats.min).toBeGreaterThan(40)
    expect(errors).toEqual([])
})

test('a settled frame is the drawn frame, not just the compiled one', async ({ page }) => {
    await boot(page, { demo: false })
    await page.evaluate(dsl => {
        const tl = window.__timeline
        tl.store.edit('plain', s => { s.post.enabled = false })
        tl.store.edit('program', s => {
            const track = tl.edits.addTrack(s, 'visual')
            tl.edits.insertClip(track, tl.model.createProgramClip({ start: 0, duration: 4, dsl }))
        })
    }, DSL)
    await settleAt(page, 0)
    await page.evaluate(() => { window.__timeline.renderer.exporting = true })
    await page.evaluate(t => window.__timeline.actions.seek(t), 1)
    expect(await page.evaluate(() => window.__timeline.previewStale)).toBe(true)
    await page.evaluate(() => { setTimeout(() => { window.__timeline.renderer.exporting = false }, 500) })
    await settleAt(page, 1)
    expect(await page.evaluate(() => window.__timeline.previewStale)).toBe(false)
    await page.evaluate(() => {
        const tl = window.__timeline
        window.__realRenderFrame = tl.renderer.renderFrame.bind(tl.renderer)
        tl.renderer.renderFrame = (...args) => new Promise(resolve => {
            window.__releaseFrame = () => window.__realRenderFrame(...args).then(resolve)
        })
    })
    await page.evaluate(() => { window.__timeline.store.edit('plain', s => { s.post.enabled = true }) })
    await page.waitForFunction(() => typeof window.__releaseFrame === 'function', null, { timeout: 60_000 })
    expect(await page.evaluate(() => window.__timeline.previewStale)).toBe(true)
    await page.evaluate(() => { window.__releaseFrame() })
    await page.waitForFunction(() => window.__timeline.previewStale === false, null, { timeout: 120_000 })
    await page.evaluate(() => { window.__timeline.renderer.renderFrame = window.__realRenderFrame })
    const before = await monitorStats(page)
    await page.evaluate(() => { window.__timeline.renderer.exporting = true })
    await page.evaluate(() => { window.__timeline.store.edit('plain', s => { s.post.enabled = false }) })
    expect(await page.evaluate(() => window.__timeline.previewStale)).toBe(true)
    await page.evaluate(() => { window.__timeline.renderer.exporting = false })
    await page.waitForFunction(() => window.__timeline.previewStale === false, null, { timeout: 120_000 })
    const after = await monitorStats(page)
    expect(Math.abs(after.mean - before.mean) + Math.abs(after.max - before.max)).toBeGreaterThan(1)
    const stats = await monitorStats(page)
    expect(stats.max - stats.min).toBeGreaterThan(40)
})

test('a rejected redraw keeps the preview stale until a real frame draws', async ({ page }) => {
    await boot(page, { demo: false })
    await page.evaluate(dsl => {
        const tl = window.__timeline
        tl.store.edit('plain', s => { s.post.enabled = false })
        tl.store.edit('program', s => {
            const track = tl.edits.addTrack(s, 'visual')
            tl.edits.insertClip(track, tl.model.createProgramClip({ start: 0, duration: 4, dsl }))
        })
    }, DSL)
    await settleAt(page, 1)
    // The next redraw rejects, as one does when a layer loses its WebGL context.
    await page.evaluate(() => {
        const tl = window.__timeline
        window.__realRenderFrame = tl.renderer.renderFrame.bind(tl.renderer)
        tl.renderer.renderFrame = (...args) => Promise.reject(new Error('the frame failed'))
    })
    await page.evaluate(() => { window.__timeline.store.edit('plain', s => { s.post.enabled = true }) })
    // The rejection lands on the same frame index the monitor already shows.
    // The preview must stay stale: the monitor still holds the old image.
    await page.waitForTimeout(1000)
    expect(await page.evaluate(() => window.__timeline.previewStale)).toBe(true)
    await page.evaluate(() => { window.__timeline.renderer.renderFrame = window.__realRenderFrame })
    await page.waitForFunction(() => window.__timeline.previewStale === false, null, { timeout: 120_000 })
    const stats = await monitorStats(page)
    expect(stats.max - stats.min).toBeGreaterThan(40)
})
