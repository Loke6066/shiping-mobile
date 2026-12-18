const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-source.cjs')

const convShared = load('src/shared/conversation.ts')
const profileShared = load('src/shared/interview-profile.ts')

test('backchannel filter catches filler words and tiny non-questions while keeping real questions', () => {
  for (const filler of [
    'hmm',
    'Ok.',
    'Okay, great!',
    'Alright',
    'Yeah sure',
    'Got it',
    'Makes sense',
    'Thank you',
    'Right',
    'Uh-huh',
    'One second'
  ]) {
    assert.equal(convShared.isBackchannelOrFiller(filler), true, `expected filler: ${filler}`)
  }

  for (const real of [
    'The business wants automatic payment processing.',
    'How would you configure F110?',
    'Ok?',
    'Explain how DMEE works',
    'Walk me through your Kubernetes setup'
  ]) {
    assert.equal(convShared.isBackchannelOrFiller(real), false, `expected real utterance: ${real}`)
  }
})

test('looksLikeQuestion and shouldTriggerAutoQuestion cover all 5 interview question starter categories', () => {
  assert.equal(convShared.looksLikeQuestion('How would you configure the payment process?'), true)
  assert.equal(convShared.looksLikeQuestion('Explain how OData services handle errors'), true)
  assert.equal(
    convShared.looksLikeQuestion('The business wants automatic payment processing for vendors.'),
    false
  )

  const mustTrigger = [
    // Category 1: Question words
    'What is the difference between BAPI and RFC',
    'Whom should we notify when IDocs fail',
    'Whatever approach you used, why did you choose it',
    // Category 2: Auxiliary verbs
    'Could you elaborate on the caching strategy',
    'Shall we use optimistic locking here',
    'Have you ever migrated a legacy database',
    "Wouldn't that cause a deadlock",
    // Category 3: Action words
    'Discuss the trade-offs of microservices',
    'Differentiate between REST and GraphQL',
    'Troubleshoot a slow SQL query in production',
    'Summarize your architecture decisions',
    'Demonstrate how you validate input schemas',
    // Category 4: Scenario-based starters
    'If a pod keeps crashing in production, what should we check',
    'Suppose a node goes down during peak traffic',
    'Imagine you need to scale this to 10M users',
    "Let's say the payment gateway times out",
    'Under what circumstances would you denormalize',
    'In what scenario do you prefer eventual consistency',
    // Preamble + question word without comma
    'In SAP F110 what is the payment run',
    'For vendor payments how do you configure FBZP',
    'In Kubernetes where are secrets stored',
    // Category 5: Experience-based & compound starters
    'Tell me about a challenging situation you faced',
    'Walk me through your approach to debugging',
    'Have you worked with Kafka consumers',
    'What challenges did you face during cutover',
    'Why should we hire you',
    'Do you have any questions for me',
    // Conversational lead-ins before starter
    'Okay, so tell me about your project',
    'Please explain how F110 works',
    'Thank you, how does F110 work',
    // Immediate trigger on starter words alone without trailing words
    'How',
    'What',
    'Explain',
    'Can you explain',
    'Tell me about',
    // Rare & non-standard interview prompts (non-starter declarative '?' + panel + indirect + dropped-aux)
    'Your pod is stuck in CrashLoopBackOff?',
    'Production database CPU hits 100%, your next step?',
    'You configured F110 for multiple company codes?',
    'Tell us about your incident escalation process',
    'Walk us through how you debug a P1 outage',
    'Take me through your deployment pipeline',
    "I'd like to know your approach to handling SLA breaches",
    'Familiar with ITIL change management?',
    'Ever worked with ServiceNow or Jira?',
    'In ServiceNow how you handle escalation',
    'Your approach to resolving production incidents',
    'Pros and cons of microservices'
  ]
  for (const q of mustTrigger) {
    assert.equal(convShared.shouldTriggerAutoQuestion(q), true, `expected auto trigger: ${q}`)
  }

  const mustWait = [
    'The business wants automatic payment processing for vendors.',
    'Today we will review your background in SAP FICO.',
    'In my previous company we used Postgres.',
    'Okay, let me share my screen.',
    'We handle those errors in the background.',
    'The module in which I worked was large.',
    'Based on the docs, it runs nightly.',
    'I know what you mean.',
    "That's how we do it in production.",
    'Can you hear me?',
    'Can you see my screen?',
    'Thanks',
    'Thank you',
    'Thank you very much.',
    'Thanks for watching!',
    'We good?',
    'Okay?',
    'Right?'
  ]
  for (const s of mustWait) {
    assert.equal(convShared.shouldTriggerAutoQuestion(s), false, `expected wait: ${s}`)
  }
})

test('interview profile builder formats Resume, optional JD, and STT domain vocabulary', () => {
  const sys = profileShared.buildInterviewContextPrompt({
    candidateResume: '8 years SAP FICO S/4HANA lead; configured FBZP, F110, DMEE, IDoc monitoring.',
    jobDescription: 'Seeking Senior SAP Finance Consultant with F110 and Bank Communication Mgmt.',
    domainKeywords: 'FBZP, F110, DMEE, IDoc'
  })
  assert.match(sys, /<candidate_resume>/)
  assert.match(sys, /FBZP, F110, DMEE/)
  assert.match(sys, /<target_job_description>/)

  const noJd = profileShared.buildInterviewContextPrompt({
    candidateResume: 'Backend Go & Kubernetes engineer'
  })
  assert.match(noJd, /<candidate_resume>/)
  assert.doesNotMatch(noJd, /<target_job_description>/)

  const sttPrompt = profileShared.buildTranscriptionPrompt({
    domainKeywords: 'FBZP, F110',
    candidateResume: 'Built OData v4 gateway with RFC and SM59 integrations on Kubernetes'
  })
  assert.match(sttPrompt, /FBZP, F110/)
  assert.match(sttPrompt, /OData/)
  assert.match(sttPrompt, /SM59/)
})

function conversationHarness(t, extra = {}) {
  const handlers = new Map()
  const requests = []
  const noop = () => {
    /* test stub */
  }
  const asyncNoop = async () => {
    /* test stub */
  }
  let sentence
  let outcomeMode = 'complete'
  const settings = {
    conversationHintMode: 'auto',
    conversationMinChars: 4,
    conversationSilenceMs: 800,
    conversationSmartDebounceMs: 1900,
    conversationMergeWindowMs: 3500,
    conversationAutoLockReading: false,
    ...extra
  }
  const api = load('src/main/conversation.ts', {
    electron: {
      app: { on: noop },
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
      isTranscriptionRunning: () => true,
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
        if (outcomeMode === 'pending') {
          return await new Promise((resolve) => {
            controller.signal.addEventListener('abort', () => resolve({ status: 'aborted', text: '' }))
          })
        }
        onChunk({ kind: 'text', delta: 'Yes — first-line bridge hook.\n- **Step:** Do X' })
        return { status: 'complete', text: 'Yes — first-line bridge hook.\n- **Step:** Do X' }
      }
    }
  })
  global.mainWindow = { isDestroyed: () => false, webContents: { send: noop } }
  t.after(() => api.clearConversation())
  return {
    api,
    settings,
    requests,
    say: sentence,
    setOutcomeMode: (m) => {
      outcomeMode = m
    },
    snapshot: () => handlers.get('conversation:get-snapshot')()
  }
}

test('2-part question: smart debounce holds setup statement and merges Part 2 into one API call', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const h = conversationHarness(t)

  h.say('The business wants automatic payment processing for multiple vendors.', true, 'system')
  await new Promise((r) => setImmediate(r))
  // Statement without question intent waits instead of firing immediately
  assert.equal(h.requests.length, 0)

  t.mock.timers.tick(900)
  assert.equal(h.requests.length, 0)

  // Part 2 arrives with question intent before 1900ms expires
  h.say('How would you configure the payment process?', true, 'system')
  await new Promise((r) => setImmediate(r))

  assert.equal(h.requests.length, 1)
  assert.match(h.requests[0].messages[0].content, /multiple vendors/)
  assert.match(h.requests[0].messages[0].content, /How would you configure the payment process\?/)
  assert.equal(h.snapshot().hints.length, 1)
})

test('hotkey override immediately flushes a pending debounced statement', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const h = conversationHarness(t)

  h.say('The business wants automatic payment processing for multiple vendors.', true, 'system')
  await new Promise((r) => setImmediate(r))
  assert.equal(h.requests.length, 0)

  assert.equal(h.api.requestHint(), true)
  await new Promise((r) => setImmediate(r))
  assert.equal(h.requests.length, 1)
})

test('backchannels and reading-freeze short remarks do not overwrite active answers', async (t) => {
  const h = conversationHarness(t, {
    conversationSmartDebounceMs: 0,
    conversationAutoLockReading: true
  })

  h.say('How would you configure FBZP for multiple company codes?', true, 'system')
  await new Promise((r) => setImmediate(r))
  assert.equal(h.requests.length, 1)

  // Interviewer backchannels & < 5 word non-question remark while candidate reads
  for (const noise of ['Hmm', 'Okay', 'Alright great', 'Sure, sounds good']) {
    h.say(noise, true, 'system')
    await new Promise((r) => setImmediate(r))
  }
  assert.equal(h.requests.length, 1)
  assert.equal(h.snapshot().hints.length, 1)
})

test('post-trigger merge window aborts Part 1 card and merges Part 2 into one answer when cooldown is off', async (t) => {
  const h = conversationHarness(t, {
    conversationSmartDebounceMs: 0,
    conversationMergeWindowMs: 3500,
    conversationAutoCooldownMs: 0
  })

  // Keep Part 1 in-flight while Part 2 arrives within the merge window
  h.setOutcomeMode('pending')
  h.say('Suppose the business wants automatic payment processing for multiple vendors.', true, 'system')
  await new Promise((r) => setImmediate(r))
  assert.equal(h.requests.length, 1)

  // Part 2 arrives within 3.5s merge window -> aborts Part 1 and reuses same card with merged text
  h.setOutcomeMode('complete')
  h.say('How would you configure F110?', true, 'system')
  await new Promise((r) => setImmediate(r))
  assert.equal(h.requests.length, 2)
  assert.match(h.requests[1].messages[0].content, /multiple vendors/)
  assert.match(h.requests[1].messages[0].content, /How would you configure F110\?/)
  assert.equal(h.snapshot().hints.length, 1)
})

test('auto mode waits calmly on non-starter text in clipboard and triggers immediately on starter words', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const h = conversationHarness(t, {
    conversationSmartDebounceMs: 1900,
    conversationMergeWindowMs: 3500
  })

  // Unwanted filler, thanks, greetings, and non-starter statements never trigger even after waiting
  h.say('Thanks', true, 'system')
  h.say('Thank you very much.', true, 'system')
  h.say('Good morning', true, 'system')
  h.say('Our team maintains three SAP S/4HANA systems.', true, 'system')
  t.mock.timers.tick(10000)
  await new Promise((r) => setImmediate(r))
  assert.equal(h.requests.length, 0)

  // Triggers immediately as soon as a starter word ("How") is heard, even alone
  h.say('How', true, 'system')
  await new Promise((r) => setImmediate(r))
  assert.equal(h.requests.length, 1)

  // Non-starter text after an answer waits calmly without triggering
  h.say('Thank you.', true, 'system')
  h.say('We use ECC and S/4HANA in our landscape.', true, 'system')
  t.mock.timers.tick(10000)
  await new Promise((r) => setImmediate(r))
  assert.equal(h.requests.length, 1)

  // Once a starter word ("If" / "Why") arrives, it triggers immediately
  h.say('If an IDoc fails in production, why does it stay in status 51', true, 'system')
  await new Promise((r) => setImmediate(r))
  assert.equal(h.requests.length, 2)
})

test('auto mode 4s cooldown ignores immediate follow-up questions/starters and protects triggered answer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const h = conversationHarness(t, {
    conversationSmartDebounceMs: 1900,
    conversationMergeWindowMs: 3500,
    conversationAutoCooldownMs: 4000
  })

  h.say(
    'A critical incident is assigned to a support group, but no engineer is taking ownership. How do you handle the escalation?',
    true,
    'system'
  )
  await new Promise((r) => setImmediate(r))
  assert.equal(h.requests.length, 1)
  assert.equal(h.snapshot().hints.length, 1)

  // Within 3-4s cooldown: immediate follow-up with "how" / "what" / "when" must be ignored & marked autoIgnored
  t.mock.timers.tick(1500)
  h.say('and how you face this issue', true, 'system')
  t.mock.timers.tick(1000)
  h.say('What is the priority and when do you escalate?', true, 'system')
  await new Promise((r) => setImmediate(r))
  assert.equal(h.requests.length, 1)
  assert.equal(h.snapshot().hints.length, 1)
  assert.equal(h.snapshot().utterances[1].autoIgnored, true)
  assert.equal(h.snapshot().utterances[2].autoIgnored, true)

  // After 4s cooldown expires, a genuinely new question triggers normally
  t.mock.timers.tick(2000)
  h.say('What are the P1 SLA targets in ServiceNow?', true, 'system')
  await new Promise((r) => setImmediate(r))
  assert.equal(h.requests.length, 2)
  assert.equal(h.snapshot().hints.length, 2)
  assert.equal(h.snapshot().utterances[3].autoIgnored, undefined)
})

test('manual mode never ignores or drops follow-up words during listening', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const h = conversationHarness(t, {
    conversationHintMode: 'manual',
    conversationAutoCooldownMs: 4000
  })

  h.say('How do you handle the escalation?', true, 'system')
  t.mock.timers.tick(500)
  h.say('and how you face this issue', true, 'system')
  await new Promise((r) => setImmediate(r))
  assert.equal(h.requests.length, 0)
  assert.equal(h.snapshot().utterances[0].autoIgnored, undefined)
  assert.equal(h.snapshot().utterances[1].autoIgnored, undefined)
})
