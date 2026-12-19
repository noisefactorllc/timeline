/**
 * Track registration in the audio engine: a track that leaves a sequence must
 * stop answering `audio()`.
 *
 * The engine resolves a disconnected device, or a channel that is no longer
 * registered, to `min`. An entry the host leaves registered keeps the values
 * it last held, so a removed track would keep driving visuals forever.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { AudioEngine } from '../../js/audio/engine.js'

/** The engine AudioState registration surface these tests drive. */
class StubAudioState {
    constructor() {
        this.low = 0
        this.mid = 0
        this.high = 0
        this.vol = 0
        this.raw = 0
        this.fft = new Float32Array(16)
        this.devices = new Map()
        this.defaultChannels = new Map()
        this.defaultConnected = false
    }

    registerDefaultChannels(count) {
        if (!Number.isInteger(count) || count < 1) return null
        this.defaultConnected = true
        for (let channel = 1; channel <= count; channel++) {
            if (!this.defaultChannels.has(channel)) this.defaultChannels.set(channel, new StubAudioState())
        }
        for (const channel of [...this.defaultChannels.keys()]) {
            if (channel > count) this.defaultChannels.delete(channel)
        }
        return this.defaultChannels
    }

    getDefaultChannelState(channel) {
        if (!this.defaultConnected) return null
        return this.defaultChannels.get(channel) || null
    }

    disconnectDefaultInput() {
        this.defaultConnected = false
    }

    registerDevice(device) {
        if (!device || typeof device.id !== 'string' || !device.id) return null
        let entry = this.devices.get(device.id)
        if (!entry) {
            entry = { id: device.id, name: '', connected: false, channels: new Map() }
            this.devices.set(device.id, entry)
        }
        entry.name = typeof device.name === 'string' ? device.name : ''
        entry.connected = true
        if (!entry.channels.has(1)) entry.channels.set(1, new StubAudioState())
        return entry
    }

    getDeviceChannelState(selector = {}) {
        if (!selector.name && !selector.id && selector.channel === undefined) return this
        if (!Number.isInteger(selector.channel) || selector.channel < 1 || selector.channel > 32) return null
        const entry = selector.id
            ? this.devices.get(selector.id)
            : [...this.devices.values()].find(candidate => candidate.name === selector.name)
        if (!entry?.connected) return null
        return entry.channels.get(selector.channel) || null
    }

    disconnectDevice(id) {
        const entry = this.devices.get(id)
        if (!entry) return
        entry.connected = false
    }

    setSpectrum() {}
    setWaveform() {}
    setRaw(value) { this.raw = Number.isFinite(value) ? value : 0 }
}

const track = (id, name) => ({ id, name, muted: false, solo: false, gain: 1, clips: [] })

function sequence(id, tracks) {
    return { id, duration: 4, audioTracks: tracks, audioSensitivity: 1 }
}

test('a track that leaves the sequence resolves to min instead of its last values', () => {
    const engine = new AudioEngine({ AudioState: StubAudioState })
    const drums = track('a1', 'Drums')
    const synths = track('a2', 'Synths')

    engine.feed(sequence('main', [drums, synths]), 1)
    engine.state.getDeviceChannelState({ name: 'Drums', channel: 1 }).low = 0.8
    assert.ok(engine.state.getDeviceChannelState({ name: 'Drums', channel: 1 }))

    engine.feed(sequence('main', [synths]), 1)

    assert.equal(engine.state.getDeviceChannelState({ name: 'Drums', channel: 1 }), null)
    assert.equal(engine.state.getDeviceChannelState({ id: 'a1', channel: 1 }), null)
    assert.ok(engine.state.getDeviceChannelState({ name: 'Synths', channel: 1 }))
})

test('a sequence with no audio track registers no default channel', () => {
    const engine = new AudioEngine({ AudioState: StubAudioState })
    const drums = track('a1', 'Drums')

    engine.feed(sequence('main', [drums]), 1)
    assert.ok(engine.state.getDefaultChannelState(1))

    engine.feed(sequence('main', []), 1)

    assert.equal(engine.state.getDefaultChannelState(1), null)
})
