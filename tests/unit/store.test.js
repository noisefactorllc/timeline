import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '../../js/store.js'

test('setActiveSequence ignores an id that names an object property', () => {
    const store = new Store()
    store.project = { sequences: { main: { id: 'main' } }, sequenceOrder: ['main'] }
    store.setActiveSequence('main')
    assert.equal(store.activeSeqId, 'main')
    store.setActiveSequence('constructor')
    assert.equal(store.activeSeqId, 'main')
    store.setActiveSequence('__proto__')
    assert.equal(store.activeSeqId, 'main')
})

test('setActiveSequence accepts a sequence whose id names an object property', () => {
    const store = new Store()
    const sequences = { ['constructor']: { id: 'constructor' } }
    store.project = { sequences, sequenceOrder: ['constructor'] }
    store.setActiveSequence('constructor')
    assert.equal(store.activeSeqId, 'constructor')
})
