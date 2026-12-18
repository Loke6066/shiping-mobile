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

test('standalone mobile API validates Groq Whisper key for voice listening', async (t) => {
  const { api } = standaloneHarness(t)
  await assert.rejects(
    () => api.startTranscription('not-a-groq-key', { purpose: 'conversation' }),
    /Groq Whisper keys/
  )
})
