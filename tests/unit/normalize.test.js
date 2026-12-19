import { test } from 'node:test'
import assert from 'node:assert/strict'

import { normalizeProject, safeMediaPath } from '../../js/model/normalize.js'

const DSL = 'search synth\nnoise()\n  .write(o0)\nrender(o0)'

function minimal(extra = {}) {
    return {
        sequences: {
            main: {
                duration: 8,
                tracks: [{ clips: [{ start: 0, duration: 4, dsl: DSL }, { start: 4, duration: 4, dsl: DSL }] }],
            },
        },
        ...extra,
    }
}

test('a short project.json opens with every default filled in', () => {
    const { project, problems } = normalizeProject(minimal(), { name: 'my-video' })
    assert.deepEqual(problems, [])
    assert.equal(project.name, 'my-video')
    assert.equal(project.mainSequenceId, 'main')
    assert.deepEqual(project.sequenceOrder, ['main'])
    const seq = project.sequences.main
    assert.equal(seq.id, 'main')
    assert.equal(seq.name, 'main')
    assert.equal(seq.width, 1920)
    assert.equal(seq.fps, 30)
    assert.equal(seq.post.enabled, true)
    assert.equal(seq.tracks[0].name, 'V1')
    assert.equal(seq.audioTracks.length, 2)
    assert.deepEqual(seq.tracks[0].clips.map(c => [c.id, c.type, c.loop, c.opacity, c.blend]), [
        ['main/V1/1', 'program', 8, 1, 'normal'],
        ['main/V1/2', 'program', 8, 1, 'normal'],
    ])
})

test('the same file always gets the same ids', () => {
    const a = normalizeProject(minimal()).project
    const b = normalizeProject(minimal()).project
    assert.deepEqual(a.sequences.main.tracks[0].clips.map(c => c.id), b.sequences.main.tracks[0].clips.map(c => c.id))
})

test('audio clips name their media; a missing file reference is reported and the clip stays', () => {
    const raw = minimal({ media: { song: { path: 'media/song.flac' } } })
    raw.sequences.main.audioTracks = [{ name: 'Music', clips: [{ mediaId: 'song', start: 0 }] }, { name: 'Voice', clips: [{ mediaId: 'nope', start: 2, duration: 2 }] }]
    const { project, problems } = normalizeProject(raw)
    assert.deepEqual(project.media.song, { path: 'media/song.flac', id: 'song', kind: 'audio', type: 'audio/flac', name: 'song' })
    const [music, voice] = project.sequences.main.audioTracks
    assert.equal(music.clips[0].duration, 8, 'a clip without a duration plays to the end of the sequence')
    assert.equal(voice.clips.length, 1)
    assert.equal(problems.length, 1)
    assert.equal(problems[0].level, 'error')
    assert.match(problems[0].message, /mediaId "nope"/)
})

test('media paths stay inside the project folder', () => {
    assert.equal(safeMediaPath('media/a.wav'), 'media/a.wav')
    assert.equal(safeMediaPath('./a.wav'), 'a.wav')
    assert.equal(safeMediaPath('media\\a.wav'), 'media/a.wav')
    for (const bad of ['../a.wav', '/etc/passwd', 'media/../../a.wav', 'https://example.com/a.wav', 'C:/a.wav', '', null]) {
        assert.equal(safeMediaPath(bad), null, String(bad))
    }
    const { problems } = normalizeProject(minimal({ media: { x: { path: '../x.wav' } } }))
    assert.equal(problems[0].level, 'error')
})

test('project media requires a folder path and ignores url', () => {
    const urlOnly = normalizeProject(minimal({ media: { picture: { url: 'media/example.png', kind: 'image' } } }))
    assert.equal(urlOnly.problems.length, 1)
    assert.equal(urlOnly.problems[0].level, 'error')
    assert.equal(urlOnly.problems[0].where, 'media "picture"')
    assert.match(urlOnly.problems[0].message, /needs a "path"/)
    assert.equal('url' in urlOnly.project.media.picture, false)
    assert.equal(urlOnly.project.media.picture.name, 'picture')

    const badPathWithUrl = normalizeProject(minimal({ media: { song: { path: '../outside.flac', url: 'media/refinery-drums.flac' } } }))
    assert.equal(badPathWithUrl.problems.length, 1)
    assert.equal(badPathWithUrl.problems[0].level, 'error')
    assert.equal(badPathWithUrl.problems[0].where, 'media "song"')
    assert.match(badPathWithUrl.problems[0].message, /relative to the project folder/)
    assert.equal(badPathWithUrl.project.media.song.path, null)
    assert.equal('url' in badPathWithUrl.project.media.song, false)
    assert.equal(badPathWithUrl.project.media.song.name, 'song')

    const pathWithUrl = normalizeProject(minimal({ media: { song: { path: 'media/song.flac', url: 'https://example.com/song.flac' } } }))
    assert.deepEqual(pathWithUrl.problems, [])
    assert.equal(pathWithUrl.project.media.song.path, 'media/song.flac')
    assert.equal('url' in pathWithUrl.project.media.song, false)

    const empty = normalizeProject(minimal({ media: { empty: {} } }))
    assert.equal(empty.problems.length, 1)
    assert.equal(empty.problems[0].level, 'error')
    assert.equal(empty.problems[0].where, 'media "empty"')
    assert.match(empty.problems[0].message, /needs a "path"/)
})

test('transitions must name clips on their own track', () => {
    const raw = minimal()
    raw.sequences.main.tracks[0].clips[0].id = 'a'
    raw.sequences.main.tracks[0].clips[1].id = 'b'
    raw.sequences.main.tracks[0].transitions = [{ from: 'a', to: 'b', duration: 0.5 }, { from: 'a', to: 'zzz' }, {}]
    const { project, problems } = normalizeProject(raw)
    const kept = project.sequences.main.tracks[0].transitions
    assert.equal(kept.length, 1)
    assert.equal(kept[0].preset, 'dissolve')
    assert.equal(problems.filter(p => p.level === 'error').length, 2)
})

test('a transition that cannot play as written is an error that names it and says why', () => {
    // Clips a and b on one track, as [start, duration], and one transition "x".
    const project = (a, b, transition) => {
        const raw = minimal()
        raw.sequences.main.post = { enabled: false }
        raw.sequences.main.tracks[0] = {
            clips: [{ id: 'a', start: a[0], duration: a[1], dsl: DSL }, { id: 'b', start: b[0], duration: b[1], dsl: DSL }],
            transitions: [{ id: 'x', duration: 1, ...transition }],
        }
        return normalizeProject(raw)
    }
    const control = project([0, 4], [4, 4], { from: 'a', to: 'b', preset: 'wipe' })
    assert.deepEqual(control.problems, [])
    assert.equal(control.project.sequences.main.tracks[0].transitions.length, 1)

    const where = 'main › V1 › transition "x"'
    for (const [name, a, b, transition, reason] of [
        ['an unknown preset', [0, 4], [4, 4], { from: 'a', to: 'b', preset: 'crossfade' }, /preset "crossfade" is not one of dissolve, .*wipe.*; it plays the dissolve preset/],
        ['clips with a gap between them', [0, 3], [4, 4], { from: 'a', to: 'b' }, /"from" clip "a" ends at 3 s and "to" clip "b" starts at 4 s; .* never plays/],
        ['"from" and "to" swapped', [0, 4], [4, 4], { from: 'b', to: 'a' }, /"from" names "b" and "to" names "a", but "a" comes first; "from" is the outgoing clip, so it never plays/],
    ]) {
        const { problems } = project(a, b, transition)
        assert.equal(problems.length, 1, `${name}: ${JSON.stringify(problems)}`)
        assert.equal(problems[0].level, 'error', name)
        assert.equal(problems[0].where, where, name)
        assert.match(problems[0].message, reason, name)
    }

    // A transition with its own program plays that program, whatever its preset says.
    assert.deepEqual(project([0, 4], [4, 4], { from: 'a', to: 'b', preset: 'crossfade', dsl: DSL }).problems, [])
})

test('a nested sequence must exist and must not contain itself', () => {
    const raw = minimal()
    raw.sequences.main.tracks[0].clips.push({ start: 8, duration: 2, sequenceId: 'main' })
    raw.sequences.main.tracks[0].clips.push({ start: 10, duration: 2, sequenceId: 'missing' })
    const { project, problems } = normalizeProject(raw)
    assert.equal(project.sequences.main.tracks[0].clips.length, 2)
    assert.equal(problems.filter(p => p.level === 'error').length, 2)
})

test('overlaps and clips past the end are warnings, not errors', () => {
    const raw = minimal()
    Object.assign(raw.sequences.main.tracks[0].clips[1], { start: 3, duration: 6 })
    const { problems } = normalizeProject(raw)
    assert.deepEqual(problems.map(p => p.level), ['warning', 'warning'])
    assert.match(problems[0].message, /overlaps/)
    assert.match(problems[1].message, /past the end/)
})

test('a clip without its program or timing is reported', () => {
    const raw = minimal()
    raw.sequences.main.tracks[0].clips = [{ name: 'empty' }]
    const { project, problems } = normalizeProject(raw)
    assert.equal(project.sequences.main.tracks[0].clips[0].duration, 4)
    assert.equal(problems.filter(p => p.level === 'error').length, 3)
})

test('a post chain named by preset runs that preset', async () => {
    const { postPreset } = await import('../../js/data/presets.js')
    const raw = minimal()
    raw.sequences.main.post = { preset: 'industrial' }
    const { project, problems } = normalizeProject(raw)
    assert.deepEqual(problems, [])
    assert.equal(project.sequences.main.post.dsl, postPreset('industrial').dsl)
    raw.sequences.main.post = { preset: 'nope' }
    assert.match(normalizeProject(raw).problems[0].message, /not one of clean, cinema/)
})

test('effects are kept by folder path or inline, and bad ones are reported', () => {
    const { project, problems } = normalizeProject(minimal({
        effects: {
            flipTone: { path: 'effects/flipTone' },
            inline: { definition: { passes: [] }, shaders: { p: { glsl: 'x' } } },
            '2bad': { path: 'effects/x' },
            escape: { path: '../outside' },
            empty: {},
        },
    }))
    assert.deepEqual(Object.keys(project.effects), ['flipTone', 'inline'])
    assert.deepEqual(problems.map(p => p.where), ['effect "2bad"', 'effect "escape"', 'effect "empty"'])
    assert.equal(normalizeProject(minimal({ effects: { '': 1 } })).project.effects, undefined)
})

test('an effect named after an object property is reported and not kept', () => {
    const { project, problems } = normalizeProject(minimal({
        effects: {
            ['__proto__']: { definition: { passes: [] }, shaders: {} },
            constructor: { path: 'effects/constructor' },
            toString: { path: 'effects/toString' },
            flipTone: { path: 'effects/flipTone' },
        },
    }))
    assert.deepEqual(Object.keys(project.effects), ['flipTone'])
    assert.equal(Object.getPrototypeOf(project.effects), Object.prototype)
    assert.deepEqual(problems.map(p => p.where), ['effect "__proto__"', 'effect "constructor"', 'effect "toString"'])
    assert.match(problems[0].message, /built-in object property/)
})

test('a media name that is an object property is kept as an own entry', () => {
    const { project, problems } = normalizeProject(minimal({
        media: {
            ['__proto__']: { path: 'media/a.png' },
            constructor: { path: 'media/b.png' },
            still: { path: 'media/c.png' },
        },
    }))
    assert.deepEqual(Object.keys(project.media).sort(), ['__proto__', 'constructor', 'still'].sort())
    assert.equal(Object.getPrototypeOf(project.media), Object.prototype)
    assert.equal(project.media['__proto__'].path, 'media/a.png')
    assert.equal(project.media.constructor.kind, 'image')
    assert.deepEqual(problems, [])
})

test('a sequence name that is an object property is kept as an own entry', () => {
    const { project, problems } = normalizeProject({
        mainSequenceId: 'constructor',
        sequences: {
            ['__proto__']: { duration: 4, tracks: [] },
            constructor: { duration: 8, tracks: [] },
        },
    })
    assert.deepEqual(Object.keys(project.sequences).sort(), ['__proto__', 'constructor'].sort())
    assert.equal(Object.getPrototypeOf(project.sequences), Object.prototype)
    assert.equal(project.mainSequenceId, 'constructor')
    assert.equal(project.sequences.constructor.duration, 8)
    assert.deepEqual(problems, [])
})

test('a main sequence id that names nothing falls back to the first sequence', () => {
    const { project, problems } = normalizeProject(minimal({ mainSequenceId: 'constructor' }))
    assert.equal(project.mainSequenceId, 'main')
    assert.match(problems[0].message, /names no sequence/)
})

test('an audio clip whose media id is an object property names nothing', () => {
    const { problems } = normalizeProject(minimal({
        sequences: {
            main: {
                duration: 8,
                tracks: [],
                audioTracks: [{ clips: [{ start: 0, duration: 4, mediaId: 'constructor' }] }],
            },
        },
    }))
    assert.deepEqual(problems.map(p => p.where), ['main › A1 › "constructor"'])
    assert.match(problems[0].message, /names nothing under "media"/)
})

test('files Timeline cannot open are refused with a reason', () => {
    assert.throws(() => normalizeProject([]), /JSON object/)
    assert.throws(() => normalizeProject({ schema: 99, sequences: { a: {} } }), /schema 99/)
    assert.throws(() => normalizeProject({}), /at least one sequence/)
})
