/**
 * Shared builders for injecting the candidate's Resume, optional Job Description,
 * and domain vocabulary into both LLM system prompts and Groq Whisper ASR hints.
 */

export interface InterviewProfileInput {
  candidateResume?: string
  jobDescription?: string
  domainKeywords?: string
}

const MAX_RESUME_CHARS = 12_000
const MAX_JD_CHARS = 8_000
const MAX_ASR_PROMPT_CHARS = 700

/**
 * Build high-priority candidate context prepended ahead of mode system prompts.
 * Anchors answers to real projects, tools, metrics, and role terminology.
 */
export function buildInterviewContextPrompt(input: InterviewProfileInput): string {
  const resume = input.candidateResume?.trim().slice(0, MAX_RESUME_CHARS) || ''
  const jd = input.jobDescription?.trim().slice(0, MAX_JD_CHARS) || ''
  const keywords = input.domainKeywords?.trim() || ''

  if (!resume && !jd && !keywords) return ''

  const sections: string[] = [
    '# Candidate & Role Context',
    'Ground every answer in the candidate details below. Speak in first person ("In my setup...", "At my last project...") referencing authentic tools, configurations, projects, and metrics when relevant. Never invent companies or metrics absent from the resume.'
  ]

  if (keywords) {
    sections.push(`<domain_vocabulary>\n${keywords}\n</domain_vocabulary>`)
  }
  if (resume) {
    sections.push(`<candidate_resume>\n${resume}\n</candidate_resume>`)
  }
  if (jd) {
    sections.push(`<target_job_description>\n${jd}\n</target_job_description>`)
  }

  return sections.join('\n\n')
}

/**
 * Extract domain acronyms, T-codes, and technical terms for Groq Whisper's
 * `prompt` field so accents and specialized jargon transcribe cleanly.
 */
export function buildTranscriptionPrompt(input: InterviewProfileInput): string {
  const parts: string[] = []
  const explicit = input.domainKeywords?.trim()
  if (explicit) parts.push(explicit)

  // Pull uppercase acronyms / mixed-case tech tokens (e.g. FBZP, F110, OData, Kubernetes)
  const source = `${input.jobDescription ?? ''}\n${input.candidateResume ?? ''}`
  if (source.trim()) {
    const matches = source.match(
      /\b(?:[A-Z][A-Z0-9_-]{1,15}|[A-Z]{2,}[a-z][A-Za-z0-9]*|[A-Z][a-z]+[A-Z][A-Za-z0-9]*)\b/g
    )
    if (matches) {
      const seen = new Set<string>(
        explicit
          ? explicit
              .split(/[,;\n]+/)
              .map((s) => s.trim())
              .filter(Boolean)
          : []
      )
      const extracted: string[] = []
      for (const token of matches) {
        if (seen.has(token)) continue
        seen.add(token)
        extracted.push(token)
        if (extracted.length >= 40) break
      }
      if (extracted.length > 0) parts.push(extracted.join(', '))
    }
  }

  const combined = parts.join(', ').trim()
  return combined.slice(0, MAX_ASR_PROMPT_CHARS)
}
