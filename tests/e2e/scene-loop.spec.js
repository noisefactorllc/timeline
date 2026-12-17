import { test, expect } from '@playwright/test'
import { boot, settleAt } from './helpers.js'

// A scene() program renders through the engine's scene clock, and that clock
// spans the engine's loop duration, which is 10 s until a host sets another.
// The timeline renders a clip at a phase of its own loop, so a clip whose loop
// is not 10 s would run a scene's time at the wrong rate: a 3 s clip loop would
// advance the scene 3.33 s per second of timeline time.
const SCENE = [
    'search synth',
    'scene(camera(fov: 60), mesh("sphere")).write(o0)',
    'render(o0)',
].join('\n')

test('a scene() program runs its clock on the clip loop, not the engine default', async ({ page }) => {
    const errors = await boot(page, { demo: false })
    await page.evaluate(dsl => {
        const tl = window.__timeline
        tl.store.edit('program', s => {
            const track = tl.edits.addTrack(s, 'visual')
            tl.edits.insertClip(track, tl.model.createProgramClip({ start: 0, duration: 6, dsl, loop: 3 }))
        })
    }, SCENE)
    await settleAt(page, 1)

    const state = () => page.evaluate(() => {
        const tl = window.__timeline
        const scene = [...tl.pool.entries.values()].find(e => (e.renderer.dsl || '').includes('scene('))
        const post = [...tl.pool.entries.values()].find(e => e.key === 'root/post')
        const engine = scene?.renderer._renderer
        return {
            loopDuration: engine?.loopDuration ?? null,
            hasSetter: typeof engine?.setLoopDuration === 'function',
            isScene: engine?.isScene ?? false,
            elapsed: engine?.clock?.elapsed ?? null,
            postLoop: post?.renderer._renderer?.loopDuration ?? null,
        }
    })

    const at1 = await state()
    expect(errors).toEqual([])
    expect(at1.hasSetter).toBe(true)
    expect(at1.isScene).toBe(true)
    expect(at1.loopDuration).toBe(3)
    expect(at1.postLoop).toBe(8)

    await settleAt(page, 2)
    const at2 = await state()
    const delta = at2.elapsed - at1.elapsed
    console.log(`scene clock: loop ${at1.loopDuration} s, advanced ${delta} s over one second of timeline time`)
    // One second of timeline time is one third of the 3 s loop, so the scene
    // clock must advance exactly one second. On the engine's 10 s default it
    // would advance 3.33 s.
    expect(delta).toBeGreaterThan(0.9)
    expect(delta).toBeLessThan(1.1)
})

test('a scene frame renders the instant its phase names, wherever it is first shown', async ({ page }) => {
    const errors = await boot(page, { demo: false })
    // Move the playhead inside the clip's span before the clip exists, so the
    // first frame the scene ever renders is at that phase and not at the start
    // of its loop. The engine anchors its scene clock at the first frame it
    // ticks, so a host that leaves it there offsets every frame by that phase:
    // a scrub into the middle would show the loop start, and the same frame
    // would not match its export.
    await page.evaluate(() => window.__timeline.actions.seek(2))
    await page.evaluate(dsl => {
        const tl = window.__timeline
        tl.store.edit('program', s => {
            const track = tl.edits.addTrack(s, 'visual')
            tl.edits.insertClip(track, tl.model.createProgramClip({ start: 0, duration: 6, dsl, loop: 3 }))
        })
    }, SCENE)
    await settleAt(page, 2)

    const elapsedNow = () => page.evaluate(() => {
        const scene = [...window.__timeline.pool.entries.values()].find(e => (e.renderer.dsl || '').includes('scene('))
        return scene?.renderer._renderer?.clock?.elapsed ?? null
    })

    const at2 = await elapsedNow()
    expect(errors).toEqual([])
    expect(at2).toBeGreaterThan(1.95)
    expect(at2).toBeLessThan(2.05)

    // Two thirds into a 3 s loop is the loop start; back at 2 s the scene must
    // read the same instant it did before, in either direction.
    await settleAt(page, 3)
    const at3 = await elapsedNow()
    expect(at3).toBeGreaterThan(-0.05)
    expect(at3).toBeLessThan(0.05)
    await settleAt(page, 2)
    const back = await elapsedNow()
    expect(back).toBeGreaterThan(1.95)
    expect(back).toBeLessThan(2.05)
})
