import { test, expect } from '@playwright/test'
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const GOOD = 'search synth, filter\ncell(scale: 20)\n  .write(o0)\nrender(o0)'
const BROKEN = 'search synth, filter\nclel(scale: 20)\n  .write(o0)\nrender(o0)'

function run(args, preload) {
    return new Promise(resolve => {
        const env = { ...process.env }
        delete env.FORCE_COLOR
        const child = spawn(process.execPath, [...(preload ? ['--import', preload] : []), 'cli/timeline.mjs', ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
        let stdout = ''
        let stderr = ''
        child.stdout.on('data', d => { stdout += d })
        child.stderr.on('data', d => { stderr += d })
        child.on('exit', status => resolve({ status, stdout, stderr }))
    })
}

function writeProject(dir, dsl) {
    writeFileSync(join(dir, 'project.json'), JSON.stringify({
        name: 'CLI test',
        media: { drums: { path: 'media/drums.flac' } },
        sequences: {
            main: {
                duration: 4,
                tracks: [{ clips: [{ name: 'Cells', start: 0, duration: 4, dsl }] }],
                audioTracks: [{ clips: [{ mediaId: 'drums', start: 0 }] }],
            },
        },
    }))
}

test('the command line checks a project folder and renders frames of it', async ({ baseURL }) => {
    const dir = mkdtempSync(join(tmpdir(), 'timeline-cli-test-'))
    try {
        mkdirSync(join(dir, 'media'))
        copyFileSync('media/refinery-drums.flac', join(dir, 'media', 'drums.flac'))
        const url = `${baseURL}/`

        writeProject(dir, BROKEN)
        const failed = await run(['check', dir, '--url', url, '--json'])
        expect(failed.status, failed.stderr).toBe(1)
        const report = JSON.parse(failed.stdout)
        expect(report.errors.map(e => e.where)).toEqual(['main › V1 › "Cells" at 00:00:00:00'])
        expect(report.sequences).toEqual([{ id: 'main', name: 'main', size: '1920x1080', fps: 30, duration: 4, bpm: 120, clips: 1, audioClips: 1 }])

        writeProject(dir, GOOD)
        const passed = await run(['check', dir, '--url', url])
        expect(passed.status, passed.stdout + passed.stderr).toBe(0)
        expect(passed.stdout.trim().split('\n').at(-1)).toBe('ok')

        const shot = await run(['snapshot', dir, '--url', url, '--at', '1,0:02.5', '--scale', '0.25', '--json'])
        expect(shot.status, shot.stderr).toBe(0)
        const { frames, width, height } = JSON.parse(shot.stdout)
        expect([width, height]).toEqual([480, 270])
        expect(frames.map(f => f.timecode)).toEqual(['00:00:01:00', '00:00:02:15'])
        for (const f of frames) {
            const png = readFileSync(f.path)
            expect(png.subarray(1, 4).toString()).toBe('PNG')
            expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([480, 270])
        }

        const video = await run(['render', dir, '--url', url, '--to', '1', '--scale', '0.25', '--json'])
        expect(video.status, video.stderr).toBe(0)
        const rendered = JSON.parse(video.stdout)
        expect(rendered.frames).toBe(30)
        expect([rendered.width, rendered.height]).toEqual([480, 270])
        const bytes = readFileSync(rendered.path)
        expect(bytes.length).toBe(rendered.size)
        expect(bytes.subarray(4, 8).toString()).toBe('ftyp')

        const missing = await run(['check', join(dir, 'nope'), '--url', url])
        expect(missing.status).toBe(1)
        expect(missing.stderr).toContain('project.json does not exist')
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
})

test('the command line runs a project with a custom effect kept as files in its folder', async ({ baseURL }) => {
    const dir = mkdtempSync(join(tmpdir(), 'timeline-cli-effect-'))
    try {
        mkdirSync(join(dir, 'effects', 'flipTone', 'glsl'), { recursive: true })
        writeFileSync(join(dir, 'effects', 'flipTone', 'definition.json'), JSON.stringify({
            name: 'Flip tone',
            passes: [{ name: 'render', program: 'flip', inputs: { inputTex: 'inputTex' }, outputs: { fragColor: 'outputTex' } }],
        }))
        copyFileSync('tests/fixtures/flip-tone.glsl', join(dir, 'effects', 'flipTone', 'glsl', 'flip.glsl'))
        const project = {
            effects: { flipTone: { path: 'effects/flipTone' }, broken: { path: 'effects/broken' } },
            sequences: { main: { duration: 2, post: { enabled: false }, tracks: [{ clips: [
                { start: 0, duration: 2, dsl: 'search synth, filter, user\nnoise()\n  .flipTone()\n  .write(o0)\nrender(o0)' },
            ] }] } },
        }
        writeFileSync(join(dir, 'project.json'), JSON.stringify(project))
        const url = `${baseURL}/`
        const failed = await run(['check', dir, '--url', url, '--json'])
        const report = JSON.parse(failed.stdout)
        expect(report.errors.map(e => `${e.where}: ${e.message}`)).toEqual(['effect "broken": effects/broken/definition.json could not be read'])

        delete project.effects.broken
        writeFileSync(join(dir, 'project.json'), JSON.stringify(project))
        const passed = await run(['check', dir, '--url', url])
        expect(passed.status, passed.stdout + passed.stderr).toBe(0)
        const shot = await run(['snapshot', dir, '--url', url, '--at', '1', '--scale', '0.25', '--json'])
        expect(shot.status, shot.stderr).toBe(0)
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
})

test('the command line does not serve a canonical path outside the project folder', async ({ baseURL }) => {
    const dir = mkdtempSync(join(tmpdir(), 'timeline-cli-boundary-'))
    try {
        const project = join(dir, 'project')
        mkdirSync(join(project, 'media'), { recursive: true })
        copyFileSync('media/refinery-drums.flac', join(dir, 'outside.flac'))
        const preload = join(dir, 'canonical-path.mjs')
        writeFileSync(preload, `
            import fs from 'node:fs/promises'
            import { syncBuiltinESMExports } from 'node:module'
            const realpath = fs.realpath
            fs.realpath = async path => path === ${JSON.stringify(join(project, 'media', 'drums.flac'))}
                ? ${JSON.stringify(join(dir, 'outside.flac'))} : realpath(path)
            syncBuiltinESMExports()
        `)
        writeProject(project, GOOD)

        const result = await run(['check', project, '--url', `${baseURL}/`, '--json'], preload)
        expect(result.status, result.stderr).toBe(1)
        expect(JSON.parse(result.stdout).errors.some(error => error.where === 'media "drums"')).toBe(true)
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
})

test('the command line fails a check when the page throws an exception', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'timeline-cli-page-error-'))
    const server = createServer((_request, response) => {
        response.setHeader('Content-Type', 'text/html')
        response.end(`<script>
            window.__timeline = {
                ready: true,
                check: () => new Promise(resolve => {
                    setTimeout(() => { throw new Error('check page failure') }, 0)
                    setTimeout(() => resolve({ project: 'CLI test', sequences: [], programs: 0, errors: [], warnings: [], ok: true }), 100)
                }),
            }
        </script>`)
    })
    try {
        writeFileSync(join(dir, 'project.json'), '{}')
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
        const url = `http://127.0.0.1:${server.address().port}/`
        const result = await run(['check', dir, '--url', url, '--json'])
        expect(result.status, result.stderr).toBe(1)
        const report = JSON.parse(result.stdout)
        expect(report.ok).toBe(false)
        expect(report.pageErrors.join('\n')).toContain('check page failure')
        expect(report.errors.some(error => error.where === 'page' && error.message.includes('check page failure'))).toBe(true)
    } finally {
        await new Promise(resolve => server.close(resolve))
        rmSync(dir, { recursive: true, force: true })
    }
})

test('render fails and writes no file for a range outside the sequence', async ({ baseURL }) => {
    const dir = mkdtempSync(join(tmpdir(), 'timeline-cli-range-'))
    try {
        writeFileSync(join(dir, 'project.json'), JSON.stringify({
            sequences: { main: { duration: 4, post: { enabled: false }, tracks: [{ clips: [{ start: 0, duration: 4, dsl: GOOD }] }] } },
        }))
        const url = `${baseURL}/`
        for (const [range, value] of [[['--from', '3', '--to', '5'], 5], [['--from', '5'], 5]]) {
            const result = await run(['render', dir, '--url', url, ...range, '--scale', '0.25', '--json'])
            expect(result.status, result.stdout + result.stderr).toBe(1)
            expect(JSON.parse(result.stdout).error.message).toContain(`${value} s is outside main (0 to 4 s)`)
            expect(existsSync(join(dir, 'renders')), `${range.join(' ')} wrote a file`).toBe(false)
        }
        const inside = await run(['render', dir, '--url', url, '--from', '3', '--to', '4', '--scale', '0.25', '--json'])
        expect(inside.status, inside.stderr).toBe(0)
        expect(JSON.parse(inside.stdout).frames).toBe(30)
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
})

const RENDER_PROGRESS_LINE = /^(?:prepare|Checking the encoders|Mixing the audio|Preparing the renderers|(?:warming up|rendering) \d+ of \d+ frames|finishing the file)  \(\d+ s\)$/
const STACK_LINE = /(?:^\s*at\s+|https?:\/\/|file:\/\/|^\w*Error:)/

function expectPageFailure(plain, json, command, message, call) {
    expect(plain.status, call).toBe(1)
    const lines = plain.stderr.trim().split('\n')
    expect(lines.at(-1), call).toBe(message)
    for (const line of lines) expect(line, call).not.toMatch(STACK_LINE)
    if (command === 'snapshot') expect(lines, call).toEqual([message])
    else {
        for (const line of lines.slice(0, -1)) expect(line, call).toMatch(RENDER_PROGRESS_LINE)
    }
    expect(json.status, `${call} --json`).toBe(1)
    expect(json.stderr.trim(), `${call} --json`).toBe('')
    expect(JSON.parse(json.stdout), `${call} --json`).toEqual({ ok: false, error: { message } })
    return lines
}

test('a failure in the page prints its one-line message without stack lines', async ({ baseURL }) => {
    const dir = mkdtempSync(join(tmpdir(), 'timeline-cli-message-'))
    try {
        writeFileSync(join(dir, 'project.json'), JSON.stringify({
            sequences: { main: { duration: 8, post: { enabled: false }, tracks: [{ clips: [{ start: 0, duration: 8, dsl: GOOD }] }] } },
        }))
        const url = `${baseURL}/`
        for (const [args, message] of [
            [['snapshot', dir, '--at', '1', '--sequence', 'nope'], 'There is no sequence "nope"'],
            [['render', dir, '--sequence', 'nope'], 'There is no sequence "nope"'],
            [['snapshot', dir, '--at', '9', '--scale', '0.25'], '9 s is outside main (0 to 8 s)'],
        ]) {
            const call = args.filter(a => a !== dir).join(' ')
            const plain = await run([...args, '--url', url])
            const json = await run([...args, '--url', url, '--json'])
            expectPageFailure(plain, json, args[0], message, call)
        }
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
})

test('a delayed render error keeps the message as the final stderr line and --json stderr empty', async ({ baseURL }) => {
    const dir = mkdtempSync(join(tmpdir(), 'timeline-cli-delayed-error-'))
    try {
        writeFileSync(join(dir, 'project.json'), JSON.stringify({
            sequences: { main: { duration: 8, post: { enabled: false }, tracks: [{ clips: [{ start: 0, duration: 8, dsl: GOOD }] }] } },
        }))
        const preload = join(dir, 'delay-error-retrieval.mjs')
        writeFileSync(preload, `
            const NativeWebSocket = globalThis.WebSocket
            globalThis.WebSocket = class DelayedErrorWebSocket extends NativeWebSocket {
                constructor(...args) {
                    super(...args)
                    this._delayed = new Set()
                    this._progressIds = new Set()
                    this._sawPrepare = false
                    this._pendingDeliveries = []
                }
                send(data) {
                    const msg = JSON.parse(data)
                    if (msg.method === 'Runtime.callFunctionOn') this._delayed.add(msg.id)
                    else if (msg.method === 'Runtime.evaluate' && String(msg.params?.expression || '').includes('renderState')) {
                        this._progressIds.add(msg.id)
                    }
                    return super.send(data)
                }
                addEventListener(type, listener, options) {
                    if (type !== 'message') return super.addEventListener(type, listener, options)
                    return super.addEventListener(type, event => {
                        const msg = JSON.parse(event.data)
                        if (msg.id && this._progressIds.has(msg.id)) {
                            this._progressIds.delete(msg.id)
                            listener(event)
                            if (msg.result?.result?.value?.phase === 'prepare') {
                                this._sawPrepare = true
                                while (this._pendingDeliveries.length) this._pendingDeliveries.shift()()
                            }
                            return
                        }
                        if (msg.id && this._delayed.has(msg.id)) {
                            this._delayed.delete(msg.id)
                            setTimeout(() => {
                                if (this._sawPrepare) listener(event)
                                else {
                                    let done = false
                                    const deliver = () => {
                                        if (done) return
                                        done = true
                                        listener(event)
                                    }
                                    this._pendingDeliveries.push(deliver)
                                    setTimeout(deliver, 4000)
                                }
                            }, 3500)
                            return
                        }
                        listener(event)
                    }, options)
                }
            }
        `)
        const url = `${baseURL}/`
        const args = ['render', dir, '--sequence', 'nope', '--url', url]
        const message = 'There is no sequence "nope"'
        const plain = await run(args, preload)
        const json = await run([...args, '--json'], preload)
        const lines = expectPageFailure(plain, json, 'render', message, 'render --sequence nope (3.5 s delay)')
        expect(lines.length).toBeGreaterThanOrEqual(2)
        expect(lines[0]).toMatch(/^prepare  \(\d+ s\)$/)
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
})

test('an in-flight render progress poll cannot write after the render settles', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'timeline-cli-settled-ticker-'))
    const server = createServer((_request, response) => {
        response.setHeader('Content-Type', 'text/html')
        response.end(`<script>
            window.__timeline = {
                ready: true,
                renderState: {},
                render() {
                    this.renderState = { phase: 'prepare', done: 0, total: 0 }
                    return new Promise((_, reject) => setTimeout(() => reject(new Error('late render failure')), 2600))
                },
            }
        </script>`)
    })
    try {
        writeFileSync(join(dir, 'project.json'), '{}')
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
        const url = `http://127.0.0.1:${server.address().port}/`
        const marker = join(dir, 'delivered-after-settle')
        const preload = join(dir, 'delay-render-state.mjs')
        writeFileSync(preload, `
            import { writeFileSync } from 'node:fs'
            const NativeWebSocket = globalThis.WebSocket
            globalThis.WebSocket = class DelayedProgressWebSocket extends NativeWebSocket {
                constructor(...args) {
                    super(...args)
                    this._progressIds = new Set()
                    this._closeIds = new Set()
                    this._heldProgress = null
                }
                send(data) {
                    const msg = JSON.parse(data)
                    if (msg.method === 'Runtime.evaluate' && String(msg.params?.expression || '').includes('renderState')) {
                        this._progressIds.add(msg.id)
                    } else if (msg.method === 'Browser.close') {
                        this._closeIds.add(msg.id)
                    }
                    return super.send(data)
                }
                addEventListener(type, listener, options) {
                    if (type !== 'message') return super.addEventListener(type, listener, options)
                    return super.addEventListener(type, event => {
                        const msg = JSON.parse(event.data)
                        if (msg.id && this._progressIds.has(msg.id)) {
                            this._progressIds.delete(msg.id)
                            this._heldProgress = () => listener(event)
                            return
                        }
                        if (msg.id && this._closeIds.has(msg.id)) {
                            this._closeIds.delete(msg.id)
                            if (this._heldProgress) {
                                const deliver = this._heldProgress
                                this._heldProgress = null
                                deliver()
                                writeFileSync(${JSON.stringify(marker)}, 'delivered')
                                setTimeout(() => listener(event), 20)
                                return
                            }
                        }
                        listener(event)
                    }, options)
                }
            }
        `)
        const plain = await run(['render', dir, '--url', url], preload)
        expect(existsSync(marker), 'in-flight progress reply was not delivered after render settlement').toBe(true)
        expect(plain.status, plain.stderr).toBe(1)
        expect(plain.stderr.trim()).toBe('late render failure')
    } finally {
        await new Promise(resolve => server.close(resolve))
        rmSync(dir, { recursive: true, force: true })
    }
})
