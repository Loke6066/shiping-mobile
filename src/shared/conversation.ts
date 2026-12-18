/**
 * 对话模式 data, shared by main (which owns it) and the renderer (which shows it).
 */

/** `auto` asks for a hint as soon as the other side finishes a sentence; `manual` waits for the shortcut */
export type HintMode = 'auto' | 'manual'

/** Logical speaker: a selected virtual input still belongs to the other side. */
export type AudioSource = 'system' | 'microphone'
export type ConversationAudioMode = AudioSource | 'dual'

/** One sentence of the other side, as the speech recogniser reports it */
export interface Utterance {
  /** Increasing from 1 within a conversation */
  id: number
  text: string
  /** Absent on legacy records: the other side. */
  source?: AudioSource
  /** False while the recogniser is still revising it */
  final: boolean
  /** True when Auto mode ignored this utterance during post-trigger cooldown (never set in Manual mode) */
  autoIgnored?: boolean
}

/** Default Auto-mode post-trigger cooldown (ms): ignores follow-up chatter & clipboard staging after an answer starts */
export const DEFAULT_AUTO_COOLDOWN_MS = 4000

export type HintStatus =
  /** Being generated */
  | 'streaming'
  /** An automatic hint was cut short because the other side kept talking; it restarts once they finish */
  | 'waiting'
  | 'done'
  | 'stopped'
  | 'error'

export interface HintCard {
  id: number
  /** The utterances this hint answers, inclusive */
  fromId: number
  toId: number
  source: 'auto' | 'manual'
  status: HintStatus
  text: string
  /** What the model reasoned before `text`; empty for non-thinking models */
  reasoning: string
  error?: string
  /** From the request to the first chunk, in ms; absent until the first chunk */
  latencyMs?: number
}

export interface ConversationSnapshot {
  utterances: Utterance[]
  hints: HintCard[]
  /** Whether speech recognition is running for this conversation */
  listening: boolean
}

/** The preset prompts tell the model to answer this when nothing needs a reply */
export const NO_REPLY = '(No reply needed)'

/** Characters that carry meaning: punctuation and spaces do not count towards the minimum */
export function countMeaningfulChars(text: string): number {
  return text.replace(/[\s\p{P}\p{S}]/gu, '').length
}

/** Word count for space-delimited languages (CJK runs fall back to meaningful char groups) */
export function countWords(text: string): number {
  const cleaned = text.replace(/[\p{P}\p{S}]/gu, ' ').trim()
  if (!cleaned) return 0
  return cleaned.split(/\s+/).length
}

/** Ends like a question: a question mark, or a closing particle */
const QUESTION_END = /(?:[?？]|[吗呢么嘛])[\s\p{P}]*$/u
const CJK_CHAR = /[\u4e00-\u9fff]/
const CJK_QUESTION_WORDS =
  /什么|怎么|怎样|为什么|为啥|如何|哪(?!怕)|多少|几[个种次年点]|是否|能不能|可不可以|会不会|有没有|是不是|对不对|行不行|介绍一下|讲讲|讲一下|说说|说一下|谈谈|聊聊|(?:请)?解释(?:一下)?|区别|举个例子|你觉得|你认为/

/**
 * Optional spoken conversational fillers/lead-ins that commonly precede a real
 * question starter in live speech (e.g. "Okay, so tell me...", "Now please explain...").
 */
const CONVERSATIONAL_LEAD_INS =
  '(?:(?:thank you|thanks|i mean|you know|by the way|moving on|next question|one more thing|let me ask|so|ok|okay|alright|well|now|and|then|please|kindly|just|actually|basically|um|uh|hmm|right|sure|great|good|fine|yes|yeah|next|wait|sorry|pardon|hey|hi|hello)[\\s,]+)*'

/**
 * Category 1 (Question words), Category 2 (Auxiliary verbs),
 * Category 3 (Action words), Category 4 (Scenario-based starters)
 * matched at the beginning of a sentence or clause.
 */
const CLAUSE_STARTER_WORDS = [
  // 1. Question words
  'what',
  'why',
  'how',
  'when',
  'where',
  'which',
  'who',
  'whom',
  'whose',
  'whichever',
  'whatever',
  // 2. Auxiliary verbs (+ negative contractions common in speech)
  'can',
  "can['’]?t",
  'could',
  "couldn['’]?t",
  'will',
  "won['’]?t",
  'would',
  "wouldn['’]?t",
  'shall',
  'should',
  "shouldn['’]?t",
  'do',
  "don['’]?t",
  'does',
  "doesn['’]?t",
  'did',
  "didn['’]?t",
  'is',
  "isn['’]?t",
  'am',
  'are',
  "aren['’]?t",
  'was',
  "wasn['’]?t",
  'were',
  "weren['’]?t",
  'have',
  "haven['’]?t",
  'has',
  "hasn['’]?t",
  'had',
  "hadn['’]?t",
  'may',
  'might',
  'must',
  "mustn['’]?t",
  // 3. Action words
  'explain',
  'describe',
  'define',
  'discuss',
  'elaborate',
  'clarify',
  'compare',
  'contrast',
  'differentiate',
  'distinguish',
  'identify',
  'list',
  'name',
  'mention',
  'state',
  'specify',
  'summarize',
  'summarise',
  'outline',
  'demonstrate',
  'share',
  'provide',
  'illustrate',
  'justify',
  'analyze',
  'analyse',
  'evaluate',
  'assess',
  'validate',
  'verify',
  'troubleshoot',
  'investigate',
  'resolve',
  'implement',
  'configure',
  'design',
  'develop',
  'build',
  'create',
  'integrate',
  'optimize',
  'optimise',
  'monitor',
  'maintain',
  'manage',
  'handle',
  'approach',
  'recommend',
  'suggest',
  'debug',
  'diagnose',
  'troubleshoot',
  'architect',
  'automate',
  'deploy',
  'escalate',
  'fix',
  'highlight',
  'migrate',
  'mitigate',
  'prioritize',
  'prioritise',
  'recover',
  'refactor',
  'scale',
  'secure',
  'solve',
  'triage',
  // 4. Scenario-based single-word starters
  'if',
  'suppose',
  'assume',
  'imagine',
  'consider'
]

/**
 * Multi-word starters restricted to clause start so ordinary mid-sentence
 * relative/object clauses (e.g. "the module in which I worked", "didn't tell me")
 * do not falsely trigger.
 */
const CLAUSE_STARTER_PHRASES = [
  'tell me',
  'tell us',
  'show me',
  'show us',
  'give me',
  'give us',
  'share with',
  'walk me',
  'walk us',
  'take me',
  'take us',
  'run me',
  'run us',
  'talk me',
  'talk us',
  'guide me',
  'guide us',
  'step me',
  'step us',
  'break down',
  'brief me',
  'brief us',
  'help me understand',
  'help us understand',
  'deep dive',
  'dive into',
  'picture this',
  'picture a scenario',
  'given a scenario',
  'given a situation',
  'assuming that',
  'suppose that',
  'in which',
  'on which',
  'from where',
  'based on what',
  'according to what'
]

/**
 * Multi-word scenario, experience, and interview question phrases that signal
 * a question even when preceded by setup context in the same sentence without punctuation.
 */
const INTERVIEW_QUESTION_PHRASES = [
  // Scenario-based starters
  "let['’]?s say",
  'let us say',
  'what if',
  'in what scenario',
  'in a scenario where',
  'in a situation where',
  'under what circumstances',
  'to what extent',
  'when a critical',
  'whenever an alert',
  // Quantifier / precision starters
  'how many',
  'how much',
  'how long',
  'how often',
  'how far',
  'how soon',
  'how well',
  'how effectively',
  'how efficiently',
  'how exactly',
  'how about',
  'what about',
  'at what point',
  'for what reason',
  'with what purpose',
  // Comparison / consequence / best-practice starters
  'what happens if',
  'what happens when',
  'what would happen if',
  "what(?:\\s+is|['’]s)\\s+the\\s+difference\\s+between",
  "what(?:\\s+is|['’]s)\\s+the\\s+relationship\\s+between",
  "what(?:\\s+are|['’]re)\\s+the\\s+advantages\\s+and\\s+disadvantages\\s+of",
  "what(?:\\s+are|['’]re)\\s+the\\s+challenges\\s+associated\\s+with",
  "what(?:\\s+are|['’]re)\\s+the\\s+best\\s+practices\\s+for",
  'difference between',
  'differences between',
  'comparison between',
  'pros and cons',
  'advantages and disadvantages',
  'trade-?offs\\s+(?:of|between)',
  // Experience-based, panel, & indirect interview classics
  'have you ever',
  'have you worked on',
  'have you handled',
  'have you implemented',
  'have you experienced',
  'have you faced',
  'have you used',
  'have you worked with',
  'ever worked',
  'ever used',
  'ever handled',
  'ever faced',
  'ever implemented',
  'ever encountered',
  'ever experienced',
  'ever built',
  'ever configured',
  'ever migrated',
  'ever dealt with',
  'familiar with',
  'comfortable with',
  'experienced with',
  'experienced in',
  'aware of',
  'heard of',
  'can you explain',
  'can you describe',
  'can you demonstrate',
  'can you tell us',
  'could you tell us',
  'would you tell us',
  'could you elaborate',
  'would you explain',
  'why did you choose',
  'how did you resolve',
  'how did you implement',
  'how do you ensure',
  'how would you handle',
  'how would you troubleshoot',
  'how would you',
  'how do you',
  'what was your role',
  'what was your responsibility',
  'what was the business requirement',
  'what was the outcome',
  'what challenges did you face',
  'what approach did you follow',
  'what tools did you use',
  "what(?:\\s+is|['’]s)\\s+your\\s+experience\\s+with",
  'tell me about yourself',
  'tell me about your project',
  'tell me about a challenging situation',
  'tell me about',
  'tell us about',
  'walk me through your project',
  'walk me through your approach',
  'walk me through',
  'walk us through',
  'walk through',
  'take me through',
  'take us through',
  'run me through',
  'run us through',
  'talk me through',
  'talk us through',
  'guide me through',
  'guide us through',
  'give me an example',
  'give us an example',
  'show me how',
  'show us how',
  // Polite / indirect question frames that do not start with a wh-word
  "i['’]?d like to know",
  'i would like to know',
  'i want to know',
  "we['’]?d like to know",
  'we would like to know',
  'we want to know',
  "i['’]?m curious",
  "we['’]?re curious",
  'curious to know',
  'curious about',
  'wondering if',
  'wondering how',
  'wondering what',
  'wondering why',
  'mind explaining',
  'mind sharing',
  'mind telling',
  'care to explain',
  'care to share',
  'care to elaborate',
  'would love to hear',
  "we['’]?d love to hear",
  "i['’]?d love to hear",
  'my question is',
  'next question is',
  'another question is',
  'question for you',
  'quick question',
  // Noun-phrase prompts interviewers use when dropping "What is / What are"
  'any thoughts on',
  'your thoughts on',
  'your take on',
  'your view on',
  'your opinion on',
  'your perspective on',
  'your approach to',
  'your strategy for',
  'your experience with',
  'your role in',
  'your next step',
  'your move',
  'best way to',
  'best approach to',
  'root cause of',
  'why should we hire you',
  'what makes you suitable for this role',
  'what are your strengths',
  'what are your weaknesses',
  'where do you see yourself in the future',
  'do you have any questions for me',
  // Question word + verb/contraction even when ASR omits punctuation after a preamble
  '(?:what|why|how|when|where|which|who|whom|whose)\\s+(?:is|are|was|were|will|would|can|could|should|shall|do|does|did|have|has|had|happens|makes)\\b',
  "(?:what|why|how|when|where|who)['’](?:s|re|ll|d)"
]

const CLAUSE_STARTER_REGEX = new RegExp(
  `(?:^|[.!?;,:–—]\\s*)${CONVERSATIONAL_LEAD_INS}(?:${[...CLAUSE_STARTER_PHRASES, ...CLAUSE_STARTER_WORDS].join('|')})\\b`,
  'i'
)

const ANYWHERE_PHRASE_REGEX = new RegExp(
  `\\b(?:${INTERVIEW_QUESTION_PHRASES.join('|')})\\b`,
  'i'
)

const DECLARATIVE_WH_PREDECESSORS = new Set([
  'know',
  'knew',
  'see',
  'saw',
  'understand',
  'understood',
  'remember',
  'remembered',
  'think',
  'thought',
  'mean',
  'meant',
  'believe',
  'heard',
  'said',
  'told',
  'showed',
  'found',
  'noticed',
  'learned',
  'realized',
  'explained',
  'described',
  'discussed',
  'mentioned',
  'covered',
  'thats',
  'way',
  'reason',
  'time',
  'place',
  'part',
  'moment',
  'point',
  'case',
  'situation'
])

const UNPUNCTUATED_WH_REGEX =
  /\b(?:what|why|how|when|where|which|who)\s+(?:(?:you|we|they)\s+(?:handle|manage|approach|resolve|troubleshoot|fix|debug|face|deal|use|configure|implement|design|monitor|prevent|avoid|mitigate|escalate|triage|prioritize|prioritise|check|test|verify|validate|deploy|recover|migrate|scale|respond|react|proceed|do|did|would|could|should|can|will)|next|to\s+[a-z]{2,})\b/gi

function hasUnpunctuatedWhQuestion(text: string): boolean {
  UNPUNCTUATED_WH_REGEX.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = UNPUNCTUATED_WH_REGEX.exec(text)) !== null) {
    const before = text
      .slice(0, match.index)
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[\p{P}\p{S}]+/gu, ' ')
      .trim()
    if (!before) return true
    const prevWords = before.split(/\s+/).slice(-2)
    const lastWord = prevWords[prevWords.length - 1] ?? ''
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

function normalizeSentence(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const TRIVIAL_QUESTION_CHECKS = new Set([
  'are we good',
  'we good',
  'we all good',
  'all good',
  'you good',
  'are you good',
  'everything good',
  'everything okay',
  'is that okay',
  'is that fine',
  'is that clear',
  'does that make sense',
  'make sense',
  'makes sense',
  'you know what i mean',
  'know what i mean',
  'sounds good',
  'are you ready',
  'you ready'
])

/** Logistics/audio/screen checks during a call that are not interview questions */
export function isMeetingLogisticsCheck(text: string): boolean {
  const normalized = normalizeSentence(text)
  if (!normalized) return false
  const words = normalized.split(' ')
  if (words.length > 9) return false
  return (
    /^(?:can|could|do|are)\s+you\s+(?:able\s+to\s+)?(?:hear\s+me|see\s+(?:my|the)\s+screen)\b/.test(
      normalized
    ) ||
    /^(?:am\s+i|is\s+(?:my|the)\s+(?:audio|mic|microphone|voice|screen))\s+(?:audible|visible|working|clear|shared)\b/.test(
      normalized
    ) ||
    /^(?:are\s+you\s+there|you\s+there|you\s+hear\s+me|see\s+my\s+screen|(?:okay\s+)?let\s+me\s+share\s+my\s+screen)\b/.test(
      normalized
    )
  )
}

/** Whether the text matches an interview question starter word/phrase or CJK question word */
export function hasInterviewQuestionStarter(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  return (
    CJK_QUESTION_WORDS.test(trimmed) ||
    CLAUSE_STARTER_REGEX.test(trimmed) ||
    ANYWHERE_PHRASE_REGEX.test(trimmed) ||
    hasUnpunctuatedWhQuestion(trimmed)
  )
}

/**
 * Whether a sentence reads as a question. Speech recognition leaves out most
 * punctuation in a sentence still being spoken, hence the words as well.
 */
export function looksLikeQuestion(text: string): boolean {
  return QUESTION_END.test(text) || hasInterviewQuestionStarter(text)
}

/**
 * Smart Auto-mode trigger check: returns true immediately whenever any
 * interview question starter word/phrase (or CJK question) is detected —
 * even on the starter word alone (e.g. "How", "What", "Explain") — AND
 * catches rare/unusual substantive questions ending in `?` or indirect frames
 * while rejecting fillers, greetings, and meeting audio/screen checks.
 */
export function shouldTriggerAutoQuestion(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (isMeetingLogisticsCheck(trimmed)) return false

  const withoutTrailingQ = trimmed.replace(/[?？]+$/u, '').trim()
  const normalized = normalizeSentence(withoutTrailingQ)
  if (TRIVIAL_QUESTION_CHECKS.has(normalized)) return false

  const hasStarter = hasInterviewQuestionStarter(trimmed)
  if (!hasStarter) {
    if (isBackchannelOrFiller(trimmed)) return false
    if (!QUESTION_END.test(trimmed)) return false
    if (CJK_CHAR.test(trimmed)) return true
    // Substantive rising-intonation / declarative questions without a starter word
    // (e.g. "Your pod is stuck in CrashLoopBackOff?"), while skipping tiny checks ("We good?").
    return !isBackchannelOrFiller(withoutTrailingQ) && countWords(withoutTrailingQ) >= 4
  }

  // Reject pure backchannels/greetings even if they happen to contain a word or '?'
  if (withoutTrailingQ && isBackchannelOrFiller(withoutTrailingQ) && !CLAUSE_STARTER_REGEX.test(withoutTrailingQ)) {
    return false
  }

  return true
}

/**
 * Whether heard speech is unwanted noise/filler that should never be staged
 * in Auto-mode Question Clipboard ("thanks", "thank you", greetings, backchannels,
 * or non-English Whisper hallucinations).
 */
export function isUnwantedAutoClipboardText(text: string): boolean {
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

const BACKCHANNEL_SINGLE = new Set([
  'hm',
  'hmm',
  'hmmm',
  'mm',
  'mmm',
  'mmhmm',
  'mmhm',
  'uhhuh',
  'uhuh',
  'ok',
  'okay',
  'kk',
  'right',
  'alright',
  'yeah',
  'yep',
  'yup',
  'yes',
  'ya',
  'sure',
  'great',
  'good',
  'nice',
  'cool',
  'fine',
  'thanks',
  'thank',
  'welcome',
  'hello',
  'hi',
  'hey',
  'bye',
  'goodbye',
  'pardon',
  'sorry',
  'wonderful',
  'awesome',
  'perfect',
  'exactly',
  'totally',
  'definitely',
  'understood',
  'agreed',
  'interesting',
  'true',
  'uh',
  'um',
  'ah',
  'oh'
])

const BACKCHANNEL_PHRASES = new Set([
  'all right',
  'got it',
  'gotcha',
  'i see',
  'makes sense',
  'that makes sense',
  'thank you',
  'thank you very much',
  'thanks very much',
  'thanks a lot',
  'thank you so much',
  'thanks for watching',
  'thank you for watching',
  'thanks for listening',
  'thank you for listening',
  'bye bye',
  'good morning',
  'good afternoon',
  'good evening',
  'nice to meet you',
  'glad to meet you',
  'pleased to meet you',
  'one moment',
  'one second',
  'hold on',
  'wait a second',
  'just a second',
  'let me check',
  'let me see',
  'moving on',
  'next question',
  'sounds good',
  'fair enough',
  'good point',
  'no problem',
  'go ahead',
  'please go ahead',
  'carry on',
  'you are welcome',
  'youre welcome'
])

/**
 * Lightweight interviewer backchannel & filler filter: ignores acknowledgments
 * like "hmm", "okay", "alright", "got it", and tiny non-question remarks
 * (< 3 words with no question mark / intent) so active answers stay undisturbed.
 */
export function isBackchannelOrFiller(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return true
  if (QUESTION_END.test(trimmed)) return false

  // Normalize punctuation/hyphens to spaces; collapse "mm-hmm" -> "mmhmm" via stripped form too
  const normalized = trimmed
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!normalized) return true
  if (BACKCHANNEL_PHRASES.has(normalized)) return true

  const tokens = normalized.split(' ')
  // Single filler word or repeated filler words ("okay great", "yeah right", "alright sure")
  if (tokens.every((t) => BACKCHANNEL_SINGLE.has(t))) return true

  // Short non-CJK remark under 3 words with no question intent ("let us see", "one moment")
  const hasCjk = /[\u4e00-\u9fff]/.test(trimmed)
  if (!hasCjk && tokens.length < 3 && !looksLikeQuestion(trimmed)) return true

  return false
}

/**
 * Split Markdown hint text into spoken teleprompter lines/blocks while keeping
 * fenced code blocks intact as single readable blocks.
 */
export function splitTeleprompterLines(text: string): string[] {
  const rawLines = text.split(/\r?\n/)
  const blocks: string[] = []
  let inFence = false
  let fenceBuf: string[] = []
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
    if (inFence) {
      fenceBuf.push(line)
    } else if (line.trim()) {
      blocks.push(line)
    }
  }
  if (fenceBuf.length > 0) blocks.push(fenceBuf.join('\n'))
  return blocks
}
