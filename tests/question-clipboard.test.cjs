const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-source.cjs')

function conversationHarness(t, extra = {}) {
  const handlers = new Map()
  const requests = []
  const noop = () => {}
  const asyncNoop = async () => {}
  let sentence
  const settings = {
    conversationHintMode: 'manual',
    conversationMinChars: 4,
    conversationSilenceMs: 800,
    ...extra
  }
  const api = load('src/main/conversation.ts', {
    electron: {
      app: { on: noop },
      clipboard: { readText: () => '', writeText: noop },
      ipcMain: { handle: (k, f) => handlers.set(k, f) }
    },
    './settings': {
      settings,
      getModeProfile: () => ({ apiKey: 'test' }),
      onSettingsChanged: noop
    },
    './save-conversation': {
      saveConversation: asyncNoop,
      saveConversationSync: noop
    },
    './mobile-sync': {
      markMobileDirty: noop,
      pageMobile: noop,
      onMobileCommand: noop,
      registerMobileSource: noop
    },
    './transcription': {
      isTranscriptionRunning: () => false,
      onConversationSentence: (f) => {
        sentence = f
      },
      onTranscriptionEnd: noop,
      onTranscriptionStart: noop,
      onTranscriptionError: noop
    },
    './ai': {
      getHintStream: (messages, signal, query) => {
        requests.push({ messages, signal, query })
        return 'hint'
      },
      getMemoStream: () => 'memo'
    },
    './stream': {
      extractErrorMessage: String,
      consumeStream: async (factory, controller, onChunk) => {
        factory(controller.signal)
        onChunk({ kind: 'text', delta: 'Yes — exact production answer.' })
        return { status: 'complete', text: 'Yes — exact production answer.' }
      }
    }
  })
  global.mainWindow = { isDestroyed: () => false, webContents: { send: noop } }
  t.after(() => api.clearConversation())
  return {
    api,
    handlers,
    requests,
    say: sentence,
    snapshot: () => handlers.get('conversation:get-snapshot')()
  }
}

test('manual listen stages Groq utterances without auto-answering until Enter submits', async (t) => {
  const h = conversationHarness(t)
  h.say('How does F110 payment run work?', true, 'system')
  await new Promise((r) => setImmediate(r))
  assert.equal(h.requests.length, 0)

  const ok = h.handlers.get('conversation:ask-question')(null, 'How does F110 payment run work?')
  await new Promise((r) => setImmediate(r))
  assert.equal(ok, true)
  assert.equal(h.requests.length, 1)
  assert.equal(h.snapshot().utterances.length, 1)
  assert.equal(h.snapshot().hints[0].status, 'done')
})

test('edited or pasted question replaces raw fragments cleanly for AI context', async (t) => {
  const h = conversationHarness(t)
  h.say('How does F110 pay ment work', true, 'system')
  await new Promise((r) => setImmediate(r))

  const ok = h.handlers.get('conversation:ask-question')(
    null,
    'How does F110 automatic payment program work in SAP?'
  )
  await new Promise((r) => setImmediate(r))
  assert.equal(ok, true)
  assert.equal(h.requests.length, 1)
  assert.match(h.requests[0].query, /automatic payment program/)
  assert.equal(h.snapshot().utterances.length, 2)
  assert.equal(h.snapshot().hints[0].fromId, 2)
})

test('conversation store stages Groq speech per listening turn and preserves manual edits', () => {
  const { useConversationStore } = load('src/renderer/src/lib/store/conversation.ts')
  useConversationStore.getState().clear()

  useConversationStore.getState().beginListeningTurn()
  useConversationStore.getState().upsertUtterance({
    id: 1,
    text: 'Explain OData error handling.',
    final: true,
    source: 'system'
  })
  assert.equal(useConversationStore.getState().draftQuestion, 'Explain OData error handling.')

  // Manual edit must not be overwritten by later sync calls
  useConversationStore.getState().setDraftQuestion('Explain OData v4 error handling in SAP Gateway.')
  useConversationStore.getState().syncHeardSpeechToDraft()
  assert.equal(
    useConversationStore.getState().draftQuestion,
    'Explain OData v4 error handling in SAP Gateway.'
  )

  useConversationStore.getState().markQuestionSubmitted()
  assert.equal(useConversationStore.getState().draftQuestion, '')
  assert.equal(useConversationStore.getState().turnUtteranceStartId, 2)
})

test('auto mode never pastes thanks/Chinese/unwanted words into Question Clipboard and clears after answer', () => {
  const { useConversationStore } = load('src/renderer/src/lib/store/conversation.ts')
  useConversationStore.getState().clear()
  useConversationStore.getState().setHintMode('auto')

  useConversationStore.getState().beginListeningTurn()
  useConversationStore.getState().upsertUtterance({
    id: 1,
    text: 'Thanks',
    final: true,
    source: 'system'
  })
  useConversationStore.getState().upsertUtterance({
    id: 2,
    text: 'Thank you very much.',
    final: true,
    source: 'system'
  })
  useConversationStore.getState().upsertUtterance({
    id: 3,
    text: '谢谢观看',
    final: true,
    source: 'system'
  })
  useConversationStore.getState().upsertUtterance({
    id: 4,
    text: 'Good morning',
    final: true,
    source: 'system'
  })
  // None of those unwanted utterances should ever appear in Question Clipboard in Auto mode
  assert.equal(useConversationStore.getState().draftQuestion, '')

  useConversationStore.getState().upsertUtterance({
    id: 5,
    text: 'How do you handle IDoc errors?',
    final: true,
    source: 'system'
  })
  assert.equal(useConversationStore.getState().draftQuestion, 'How do you handle IDoc errors?')

  // Waiting card must not wipe clipboard yet
  useConversationStore.getState().upsertHint({
    id: 1,
    fromId: 4,
    toId: 5,
    source: 'auto',
    status: 'waiting',
    text: '',
    reasoning: ''
  })
  assert.equal(useConversationStore.getState().draftQuestion, 'How do you handle IDoc errors?')

  // Active auto hint clears covered turn from Question Clipboard
  useConversationStore.getState().upsertHint({
    id: 1,
    fromId: 4,
    toId: 5,
    source: 'auto',
    status: 'streaming',
    text: '',
    reasoning: ''
  })
  assert.equal(useConversationStore.getState().draftQuestion, '')
  assert.equal(useConversationStore.getState().turnUtteranceStartId, 6)

  // Post-answer unwanted words ("Thank you.") do not appear in Question Clipboard either
  useConversationStore.getState().upsertUtterance({
    id: 6,
    text: 'Thank you.',
    final: true,
    source: 'system'
  })
  assert.equal(useConversationStore.getState().draftQuestion, '')

  // Manual user edit in Question Clipboard is never overwritten by a later auto hint
  useConversationStore.getState().setDraftQuestion('My custom follow-up question')
  useConversationStore.getState().upsertUtterance({
    id: 7,
    text: 'What about F110?',
    final: true,
    source: 'system'
  })
  useConversationStore.getState().upsertHint({
    id: 2,
    fromId: 7,
    toId: 7,
    source: 'auto',
    status: 'done',
    text: 'Use FBZP.',
    reasoning: ''
  })
  assert.equal(useConversationStore.getState().draftQuestion, 'My custom follow-up question')
  assert.equal(useConversationStore.getState().turnUtteranceStartId, 8)
})

test('auto mode 4s cooldown prevents follow-up speech from pasting into Question Clipboard while manual mode pastes everything', (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const { useConversationStore } = load('src/renderer/src/lib/store/conversation.ts')
  useConversationStore.getState().clear()
  useConversationStore.getState().setHintMode('auto')
  useConversationStore.getState().setAutoCooldownMs(4000)

  useConversationStore.getState().beginListeningTurn()
  useConversationStore.getState().upsertUtterance({
    id: 1,
    text: 'A critical incident is assigned to a support group, but no engineer is taking ownership. How do you handle the escalation?',
    final: true,
    source: 'system'
  })
  useConversationStore.getState().upsertHint({
    id: 1,
    fromId: 1,
    toId: 1,
    source: 'auto',
    status: 'streaming',
    text: '',
    reasoning: ''
  })
  assert.equal(useConversationStore.getState().draftQuestion, '')

  // Follow-up within 3s must NOT paste into Question Clipboard in Auto mode
  t.mock.timers.tick(2000)
  useConversationStore.getState().upsertUtterance({
    id: 2,
    text: 'and how you face this issue',
    final: true,
    source: 'system'
  })
  assert.equal(useConversationStore.getState().draftQuestion, '')

  // Even after 4s passes, the utterance heard inside the cooldown stays ignored
  t.mock.timers.tick(3000)
  useConversationStore.getState().syncHeardSpeechToDraft()
  assert.equal(useConversationStore.getState().draftQuestion, '')

  // A new non-starter utterance after the 4s cooldown CAN stage in Question Clipboard
  useConversationStore.getState().upsertUtterance({
    id: 3,
    text: 'Our ServiceNow SLA threshold is 15 minutes.',
    final: true,
    source: 'system'
  })
  assert.equal(
    useConversationStore.getState().draftQuestion,
    'Our ServiceNow SLA threshold is 15 minutes.'
  )

  // Manual mode: NEVER ignores anything — all words paste cleanly without fail
  useConversationStore.getState().clear()
  useConversationStore.getState().setHintMode('manual')
  useConversationStore.getState().beginListeningTurn()
  useConversationStore.getState().upsertUtterance({
    id: 1,
    text: 'Thanks.',
    final: true,
    source: 'system'
  })
  useConversationStore.getState().upsertUtterance({
    id: 2,
    text: 'How do you handle the escalation?',
    final: true,
    source: 'system'
  })
  useConversationStore.getState().upsertUtterance({
    id: 3,
    text: 'and how you face this issue',
    final: true,
    source: 'system'
  })
  assert.equal(
    useConversationStore.getState().draftQuestion,
    'Thanks. How do you handle the escalation? and how you face this issue'
  )
})

test('ingestClipboardQuestion respects Auto question-starter rules and Manual staging', async (t) => {
  const h = conversationHarness(t, { conversationHintMode: 'auto' })
  // Pure filler in Auto mode is ignored when draft is empty
  const filler = h.api.ingestClipboardQuestion('Thank you very much.', true)
  assert.deepEqual(filler, { ok: true, ignored: true })
  assert.equal(h.api.getDraftQuestion(), '')
  assert.equal(h.requests.length, 0)

  // Non-question setup statement stages calmly in Question Clipboard
  const setup = h.api.ingestClipboardQuestion('In our SAP landscape we have three systems.', true)
  assert.deepEqual(setup, { ok: true, submitted: false })
  assert.equal(h.api.getDraftQuestion(), 'In our SAP landscape we have three systems.')
  assert.equal(h.requests.length, 0)

  // Follow-up chunk with a question starter combines and auto-triggers immediately
  const trigger = h.api.ingestClipboardQuestion('How do you transport changes?', true)
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(trigger, { ok: true, submitted: true })
  assert.equal(h.api.getDraftQuestion(), '')
  assert.equal(h.requests.length, 1)
  assert.match(h.requests[0].query, /How do you transport changes\?/)
})
