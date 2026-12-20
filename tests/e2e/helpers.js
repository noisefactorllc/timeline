// Shared helpers: boot the app and wait until a frame is fully compiled.

import { expect } from '@playwright/test'

/**
 * Snapshot every notice as it is inserted, so a brief notice stays observable
 * on a host that blocks its main thread through the insertion and the
 * dismissal. Install this before `boot()`; read the record with `toasts()`.
 */
export async function snapshotToasts(page) {
    await page.addInitScript(() => {
        window.__toasts = []
        // The notice markup comes from the Handfish bundle that index.html
        // loads. A notice is a .hf-toast container holding a .hf-toast-message
        // element, and tests/e2e/storage-textures.spec.js reads that message
        // element. Match either node so an insertion that adds the message
        // alone, or a text change inside it, still records the notice.
        const SELECTOR = '.hf-toast-message, .hf-toast'
        const messageOf = node => {
            const match = node?.closest?.(SELECTOR) || node?.querySelector?.(SELECTOR)
            if (!match) return null
            return match.matches('.hf-toast-message') ? match : match.querySelector('.hf-toast-message') || match
        }
        const rendered = el => {
            const style = getComputedStyle(el)
            const rect = el.getBoundingClientRect()
            return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
        }
        let ticking = false
        const tick = () => {
            const open = window.__toasts.filter(t => t.removedAt === null)
            for (const entry of open) if (entry.el.isConnected && rendered(entry.el)) entry.frames++
            if (open.length) requestAnimationFrame(tick)
            else ticking = false
        }
        const schedule = () => {
            if (ticking) return
            ticking = true
            requestAnimationFrame(tick)
        }
        const snapshot = node => {
            const message = messageOf(node)
            const text = message?.textContent?.trim()
            if (!text || window.__toasts.some(t => t.text === text)) return
            window.__toasts.push({ text, el: message, renderedAtInsert: rendered(message), insertedAt: performance.now(), removedAt: null, frames: 0 })
            schedule()
        }
        const retire = node => {
            const message = messageOf(node)
            const text = message?.textContent?.trim()
            const entry = text && window.__toasts.find(t => t.text === text && t.removedAt === null)
            if (entry) entry.removedAt = performance.now()
        }
        new MutationObserver(mutations => {
            for (const mutation of mutations) {
                snapshot(mutation.target)
                for (const node of mutation.addedNodes) snapshot(node)
                for (const node of mutation.removedNodes) retire(node)
            }
        }).observe(document, { childList: true, subtree: true, characterData: true })
    })
}

/**
 * The notices `snapshotToasts` recorded: their text, and whether each one was
 * rendered. A notice counts as rendered when it was laid out as it entered the
 * document and the display loop drew at least one frame with it present, so one
 * inserted and removed inside a single task never counts.
 */
export function toasts(page) {
    return page.evaluate(() =>
        window.__toasts.map(({ text, renderedAtInsert, frames }) => ({ text, visible: renderedAtInsert && frames > 0 })))
}

/** Wait until a rendered notice carries exactly `text`. */
export async function expectNotice(page, text) {
    await expect.poll(async () => {
        const seen = await toasts(page)
        return seen.filter(t => t.visible && t.text === text).length > 0
    }).toBe(true)
}

export async function boot(page, { pauseThumbnails = true, demo = true } = {}) {
    const errors = []
    page.on('pageerror', err => errors.push(err.message))
    await page.goto('/index.html')
    await page.waitForFunction(() => window.__timeline?.ready === true, null, { timeout: 180_000 })
    if (pauseThumbnails) await page.evaluate(() => { window.__timeline.thumbs.paused = true })
    if (demo) {
        await page.evaluate(async () => {
            const tl = window.__timeline
            await tl.actions.openDemo()
            const drop = tl.store.seq.markers.find(m => m.name === 'Drop')
            if (drop) tl.actions.seek(drop.time + 1)
        })
        await settleAt(page, await page.evaluate(() => window.__timeline.store.playhead))
    }
    return errors
}

/** Seek and wait until every layer of the frame has compiled and drawn. */
export async function settleAt(page, t, { timeout = 180_000 } = {}) {
    await page.evaluate(t => window.__timeline.actions.seek(t), t)
    try {
        await page.waitForFunction(() => {
            const tl = window.__timeline
            const busy = [...tl.pool.entries.values()].some(e => e.job)
            return !busy && tl.renderer.lastMissing === 0 && !tl.previewStale
        }, null, { timeout })
    } catch (err) {
        // Name what stayed unsettled: the pool, the frame loop or the render.
        const state = await page.evaluate(() => window.__timeline.frameState()).catch(() => null)
        throw new Error(`the frame at ${t}s never settled: ${JSON.stringify(state)} (${err.message})`)
    }
    // Two animation frames so the settled frame reaches the monitor.
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
}

/** Mean brightness and colour spread of the monitor canvas. */
export async function monitorStats(page) {
    return page.evaluate(() => {
        const src = document.querySelector('.tl-monitor-canvas')
        const c = document.createElement('canvas')
        c.width = 64
        c.height = 36
        const g = c.getContext('2d')
        g.drawImage(src, 0, 0, 64, 36)
        const d = g.getImageData(0, 0, 64, 36).data
        let sum = 0
        let min = 255
        let max = 0
        for (let i = 0; i < d.length; i += 4) {
            const v = (d[i] + d[i + 1] + d[i + 2]) / 3
            sum += v
            if (v < min) min = v
            if (v > max) max = v
        }
        return { mean: sum / (d.length / 4), min, max }
    })
}
