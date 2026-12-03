import { test, expect } from '@playwright/test'
import { boot } from './helpers.js'

// A compiled DSL argument must reach an async effect's init through the app's
// first render. The fibers overlay traces its worms inside asyncInit from
// context.params, so programs identical but for the compiled seed must draw
// different first frames. Before the engine delivered compiled pass uniforms
// on compile, asyncInit received no params and the overlay drew from the
// effect's default seed instead.

const FIBERS = seed => `search synth, filter

solid(color: #404040)
  .fibers(density: 1, alpha: 1, seed: ${seed})
  .write(o0)

render(o0)`

// Fraction of pixels that leave the solid base colour by more than 16 on any
// channel: visible worm strands push this well above the test threshold, and
// a blank overlay stays below it.
const deviatingFraction = pixels => {
    let deviating = 0
    for (let i = 0; i < pixels.length; i += 4) {
        if (Math.abs(pixels[i] - 64) > 16 || Math.abs(pixels[i + 1] - 64) > 16 ||
            Math.abs(pixels[i + 2] - 64) > 16) deviating++
    }
    return deviating / (pixels.length / 4)
}

// Mean absolute difference over every RGB channel of same-size frames.
const meanAbsDiff = (a, b) => {
    let sum = 0
    for (let i = 0; i < a.length; i += 4) {
        sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])
    }
    return sum / ((a.length / 4) * 3)
}

// Decode one snapshot frame to RGBA in the page: createImageBitmap and
// OffscreenCanvas are browser globals, so this runs inside page.evaluate.
const decode = (page, frame) => page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    canvas.getContext('2d').drawImage(bitmap, 0, 0)
    return [...canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data]
}, frame.bytes)

test('a compiled seed reaches the fibers overlay on the first render', async ({ page }) => {
    const bootErrors = await boot(page, { demo: false })
    const result = await page.evaluate(async () => {
        const tl = window.__timeline
        await tl.actions.newProject()
        tl.store.edit('plain', s => { s.post.enabled = false })
        tl.store.edit('clips', s => {
            const track = tl.edits.addTrack(s, 'visual')
            for (const [i, seed] of [1, 42].entries()) {
                tl.edits.insertClip(track, tl.model.createProgramClip({
                    start: i * 4, duration: 4, dsl: `search synth, filter

solid(color: #404040)
  .fibers(density: 1, alpha: 1, seed: ${seed})
  .write(o0)

render(o0)`,
                }))
            }
        })
        const shot = await tl.snapshot({ times: [1, 5], scale: 0.25 })
        return { frames: shot.frames, check: await tl.check() }
    })
    const [seedOne, seedFortyTwo] = await Promise.all(result.frames.map(f => decode(page, f)))
    expect(deviatingFraction(seedOne), 'fibers at seed 1 must be visible').toBeGreaterThan(0.01)
    expect(deviatingFraction(seedFortyTwo), 'fibers at seed 42 must be visible').toBeGreaterThan(0.01)
    expect(meanAbsDiff(seedFortyTwo, seedOne)).toBeGreaterThan(2)
    expect(result.check.errors).toEqual([])
    expect(bootErrors).toEqual([])
})
