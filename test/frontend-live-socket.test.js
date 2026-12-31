import assert from 'node:assert/strict'
import test from 'node:test'

import { createServer } from 'vite'

class FakeWebSocket {
  static instances = []

  constructor(url) {
    this.url = url
    this.listeners = new Map()
    this.sent = []
    this.closeCalls = []
    FakeWebSocket.instances.push(this)
  }

  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, [])
    this.listeners.get(type).push(handler)
  }

  emit(type, event = {}) {
    for (const handler of this.listeners.get(type) || []) handler(event)
  }

  send(message) {
    this.sent.push(message)
  }

  close(code, reason = '') {
    this.closeCalls.push({ code, reason })
    this.emit('close', { code, reason })
  }
}

test('frontend WebSocket closes at its lifetime limit without reconnecting', async () => {
  const vite = await createServer({
    appType: 'custom',
    logLevel: 'silent',
    // This SSR-only test uses a fake WebSocket and needs no local TLS certificate.
    server: { middlewareMode: true, https: false }
  })
  const { createLiveSocket, normalizeLiveSocketTimeoutMinutes } = await vite.ssrLoadModule('/src/frontend/utils/api.js')
  const originalWindow = globalThis.window
  const originalLocalStorage = globalThis.localStorage
  const originalWebSocket = globalThis.WebSocket
  const originalSetTimeout = globalThis.setTimeout
  const originalClearTimeout = globalThis.clearTimeout

  globalThis.window = {
    location: {
      origin: 'https://example.com',
      protocol: 'https:',
      host: 'example.com'
    }
  }
  globalThis.localStorage = { getItem: () => '' }
  globalThis.WebSocket = FakeWebSocket
  const timers = []
  globalThis.setTimeout = (callback, delay) => {
    const timer = { callback, delay, cleared: false }
    timers.push(timer)
    return timer
  }
  globalThis.clearTimeout = timer => {
    if (timer) timer.cleared = true
  }
  FakeWebSocket.instances = []

  let liveSocket = null
  let unlimitedSocket = null
  try {
    const statuses = []
    const timeouts = []
    liveSocket = createLiveSocket('all', {
      timeoutMinutes: 1,
      onStatus: status => statuses.push(status),
      onTimeout: timeout => timeouts.push(timeout)
    }, 0, ['server-1'])

    const socket = FakeWebSocket.instances[0]
    socket.emit('open')
    assert.equal(timers.length, 1)
    assert.equal(timers[0].delay, 60 * 1000)
    timers[0].callback()

    assert.deepEqual(socket.closeCalls, [{
      code: 1000,
      reason: 'connection lifetime exceeded'
    }])
    assert.equal(FakeWebSocket.instances.length, 1)
    assert.equal(liveSocket.isConnected, false)
    assert.deepEqual(timeouts, [{ durationMs: 60 * 1000 }])
    assert.deepEqual(statuses.at(-1), {
      connected: false,
      reason: 'connection lifetime exceeded'
    })

    unlimitedSocket = createLiveSocket('all')
    const unlimitedWebSocket = FakeWebSocket.instances[1]
    unlimitedWebSocket.emit('open')
    assert.equal(timers.length, 1)
    assert.deepEqual(unlimitedWebSocket.closeCalls, [])
    assert.equal(normalizeLiveSocketTimeoutMinutes(0), 0)
    assert.equal(normalizeLiveSocketTimeoutMinutes(20), 20)
    assert.equal(normalizeLiveSocketTimeoutMinutes(-1), 0)
    assert.equal(normalizeLiveSocketTimeoutMinutes(1441), 0)
  } finally {
    liveSocket?.close()
    unlimitedSocket?.close()
    globalThis.window = originalWindow
    globalThis.localStorage = originalLocalStorage
    globalThis.WebSocket = originalWebSocket
    globalThis.setTimeout = originalSetTimeout
    globalThis.clearTimeout = originalClearTimeout
    await vite.close()
  }
})

test('frontend WebSocket sends ping when idle, reconnects on heartbeat timeout, and recovers on online event', async () => {
  const vite = await createServer({
    appType: 'custom',
    logLevel: 'silent',
    server: { middlewareMode: true, https: false }
  })
  const { createLiveSocket } = await vite.ssrLoadModule('/src/frontend/utils/api.js')
  const originalWindow = globalThis.window
  const originalLocalStorage = globalThis.localStorage
  const originalWebSocket = globalThis.WebSocket
  const originalSetTimeout = globalThis.setTimeout
  const originalClearTimeout = globalThis.clearTimeout
  const originalSetInterval = globalThis.setInterval
  const originalClearInterval = globalThis.clearInterval
  const originalDateNow = Date.now

  const windowListeners = new Map()
  globalThis.window = {
    location: {
      origin: 'https://example.com',
      protocol: 'https:',
      host: 'example.com'
    },
    addEventListener(type, handler) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set())
      windowListeners.get(type).add(handler)
    },
    removeEventListener(type, handler) {
      windowListeners.get(type)?.delete(handler)
    },
    emit(type) {
      for (const handler of windowListeners.get(type) || []) handler()
    }
  }
  globalThis.localStorage = { getItem: () => '' }
  globalThis.WebSocket = FakeWebSocket

  const timeouts = []
  const intervals = []
  let now = 1_700_000_000_000
  Date.now = () => now
  globalThis.setTimeout = (callback, delay) => {
    const timer = { callback, delay, cleared: false }
    timeouts.push(timer)
    return timer
  }
  globalThis.clearTimeout = timer => {
    if (timer) timer.cleared = true
  }
  globalThis.setInterval = (callback, delay) => {
    const timer = { callback, delay, cleared: false }
    intervals.push(timer)
    return timer
  }
  globalThis.clearInterval = timer => {
    if (timer) timer.cleared = true
  }
  FakeWebSocket.instances = []

  let liveSocket = null
  try {
    const messages = []
    const statuses = []
    liveSocket = createLiveSocket('all', {
      replay: false,
      onMessage: msg => messages.push(msg),
      onStatus: status => statuses.push(status)
    }, 0, ['server-1'])

    const first = FakeWebSocket.instances[0]
    first.emit('open')
    assert.equal(intervals.length, 1)

    // Idle 45s triggers ping; pong resets heartbeat and is not forwarded to onMessage.
    now += 45_000
    intervals[0].callback()
    assert.equal(first.sent.at(-1), JSON.stringify({ type: 'ping' }))

    now += 1_000
    first.emit('message', { data: JSON.stringify({ type: 'pong' }) })
    assert.equal(messages.length, 0)
    assert.equal(liveSocket.isConnected, true)

    // Another 45s idle sends ping, then 15s without pong triggers reconnect.
    now += 45_000
    intervals[0].callback()
    assert.equal(first.sent.filter(s => s === JSON.stringify({ type: 'ping' })).length, 2)

    now += 15_000
    intervals[0].callback()
    assert.equal(liveSocket.isConnected, false)
    assert.equal(statuses.at(-1).reason, 'heartbeat timeout')
    assert.equal(first.closeCalls.at(-1).code, 4000)
    assert.equal(timeouts.length, 1)

    // Browser online event reconnects immediately without waiting for backoff timer.
    globalThis.window.emit('online')
    assert.equal(timeouts[0].cleared, true)
    assert.equal(FakeWebSocket.instances.length, 2)

    // Repeated failures beyond 10 attempts continue slow retries instead of giving up permanently.
    for (let i = 0; i < 11; i++) {
      FakeWebSocket.instances.at(-1).emit('close', { code: 1006, reason: 'network down' })
      const pending = timeouts.at(-1)
      assert.equal(pending.cleared, false)
      if (i === 10) assert.equal(pending.delay, 60_000)
      pending.callback()
    }
    assert.equal(FakeWebSocket.instances.length, 13)

    liveSocket.close()
    assert.equal(windowListeners.get('online')?.size || 0, 0)
  } finally {
    liveSocket?.close()
    Date.now = originalDateNow
    globalThis.window = originalWindow
    globalThis.localStorage = originalLocalStorage
    globalThis.WebSocket = originalWebSocket
    globalThis.setTimeout = originalSetTimeout
    globalThis.clearTimeout = originalClearTimeout
    globalThis.setInterval = originalSetInterval
    globalThis.clearInterval = originalClearInterval
    await vite.close()
  }
})
