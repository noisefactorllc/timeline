import { test, expect } from '@playwright/test'
import { boot } from './helpers.js'

// The engine honors authored pass fields on WebGL2 effect passes: clear:true
// wipes the colour attachment before the pass draws, and a pass viewport box
// limits where it draws, with authored y: 0 at the bottom of the presented
// image. Both programs here render a two-pass user effect and read the
// snapshot frames, the same full-detail path export uses.

async function programFrame(page, definition, shaders, dsl, points = [[0.25, 0.1], [0.75, 0.1], [0.25, 0.9], [0.75, 0.9]]) {
    await page.evaluate(async ({ definition, shaders, dsl }) => {
        const tl = window.__timeline
        await tl.actions.newProject()
        tl.store.edit('plain', s => { s.post.enabled = false })
        const { zipSync, strToU8 } = await import('fflate')
        const files = { [`${definition.func}/definition.json`]: strToU8(JSON.stringify(definition)) }
        for (const [name, glsl] of Object.entries(shaders)) {
            files[`${definition.func}/glsl/${name}.glsl`] = strToU8(glsl)
        }
        const zip = zipSync(files)
        await tl.actions.handleFiles([new File([zip], `${definition.func}.zip`, { type: 'application/zip' })])
        tl.store.edit('plain', s => {
            const track = tl.edits.addTrack(s, 'visual')
            tl.edits.insertClip(track, tl.model.createProgramClip({ start: 0, duration: 4, dsl }))
        })
    }, { definition, shaders, dsl, points })
    const result = await page.evaluate(async points => {
        const tl = window.__timeline
        const shot = await tl.snapshot({ times: [1], scale: 0.25 })
        const bitmap = await createImageBitmap(new Blob([shot.frames[0].bytes], { type: 'image/png' }))
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        canvas.getContext('2d').drawImage(bitmap, 0, 0)
        const g = canvas.getContext('2d')
        const at = ([x, y]) => [...g.getImageData(Math.floor(x * (bitmap.width - 1)), Math.floor(y * (bitmap.height - 1)), 1, 1).data.slice(0, 3)]
        return { pixels: points.map(at), check: await tl.check() }
    }, points)
    return result
}

const fill = (r, g, b) => `#ifdef GL_ES
precision highp float;
#endif

out vec4 fragColor;

void main() {
    fragColor = vec4(${r}, ${g}, ${b}, 1.0);
}
`

test('an effect pass with clear: true wipes the colour attachment before it draws', async ({ page }) => {
    const errors = await boot(page)
    const definition = {
        name: 'Pass clear',
        func: 'passClear',
        passes: [
            { name: 'base', program: 'blue', inputs: {}, outputs: { color: 'outputTex' } },
            { name: 'wipe', program: 'green', clear: true, inputs: {}, outputs: { color: 'outputTex' } },
        ],
    }
    const shaders = {
        blue: fill('0.0', '0.0', '1.0'),
        green: `#ifdef GL_ES
precision highp float;
#endif

out vec4 fragColor;

void main() {
    // Draw green only above the bottom-left to top-right diagonal, and
    // discard below it, so the region the clear leaves empty stays visible.
    if (gl_FragCoord.x > gl_FragCoord.y) discard;
    fragColor = vec4(0.0, 1.0, 0.0, 1.0);
}
`,
    }
    const result = await programFrame(page, definition, shaders, 'search user\npassClear()\n.write(o0)\nrender(o0)', [[0.25, 0.1], [0.25, 0.3], [0.75, 0.9], [0.75, 0.1]])
    // The wipe pass clears the blue the base pass wrote, then draws green
    // only in the upper-left triangle. The cleared lower-right triangle is
    // transparent over the black composite; without the clear it would keep
    // the base pass's blue.
    const [greenHigh, greenLow, clearedRight, clearedLeft] = result.pixels
    for (const pixel of [greenHigh, greenLow]) {
        expect(pixel[0]).toBeLessThan(40)
        expect(pixel[1]).toBeGreaterThan(200)
        expect(pixel[2]).toBeLessThan(40)
    }
    for (const pixel of [clearedRight, clearedLeft]) {
        expect(pixel[0]).toBeLessThan(40)
        expect(pixel[1]).toBeLessThan(40)
        expect(pixel[2]).toBeLessThan(40)
    }
    expect(result.check.errors).toEqual([])
    expect(errors).toEqual([])
})

test('an effect pass viewport with omitted origins resolves them to 0', async ({ page }) => {
    const errors = await boot(page)
    const definition = {
        name: 'Viewport omitted origins',
        func: 'vpOmitted',
        passes: [
            { name: 'base', program: 'blue', inputs: {}, outputs: { color: 'outputTex' } },
            { name: 'inset', program: 'red', viewport: { width: '100%', height: '50%' }, inputs: {}, outputs: { color: 'outputTex' } },
        ],
    }
    const shaders = { blue: fill('0.0', '0.0', '1.0'), red: fill('1.0', '0.0', '0.0') }
    // The leftmost column and the bottom row sit inside the box only when the
    // omitted origins resolve to 0, not to the 1 the pre-fix fallback produced.
    const points = [[0, 1], [0.5, 1], [0.5, 0.9], [0.5, 0.1]]
    const result = await programFrame(page, definition, shaders, 'search user\nvpOmitted()\n.write(o0)\nrender(o0)', points)
    const [corner, bottomRow, inside, outside] = result.pixels
    for (const pixel of [corner, bottomRow, inside]) {
        expect(pixel[0]).toBeGreaterThan(200)
        expect(pixel[2]).toBeLessThan(40)
    }
    expect(outside[0]).toBeLessThan(40)
    expect(outside[2]).toBeGreaterThan(200)
    expect(result.check.errors).toEqual([])
    expect(errors).toEqual([])
})

test('an effect pass viewport box limits where the pass draws, with y: 0 at the bottom', async ({ page }) => {
    const errors = await boot(page)
    const definition = {
        name: 'Viewport box',
        func: 'vpBox',
        passes: [
            { name: 'base', program: 'blue', inputs: {}, outputs: { color: 'outputTex' } },
            { name: 'inset', program: 'red', viewport: { x: 0, y: 0, width: '50%', height: '50%' }, inputs: {}, outputs: { color: 'outputTex' } },
        ],
    }
    const shaders = { blue: fill('0.0', '0.0', '1.0'), red: fill('1.0', '0.0', '0.0') }
    const result = await programFrame(page, definition, shaders, 'search user\nvpBox()\n.write(o0)\nrender(o0)')
    // The box covers the left half and, with y: 0 addressing the bottom row,
    // the bottom half: only the bottom-left quadrant is red.
    const [topLeft, topRight, bottomLeft, bottomRight] = result.pixels
    expect(bottomLeft[0]).toBeGreaterThan(200)
    expect(bottomLeft[1]).toBeLessThan(40)
    for (const pixel of [topLeft, topRight, bottomRight]) {
        expect(pixel[0]).toBeLessThan(40)
        expect(pixel[2]).toBeGreaterThan(200)
    }
    expect(result.check.errors).toEqual([])
    expect(errors).toEqual([])
})
