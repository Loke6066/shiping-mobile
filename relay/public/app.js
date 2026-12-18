/* global marked, hljs */
'use strict'

/**
 * Shiping Mobile Web App (PWA): mirrors the Desktop Electron app in real time
 * (both Screen Q&A and full Live Mode with Speaker transcript, Hints + Teleprompter
 * + Auto Scroll + Reading Lock, Question Clipboard, and Auto/Manual switching).
 */
;(() => {
  const NO_REPLY = '(No reply needed)'
  const RETRY_MAX = 10_000
  const STICK_SLACK = 80
  const PAGE_OVERLAP = 48
  const BASE_PX_PER_SECOND = 20
  const FONT_SIZES = [
    { id: '', label: 'Normal' },
    { id: 'large', label: 'Large' },
    { id: 'small', label: 'Small' }
  ]
  const THEME_MODES = ['auto', 'light', 'dark']

  const searchParams = new URLSearchParams(location.search || '')
  const hashParams = new URLSearchParams((location.hash || '').slice(1))
  const viewMode = searchParams.get('view') || hashParams.get('view') || ''

  let token =
    hashParams.get('t') || searchParams.get('t') || localStorage.getItem('ic-token') || ''
  if (token) localStorage.setItem('ic-token', token)

  const $ = (id) => document.getElementById(id)
  const root = document.documentElement
  if (viewMode === 'hints') root.dataset.view = 'hints'

  const statusEl = $('status')
  const bannerEl = $('banner')
  const sceneBadgeEl = $('scene-badge')
  const tokenBoxEl = $('token-box')
  const tokenMessageEl = $('token-message')
  const tokenInputEl = $('token-input')
  const tokenSaveEl = $('token-save')
  const answerEl = $('answer')
  const answerMetaEl = $('answer-meta')
  const answerErrorEl = $('answer-error')
  const speakerPanelEl = $('speaker-panel')
  const speakerDotEl = $('speaker-dot')
  const speakerBodyEl = $('speaker-body')
  const speakerHideEl = $('speaker-hide')
  const speakerShowEl = $('speaker-show')
  const teleprompterToggleEl = $('teleprompter-toggle')
  const teleprompterNextEl = $('teleprompter-next')
  const autoScrollToggleEl = $('autoscroll-toggle')
  const autoScrollSpeedEl = $('autoscroll-speed')
  const lockToggleEl = $('lock-toggle')
  const clearConvEl = $('clear-conv')
  const lockBannerEl = $('lock-banner')
  const lockBannerTextEl = $('lock-banner-text')
  const lockViewLatestEl = $('lock-view-latest')
  const lockUnlockEl = $('lock-unlock')
  const hintsScrollEl = $('hints-scroll')
  const hintsEl = $('hints')
  const listenMetaEl = $('listen-meta')
  const listenErrorEl = $('listen-error')
  const qbStatusEl = $('qb-status')
  const questionPasteEl = $('question-paste')
  const questionClearEl = $('question-clear')
  const questionInputEl = $('question-input')
  const questionSubmitEl = $('question-submit')
  const modeAutoEl = $('mode-auto')
  const modeManualEl = $('mode-manual')
  const jumpEl = $('jump')
  const toastEl = $('toast')
  const tabs = [...document.querySelectorAll('[data-tab]')]
  const controlButtons = [...document.querySelectorAll('[data-command]')]
  const modeElements = [...document.querySelectorAll('[data-mode]')]
  const listenButton = $('listen')
  const listenLabel = $('listen-label')

  const escapeHtml = (text) =>
    String(text).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    )

  function highlight(code, lang) {
    if (lang && hljs.getLanguage?.(lang)) {
      try {
        return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value
      } catch {
        // shown plain
      }
    }
    return escapeHtml(code)
  }

  const codeTexts = []
  marked.use({
    gfm: true,
    renderer: {
      html: ({ text }) => escapeHtml(text),
      code: ({ text, lang }) => {
        const language = (lang || '').trim().split(/\s+/)[0].toLowerCase()
        const idx = codeTexts.length
        codeTexts.push(text)
        return `<div class="code-block"><div class="code-head"><span>${
          escapeHtml(language) || 'Code'
        }</span><div class="code-actions"><button type="button" class="copy-code-btn" data-code-idx="${idx}">Copy</button><button type="button" class="wrap-toggle">Wrap</button></div></div><pre><code class="hljs">${highlight(text, language)}</code></pre></div>`
      }
    }
  })
  const markdown = (text) => {
    codeTexts.length = 0
    return marked.parse(text || '')
  }

  // ---- Auto-mode question detection (mirrors src/shared/conversation.ts) ----

  const QUESTION_END = /(?:[?？]|[吗呢么嘛])[\s\p{P}]*$/u
  const CJK_CHAR = /[\u4e00-\u9fff]/
  const CJK_QUESTION_WORDS =
    /什么|怎么|怎样|为什么|为啥|如何|哪(?!怕)|多少|几[个种次年点]|是否|能不能|可不可以|会不会|有没有|是不是|对不对|行不行|介绍一下|讲讲|讲一下|说说|说一下|谈谈|聊聊|(?:请)?解释(?:一下)?|区别|举个例子|你觉得|你认为/
  const CONVERSATIONAL_LEAD_INS =
    '(?:(?:thank you|thanks|i mean|you know|by the way|moving on|next question|one more thing|let me ask|so|ok|okay|alright|well|now|and|then|please|kindly|just|actually|basically|um|uh|hmm|right|sure|great|good|fine|yes|yeah|next|wait|sorry|pardon|hey|hi|hello)[\\s,]+)*'
  const CLAUSE_STARTER_WORDS = [
    'what', 'why', 'how', 'when', 'where', 'which', 'who', 'whom', 'whose', 'whichever', 'whatever',
    'can', "can['’]?t", 'could', "couldn['’]?t", 'will', "won['’]?t", 'would', "wouldn['’]?t",
    'shall', 'should', "shouldn['’]?t", 'do', "don['’]?t", 'does', "doesn['’]?t", 'did', "didn['’]?t",
    'is', "isn['’]?t", 'am', 'are', "aren['’]?t", 'was', "wasn['’]?t", 'were', "weren['’]?t",
    'have', "haven['’]?t", 'has', "hasn['’]?t", 'had', "hadn['’]?t", 'may', 'might', 'must', "mustn['’]?t",
    'explain', 'describe', 'define', 'discuss', 'elaborate', 'clarify', 'compare', 'contrast',
    'differentiate', 'distinguish', 'identify', 'list', 'name', 'mention', 'state', 'specify',
    'summarize', 'summarise', 'outline', 'demonstrate', 'share', 'provide', 'illustrate', 'justify',
    'analyze', 'analyse', 'evaluate', 'assess', 'validate', 'verify', 'troubleshoot', 'investigate',
    'resolve', 'implement', 'configure', 'design', 'develop', 'build', 'create', 'integrate',
    'optimize', 'optimise', 'monitor', 'maintain', 'manage', 'handle', 'approach', 'recommend',
    'suggest', 'debug', 'diagnose', 'architect', 'automate', 'deploy', 'escalate', 'fix',
    'highlight', 'migrate', 'mitigate', 'prioritize', 'prioritise', 'recover', 'refactor',
    'scale', 'secure', 'solve', 'triage', 'if', 'suppose', 'assume', 'imagine', 'consider'
  ]
  const CLAUSE_STARTER_PHRASES = [
    'tell me', 'tell us', 'show me', 'show us', 'give me', 'give us', 'share with',
    'walk me', 'walk us', 'take me', 'take us', 'run me', 'run us', 'talk me', 'talk us',
    'guide me', 'guide us', 'step me', 'step us', 'break down', 'brief me', 'brief us',
    'help me understand', 'help us understand', 'deep dive', 'dive into', 'picture this',
    'picture a scenario', 'given a scenario', 'given a situation', 'assuming that', 'suppose that',
    'in which', 'on which', 'from where', 'based on what', 'according to what'
  ]
  const INTERVIEW_QUESTION_PHRASES = [
    "let['’]?s say", 'let us say', 'what if', 'in what scenario', 'in a scenario where',
    'in a situation where', 'under what circumstances', 'to what extent', 'when a critical',
    'whenever an alert', 'how many', 'how much', 'how long', 'how often', 'how far', 'how soon',
    'how well', 'how effectively', 'how efficiently', 'how exactly', 'how about', 'what about',
    'at what point', 'for what reason', 'with what purpose', 'what happens if', 'what happens when',
    'what would happen if', "what(?:\\s+is|['’]s)\\s+the\\s+difference\\s+between",
    "what(?:\\s+is|['’]s)\\s+the\\s+relationship\\s+between",
    "what(?:\\s+are|['’]re)\\s+the\\s+advantages\\s+and\\s+disadvantages\\s+of",
    "what(?:\\s+are|['’]re)\\s+the\\s+challenges\\s+associated\\s+with",
    "what(?:\\s+are|['’]re)\\s+the\\s+best\\s+practices\\s+for", 'difference between',
    'differences between', 'comparison between', 'pros and cons', 'advantages and disadvantages',
    'trade-?offs\\s+(?:of|between)', 'have you ever', 'have you worked on', 'have you handled',
    'have you implemented', 'have you experienced', 'have you faced', 'have you used',
    'have you worked with', 'ever worked', 'ever used', 'ever handled', 'ever faced',
    'ever implemented', 'ever encountered', 'ever experienced', 'ever built', 'ever configured',
    'ever migrated', 'ever dealt with', 'familiar with', 'comfortable with', 'experienced with',
    'experienced in', 'aware of', 'heard of', 'can you explain', 'can you describe',
    'can you demonstrate', 'can you tell us', 'could you tell us', 'would you tell us',
    'could you elaborate', 'would you explain', 'why did you choose', 'how did you resolve',
    'how did you implement', 'how do you ensure', 'how would you handle', 'how would you troubleshoot',
    'how would you', 'how do you', 'what was your role', 'what was your responsibility',
    'what was the business requirement', 'what was the outcome', 'what challenges did you face',
    'what approach did you follow', 'what tools did you use',
    "what(?:\\s+is|['’]s)\\s+your\\s+experience\\s+with", 'tell me about yourself',
    'tell me about your project', 'tell me about a challenging situation', 'tell me about',
    'tell us about', 'walk me through your project', 'walk me through your approach',
    'walk me through', 'walk us through', 'walk through', 'take me through', 'take us through',
    'run me through', 'run us through', 'talk me through', 'talk us through', 'guide me through',
    'guide us through', 'give me an example', 'give us an example', 'show me how', 'show us how',
    "i['’]?d like to know", 'i would like to know', 'i want to know', "we['’]?d like to know",
    'we would like to know', 'we want to know', "i['’]?m curious", "we['’]?re curious",
    'curious to know', 'curious about', 'wondering if', 'wondering how', 'wondering what',
    'wondering why', 'mind explaining', 'mind sharing', 'mind telling', 'care to explain',
    'care to share', 'care to elaborate', 'would love to hear', "we['’]?d love to hear",
    "i['’]?d love to hear", 'my question is', 'next question is', 'another question is',
    'question for you', 'quick question', 'any thoughts on', 'your thoughts on', 'your take on',
    'your view on', 'your opinion on', 'your perspective on', 'your approach to',
    'your strategy for', 'your experience with', 'your role in', 'your next step', 'your move',
    'best way to', 'best approach to', 'root cause of', 'why should we hire you',
    'what makes you suitable for this role', 'what are your strengths', 'what are your weaknesses',
    'where do you see yourself in the future', 'do you have any questions for me',
    '(?:what|why|how|when|where|which|who|whom|whose)\\s+(?:is|are|was|were|will|would|can|could|should|shall|do|does|did|have|has|had|happens|makes)\\b',
    "(?:what|why|how|when|where|who)['’](?:s|re|ll|d)"
  ]
  const CLAUSE_STARTER_REGEX = new RegExp(
    `(?:^|[.!?;,:–—]\\s*)${CONVERSATIONAL_LEAD_INS}(?:${[...CLAUSE_STARTER_PHRASES, ...CLAUSE_STARTER_WORDS].join('|')})\\b`,
    'i'
  )
  const ANYWHERE_PHRASE_REGEX = new RegExp(`\\b(?:${INTERVIEW_QUESTION_PHRASES.join('|')})\\b`, 'i')
  const DECLARATIVE_WH_PREDECESSORS = new Set([
    'know', 'knew', 'see', 'saw', 'understand', 'understood', 'remember', 'remembered',
    'think', 'thought', 'mean', 'meant', 'believe', 'heard', 'said', 'told', 'showed',
    'found', 'noticed', 'learned', 'realized', 'explained', 'described', 'discussed',
    'mentioned', 'covered', 'thats', 'way', 'reason', 'time', 'place', 'part',
    'moment', 'point', 'case', 'situation'
  ])
  const UNPUNCTUATED_WH_REGEX =
    /\b(?:what|why|how|when|where|which|who)\s+(?:(?:you|we|they)\s+(?:handle|manage|approach|resolve|troubleshoot|fix|debug|face|deal|use|configure|implement|design|monitor|prevent|avoid|mitigate|escalate|triage|prioritize|prioritise|check|test|verify|validate|deploy|recover|migrate|scale|respond|react|proceed|do|did|would|could|should|can|will)|next|to\s+[a-z]{2,})\b/gi
  const TRIVIAL_QUESTION_CHECKS = new Set([
    'are we good', 'we good', 'we all good', 'all good', 'you good', 'are you good',
    'everything good', 'everything okay', 'is that okay', 'is that fine', 'is that clear',
    'does that make sense', 'make sense', 'makes sense', 'you know what i mean',
    'know what i mean', 'sounds good', 'are you ready', 'you ready'
  ])
  const BACKCHANNEL_SINGLE = new Set([
    'hm', 'hmm', 'hmmm', 'mm', 'mmm', 'mmhmm', 'mmhm', 'uhhuh', 'uhuh', 'ok', 'okay', 'kk',
    'right', 'alright', 'yeah', 'yep', 'yup', 'yes', 'ya', 'sure', 'great', 'good', 'nice',
    'cool', 'fine', 'thanks', 'thank', 'welcome', 'hello', 'hi', 'hey', 'bye', 'goodbye',
    'pardon', 'sorry', 'wonderful', 'awesome', 'perfect', 'exactly', 'totally', 'definitely',
    'understood', 'agreed', 'interesting', 'true', 'uh', 'um', 'ah', 'oh'
  ])
  const BACKCHANNEL_PHRASES = new Set([
    'all right', 'got it', 'gotcha', 'i see', 'makes sense', 'that makes sense',
    'thank you', 'thank you very much', 'thanks very much', 'thanks a lot', 'thank you so much',
    'thanks for watching', 'thank you for watching', 'thanks for listening', 'thank you for listening',
    'bye bye', 'good morning', 'good afternoon', 'good evening', 'nice to meet you',
    'glad to meet you', 'pleased to meet you', 'one moment', 'one second', 'hold on',
    'wait a second', 'just a second', 'let me check', 'let me see', 'moving on', 'next question',
    'sounds good', 'fair enough', 'good point', 'no problem', 'go ahead', 'please go ahead',
    'carry on', 'you are welcome', 'youre welcome'
  ])

  function countWords(text) {
    const cleaned = text.replace(/[\p{P}\p{S}]/gu, ' ').trim()
    return cleaned ? cleaned.split(/\s+/).length : 0
  }

  function normalizeSentence(text) {
    return text
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[\p{P}\p{S}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  }

  function hasUnpunctuatedWhQuestion(text) {
    UNPUNCTUATED_WH_REGEX.lastIndex = 0
    let match
    while ((match = UNPUNCTUATED_WH_REGEX.exec(text)) !== null) {
      const before = normalizeSentence(text.slice(0, match.index))
      if (!before) return true
      const prevWords = before.split(/\s+/).slice(-2)
      const lastWord = prevWords[prevWords.length - 1] || ''
      const lastTwo = prevWords.join(' ')
      if (
        DECLARATIVE_WH_PREDECESSORS.has(lastWord) ||
        lastTwo === 'that is' ||
        lastTwo === 'this is' ||
        lastTwo === 'here is' ||
        lastTwo === 'there is'
      ) {
        continue
      }
      return true
    }
    return false
  }

  function hasInterviewQuestionStarter(text) {
    const trimmed = text.trim()
    if (!trimmed) return false
    return (
      CJK_QUESTION_WORDS.test(trimmed) ||
      CLAUSE_STARTER_REGEX.test(trimmed) ||
      ANYWHERE_PHRASE_REGEX.test(trimmed) ||
      hasUnpunctuatedWhQuestion(trimmed)
    )
  }

  function looksLikeQuestion(text) {
    return QUESTION_END.test(text) || hasInterviewQuestionStarter(text)
  }

  function isBackchannelOrFiller(text) {
    const trimmed = text.trim()
    if (!trimmed) return true
    if (QUESTION_END.test(trimmed)) return false
    const normalized = normalizeSentence(trimmed)
    if (!normalized) return true
    if (BACKCHANNEL_PHRASES.has(normalized)) return true
    const tokens = normalized.split(' ')
    if (tokens.every((t) => BACKCHANNEL_SINGLE.has(t))) return true
    const hasCjk = /[\u4e00-\u9fff]/.test(trimmed)
    if (!hasCjk && tokens.length < 3 && !looksLikeQuestion(trimmed)) return true
    return false
  }

  function isMeetingLogisticsCheck(text) {
    const normalized = normalizeSentence(text)
    if (!normalized) return false
    if (normalized.split(' ').length > 9) return false
    return (
      /^(?:can|could|do|are)\s+you\s+(?:able\s+to\s+)?(?:hear\s+me|see\s+(?:my|the)\s+screen)\b/.test(normalized) ||
      /^(?:am\s+i|is\s+(?:my|the)\s+(?:audio|mic|microphone|voice|screen))\s+(?:audible|visible|working|clear|shared)\b/.test(normalized) ||
      /^(?:are\s+you\s+there|you\s+there|you\s+hear\s+me|see\s+my\s+screen|(?:okay\s+)?let\s+me\s+share\s+my\s+screen)\b/.test(normalized)
    )
  }

  function shouldTriggerAutoQuestion(text) {
    const trimmed = text.trim()
    if (!trimmed) return false
    if (isMeetingLogisticsCheck(trimmed)) return false
    const withoutTrailingQ = trimmed.replace(/[?？]+$/u, '').trim()
    if (TRIVIAL_QUESTION_CHECKS.has(normalizeSentence(withoutTrailingQ))) return false
    const hasStarter = hasInterviewQuestionStarter(trimmed)
    if (!hasStarter) {
      if (isBackchannelOrFiller(trimmed)) return false
      if (!QUESTION_END.test(trimmed)) return false
      if (CJK_CHAR.test(trimmed)) return true
      return !isBackchannelOrFiller(withoutTrailingQ) && countWords(withoutTrailingQ) >= 4
    }
    if (withoutTrailingQ && isBackchannelOrFiller(withoutTrailingQ) && !CLAUSE_STARTER_REGEX.test(withoutTrailingQ)) {
      return false
    }
    return true
  }

  function isUnwantedAutoClipboardText(text) {
    const trimmed = text.trim()
    if (!trimmed) return true
    if (isBackchannelOrFiller(trimmed)) return true
    if (isMeetingLogisticsCheck(trimmed)) return true
    const withoutTrailingQ = trimmed.replace(/[?？]+$/u, '').trim()
    if (withoutTrailingQ && isBackchannelOrFiller(withoutTrailingQ) && !CLAUSE_STARTER_REGEX.test(withoutTrailingQ)) {
      return true
    }
    if (/[\u3000-\u9fff\uac00-\ud7af\u0400-\u04ff\u0600-\u06ff\u0e00-\u0e7f]/u.test(trimmed) && !CJK_QUESTION_WORDS.test(trimmed)) {
      return true
    }
    return false
  }

  function splitTeleprompterLines(text) {
    const rawLines = String(text || '').split(/\r?\n/)
    const blocks = []
    let inFence = false
    let fenceBuf = []
    for (const line of rawLines) {
      if (/^\s*(```|~~~)/.test(line)) {
        if (inFence) {
          fenceBuf.push(line)
          blocks.push(fenceBuf.join('\n'))
          fenceBuf = []
          inFence = false
        } else {
          inFence = true
          fenceBuf = [line]
        }
        continue
      }
      if (inFence) fenceBuf.push(line)
      else if (line.trim()) blocks.push(line)
    }
    if (fenceBuf.length > 0) blocks.push(fenceBuf.join('\n'))
    return blocks
  }

  // ---- Chrome: status, banner, toast, theme, font size ----

  function setStatus(kind, text) {
    statusEl.className = `status ${kind}`
    statusEl.lastElementChild.textContent = text
  }

  function setBanner(text, kind = '') {
    bannerEl.hidden = !text
    bannerEl.className = kind
    bannerEl.textContent = text || ''
  }

  let toastTimer = null
  function toast(text, ms = 1400) {
    toastEl.textContent = text
    toastEl.hidden = false
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => (toastEl.hidden = true), ms)
  }

  let themeChoice = localStorage.getItem('ic-theme') || 'auto'
  if (!THEME_MODES.includes(themeChoice)) themeChoice = 'auto'

  function applyTheme(desktopTheme) {
    const effective = themeChoice === 'auto' ? desktopTheme || '' : themeChoice
    if (effective === 'light' || effective === 'dark') root.dataset.theme = effective
    else delete root.dataset.theme
  }
  applyTheme()

  $('theme-toggle')?.addEventListener('click', () => {
    const nextIdx = (THEME_MODES.indexOf(themeChoice) + 1) % THEME_MODES.length
    themeChoice = THEME_MODES[nextIdx]
    localStorage.setItem('ic-theme', themeChoice)
    applyTheme(state?.conversation?.theme)
    toast(`Theme: ${themeChoice[0].toUpperCase()}${themeChoice.slice(1)}`)
  })

  let fontIndex = Math.max(
    0,
    FONT_SIZES.findIndex((size) => size.id === (localStorage.getItem('ic-font') || ''))
  )
  function applyFont() {
    const { id } = FONT_SIZES[fontIndex]
    if (id) root.dataset.font = id
    else delete root.dataset.font
    localStorage.setItem('ic-font', id)
  }
  applyFont()
  $('font-size')?.addEventListener('click', () => {
    fontIndex = (fontIndex + 1) % FONT_SIZES.length
    applyFont()
    toast(`Font size: ${FONT_SIZES[fontIndex].label}`)
  })

  let codeWrap = localStorage.getItem('ic-code-wrap') !== 'off'
  function applyCodeWrap() {
    if (codeWrap) delete root.dataset.codeWrap
    else root.dataset.codeWrap = 'off'
    localStorage.setItem('ic-code-wrap', codeWrap ? 'on' : 'off')
  }
  applyCodeWrap()

  document.addEventListener('click', (event) => {
    const copyBtn = event.target.closest?.('.copy-code-btn')
    if (copyBtn) {
      const idx = Number(copyBtn.dataset.codeIdx)
      const text = Number.isFinite(idx) ? codeTexts[idx] : ''
      if (text && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(
          () => toast('Code copied'),
          () => toast('Copy blocked by browser')
        )
      }
      return
    }
    const button = event.target.closest?.('.wrap-toggle')
    if (!button) return
    const block = button.closest('.code-block')
    const before = block.getBoundingClientRect().top
    codeWrap = !codeWrap
    applyCodeWrap()
    scrollBy(0, block.getBoundingClientRect().top - before)
    toast(codeWrap ? 'Code: Wrap lines' : 'Code: Horizontal scroll')
  })

  // ---- Keeping the screen on ----

  const AWAKE_CLIP =
    'data:video/mp4;base64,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'
  const AWAKE_MODES = { system: 'System', video: 'Video' }
  const canLockSystem = window.isSecureContext && 'wakeLock' in navigator
  const awakeEl = $('awake')
  let awakeWanted = localStorage.getItem('ic-awake') === 'on'
  let awakeMode = null
  let awakeBusy = false
  let wakeLock = null
  let awakeVideo = null

  function showAwake() {
    if (!awakeEl) return
    const on = awakeMode !== null
    awakeEl.classList.toggle('on', on)
    awakeEl.classList.toggle('pending', awakeWanted && !on)
    awakeEl.setAttribute('aria-pressed', String(on))
    awakeEl.setAttribute('aria-label', on ? `Keep Screen On (${AWAKE_MODES[awakeMode]})` : 'Keep Screen On')
  }

  async function lockSystem() {
    try {
      const sentinel = await navigator.wakeLock.request('screen')
      wakeLock = sentinel
      sentinel.addEventListener('release', () => {
        if (wakeLock !== sentinel) return
        wakeLock = null
        awakeMode = null
        showAwake()
      })
      return true
    } catch {
      return false
    }
  }

  function playClip() {
    if (!awakeVideo) {
      const video = document.createElement('video')
      video.id = 'awake-video'
      video.src = AWAKE_CLIP
      video.setAttribute('playsinline', '')
      video.setAttribute('aria-hidden', 'true')
      video.addEventListener('timeupdate', () => {
        if (video.currentTime > 1.5) video.currentTime = 0
      })
      document.body.append(video)
      awakeVideo = video
    }
    return awakeVideo.play().then(
      () => true,
      () => false
    )
  }

  function dropAwake() {
    awakeMode = null
    const sentinel = wakeLock
    wakeLock = null
    sentinel?.release().catch(() => {})
    awakeVideo?.pause()
  }

  async function takeAwake() {
    if (awakeMode || awakeBusy || document.visibilityState !== 'visible') return awakeMode
    awakeBusy = true
    try {
      let mode = null
      if (canLockSystem && (await lockSystem())) mode = 'system'
      else if (await playClip()) mode = 'video'
      awakeMode = mode
      if (!awakeWanted) dropAwake()
    } finally {
      awakeBusy = false
      showAwake()
    }
    return awakeMode
  }

  awakeEl?.addEventListener('click', async () => {
    if (awakeBusy) return
    if (awakeMode) {
      awakeWanted = false
      localStorage.setItem('ic-awake', 'off')
      dropAwake()
      showAwake()
      toast('Keep Screen On: Off')
      return
    }
    awakeWanted = true
    const mode = await takeAwake()
    awakeWanted = mode !== null
    localStorage.setItem('ic-awake', awakeWanted ? 'on' : 'off')
    showAwake()
    toast(mode ? `Keep Screen On: On (${AWAKE_MODES[mode]})` : 'Keep Screen On is unsupported in this browser', 2400)
  })

  function resumeOnTap(event) {
    if (!awakeWanted || awakeMode || event.target.closest?.('#awake')) return
    takeAwake().then((mode) => mode && toast(`Keep Screen On: Resumed (${AWAKE_MODES[mode]})`))
  }
  document.addEventListener('touchend', resumeOnTap, { passive: true })
  document.addEventListener('click', resumeOnTap)

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (awakeWanted) takeAwake()
    } else if (awakeMode === 'video') {
      awakeVideo.pause()
      awakeMode = null
      showAwake()
    }
  })

  showAwake()
  if (awakeWanted) takeAwake()

  // ---- State & Tabs ----

  let state = null
  let tab = viewMode === 'hints' ? 'conversation' : 'screenshot'
  let desktopMode = null
  let modeRequest = null
  let queuedMode = null
  let modeFallback = null
  const tabScroll = { screenshot: 0, conversation: null }
  const rendered = { screenshot: '', conversation: '', speaker: '' }
  const seen = { screenshot: '', conversation: '' }

  // Mobile Live Mode interactive state
  let lockedCardId = null
  let teleprompterReads = {}
  let prevLatestHint = null
  let localTranscriptHidden = null
  let localDraftEditedAt = 0
  let draftSyncTimer = null
  let autoScrollRaf = null
  let autoScrollCarry = 0
  let autoScrollLastTime = 0
  let autoScrollLastTop = null

  root.dataset.activeTab = tab

  function syncModeVisibility(currentTab) {
    $('screenshot').hidden = currentTab !== 'screenshot'
    $('conversation').hidden = currentTab !== 'conversation'
    for (const el of modeElements) {
      if (el.dataset.mode) el.hidden = el.dataset.mode !== currentTab
    }
    for (const button of controlButtons) {
      if (button.dataset.mode) button.hidden = button.dataset.mode !== currentTab
    }
  }
  syncModeVisibility(tab)

  function showTab(next) {
    if (viewMode === 'hints') next = 'conversation'
    if (next === tab) return
    tabScroll[tab] = atBottom() && tab === 'conversation' ? null : scrollY
    tab = next
    root.dataset.activeTab = next
    pageTarget = null
    for (const button of tabs) button.classList.toggle('active', button.dataset.tab === next)
    syncModeVisibility(next)
    jumpEl.hidden = true
    renderNow()
    const saved = tabScroll[next]
    if (next === 'screenshot') scrollTo(0, saved || 0)
    else if (hintsScrollEl && saved !== null) hintsScrollEl.scrollTop = saved
  }

  function markUnseen() {
    for (const button of tabs) {
      const name = button.dataset.tab
      if (name === tab) seen[name] = rendered[name]
      button.classList.toggle('has-unseen', name !== tab && rendered[name] !== seen[name])
    }
  }

  // ---- Auto Scroll Loop for Hints Panel ----

  function updateAutoScrollLoop() {
    const conv = state?.conversation
    const enabled = Boolean(conv?.autoScrollEnabled) && tab === 'conversation'
    if (!enabled) {
      if (autoScrollRaf !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(autoScrollRaf)
      }
      autoScrollRaf = null
      autoScrollCarry = 0
      autoScrollLastTop = null
      return
    }
    if (autoScrollRaf !== null) return
    autoScrollLastTime = performance.now()
    const tick = (now) => {
      const convNow = state?.conversation
      if (!convNow?.autoScrollEnabled || tab !== 'conversation' || !hintsScrollEl) {
        autoScrollRaf = null
        return
      }
      const dt = Math.min(Math.max((now - autoScrollLastTime) / 1000, 0), 0.1)
      autoScrollLastTime = now
      const hints = convNow.hints || []
      const latest = hints[hints.length - 1]
      const paused =
        lockedCardId === null &&
        Boolean(
          latest &&
            (latest.status === 'waiting' ||
              (latest.status === 'streaming' && !(latest.text || '').trim()))
        )
      if (paused) {
        autoScrollCarry = 0
        autoScrollLastTop = hintsScrollEl.scrollTop
      } else {
        if (
          autoScrollLastTop !== null &&
          Math.abs(hintsScrollEl.scrollTop - autoScrollLastTop) > 4
        ) {
          autoScrollCarry = 0
        }
        const maxTop = Math.max(0, hintsScrollEl.scrollHeight - hintsScrollEl.clientHeight)
        if (hintsScrollEl.scrollTop < maxTop - 0.5) {
          const speed = Number(convNow.autoScrollSpeed) || 0.2
          autoScrollCarry += BASE_PX_PER_SECOND * Math.max(0.05, speed) * dt
          if (autoScrollCarry >= 1) {
            const step = Math.floor(autoScrollCarry)
            autoScrollCarry -= step
            hintsScrollEl.scrollTop = Math.min(maxTop, hintsScrollEl.scrollTop + step)
          }
        } else {
          autoScrollCarry = 0
        }
        autoScrollLastTop = hintsScrollEl.scrollTop
      }
      autoScrollRaf = requestAnimationFrame(tick)
    }
    autoScrollRaf = requestAnimationFrame(tick)
  }

  // ---- Rendering ----

  const CHIPS = {
    streaming: '<span class="chip streaming"><i class="spinner"></i>Generating</span>',
    waiting: '<span class="chip waiting">Speaker talking; regenerating...</span>',
    done: '<span class="chip done">Done</span>',
    stopped: '<span class="chip">Stopped</span>',
    error: '<span class="chip error">Error</span>'
  }

  const SKELETON = '<div class="skeleton"><div></div><div></div><div></div></div>'

  function replaceHtml(el, html) {
    if (!el) return
    const offsets = [...(el.querySelectorAll?.('pre') || [])].map((pre) => pre.scrollLeft)
    el.innerHTML = html
    el.querySelectorAll?.('pre').forEach((pre, i) => {
      if (offsets[i]) pre.scrollLeft = offsets[i]
    })
  }

  function renderScreenshot(answer) {
    if (!answer || answer.status === 'idle') {
      answerMetaEl.innerHTML = ''
      answerErrorEl.hidden = true
      answerEl.className = 'markdown'
      answerEl.innerHTML = $('empty-screenshot').innerHTML
      return
    }
    const chips = [CHIPS[answer.status] || '']
    if (answer.screenshots > 1)
      chips.push(`<span class="chip">${answer.screenshots} screenshots</span>`)
    answerMetaEl.innerHTML = chips.join('')
    answerErrorEl.hidden = !answer.error
    answerErrorEl.textContent = answer.error || ''
    const streaming = answer.status === 'streaming'
    answerEl.className = `markdown${streaming && answer.text ? ' streaming' : ''}`
    replaceHtml(answerEl, answer.text ? markdown(answer.text) : streaming ? SKELETON : '')
  }

  function renderSpeakerPanel(conversation) {
    const utterances = conversation?.utterances || []
    const hidden =
      localTranscriptHidden !== null ? localTranscriptHidden : Boolean(conversation?.transcriptHidden)
    if (speakerPanelEl) speakerPanelEl.hidden = hidden
    if (speakerShowEl) speakerShowEl.hidden = !hidden
    if (speakerDotEl) speakerDotEl.classList.toggle('live', Boolean(conversation?.listening))
    if (!speakerBodyEl || hidden) return

    const key = JSON.stringify(utterances)
    if (key === rendered.speaker) return
    rendered.speaker = key

    if (utterances.length === 0) {
      speakerBodyEl.innerHTML =
        '<div class="speaker-placeholder">Start listening to see what the speaker says here</div>'
      return
    }

    const wasNearBottom =
      speakerBodyEl.scrollHeight - speakerBodyEl.scrollTop - speakerBodyEl.clientHeight < 36
    const hasMic = utterances.some((u) => u.source === 'microphone')
    speakerBodyEl.innerHTML = utterances
      .map((u) => {
        const isSelf = u.source === 'microphone'
        const tag = hasMic ? `<span class="who-tag">${isSelf ? 'Me:' : 'Speaker:'}</span>` : ''
        const live = u.final ? '' : '<span class="typing"><i></i><i></i><i></i></span>'
        return `<p class="speaker-line${isSelf ? ' self' : ''}">${tag}${escapeHtml(u.text)}${live}</p>`
      })
      .join('')
    if (wasNearBottom) speakerBodyEl.scrollTop = speakerBodyEl.scrollHeight
  }

  function renderHintCard(card, utterances, teleprompterOn) {
    if (card.status === 'done' && (card.text || '').trim() === NO_REPLY) {
      return '<div class="hint-card">No reply needed</div>'
    }
    const qText = utterances
      .filter((u) => u.source !== 'microphone' && u.id >= card.fromId && u.id <= card.toId)
      .map((u) => u.text)
      .join(' ')
    const isLocked = lockedCardId === card.id
    const srcLabel = card.source === 'auto' ? 'Auto' : 'Manual'
    const latLabel = typeof card.latencyMs === 'number' ? ` · ${(card.latencyMs / 1000).toFixed(1)}s` : ''
    const stopLabel = card.status === 'stopped' ? ' · Stopped' : ''
    const statusHtml =
      card.status === 'waiting'
        ? '<p class="muted">Speaker talking; regenerating after they finish...</p>'
        : card.status === 'streaming' && !card.text
          ? SKELETON
          : ''
    const thinkingHtml =
      card.reasoning && card.status !== 'waiting'
        ? `<details class="hint-thinking"><summary>Thinking</summary><div class="hint-thinking-body markdown">${markdown(card.reasoning)}</div></details>`
        : ''

    let bodyHtml = ''
    if (card.text && card.status !== 'waiting') {
      const streaming = card.status === 'streaming'
      if (teleprompterOn) {
        const lines = splitTeleprompterLines(card.text)
        const readCount = teleprompterReads[card.id] || 0
        bodyHtml = `<div class="tp-lines">${lines
          .map((line, i) => {
            const cls = i < readCount ? ' dim' : i === readCount ? ' active' : ''
            return `<div class="tp-line markdown${cls}" data-tp-card="${card.id}" data-tp-idx="${i}">${markdown(line)}</div>`
          })
          .join('')}</div>`
      } else {
        bodyHtml = `<div class="markdown${streaming ? ' streaming' : ''}">${markdown(card.text)}</div>`
      }
    }

    const errorHtml = card.error
      ? `<div class="error-box">Generation failed: ${escapeHtml(card.error)}</div>`
      : ''

    return `<article class="hint-card${isLocked ? ' is-locked' : ''}" data-hint-id="${card.id}">
      <div class="hint-head">
        ${qText ? `<span class="hint-question">“${escapeHtml(qText)}”</span>` : '<span>Hint</span>'}
        <span class="hint-meta-right">
          <button type="button" class="hint-pin${isLocked ? ' active' : ''}" data-pin-id="${card.id}" title="${isLocked ? 'Unlock' : 'Pin & Lock'}">${isLocked ? 'Pinned' : 'Pin'}</button>
          <span>${srcLabel}${latLabel}${stopLabel}</span>
        </span>
      </div>
      ${statusHtml}${thinkingHtml}${bodyHtml}${errorHtml}
    </article>`
  }

  function renderConversationControls(conversation) {
    const hints = conversation?.hints || []
    const hintMode = conversation?.hintMode === 'auto' ? 'auto' : 'manual'
    const teleprompterOn = Boolean(conversation?.teleprompterMode)
    const autoScrollOn = Boolean(conversation?.autoScrollEnabled)
    const autoScrollSpeed = String(conversation?.autoScrollSpeed || 0.2)

    if (sceneBadgeEl) {
      sceneBadgeEl.hidden = !conversation?.sceneName
      sceneBadgeEl.textContent = conversation?.sceneName || ''
    }

    if (modeAutoEl) modeAutoEl.classList.toggle('active', hintMode === 'auto')
    if (modeManualEl) modeManualEl.classList.toggle('active', hintMode === 'manual')

    if (teleprompterToggleEl) teleprompterToggleEl.setAttribute('aria-pressed', String(teleprompterOn))
    if (autoScrollToggleEl) {
      autoScrollToggleEl.setAttribute('aria-pressed', String(autoScrollOn))
      autoScrollToggleEl.textContent = autoScrollOn ? 'Auto Scroll On' : 'Auto Scroll'
    }
    if (autoScrollSpeedEl && autoScrollSpeedEl.value !== autoScrollSpeed) {
      autoScrollSpeedEl.value = autoScrollSpeed
    }

    const activeCard =
      (lockedCardId !== null ? hints.find((h) => h.id === lockedCardId) : null) ||
      hints[hints.length - 1]
    const activeLines = activeCard?.text ? splitTeleprompterLines(activeCard.text) : []
    if (teleprompterNextEl) {
      teleprompterNextEl.hidden = !(teleprompterOn && activeCard && activeLines.length > 0)
      if (!teleprompterNextEl.hidden) {
        const read = Math.min(teleprompterReads[activeCard.id] || 0, activeLines.length)
        teleprompterNextEl.textContent = `Next Line (${read}/${activeLines.length})`
      }
    }

    if (lockToggleEl) {
      lockToggleEl.hidden = hints.length === 0
      lockToggleEl.classList.toggle('locked', lockedCardId !== null)
      lockToggleEl.textContent = lockedCardId !== null ? 'Locked' : 'Lock'
    }
    if (clearConvEl) clearConvEl.hidden = hints.length === 0 && (conversation?.utterances || []).length === 0

    if (lockBannerEl) {
      lockBannerEl.hidden = lockedCardId === null
      if (lockedCardId !== null) {
        const queued = hints.filter(
          (h) => h.id > lockedCardId && (h.text || '').trim() !== NO_REPLY
        ).length
        if (lockBannerTextEl) {
          lockBannerTextEl.textContent =
            queued > 0
              ? `Reading Lock active · ${queued} new answer${queued > 1 ? 's' : ''} queued`
              : 'Reading Lock active'
        }
        if (lockViewLatestEl) lockViewLatestEl.hidden = queued === 0
      }
    }

    if (qbStatusEl) {
      const listening = Boolean(conversation?.listening)
      const draft = (questionInputEl?.value || conversation?.draftQuestion || '').trim()
      if (listening) {
        qbStatusEl.textContent =
          hintMode === 'auto'
            ? draft
              ? 'Auto — waiting for question starter...'
              : 'Listening (Auto) — triggers on question...'
            : 'Listening...'
      } else if (draft) {
        qbStatusEl.textContent =
          hintMode === 'auto'
            ? 'Waiting for question starter (or tap Enter)'
            : 'Ready — tap Enter to answer'
      } else {
        qbStatusEl.textContent =
          hintMode === 'auto'
            ? 'Auto mode — triggers when question starter is heard/pasted'
            : 'Listen or paste question below'
      }
    }

    if (questionInputEl && typeof conversation?.draftQuestion === 'string') {
      const isFocused = document.activeElement === questionInputEl
      const recentlyEdited = Date.now() - localDraftEditedAt < 900
      if (!isFocused && !recentlyEdited && questionInputEl.value !== conversation.draftQuestion) {
        questionInputEl.value = conversation.draftQuestion
      }
      updateQuestionButtons()
    }
  }

  function updateQuestionButtons() {
    if (!questionInputEl) return
    const hasText = Boolean(questionInputEl.value.trim())
    if (questionSubmitEl) questionSubmitEl.disabled = !hasText
    if (questionClearEl) questionClearEl.hidden = !questionInputEl.value
  }

  function renderConversation(conversation) {
    renderListening(conversation)
    renderSpeakerPanel(conversation)
    renderConversationControls(conversation)

    const utterances = conversation?.utterances || []
    const hints = conversation?.hints || []
    const teleprompterOn = Boolean(conversation?.teleprompterMode)

    if (hints.length === 0) {
      hintsEl.innerHTML = $('empty-conversation').innerHTML
      const emptyListenBtn = $('empty-listen-btn')
      if (emptyListenBtn) {
        emptyListenBtn.hidden = Boolean(conversation?.listening)
      }
      return
    }

    const html = hints.map((card, i) => {
      const classes = ['turn']
      if (i === hints.length - 1) classes.push('latest')
      if (card.status === 'done' && (card.text || '').trim() === NO_REPLY) classes.push('no-reply')
      return `<div class="${classes.join(' ')}">${renderHintCard(card, utterances, teleprompterOn)}</div>`
    })
    replaceHtml(hintsEl, html.join(''))
  }

  function renderListening(conversation) {
    const listening = conversation?.listening
    if (listenMetaEl) {
      listenMetaEl.hidden = listening === undefined
      listenMetaEl.innerHTML =
        listening === undefined
          ? ''
          : listening
            ? '<span class="chip done"><i class="dot"></i>Listening</span>'
            : '<span class="chip">Idle</span>'
    }
    const error = !listening && conversation?.listenError
    if (listenErrorEl) {
      listenErrorEl.hidden = !error
      listenErrorEl.textContent = error ? `Listening error: ${error}` : ''
    }
    if (listenButton) listenButton.setAttribute('aria-pressed', String(!!listening))
    if (listenLabel) listenLabel.textContent = listening ? 'Stop' : 'Listen'
  }

  function scrollCardToTop(cardId, smooth) {
    if (!hintsScrollEl) return
    const cardEl = hintsEl?.querySelector?.(`[data-hint-id="${cardId}"]`)
    if (!cardEl) return
    const targetTop = Math.max(0, cardEl.offsetTop - 8)
    hintsScrollEl.scrollTo({ top: targetTop, behavior: smooth ? 'smooth' : 'auto' })
  }

  // ---- Paging from desktop ----

  const scrollTargetEl = () => (tab === 'conversation' && hintsScrollEl ? hintsScrollEl : null)
  const maxScroll = () => {
    const el = scrollTargetEl()
    return el ? el.scrollHeight - el.clientHeight : root.scrollHeight - innerHeight
  }
  const currentScrollTop = () => {
    const el = scrollTargetEl()
    return el ? el.scrollTop : scrollY
  }
  const atBottom = () => (pageTarget ?? currentScrollTop()) >= maxScroll() - STICK_SLACK

  let lastPaging = null
  let pendingPages = 0
  let pageTarget = null
  let pageTimer = null

  function page(pages) {
    const el = scrollTargetEl()
    const visible = el
      ? el.clientHeight
      : innerHeight - ($('topbar')?.offsetHeight || 0) - ($('controls')?.offsetHeight || 0)
    const step = Math.max(visible - PAGE_OVERLAP, 100)
    const from = pageTarget ?? currentScrollTop()
    pageTarget = Math.min(Math.max(from + pages * step, 0), Math.max(maxScroll(), 0))
    if (el) el.scrollTo({ top: pageTarget, behavior: 'smooth' })
    else scrollTo({ top: pageTarget, behavior: 'smooth' })
    clearTimeout(pageTimer)
    pageTimer = setTimeout(() => (pageTarget = null), 800)
  }

  // ---- Remote control ----

  const COMMAND_TIMEOUT = 8000
  const pendingCommands = new Map()
  let commandSeq = 0

  function settleCommand(id, ok, message) {
    const pending = pendingCommands.get(id)
    if (!pending) return
    clearTimeout(pending.timer)
    pendingCommands.delete(id)
    if (pending.button) delete pending.button.dataset.pending
    pending.onDone?.(ok)
    if (!ok) toast(message || 'Action failed', 2600)
    else if (message) toast(message)
  }

  function sendCommand(action, button, payloadOrDone, maybeOnDone) {
    const payload = typeof payloadOrDone === 'function' ? undefined : payloadOrDone
    const onDone = typeof payloadOrDone === 'function' ? payloadOrDone : maybeOnDone

    if (!socket || socket.readyState !== WebSocket.OPEN) {
      toast('Desktop not connected yet', 2000)
      return false
    }
    if (button && button.dataset?.pending === '1') return false
    const id = ++commandSeq
    if (button) button.dataset.pending = '1'
    const timer = setTimeout(
      () => settleCommand(id, false, 'Desktop did not respond — check that the app and relay are up to date'),
      COMMAND_TIMEOUT
    )
    pendingCommands.set(id, { button, timer, onDone })
    socket.send(
      JSON.stringify({
        type: 'command',
        id,
        action,
        ...(payload !== undefined ? { payload } : {})
      })
    )
    return true
  }

  const tabButton = (mode) => tabs.find((button) => button.dataset.tab === mode)

  function dispatchMode(mode) {
    const button = tabButton(mode)
    if (!button) return false
    const sent = sendCommand(`${mode}Mode`, button, (ok) => {
      modeRequest = null
      if (ok) desktopMode = mode
      const next = queuedMode
      queuedMode = null
      if (next) {
        if (next === desktopMode) {
          modeFallback = null
          showTab(desktopMode)
        } else if (ok && dispatchMode(next)) {
          return
        } else {
          const back = desktopMode || modeFallback
          modeFallback = null
          if (back) showTab(back)
        }
        return
      }
      const back = desktopMode || modeFallback
      modeFallback = null
      if (!ok && back) showTab(back)
    })
    if (!sent) return false
    modeRequest = mode
    return true
  }

  function requestMode(mode) {
    if (mode === tab) return
    if (modeRequest) {
      queuedMode = mode
      showTab(mode)
      return
    }
    const previous = tab
    if (!dispatchMode(mode)) return
    modeFallback = desktopMode || previous
    showTab(mode)
  }

  for (const button of tabs) {
    button.addEventListener('click', () => requestMode(button.dataset.tab))
  }

  function pageBoth(direction) {
    page(direction)
    if (!socket || socket.readyState !== WebSocket.OPEN) return
    socket.send(
      JSON.stringify({
        type: 'command',
        id: ++commandSeq,
        action: direction < 0 ? 'pageUp' : 'pageDown'
      })
    )
  }

  for (const button of controlButtons) {
    button.addEventListener('click', () => {
      const action = button.dataset.command
      if (action === 'pageUp') pageBoth(-1)
      else if (action === 'pageDown') pageBoth(1)
      else if (action === 'listen') {
        sendCommand(state?.conversation?.listening ? 'stopListening' : 'startListening', button)
      } else sendCommand(action, button)
    })
  }

  // ---- Interactive Live Mode Controls on Mobile ----

  speakerHideEl?.addEventListener('click', () => {
    localTranscriptHidden = true
    renderSpeakerPanel(state?.conversation)
    sendCommand('toggleTranscript', speakerHideEl)
  })
  speakerShowEl?.addEventListener('click', () => {
    localTranscriptHidden = false
    renderSpeakerPanel(state?.conversation)
    sendCommand('toggleTranscript', speakerShowEl)
  })
  teleprompterToggleEl?.addEventListener('click', () => {
    sendCommand('toggleTeleprompter', teleprompterToggleEl)
  })
  teleprompterNextEl?.addEventListener('click', () => {
    const hints = state?.conversation?.hints || []
    const active =
      (lockedCardId !== null ? hints.find((h) => h.id === lockedCardId) : null) ||
      hints[hints.length - 1]
    if (!active?.text) return
    const total = splitTeleprompterLines(active.text).length
    const cur = teleprompterReads[active.id] || 0
    teleprompterReads[active.id] = Math.min(cur + 1, total)
    rendered.conversation = ''
    renderNow()
  })
  autoScrollToggleEl?.addEventListener('click', () => {
    const nextEnabled = !state?.conversation?.autoScrollEnabled
    if (state?.conversation) state.conversation.autoScrollEnabled = nextEnabled
    renderConversationControls(state?.conversation)
    updateAutoScrollLoop()
    sendCommand('setAutoScroll', autoScrollToggleEl, { enabled: nextEnabled })
  })
  autoScrollSpeedEl?.addEventListener('change', () => {
    const speed = Number(autoScrollSpeedEl.value) || 0.2
    if (state?.conversation) state.conversation.autoScrollSpeed = speed
    sendCommand('setAutoScroll', autoScrollSpeedEl, { speed })
  })
  lockToggleEl?.addEventListener('click', () => {
    if (lockedCardId !== null) {
      lockedCardId = null
      const latest = state?.conversation?.hints?.at?.(-1)
      if (latest) scrollCardToTop(latest.id, true)
    } else {
      const latest = state?.conversation?.hints?.at?.(-1)
      if (latest) lockedCardId = latest.id
    }
    rendered.conversation = ''
    renderNow()
  })
  lockViewLatestEl?.addEventListener('click', () => {
    lockedCardId = null
    rendered.conversation = ''
    renderNow()
    const latest = state?.conversation?.hints?.at?.(-1)
    if (latest) scrollCardToTop(latest.id, true)
  })
  lockUnlockEl?.addEventListener('click', () => {
    lockedCardId = null
    rendered.conversation = ''
    renderNow()
  })
  clearConvEl?.addEventListener('click', () => {
    lockedCardId = null
    teleprompterReads = {}
    if (questionInputEl) {
      questionInputEl.value = ''
      updateQuestionButtons()
    }
    sendCommand('clearConversation', clearConvEl)
  })
  modeAutoEl?.addEventListener('click', () => {
    if (state?.conversation) state.conversation.hintMode = 'auto'
    renderConversationControls(state?.conversation)
    sendCommand('setHintMode', modeAutoEl, { mode: 'auto' })
  })
  modeManualEl?.addEventListener('click', () => {
    if (state?.conversation) state.conversation.hintMode = 'manual'
    renderConversationControls(state?.conversation)
    sendCommand('setHintMode', modeManualEl, { mode: 'manual' })
  })

  hintsEl?.addEventListener('click', (event) => {
    const emptyListen = event.target.closest?.('#empty-listen-btn')
    if (emptyListen) {
      sendCommand('startListening', emptyListen)
      return
    }
    const pinBtn = event.target.closest?.('[data-pin-id]')
    if (pinBtn) {
      const id = Number(pinBtn.dataset.pinId)
      lockedCardId = lockedCardId === id ? null : id
      rendered.conversation = ''
      renderNow()
      return
    }
    const tpLine = event.target.closest?.('[data-tp-card]')
    if (tpLine) {
      const cardId = Number(tpLine.dataset.tpCard)
      const idx = Number(tpLine.dataset.tpIdx)
      const cur = teleprompterReads[cardId] || 0
      teleprompterReads[cardId] = idx === cur ? idx + 1 : idx
      rendered.conversation = ''
      renderNow()
    }
  })

  function submitMobileQuestion(rawText) {
    const text = String(rawText || '').trim()
    if (!text) return
    localDraftEditedAt = Date.now()
    if (questionInputEl) {
      questionInputEl.value = ''
      updateQuestionButtons()
    }
    sendCommand('askQuestion', questionSubmitEl, { text })
  }

  function pushDraftToDesktop(text) {
    clearTimeout(draftSyncTimer)
    draftSyncTimer = setTimeout(() => {
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(
          JSON.stringify({
            type: 'command',
            id: ++commandSeq,
            action: 'setDraftQuestion',
            payload: { text }
          })
        )
      }
    }, 180)
  }

  questionInputEl?.addEventListener('input', () => {
    localDraftEditedAt = Date.now()
    updateQuestionButtons()
    const val = questionInputEl.value
    const hintMode = state?.conversation?.hintMode === 'auto' ? 'auto' : 'manual'
    if (hintMode === 'auto' && val.length >= 12) {
      const trimmed = val.trim()
      if (isUnwantedAutoClipboardText(trimmed)) {
        questionInputEl.value = ''
        updateQuestionButtons()
        pushDraftToDesktop('')
        return
      }
      if (shouldTriggerAutoQuestion(trimmed)) {
        submitMobileQuestion(trimmed)
        return
      }
    }
    pushDraftToDesktop(val)
  })

  questionInputEl?.addEventListener('paste', (e) => {
    const hintMode = state?.conversation?.hintMode === 'auto' ? 'auto' : 'manual'
    if (hintMode !== 'auto') return
    const pasted = e.clipboardData?.getData('text') || ''
    if (!pasted.trim()) return
    const cur = questionInputEl.value
    if (!cur.trim() && isUnwantedAutoClipboardText(pasted)) {
      e.preventDefault()
      return
    }
    const start = questionInputEl.selectionStart ?? cur.length
    const end = questionInputEl.selectionEnd ?? cur.length
    const combined = `${cur.slice(0, start)}${pasted}${cur.slice(end)}`.trim()
    if (!shouldTriggerAutoQuestion(combined)) return
    e.preventDefault()
    submitMobileQuestion(combined)
  })

  questionInputEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submitMobileQuestion(questionInputEl.value)
    }
  })

  questionSubmitEl?.addEventListener('click', () => {
    submitMobileQuestion(questionInputEl?.value || '')
  })

  questionClearEl?.addEventListener('click', () => {
    localDraftEditedAt = Date.now()
    if (questionInputEl) {
      questionInputEl.value = ''
      questionInputEl.focus()
    }
    updateQuestionButtons()
    sendCommand('setDraftQuestion', questionClearEl, { text: '' })
  })

  questionPasteEl?.addEventListener('click', async () => {
    if (!navigator.clipboard?.readText) {
      questionInputEl?.focus()
      toast('Tap inside Question box and choose Paste', 2200)
      return
    }
    try {
      const clip = (await navigator.clipboard.readText()).trim()
      if (!clip) {
        toast('Clipboard is empty')
        return
      }
      const hintMode = state?.conversation?.hintMode === 'auto' ? 'auto' : 'manual'
      const cur = questionInputEl?.value || ''
      if (hintMode === 'auto') {
        if (!cur.trim() && isUnwantedAutoClipboardText(clip)) {
          toast('Ignored filler in Auto mode')
          return
        }
        const combined = cur.trim() ? `${cur.trim()} ${clip}` : clip
        if (shouldTriggerAutoQuestion(combined)) {
          submitMobileQuestion(combined)
          return
        }
        if (questionInputEl) questionInputEl.value = combined
        localDraftEditedAt = Date.now()
        updateQuestionButtons()
        pushDraftToDesktop(combined)
        return
      }
      if (questionInputEl) {
        questionInputEl.value = clip
        questionInputEl.focus()
      }
      localDraftEditedAt = Date.now()
      updateQuestionButtons()
      pushDraftToDesktop(clip)
    } catch {
      questionInputEl?.focus()
      toast('Long-press inside the box & tap Paste', 2200)
    }
  })

  // ---- Render scheduling ----

  function renderNow() {
    if (!state) return false
    let changed = false
    const answer = state.screenshot
    const answerKey = JSON.stringify(answer || null)
    if (answerKey !== rendered.screenshot) {
      rendered.screenshot = answerKey
      renderScreenshot(answer)
      changed ||= tab === 'screenshot'
    }
    const conversationKey = JSON.stringify(state.conversation || null)
    if (conversationKey !== rendered.conversation) {
      rendered.conversation = conversationKey
      renderConversation(state.conversation)
      changed ||= tab === 'conversation'
    }
    if (!seen.screenshot && !seen.conversation) Object.assign(seen, rendered)
    markUnseen()
    return changed
  }

  let renderQueued = false
  let answerId = null

  function render() {
    if (renderQueued) return
    renderQueued = true
    requestAnimationFrame(() => {
      renderQueued = false
      if (!state) return
      const wasAtBottom = atBottom()
      const id = state.screenshot?.id ?? null
      const newAnswer = id !== answerId
      answerId = id
      const changed = renderNow()

      if (tab === 'screenshot') {
        if (newAnswer) {
          pageTarget = null
          scrollTo(0, 0)
        }
      } else if (changed) {
        const hints = state.conversation?.hints || []
        const latest = hints[hints.length - 1]
        if (latest && lockedCardId === null) {
          const hasText = Boolean((latest.text || '').trim())
          const isNewCard = !prevLatestHint || latest.id !== prevLatestHint.id
          const restarted =
            prevLatestHint &&
            latest.id === prevLatestHint.id &&
            latest.status === 'streaming' &&
            prevLatestHint.status !== 'streaming'
          const firstChunk =
            prevLatestHint &&
            latest.id === prevLatestHint.id &&
            latest.status === 'streaming' &&
            !prevLatestHint.hasText &&
            hasText
          if (isNewCard || restarted || firstChunk) {
            scrollCardToTop(latest.id, !state.conversation?.autoScrollEnabled)
          } else if (wasAtBottom && !state.conversation?.autoScrollEnabled) {
            // keep latest in view when user is following bottom
          }
          prevLatestHint = { id: latest.id, status: latest.status, hasText }
        } else if (!latest) {
          prevLatestHint = null
        }
      }

      updateAutoScrollLoop()

      if (pendingPages) {
        page(pendingPages)
        pendingPages = 0
      }
    })
  }

  jumpEl?.addEventListener('click', () => {
    jumpEl.hidden = true
    if (hintsScrollEl) hintsScrollEl.scrollTo({ top: hintsScrollEl.scrollHeight, behavior: 'smooth' })
    else scrollTo({ top: root.scrollHeight, behavior: 'smooth' })
  })
  addEventListener(
    'scroll',
    () => {
      if (!jumpEl.hidden && atBottom()) jumpEl.hidden = true
    },
    { passive: true }
  )

  function onState(next) {
    state = next
    if (next.conversation?.theme) applyTheme(next.conversation.theme)
    if (typeof next.conversation?.transcriptHidden === 'boolean') {
      localTranscriptHidden = null
    }
    if (next.mode) desktopMode = next.mode
    if (viewMode !== 'hints' && desktopMode && !modeRequest) showTab(desktopMode)
    if (typeof next.paging === 'number') {
      if (lastPaging !== null) pendingPages += next.paging - lastPaging
      lastPaging = next.paging
    }
    render()
  }

  // ---- Connection & Token Recovery ----

  let socket = null
  let connecting = false
  let retryDelay = 1000
  let retryTimer = null
  let invalid = false

  function showTokenPrompt(message) {
    if (!tokenBoxEl) return
    tokenBoxEl.hidden = false
    if (tokenMessageEl) tokenMessageEl.textContent = message
  }

  tokenSaveEl?.addEventListener('click', () => {
    const raw = (tokenInputEl?.value || '').trim()
    if (!raw) return
    let nextToken = raw
    try {
      if (raw.includes('http://') || raw.includes('https://')) {
        const parsed = new URL(raw)
        nextToken =
          new URLSearchParams(parsed.hash.slice(1)).get('t') ||
          parsed.searchParams.get('t') ||
          raw
      } else if (raw.includes('t=')) {
        nextToken = new URLSearchParams(raw.replace(/^#/, '')).get('t') || raw
      }
    } catch {
      nextToken = raw
    }
    token = nextToken.trim()
    if (!token) return
    localStorage.setItem('ic-token', token)
    if (tokenBoxEl) tokenBoxEl.hidden = true
    invalid = false
    retryDelay = 1000
    connect()
  })

  function retryLater() {
    clearTimeout(retryTimer)
    retryTimer = setTimeout(connect, retryDelay)
    retryDelay = Math.min(retryDelay * 2, RETRY_MAX)
  }

  function giveUp(message) {
    invalid = true
    setStatus('invalid', 'Invalid Link')
    setBanner(message, 'bad')
    showTokenPrompt(message)
  }

  async function connect() {
    clearTimeout(retryTimer)
    if (socket || connecting || invalid) return
    if (!token) return giveUp('Missing access token — rescan the QR code in desktop Settings → Mobile Sync')
    connecting = true
    setStatus('connecting', 'Connecting')
    try {
      const check = await fetch(`check?t=${encodeURIComponent(token)}`, { cache: 'no-store' })
      if (check.status === 401) {
        return giveUp('QR code expired (key rotated) — rescan in desktop Settings → Mobile Sync')
      }
      if (check.status === 503) {
        const { maxViewers } = await check.json().catch(() => ({}))
        setStatus('offline', 'Viewer Limit')
        setBanner(
          `Viewer limit reached${maxViewers ? ` (max ${maxViewers})` : ''}; will reconnect automatically when a slot frees up`,
          'bad'
        )
        retryLater()
        return
      }
    } catch {
      setStatus('offline', 'Unreachable')
      retryLater()
      return
    } finally {
      connecting = false
    }

    if (tokenBoxEl) tokenBoxEl.hidden = true
    const url = new URL(`view?t=${encodeURIComponent(token)}`, location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    url.hash = ''
    const ws = new WebSocket(url)
    socket = ws
    ws.onopen = () => {
      retryDelay = 1000
    }
    ws.onmessage = (event) => {
      let message
      try {
        message = JSON.parse(event.data)
      } catch {
        return
      }
      if (message.type === 'host') {
        lastPaging = null
        if (message.online) {
          setStatus('online', 'Connected')
          setBanner('')
        } else {
          setStatus('offline', 'Desktop Offline')
          setBanner('Desktop disconnected; showing last received content until it reconnects')
        }
      } else if (message.type === 'state' && message.data) {
        onState(message.data)
      } else if (message.type === 'command-result') {
        settleCommand(message.id, message.ok !== false, message.message)
      }
    }
    ws.onclose = () => {
      if (socket !== ws) return
      socket = null
      queuedMode = null
      for (const [id, pending] of pendingCommands) {
        clearTimeout(pending.timer)
        if (pending.button) delete pending.button.dataset.pending
        pendingCommands.delete(id)
        pending.onDone?.(false)
      }
      setStatus('offline', 'Reconnecting')
      retryLater()
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !socket) {
      retryDelay = 1000
      connect()
    }
  })
  addEventListener('online', () => {
    if (!socket) connect()
  })

  connect()
})()
