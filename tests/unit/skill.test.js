import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileFunction } from 'node:vm'

import { normalizeProject } from '../../js/model/normalize.js'

const skill = readFileSync(new URL('../../skills/timeline/SKILL.md', import.meta.url), 'utf8')
const blocks = [...skill.matchAll(/```json\n([\s\S]*?)```/g)].map(m => m[1])

test('the skill names itself and when to use it', () => {
    const front = skill.match(/^---\n([\s\S]*?)\n---/)?.[1] || ''
    assert.match(front, /^name: timeline$/m)
    assert.match(front, /^description: Use when /m)
    assert.ok(!/[—]/.test(skill), 'no em dashes')
})

test('the example project in the skill opens with no problems', () => {
    const { project, problems } = normalizeProject(JSON.parse(blocks[0]))
    assert.deepEqual(problems, [])
    const seq = project.sequences.main
    assert.deepEqual(seq.tracks.map(t => t.clips.map(c => c.type)), [['program', 'program'], ['text', 'image']])
    assert.equal(seq.tracks[0].transitions.length, 1)
})

test('the example effect definition is a portable effect with a pass per program', () => {
    const definition = JSON.parse(blocks[1])
    assert.ok(Array.isArray(definition.passes) && definition.passes.length)
    for (const pass of definition.passes) assert.equal(typeof pass.program, 'string')
    assert.equal(definition.globals.amount.uniform, 'amount')
})

test('the share example keeps the program and its portable effects together', () => {
    const example = skill.match(/## Noisedeck shares\n[\s\S]*?```js\n([\s\S]*?)```/)
    assert.ok(example, 'missing share example')
    assert.ok(example[0].includes('https://sharing.noisedeck.app/api/composition/<code>?images=files'))
    const apply = compileFunction(example[1], ['share', 'project', 'clip'])
    const definition = {
        func: 'mountains', name: 'Mountain range', starter: true,
        passes: [{ name: 'first', program: 'ridge' }, { name: 'last', program: 'print' }],
        textures: { ridgeTex: {} }, uniformLayout: { strength: 0 },
    }
    const shaders = { ridge: { glsl: 'a', wgsl: 'b' }, print: { glsl: 'c', wgsl: 'd' } }
    const share = {
        dsl: 'search user\nmountains().ink().write(o0)\nrender(o0)',
        hasEffects: true,
        effects: [{ ...definition, shaders }, { func: 'ink', starter: false, shaders: { main: { glsl: 'e' } } }],
    }
    const clip = { start: 0, duration: 12 }
    const existing = { path: 'effects/flipTone' }
    const raw = { effects: { flipTone: existing }, sequences: { main: { duration: 12, tracks: [{ clips: [clip] }] } } }
    apply(share, raw, clip)
    const { project, problems } = normalizeProject(JSON.parse(JSON.stringify(raw)))
    assert.deepEqual(problems, [])
    assert.equal(project.sequences.main.tracks[0].clips[0].dsl, share.dsl)
    assert.deepEqual(project.effects, {
        flipTone: existing,
        mountains: { definition, shaders },
        ink: { definition: { func: 'ink', starter: false }, shaders: { main: { glsl: 'e' } } },
    })
    assert.throws(() => apply(share, raw, clip), /mountains/)
    assert.throws(() => apply({ ...share, effects: [] }, {}, {}), /missing/i)
    const plain = { dsl: 'search synth\nnoise().write(o0)\nrender(o0)', hasEffects: false, effects: [] }
    apply(plain, raw, clip)
    assert.equal(clip.dsl, plain.dsl)
    assert.deepEqual(raw.effects, project.effects)
})

test('the example project in the README opens with no problems', () => {
    const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')
    const [example] = [...readme.matchAll(/```json\n([\s\S]*?)```/g)].map(m => m[1])
    const { problems } = normalizeProject(JSON.parse(example))
    assert.deepEqual(problems, [])
    assert.ok(!/[\u2014]/.test(readme), 'no em dashes')
})
