// The engine's portable registration validates a definition's lifecycle hooks:
// onInit, onUpdate, onDestroy and asyncInit must be functions when present. A
// definition.json is JSON, so it can never hold a real function, and a key
// that holds a number or a string is malformed. Registration must refuse it
// with that message and leave the name unregistered, instead of an effect
// whose hook later crashes a render.
import { test, expect } from '@playwright/test'
import { boot } from './helpers.js'

const DEF = {
    name: 'Bad hook',
    func: 'badHook',
    passes: [{ name: 'render', program: 'flat', outputs: { fragColor: 'outputTex' } }],
}
const SHADERS = { flat: { glsl: 'void main() { fragColor = vec4(1.0, 0.0, 0.0, 1.0); }' } }

test('an effect zip whose definition holds a non-function hook is refused with the reason', async ({ page }) => {
    await boot(page, { demo: false })
    await page.evaluate(async ({ definition, glsl }) => {
        const tl = window.__timeline
        const { zipSync, strToU8 } = await import('fflate')
        const zip = zipSync({
            'badHook/definition.json': strToU8(JSON.stringify(definition)),
            'badHook/glsl/flat.glsl': strToU8(glsl),
        })
        await tl.actions.handleFiles([new File([zip], 'badHook.zip', { type: 'application/zip' })])
    }, { definition: { ...DEF, onUpdate: 3 }, glsl: SHADERS.flat.glsl })
    await expect(page.getByText('badHook.zip cannot be used: onUpdate must be a function')).toBeVisible()
    expect(await page.evaluate(() => window.__timeline.store.project.effects)).toBeUndefined()
})

test('a project effect with a non-function hook is a check error and its name stays unknown', async ({ page }) => {
    const errors = await boot(page, { demo: false })
    const result = await page.evaluate(async ({ definition, shaders }) => {
        const tl = window.__timeline
        const project = tl.model.createProject({ name: 'Hooks' })
        project.effects = { badHook: { definition, shaders } }
        await tl.actions.openProject(project)
        tl.store.edit('program', s => {
            const track = tl.edits.addTrack(s, 'visual')
            tl.edits.insertClip(track, tl.model.createProgramClip({
                start: 0, duration: 4, dsl: 'search synth, filter, user\nbadHook()\nrender(o0)',
            }))
        })
        return await tl.check()
    }, { definition: { ...DEF, asyncInit: 'nope' }, shaders: SHADERS })
    expect(result.errors.some(e => e.message === 'asyncInit must be a function'), JSON.stringify(result.errors)).toBe(true)
    expect(result.errors.some(e => /badHook/.test(e.message) && /Program/.test(e.where)), JSON.stringify(result.errors)).toBe(true)
    expect(result.errors.every(e => !/crash|TypeError/.test(e.message)), JSON.stringify(result.errors)).toBe(true)
    expect(errors).toEqual([])
})
