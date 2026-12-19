import test from 'node:test'
import assert from 'node:assert/strict'
import { AudioEngine } from '../../js/audio/engine.js'

class StubAudioState {}

test('stop stays working when the audio context rejects the source', () => {
    const engine = new AudioEngine({ AudioState: StubAudioState })
    engine.source = {
        stop() { throw new Error('already stopped') },
        disconnect() { throw new Error('InvalidStateError: context closed') },
    }
    engine.playing = true

    engine.stop()

    assert.equal(engine.playing, false)
    assert.equal(engine.source, null)
    assert.equal(engine._clock, null)
})

test('the mix key reads media by own key, not from the prototype', async () => {
    const { mixKey } = await import('../../js/audio/engine.js')
    const seq = {
        duration: 4,
        audioTracks: [{ id: 'a1', name: 'A1', clips: [{ mediaId: 'constructor', start: 0, duration: 4 }] }],
    }
    const key = JSON.parse(mixKey({ media: { still: { id: 'still', kind: 'image', path: 'media/a.png' } } }, seq))
    assert.deepEqual(key.media, [null])
    const own = JSON.parse(mixKey({ media: { ['constructor']: { id: 'constructor', kind: 'audio', path: 'media/a.wav' } } }, seq))
    assert.equal(typeof own.media[0], 'string')
})
