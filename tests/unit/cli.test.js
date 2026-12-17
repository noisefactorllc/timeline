import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CLI = fileURLToPath(new URL('../../cli/timeline.mjs', import.meta.url))

for (const [command, option, value] of [
    ['check', '--sequence', 'alternate'],
    ['check', '--at', '2'],
    ['snapshot', '--from', '1'],
    ['render', '--at', '2'],
]) {
    test(`${command} rejects an unused ${option} option`, () => {
        const args = [CLI, command, '/no-such-timeline-project', option, value]
        if (command === 'snapshot') args.push('--at', '2')
        const result = spawnSync(process.execPath, args, { encoding: 'utf8' })
        assert.equal(result.status, 2, result.stderr)
        assert.match(result.stderr, new RegExp(option))
    })
}

test('with --json, a failure prints JSON', () => {
    const missing = spawnSync(process.execPath, [CLI, 'check', '/no-such-timeline-project', '--json'], { encoding: 'utf8' })
    assert.equal(missing.status, 1, missing.stderr)
    const failure = JSON.parse(missing.stdout)
    assert.equal(failure.ok, false)
    assert.match(failure.error.message, /project\.json does not exist/)

    const usage = spawnSync(process.execPath, [CLI, 'check', '/no-such-timeline-project', '--at', '2', '--json'], { encoding: 'utf8' })
    assert.equal(usage.status, 2, usage.stderr)
    assert.match(JSON.parse(usage.stdout).error.message, /--at/)
})

test('an empty or broken time fails with exit 1 and names the value, for --at, --from and --to', () => {
    for (const [command, option, value] of [
        ['snapshot', '--at', 'abc'],
        ['snapshot', '--at', ',2'],
        ['snapshot', '--at', '4,,5'],
        ['snapshot', '--at', '1:'],
        ['render', '--from', 'abc'],
        ['render', '--from', ''],
        ['render', '--to', ''],
        ['render', '--to', '1:'],
    ]) {
        const args = [CLI, command, '/no-such-timeline-project', option, value]
        const result = spawnSync(process.execPath, args, { encoding: 'utf8' })
        const call = `${command} ${option} "${value}"`
        assert.equal(result.status, 1, `${call}: ${result.stderr}`)
        assert.equal(result.stderr.trim(), `"${value}" is not a time; use seconds or minutes:seconds`, call)

        const json = spawnSync(process.execPath, [...args, '--json'], { encoding: 'utf8' })
        assert.equal(json.status, 1, `${call} --json: ${json.stderr}`)
        assert.equal(JSON.parse(json.stdout).error.message, `"${value}" is not a time; use seconds or minutes:seconds`, `${call} --json`)
    }
})

test('valid times still parse: the call goes on to read the project folder', () => {
    for (const args of [['snapshot', '--at', '4,12.5,1:04'], ['render', '--from', '0:10', '--to', '0:20']]) {
        const result = spawnSync(process.execPath, [CLI, args[0], '/no-such-timeline-project', ...args.slice(1)], { encoding: 'utf8' })
        assert.equal(result.status, 1, result.stderr)
        assert.match(result.stderr, /project\.json does not exist/, args.join(' '))
    }
})

for (const [command, option] of [['snapshot', '--at'], ['render', '--from'], ['render', '--to']]) {
    for (const json of [false, true]) {
        test(`${command} ${option} rejects extra time fields before output${json ? ' with --json' : ''}`, () => {
            const dir = mkdtempSync(join(tmpdir(), 'timeline-time-fields-'))
            try {
                const args = [CLI, command, join(dir, 'missing-project'), option, '1:2:3', '--out', join(dir, 'output')]
                if (json) args.push('--json')
                const result = spawnSync(process.execPath, args, { encoding: 'utf8' })
                assert.equal(result.status, 1, result.stderr)
                const message = '"1:2:3" is not a time; use seconds or minutes:seconds'
                if (json) {
                    assert.deepEqual(JSON.parse(result.stdout), { ok: false, error: { message } })
                    assert.equal(result.stderr, '')
                } else {
                    assert.equal(result.stderr.trim(), message)
                    assert.equal(result.stdout, '')
                }
                assert.deepEqual(readdirSync(dir), [])
            } finally {
                rmSync(dir, { recursive: true, force: true })
            }
        })
    }
}

// A stand-in for Chrome that refuses every request, never answers
// Browser.close and ignores SIGTERM.
const STUCK_CHROME = `#!/usr/bin/env node
const { createHash } = require('node:crypto')
const { writeFileSync } = require('node:fs')
const profile = process.argv.find(arg => arg.startsWith('--user-data-dir=')).slice(16)
writeFileSync(process.env.STUCK_CHROME_LOG, JSON.stringify({ pid: process.pid, profile }))
process.on('SIGTERM', () => {})
const server = require('node:http').createServer()
server.on('upgrade', (req, socket) => {
    const key = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    socket.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: ' + key + '\\r\\n\\r\\n')
    socket.on('error', () => {})
    let data = Buffer.alloc(0)
    socket.on('data', chunk => {
        data = Buffer.concat([data, chunk])
        while (data.length >= 2) {
            const extended = (data[1] & 127) === 126
            const head = extended ? 8 : 6
            if (data.length < head) return
            const size = extended ? data.readUInt16BE(2) : data[1] & 127
            if (data.length < head + size) return
            const mask = data.subarray(head - 4, head)
            const body = Buffer.from(data.subarray(head, head + size)).map((byte, i) => byte ^ mask[i % 4])
            const text = (data[0] & 15) === 1
            data = data.subarray(head + size)
            if (!text) continue
            const { id, method } = JSON.parse(body.toString())
            if (method === 'Browser.close') continue
            const reply = Buffer.from(JSON.stringify({ id, error: { message: 'refused' } }))
            socket.write(Buffer.concat([Buffer.from([0x81, reply.length]), reply]))
        }
    })
})
server.listen(0, '127.0.0.1', () => {
    process.stderr.write('DevTools listening on ws://127.0.0.1:' + server.address().port + '/\\n')
})
`

test('the command ends when Chrome never answers the request to close', { skip: process.platform === 'win32' }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'timeline-stuck-chrome-'))
    let chrome
    try {
        const path = join(dir, 'chrome.cjs')
        const log = join(dir, 'chrome.json')
        const project = join(dir, 'project')
        writeFileSync(path, STUCK_CHROME, { mode: 0o755 })
        mkdirSync(project)
        writeFileSync(join(project, 'project.json'), '{ "sequences": { "main": {} } }')
        const result = spawnSync(process.execPath, [CLI, 'check', project], {
            encoding: 'utf8', timeout: 20_000, killSignal: 'SIGKILL',
            env: { ...process.env, CHROME_PATH: path, STUCK_CHROME_LOG: log },
        })
        chrome = JSON.parse(readFileSync(log, 'utf8'))
        assert.equal(result.error, undefined, 'the command was still running after 20 s')
        assert.equal(result.status, 1, result.stderr)
        assert.match(result.stderr, /refused/)
        assert.throws(() => process.kill(chrome.pid, 0), { code: 'ESRCH' }, 'Chrome is still running')
        assert.equal(existsSync(chrome.profile), false, 'the temporary profile is still on disk')
    } finally {
        if (chrome) {
            try { process.kill(chrome.pid, 'SIGKILL') } catch { /* already gone */ }
            rmSync(chrome.profile, { recursive: true, force: true })
        }
        rmSync(dir, { recursive: true, force: true })
    }
})
