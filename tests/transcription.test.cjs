const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const createLoader = require('./load-source.cjs').createLoader

test('canceling real CONNECTING sockets safely handles the ws close error', () => {
  const { spawnSync } = require('node:child_process')
  const path = require('node:path')
  // An unhandled socket error must fail a child, not terminate this test runner.
  const result = spawnSync(
    process.execPath,
    [
      '-e',
      `
      const assert = require('node:assert/strict')
      const http = require('node:http')
      const WebSocket = require('ws')
      const createLoader = require('./tests/load-source.cjs').createLoader
      ;(async () => {
        const connections = new Set(), handlers = new Map()
        let bothConnected
        const connected = new Promise(resolve => { bothConnected = resolve })
        const server = http.createServer()
        server.on('upgrade', (_request, socket) => {
          connections.add(socket)
          if (connections.size === 2) bothConnected()
        })
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
        class Socket extends WebSocket {
          constructor() { super('ws://127.0.0.1:' + server.address().port) }
        }
        const api = createLoader({
          electron: { ipcMain: {
            handle: (key, handler) => handlers.set(key, handler),
            on: (key, handler) => handlers.set(key, handler)
          } },
          ws: Socket
        })('src/main/transcription.ts')
        const starting = handlers.get('start-transcription')(null, 'test', {
          purpose: 'conversation', sources: ['system', 'microphone']
        }).then(() => { throw new Error('canceled startup unexpectedly succeeded') }, error => error)
        await connected
        await handlers.get('stop-transcription')()
        assert((await starting) instanceof Error)
        await new Promise(resolve => setTimeout(resolve, 30))
        assert.equal(api.isTranscriptionRunning('conversation'), false)
        for (const socket of connections) socket.destroy()
        await new Promise(resolve => server.close(resolve))
      })().catch(error => { console.error(error); process.exit(1) })
      `
    ],
    { cwd: path.resolve(__dirname, '..'), encoding: 'utf8', timeout: 5000, windowsHide: true }
  )
  assert.equal(result.error, undefined)
  assert.equal(result.status, 0, result.stderr)
})

function harness(delayStop = false) {
  const sockets = [],
    handlers = new Map(),
    messages = []
  class Socket extends EventEmitter {
    static OPEN = 1
    static CONNECTING = 0
    readyState = 1
    sent = []
    constructor() {
      super()
      sockets.push(this)
      queueMicrotask(() => this.emit('open'))
    }
    send(data) {
      this.sent.push(data)
      if (typeof data === 'string') {
        const m = JSON.parse(data)
        if (m.header.action === 'run-task')
          queueMicrotask(() =>
            this.emit('message', Buffer.from(JSON.stringify({ header: { event: 'task-started' } })))
          )
        if (m.header.action === 'finish-task' && !delayStop)
          queueMicrotask(() => {
            this.emit(
              'message',
              Buffer.from(
                JSON.stringify({
                  header: { event: 'result-generated' },
                  payload: { output: { sentence: { text: '尾句', sentence_end: true } } }
                })
              )
            )
            this.emit(
              'message',
              Buffer.from(JSON.stringify({ header: { event: 'task-finished' } }))
            )
          })
      }
    }
    close() {
      this.readyState = 3
      this.emit('close')
    }
  }
  global.mainWindow = {
    isDestroyed: () => false,
    webContents: { send: (...v) => messages.push(v) }
  }
  const api = createLoader({
    electron: {
      ipcMain: { handle: (k, v) => handlers.set(k, v), on: (k, v) => handlers.set(k, v) }
    },
    ws: Socket
  })('src/main/transcription.ts')
  return { api, sockets, handlers, messages }
}
test('two independent sessions tag transcripts, route PCM and drain final sentences on stop', async () => {
  const h = harness(),
    sentences = []
  h.api.onConversationSentence((...v) => sentences.push(v))
  await h.handlers.get('start-transcription')(null, 'test', {
    purpose: 'conversation',
    sources: ['system', 'microphone']
  })
  assert.equal(h.sockets.length, 2)
  h.handlers.get('transcription-audio-chunk')(null, new Uint8Array([1, 2]).buffer, 'microphone')
  assert(!h.sockets[0].sent.some(Buffer.isBuffer))
  assert(h.sockets[1].sent.some(Buffer.isBuffer))
  for (const socket of h.sockets)
    socket.emit(
      'message',
      Buffer.from(
        JSON.stringify({
          header: { event: 'result-generated' },
          payload: { output: { sentence: { text: '识别', sentence_end: true } } }
        })
      )
    )
  assert.deepEqual(
    sentences.map((x) => x[2]),
    ['system', 'microphone']
  )
  await h.handlers.get('stop-transcription')()
  assert.equal(sentences.filter((x) => x[0] === '尾句').length, 2)
  assert(!h.api.isTranscriptionRunning('conversation'))
})

test('new start waits for a draining old session and creates the requested purpose', async () => {
  const h = harness(true)
  await h.handlers.get('start-transcription')(null, 'test', {
    purpose: 'conversation',
    sources: ['system', 'microphone']
  })
  const stopping = h.handlers.get('stop-transcription')()
  const starting = h.handlers.get('start-transcription')(null, 'test', { purpose: 'screenshot' })
  for (const s of h.sockets.slice(0, 2))
    s.emit('message', Buffer.from(JSON.stringify({ header: { event: 'task-finished' } })))
  await stopping
  await starting
  assert.equal(h.sockets.length, 3)
  assert(h.api.isTranscriptionRunning('screenshot'))
  h.sockets[2].emit('message', Buffer.from(JSON.stringify({ header: { event: 'task-finished' } })))
})

test('ASR failure notifies existing hooks once and closes every source', async () => {
  const h = harness(),
    errors = [],
    starts = [],
    ends = []
  h.api.onTranscriptionError((message) => errors.push(message))
  h.api.onTranscriptionStart((purpose) => starts.push(purpose))
  h.api.onTranscriptionEnd(() => ends.push(true))
  await h.handlers.get('start-transcription')(null, 'test', {
    purpose: 'conversation',
    sources: ['system', 'microphone']
  })
  assert.deepEqual(starts, ['conversation'])
  h.sockets[1].emit(
    'message',
    Buffer.from(
      JSON.stringify({ header: { event: 'task-failed', error_message: 'InvalidApiKey' } })
    )
  )
  assert.equal(errors.length, 1)
  assert.equal(
    errors[0],
    'Invalid DashScope API Key; please re-enter it in Settings -> Voice (InvalidApiKey)'
  )
  assert.equal(ends.length, 1)
  assert(h.sockets.every((s) => s.readyState === 3))
  assert.equal(h.api.isTranscriptionRunning('conversation'), false)
})

test('failures are worded for the user, naming the source only for its own failure in dual mode', async () => {
  const fails = (code, message) =>
    Buffer.from(
      JSON.stringify({
        header: { event: 'task-failed', error_code: code, error_message: message }
      })
    )
  const run = async (sources, socket, data) => {
    const h = harness(),
      errors = []
    h.api.onTranscriptionError((message) => errors.push(message))
    await h.handlers.get('start-transcription')(null, 'test', {
      purpose: sources ? 'conversation' : 'screenshot',
      sources
    })
    if (data instanceof Error) h.sockets[socket].emit('error', data)
    else h.sockets[socket].emit('message', data)
    return errors
  }
  assert.deepEqual(await run(undefined, 0, fails('InvalidApiKey', 'Invalid API-key provided.')), [
    'Invalid DashScope API Key; please re-enter it in Settings -> Voice (InvalidApiKey)'
  ])
  assert.deepEqual(await run(undefined, 0, new Error('Unexpected server response: 401')), [
    'Invalid DashScope API Key; please re-enter it in Settings -> Voice (HTTP 401)'
  ])
  assert.deepEqual(
    await run(
      undefined,
      0,
      Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' })
    ),
    ['Unable to connect to DashScope; please check your network (ENOTFOUND)']
  )
  assert.deepEqual(await run(['system', 'microphone'], 1, fails('Arrearage', 'Access denied')), [
    'DashScope rejected voice transcription; verify your account balance and Fun-ASR real-time recognition access (Arrearage)'
  ])
  assert.deepEqual(await run(['system', 'microphone'], 1, fails('InvalidParameter', 'bad audio')), [
    'Microphone Voice transcription failed: bad audio (InvalidParameter)'
  ])
  assert.deepEqual(await run(undefined, 0, fails('InvalidParameter', 'bad audio')), [
    'Voice transcription failed: bad audio (InvalidParameter)'
  ])
})

test('a stalled finish is bounded by 700ms and concurrent stops share the drain', async (t) => {
  const h = harness(true)
  await h.handlers.get('start-transcription')(null, 'test', {
    purpose: 'conversation',
    sources: ['system', 'microphone']
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const first = h.handlers.get('stop-transcription')()
  const second = h.handlers.get('stop-transcription')()
  assert.equal(first, second)
  t.mock.timers.tick(700)
  await first
  assert(h.sockets.every((s) => s.readyState === 3))
  assert.equal(h.messages.filter((x) => x[0] === 'transcription-stopped').length, 1)
})

test('one source rejecting startup closes the other and preserves the ASR error', async () => {
  const h = harness()
  // Fail before task-started: simulates an invalid credential / handshake failure.
  h.sockets.push = function (...sockets) {
    Array.prototype.push.apply(this, sockets)
    if (this.length === 2)
      queueMicrotask(() => sockets[0].emit('error', new Error('InvalidApiKey')))
    return this.length
  }
  await assert.rejects(
    h.handlers.get('start-transcription')(null, 'test', {
      purpose: 'conversation',
      sources: ['system', 'microphone']
    }),
    /Invalid DashScope API Key.*InvalidApiKey/
  )
  assert(h.sockets.every((s) => s.readyState === 3))
  assert.equal(h.messages.filter((x) => x[0] === 'transcription-stopped').length, 1)
})

test('the preload drops the prefix Electron puts on a rejected start', async (t) => {
  // Outside Electron `process.contextIsolated` is unset, so the preload sets window.api
  const previous = global.window
  global.window = {}
  t.after(() => (global.window = previous))
  require('./load-source.cjs')('src/preload/index.ts', {
    electron: {
      contextBridge: {},
      ipcRenderer: {
        invoke: async () => {
          throw new Error(
            "Error invoking remote method 'start-transcription': Error: 百炼平台 API Key 无效（HTTP 401）"
          )
        }
      },
      webUtils: {}
    },
    '@electron-toolkit/preload': { electronAPI: {} }
  })
  await assert.rejects(global.window.api.startTranscription('key'), {
    message: '百炼平台 API Key 无效（HTTP 401）'
  })
})

test('Groq gsk_ keys transcribe buffered PCM speech via Groq Whisper on stop', async (t) => {
  const calls = []
  const prevFetch = global.fetch
  global.fetch = async (url, init) => {
    calls.push({ url, init })
    return new Response(JSON.stringify({ text: 'Hello from Groq Whisper' }), { status: 200 })
  }
  t.after(() => {
    global.fetch = prevFetch
  })

  const h = harness()
  const sentences = []
  h.api.onConversationSentence((text, final, source) => sentences.push({ text, final, source }))

  await h.handlers.get('start-transcription')(null, 'gsk_test_key', {
    purpose: 'conversation',
    sources: ['system'],
    prompt: 'FBZP, F110, OData'
  })
  assert.equal(h.sockets.length, 0)
  assert.equal(h.api.isTranscriptionRunning('conversation'), true)

  // Send 0.5s (8000 samples = 16000 bytes) of loud 16kHz PCM audio
  const pcm = Buffer.alloc(16000)
  for (let i = 0; i < 8000; i++) pcm.writeInt16LE(5000, i * 2)
  h.handlers.get('transcription-audio-chunk')(
    null,
    pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength),
    'system'
  )

  await h.handlers.get('stop-transcription')()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://api.groq.com/openai/v1/audio/transcriptions')
  assert.equal(calls[0].init.headers.Authorization, 'Bearer gsk_test_key')
  assert.equal(calls[0].init.body.get('language'), 'en')
  assert.equal(calls[0].init.body.get('prompt'), 'FBZP, F110, OData')
  assert.deepEqual(sentences, [{ text: 'Hello from Groq Whisper', final: true, source: 'system' }])
  assert.equal(h.api.isTranscriptionRunning('conversation'), false)
})

test('Groq Whisper filters Thank you, Chinese, and high no_speech_prob hallucinations', async (t) => {
  const replies = [
    { text: 'Thank you.' },
    { text: '谢谢观看' },
    {
      text: 'Some noisy phantom',
      segments: [{ text: 'Some noisy phantom', no_speech_prob: 0.9, avg_logprob: -1.4 }]
    },
    {
      text: 'How does F110 work?',
      segments: [{ text: 'How does F110 work?', no_speech_prob: 0.05, avg_logprob: -0.2 }]
    }
  ]
  let idx = 0
  const prevFetch = global.fetch
  global.fetch = async () => new Response(JSON.stringify(replies[idx++]), { status: 200 })
  t.after(() => {
    global.fetch = prevFetch
  })

  const h = harness()
  const sentences = []
  h.api.onConversationSentence((text, final, source) => sentences.push({ text, final, source }))

  for (let i = 0; i < replies.length; i++) {
    await h.handlers.get('start-transcription')(null, 'gsk_test_key', {
      purpose: 'conversation',
      sources: ['system']
    })
    const pcm = Buffer.alloc(16000)
    for (let j = 0; j < 8000; j++) pcm.writeInt16LE(5000, j * 2)
    h.handlers.get('transcription-audio-chunk')(
      null,
      pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength),
      'system'
    )
    await h.handlers.get('stop-transcription')()
  }

  assert.deepEqual(sentences, [{ text: 'How does F110 work?', final: true, source: 'system' }])
})
