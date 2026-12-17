import { test, expect } from '@playwright/test'
import { spawnSync } from 'node:child_process'

// The e2e entrypoint maps changed paths to specs. `--list` proves the
// selection without launching a browser: a changed spec selects itself, a
// changed entrypoint selects this spec, and a changed path no spec maps to
// selects the whole suite. A list run carries no suite summary, so the
// strict reporter does not pass it; these tests read the listing itself.

const ENTRY = 'scripts/e2e-tests.mjs'
// Playwright counts in the singular for one: "Total: 1 test in 1 file". A shard
// can hold one file, so both forms must parse.
const TOTAL = /Total: \d+ tests? in \d+ files?/

function listSelection(changed) {
    const env = { ...process.env }
    // A listing run selects on its own terms; the caller's own shard variables
    // must not cut it.
    delete env.NM_SHARD_INDEX
    delete env.NM_SHARD_COUNT
    if (changed === null) delete env.NM_CHANGED_FILES
    else env.NM_CHANGED_FILES = changed
    const run = spawnSync('node', [ENTRY, '--list'], { env, encoding: 'utf8' })
    expect(run.error, run.stderr).toBeUndefined()
    return run.stdout
}

test('a changed spec selects itself', () => {
    const out = listSelection('tests/e2e/audio.spec.js')
    expect(out).toContain('Total: 5 tests in 1 file')
})

test('the entrypoint selects this spec', () => {
    const out = listSelection(ENTRY)
    expect(out).toContain('entrypoint.spec.js')
    expect(out).not.toContain('audio.spec.js')
})

test('a changed path no spec maps to selects the whole suite', () => {
    const whole = listSelection(null).match(TOTAL)[0]
    const out = listSelection('js/app.js')
    expect(out).toContain('audio.spec.js')
    expect(out).toContain('smoke.spec.js')
    expect(out.match(TOTAL)[0]).toBe(whole)
})

function listShard(index, count) {
    const env = { ...process.env, NM_SHARD_INDEX: String(index), NM_SHARD_COUNT: String(count) }
    delete env.NM_CHANGED_FILES
    const run = spawnSync('node', [ENTRY, '--list'], { env, encoding: 'utf8' })
    expect(run.error, run.stderr).toBeUndefined()
    return run.stdout
}

const testsOf = out => Number(/Total: (\d+) tests?/.exec(out.match(TOTAL)[0])[1])
const casesOf = out => new Set([...out.matchAll(/› ([^\n]+)$/gm)].map(m => m[1].trim()))

// A shard must cut the tests themselves: a slice of the run's one directory
// entry puts the whole suite in shard 0, which no invocation can finish in its
// bound, and leaves every other shard empty.
test('the shards split the whole suite: each test runs in exactly one shard, and every shard runs some', () => {
    const whole = casesOf(listSelection(null))
    const seen = new Map()
    let tests = 0
    for (let index = 0; index < 8; index++) {
        const out = listShard(index, 8)
        const cases = casesOf(out)
        expect(cases.size, `shard ${index} runs no test`).toBeGreaterThan(0)
        expect(cases.size).toBe(testsOf(out))
        tests += testsOf(out)
        for (const name of cases) {
            expect(seen.has(name), `${name} runs in shards ${seen.get(name)} and ${index}`).toBe(false)
            seen.set(name, index)
        }
    }
    expect([...seen.keys()].sort()).toEqual([...whole].sort())
    expect(tests).toBe(testsOf(listSelection(null)))
})
