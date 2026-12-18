const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-source.cjs')

function standaloneHarness(t) {
  const storage = new Map()
  const prevWindow = global.window
  const prevLocalStorage = global.localStorage
  global.window = {
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  }
  global.localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k)
  }
  t.after(() => {
    global.window = prevWindow
    global.localStorage = prevLocalStorage
  })

  const mod = load('src/renderer/src/lib/mobile-standalone-api.ts', {
    ai: {
      streamText: () => ({
        fullStream: (async function* () {
          yield { type: 'text-delta', text: 'Standalone APK answer ready.' }
        })()
      })
    },
    '@ai-sdk/openai-compatible': {
      createOpenAICompatible: () => ({
        chatModel: () => ({})
      })
    }
  })

  const api = mod.createStandaloneMobileApi()
  return { api, mod }
}

test('standalone mobile API streams Live Mode hints and manages Knowledge Base in localStorage', async (t) => {
  const { api } = standaloneHarness(t)
  await api.updateAppSettings({
    apiKey: 'sk-test-123',
    apiBaseURL: 'https://api.openai.com/v1',
    model: 'gpt-4o',
    conversationHintMode: 'manual'
  })

  const doc = await api.createKnowledge('SAP Notes', 'F110 runs automatic payment program.')
  const docs = await api.listKnowledge()
  assert.equal(docs.length, 1)
  assert.equal(await api.getKnowledgeText(doc.id), 'F110 runs automatic payment program.')

  const chunks = []
  const hints = []
  api.onConversationHintChunk((id, delta) => chunks.push({ id, delta }))
  api.onConversationHint((card) => hints.push({ ...card }))

  const ok = await api.askConversationQuestion('How does F110 work?')
  assert.equal(ok, true)
  await new Promise((r) => setTimeout(r, 20))

  assert.equal(chunks.length, 1)
  assert.equal(chunks[0].delta, 'Standalone APK answer ready.')
  const snap = await api.getConversationSnapshot()
  assert.equal(snap.utterances.length, 1)
  assert.equal(snap.hints[0].status, 'done')
  assert.equal(snap.hints[0].text, 'Standalone APK answer ready.')

  await api.clearConversation()
  const cleared = await api.getConversationSnapshot()
  assert.equal(cleared.utterances.length, 0)
  assert.equal(cleared.hints.length, 0)
})

test('standalone mobile API validates Groq Whisper key and falls back to AI profile gsk_ key', async (t) => {
  const { api } = standaloneHarness(t)
  await assert.rejects(
    () => api.startTranscription('not-a-groq-key', { purpose: 'conversation' }),
    /Groq Whisper keys/
  )

  await api.updateAppSettings({
    apiProfiles: [
      {
        id: 'groq-prof',
        name: 'Groq',
        apiBaseURL: 'https://api.groq.com/openai/v1',
        apiKey: 'gsk_profile_fallback_test',
        apiHeaders: '',
        model: 'llama-3.3-70b-versatile',
        disableThinking: false,
        reasoningEffort: ''
      }
    ]
  })
  await api.startTranscription('', { purpose: 'conversation', sources: ['system'] })
  const snap = await api.getConversationSnapshot()
  assert.equal(snap.listening, true)
  await api.stopTranscription()
})

test('standalone mobile API detects soft speaker PCM, copies Manual/Screenshot transcript to clipboard, and obeys Auto mode trigger + cooldown', async (t) => {
  const clipboardLog = []
  const prevFetch = global.fetch
  let nextTranscript = 'Okay thanks'
  global.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ text: nextTranscript })
  })
  t.after(() => {
    global.fetch = prevFetch
  })

  const { api } = standaloneHarness(t)
  global.window.Capacitor = {
    Plugins: {
      ShipingNative: {
        readClipboard: async () => ({ text: clipboardLog.at(-1) || '' }),
        writeClipboard: async ({ text }) => {
          clipboardLog.push(text)
        }
      }
    }
  }

  // Test 1: Manual mode + soft speaker audio (amplitude 110 -> RMS ~110 >= 85) + stopTranscription final flush
  await api.updateAppSettings({
    apiKey: 'sk-test-123',
    apiBaseURL: 'https://api.openai.com/v1',
    model: 'gpt-4o',
    conversationHintMode: 'manual'
  })
  nextTranscript = 'What is idempotency in Kafka?'
  await api.startTranscription('gsk_test_123', { purpose: 'conversation', sources: ['system'] })

  // Feed 0.45s (14400 bytes) of soft speaker PCM16 (value = 110)
  const pcm = new Int16Array(7200).fill(110)
  api.sendTranscriptionAudioChunk(pcm.buffer, 'system')
  await api.stopTranscription()
  await new Promise((r) => setTimeout(r, 40))

  const manualSnap = await api.getConversationSnapshot()
  assert.equal(manualSnap.utterances.length, 1)
  assert.equal(manualSnap.utterances[0].text, 'What is idempotency in Kafka?')
  assert.equal(manualSnap.hints.length, 0) // Manual mode never auto-triggers
  assert.equal(await api.readClipboardText(), 'What is idempotency in Kafka?')

  // Test 2: Auto mode ignores backchannels, triggers on question starter, enforces 4s cooldown
  await api.clearConversation()
  await api.updateAppSettings({ conversationHintMode: 'auto', conversationAutoCooldownMs: 4000 })
  await api.startTranscription('gsk_test_123', { purpose: 'conversation', sources: ['system'] })

  nextTranscript = 'Okay sure'
  api.sendTranscriptionAudioChunk(pcm.buffer, 'system')
  await api.stopTranscription()
  await new Promise((r) => setTimeout(r, 40))
  assert.equal((await api.getConversationSnapshot()).hints.length, 0)

  await api.startTranscription('gsk_test_123', { purpose: 'conversation', sources: ['system'] })
  nextTranscript = 'How do you handle consumer lag in Kafka?'
  api.sendTranscriptionAudioChunk(pcm.buffer, 'system')
  await api.stopTranscription()
  await new Promise((r) => setTimeout(r, 40))
  const autoSnap = await api.getConversationSnapshot()
  assert.equal(autoSnap.hints.length, 1)
  assert.equal(autoSnap.hints[0].status, 'done')

  // Immediate follow-up within 4s cooldown is ignored (autoIgnored = true)
  await api.startTranscription('gsk_test_123', { purpose: 'conversation', sources: ['system'] })
  nextTranscript = 'And what about partitions?'
  api.sendTranscriptionAudioChunk(pcm.buffer, 'system')
  await api.stopTranscription()
  await new Promise((r) => setTimeout(r, 40))
  const cooldownSnap = await api.getConversationSnapshot()
  assert.equal(cooldownSnap.hints.length, 1)
  assert.equal(cooldownSnap.utterances.at(-1).autoIgnored, true)
})
