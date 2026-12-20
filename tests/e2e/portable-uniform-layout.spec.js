import { test, expect } from '@playwright/test'
import { zipSync, strToU8 } from 'fflate'
import { boot, expectNotice, settleAt, snapshotToasts } from './helpers.js'

// A portable effect may pack its parameters into a byte-layout uniform block
// instead of one uniform per parameter. The engine writes that block on
// WebGL2 by offset and size, so a definition that carries `uniformLayout` must
// reach the engine with the layout intact: the frame then shows the value the
// packer wrote, not the shader's declared default.
//
// The shader below mixes a red tint from the block into the pass-through
// image, so a lost or misplaced block leaves the frame grey and the assertion
// on the drawn pixel fails.

const TINT_GLSL = `#version 300 es
precision highp float;
layout(std140) uniform TintBlock { vec3 tint; } u;
uniform sampler2D src;
out vec4 fragColor;
void main() {
    vec4 c = texelFetch(src, ivec2(gl_FragCoord.xy), 0);
    fragColor = vec4(mix(c.rgb, u.tint, 0.5), 1.0);
}`

const EFFECT = {
    name: 'Layout tint',
    func: 'layoutTint',
    uniformLayout: {
        type: 'byte',
        layout: [{ name: 'tint', offset: 0, size: 12, type: 'vec3' }],
    },
    globals: { tint: { type: 'vec3', default: [1, 0, 0] } },
    passes: [{ name: 'tint', program: 'tint', inputs: { src: 'inputTex' }, outputs: { fragColor: 'outputTex' } }],
}

/** The colour at the centre of the monitor canvas. */
const readCentre = page => page.evaluate(() => {
    const src = document.querySelector('.tl-monitor-canvas')
    const c = document.createElement('canvas')
    c.width = 8
    c.height = 8
    const g = c.getContext('2d')
    g.drawImage(src, 0, 0, 8, 8)
    const d = g.getImageData(4, 4, 1, 1).data
    return [d[0], d[1], d[2]]
})

test('a portable effect packs its byte-layout uniform block on WebGL2', async ({ page }) => {
    await snapshotToasts(page)
    const errors = await boot(page, { demo: false })
    const zip = zipSync({
        [`${EFFECT.func}/definition.json`]: strToU8(JSON.stringify(EFFECT)),
        [`${EFFECT.func}/glsl/tint.glsl`]: strToU8(TINT_GLSL),
    })
    await page.evaluate(async zip => {
        await window.__timeline.actions.handleFiles([new File([new Uint8Array(zip)], 'layoutTint.zip', { type: 'application/zip' })])
    }, new Uint8Array(zip))
    await expectNotice(page, 'Added the effect layoutTint. A program uses it with search user, then .layoutTint()')

    const state = await page.evaluate(async () => {
        const tl = window.__timeline
        tl.store.edit('layout', s => {
            s.post.enabled = false
            const track = tl.edits.addTrack(s, 'visual')
            tl.edits.insertClip(track, tl.model.createProgramClip({
                start: 0,
                duration: 4,
                dsl: 'search synth, user\nsolid().layoutTint().write(o0)\nrender(o0)',
            }))
        })
        await tl.actions.seek(1)
        return {
            problems: (tl.store.problems || []).map(p => `${p.level}: ${p.where}: ${p.message}`),
            dslErrors: [...tl.pool.dslErrors.entries()].map(([dsl, err]) => `${dsl} -> ${err}`),
        }
    })
    await settleAt(page, 1)
    expect(state.problems, 'project problems').toEqual([])
    expect(state.dslErrors, 'compile errors').toEqual([])

    const [r, g, b] = await readCentre(page)
    // Grey input (170) mixed halfway with the block's red leaves red near 212
    // and green and blue near 85; a lost block leaves all three near 170.
    expect(r, `red ${r}, green ${g}, blue ${b}`).toBeGreaterThan(180)
    expect(g, `red ${r}, green ${g}, blue ${b}`).toBeLessThan(130)
    expect(b, `red ${r}, green ${g}, blue ${b}`).toBeLessThan(130)
    expect(errors, 'page errors').toEqual([])
})
