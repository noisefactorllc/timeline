// The agent guide at timeline.noisedeck.app is the plugin's skill, fetched
// tool and all: it must match a fresh render and name no plugin-only path.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import { LLMS_FULL_PATH, LLMS_PATH, renderLlms, renderLlmsFull } from '../../scripts/build-llms.mjs'
import { normalizeProject } from '../../js/model/normalize.js'

test('llms.txt and llms-full.txt match a fresh render (run node scripts/build-llms.mjs)', async () => {
    assert.equal(await readFile(LLMS_PATH, 'utf8'), await renderLlms())
    assert.equal(await readFile(LLMS_FULL_PATH, 'utf8'), await renderLlmsFull())
})

test('the guide fetches the tool the site serves, and carries the schema', async () => {
    const llms = await readFile(LLMS_PATH, 'utf8')
    assert.match(llms, /curl -fsSLO https:\/\/timeline\.noisedeck\.app\/cli\/timeline\.mjs/)
    assert.doesNotMatch(llms, /<base>|<cli>/)
    await access(new URL('../../cli/timeline.mjs', import.meta.url))
    const schema = JSON.parse(await readFile(new URL('../../schema/project.schema.json', import.meta.url), 'utf8'))
    assert.ok((await readFile(LLMS_FULL_PATH, 'utf8')).includes(JSON.stringify(schema, null, 2).slice(0, 200)))
})

test('an audio clip without start satisfies the schema and uses the runtime default', async () => {
    const schema = JSON.parse(await readFile(new URL('../../schema/project.schema.json', import.meta.url), 'utf8'))
    const clip = { mediaId: 'song' }
    const { project, problems } = normalizeProject({
        media: { song: { path: 'media/song.flac', duration: 8 } },
        sequences: { main: { duration: 8, audioTracks: [{ clips: [clip] }] } },
    })
    assert.deepEqual(problems, [])
    const normalized = project.sequences.main.audioTracks[0].clips[0]
    assert.equal(normalized.start, 0)
    assert.deepEqual(schema.$defs.audioClip.required.filter(key => !Object.hasOwn(clip, key)), [])
    assert.ok(schema.$defs.audioClip.required.includes('mediaId'))
    assert.equal(schema.$defs.audioClip.properties.start.default, normalized.start)
})

test('project media without path fails both the schema and normalization, even with url', async () => {
    const schema = JSON.parse(await readFile(new URL('../../schema/project.schema.json', import.meta.url), 'utf8'))
    assert.deepEqual(schema.$defs.media.required, ['path'])
    assert.equal(Object.hasOwn(schema.$defs.media.properties, 'url'), false)

    const entry = { url: 'media/example.png', kind: 'image' }
    assert.deepEqual(schema.$defs.media.required.filter(key => !Object.hasOwn(entry, key)), ['path'])
    const { project, problems } = normalizeProject({
        media: { picture: entry },
        sequences: { main: { duration: 8, tracks: [] } },
    })
    assert.equal(problems.filter(p => p.level === 'error').length, 1)
    assert.equal(problems[0].where, 'media "picture"')
    assert.match(problems[0].message, /needs a "path"/)
    assert.equal('url' in project.media.picture, false)
})

test('custom effects contract states that project shaders run while project JavaScript does not', async () => {
    const schema = JSON.parse(await readFile(new URL('../../schema/project.schema.json', import.meta.url), 'utf8'))
    const description = schema.properties.effects.description
    assert.doesNotMatch(description, /no code from a project runs/i)
    assert.match(description, /no JavaScript from a project runs/i)
    assert.match(description, /GLSL\/WGSL shader code/i)
    const llmsFull = await readFile(LLMS_FULL_PATH, 'utf8')
    assert.doesNotMatch(llmsFull, /no code from a project runs/i)
    assert.ok(llmsFull.includes(description))
})
