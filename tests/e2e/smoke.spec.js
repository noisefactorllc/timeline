import { test, expect } from '@playwright/test'
import { boot, settleAt, monitorStats } from './helpers.js'

test('the demo opens with its tracks, transitions, markers and post chain', async ({ page }) => {
    const errors = await boot(page)
    await expect(page.locator('.tl-clip', { hasText: 'Glass after rain' })).toBeVisible()
    await expect(page.locator('.tl-clip', { hasText: 'Drop' })).toBeVisible()
    await expect(page.locator('.tl-transition')).toHaveCount(2)
    await expect(page.locator('.tl-marker')).toHaveCount(4)
    await expect(page.locator('.tl-post')).toContainText('Post off')
    await expect(page.locator('.tl-track-header', { hasText: 'Drums' })).toContainText('channel: 1')
    expect(errors).toEqual([])
})

test('the transport sits under the frame and the time shows once, over the length', async ({ page }) => {
    await boot(page)
    await expect(page.locator('.tl-timecode')).toHaveCount(1)
    await expect(page.locator('.tl-monitor .tl-timecode-total')).toHaveText('/ 00:00:30:00')
    await expect(page.locator('.tl-toolbar [aria-label="Play or pause (Space)"]')).toHaveCount(0)
    const play = page.locator('.tl-monitor .tl-transport [aria-label="Play or pause (Space)"]')
    const [canvas, transport] = await Promise.all([page.locator('.tl-monitor-canvas'), play].map(l => l.boundingBox()))
    expect(transport.y).toBeGreaterThan(canvas.y + canvas.height)
    expect(Math.abs(transport.x + transport.width / 2 - (canvas.x + canvas.width / 2))).toBeLessThan(20)
    await page.locator('.tl-transport [aria-label="Go to end (End)"]').click()
    await expect(page.locator('.tl-monitor .tl-timecode')).toHaveText('00:00:30:00')
})

test('the nested drop and signal render their layers and both post chains', async ({ page }) => {
    await boot(page)
    await page.evaluate(() => {
        const tl = window.__timeline
        tl.actions.applyPostPreset('industrial')
        tl.store.edit('Nested post', (_, project) => { project.sequences.drop.post.enabled = true })
    })
    await expect(page.locator('.tl-post')).toContainText('Industrial')
    await settleAt(page, 1)
    const drop = await page.evaluate(() => [...window.__timeline.pool.entries.keys()])
    expect(drop).toEqual(expect.arrayContaining(['root/post', 'root/clp_drop/clp_hex_turbine', 'root/clp_drop/post']))
    const first = await monitorStats(page)
    expect(first.max - first.min).toBeGreaterThan(40)

    await settleAt(page, 25.95)
    const keys = await page.evaluate(() => [...window.__timeline.pool.entries.keys()])
    // The optics layer and both post chains overlap as the signal draws.
    expect(keys).toContain('root/post')
    expect(keys).toContain('root/clp_optics')
    expect(keys).toContain('root/clp_noisedeck/post')
    const errors = await page.evaluate(() => [...window.__timeline.pool.dslErrors.values()])
    expect(errors).toEqual([])
    const stats = await monitorStats(page)
    expect(stats.max - stats.min).toBeGreaterThan(40)
})

test('every transition and post preset compiles', async ({ page }) => {
    await boot(page)
    const results = await page.evaluate(async () => {
        const { TRANSITIONS, POST_PRESETS } = await import('/js/data/presets.js')
        const { ProgramRenderer } = await import('/js/render/programRenderer.js')
        const r = new ProgramRenderer({ width: 64, height: 36, audioState: window.__timeline.audio.state })
        const out = []
        for (const p of [...TRANSITIONS, ...POST_PRESETS]) {
            const res = await r.load(p.dsl)
            out.push({ id: p.id, ok: res.success, error: res.error || null, inputs: r.mediaSteps.length })
        }
        await r.dispose()
        return out
    })
    for (const r of results) {
        expect(r.error, r.id).toBeNull()
        expect(r.inputs, r.id).toBeGreaterThan(0)
    }
})

test('the boot screen reports each step and finishes at 100%', async ({ page }) => {
    await boot(page, { demo: false })
    const state = await page.evaluate(() => ({
        percent: document.querySelector('.tl-boot-percent').textContent,
        steps: Object.fromEntries([...document.querySelectorAll('.tl-boot-steps [data-step]')].map(li => [
            li.dataset.step, { state: li.dataset.state, detail: li.querySelector('.tl-boot-step-detail').textContent },
        ])),
    }))
    expect(state.percent).toBe('100%')
    for (const [id, step] of Object.entries(state.steps)) expect(step.state, id).toBe('done')
    expect(state.steps.engine.detail).toMatch(/KB|MB/)
    expect(state.steps.project.detail).toBe('Untitled project')
    expect(state.steps.audio.detail).toBe('none')
    expect(state.steps.programs.detail).toMatch(/^\d+ compiled$/)
})
