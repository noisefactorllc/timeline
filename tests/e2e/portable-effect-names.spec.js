import { test, expect } from '@playwright/test'
import { zipSync, strToU8 } from 'fflate'
import { boot, expectNotice, snapshotToasts } from './helpers.js'

// An effect registers under its `func`, which a program reaches with
// `search user` and `.func()`. The engine refuses a func named after an
// Object.prototype property, so the app must not read such a name out of the
// project's effect table as an effect it already holds: `effects["constructor"]`
// resolves the inherited member, and the import would be refused as a repeat.

const PASSTHROUGH_GLSL = `#version 300 es
precision highp float;
uniform sampler2D src;
out vec4 fragColor;
void main() {
    fragColor = texelFetch(src, ivec2(gl_FragCoord.xy), 0);
}`

const zipOf = func => zipSync({
    [`${func}/definition.json`]: strToU8(JSON.stringify({
        name: 'Pass through',
        func,
        globals: { amount: { type: 'float', default: 0.5 } },
        passes: [{ name: 'pass', program: 'pass', inputs: { src: 'inputTex' }, outputs: { fragColor: 'outputTex' } }],
    })),
    [`${func}/glsl/pass.glsl`]: strToU8(PASSTHROUGH_GLSL),
})

const dropZip = (page, func) => page.evaluate(async ([bytes, name]) => {
    await window.__timeline.actions.handleFiles([
        new File([new Uint8Array(bytes)], name, { type: 'application/zip' }),
    ])
}, [new Uint8Array(zipOf(func)), `${func}.zip`])

test('an effect zip named after an object property is refused for that reason', async ({ page }) => {
    await snapshotToasts(page)
    const bootErrors = await boot(page, { demo: false })
    await page.evaluate(() => window.__timeline.actions.newProject())

    await dropZip(page, 'passThrough')
    await expectNotice(page, 'Added the effect passThrough. A program uses it with search user, then .passThrough()')

    await dropZip(page, 'constructor')
    await expectNotice(page, 'constructor.zip cannot be used: its name is a built-in object property name')

    const added = await page.evaluate(() => Object.keys(window.__timeline.store.project.effects || {}))
    expect(added).toEqual(['passThrough'])
    expect(bootErrors).toEqual([])
})

test('a refused effect zip leaves no folder in a project folder', async ({ page }) => {
    await page.addInitScript(() => {
        window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('effect-names', { create: true })
    })
    await snapshotToasts(page)
    const bootErrors = await boot(page, { demo: false })
    await page.evaluate(async () => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('effect-names', { create: true })
        const writable = await (await dir.getFileHandle('project.json', { create: true })).createWritable()
        await writable.write(JSON.stringify({ name: 'Effect names', sequences: { main: { duration: 4, tracks: [] } } }, null, 2))
        await writable.close()
    })
    await page.evaluate(() => window.__timeline.actions.openFolder())
    await expect.poll(() => page.evaluate(() => window.__timeline.store.source?.writable === true)).toBe(true)

    await dropZip(page, 'constructor')
    await expectNotice(page, 'constructor.zip cannot be used: its name is a built-in object property name')

    const names = await page.evaluate(async () => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('effect-names')
        const out = []
        for await (const [name] of dir.entries()) out.push(name)
        return out.sort()
    })
    expect(names).toEqual(['project.json'])
    expect(bootErrors).toEqual([])
})
