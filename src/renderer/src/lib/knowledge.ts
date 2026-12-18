import { useEffect, useState } from 'react'
import type { AppMode } from '../../../shared/api-profile'
import {
  KNOWLEDGE_CHAR_LIMIT,
  type KnowledgeDoc,
  type KnowledgeImportResult
} from '../../../shared/knowledge'

export type { KnowledgeDoc, KnowledgeImportResult }
export { KNOWLEDGE_CHAR_LIMIT }

/**
 * The 资料库 list, fetched from main (which owns it) on mount; null until it
 * arrives. The setter is for what the page itself changed.
 */
export function useKnowledgeDocs() {
  const [docs, setDocs] = useState<KnowledgeDoc[] | null>(null)
  useEffect(() => {
    let alive = true
    window.api.listKnowledge().then((list) => {
      if (alive) setDocs(list)
    })
    return () => {
      alive = false
    }
  }, [])
  return [docs, setDocs] as const
}

/** What a mode sends along with every request */
export function knowledgeUsage(docs: KnowledgeDoc[], mode: AppMode) {
  const used = docs.filter((doc) => doc.modes.includes(mode))
  const chars = used.reduce((sum, doc) => sum + doc.chars, 0)
  const tokens = used.reduce((sum, doc) => sum + doc.tokens, 0)
  return { count: used.length, chars, tokens, over: chars > KNOWLEDGE_CHAR_LIMIT }
}

/** 860 chars / 3,210 chars */
export function formatChars(chars: number): string {
  return `${chars.toLocaleString()} chars`
}

/** ~9,000 tokens: the estimate is rough, so it is rounded to the hundred */
export function formatTokens(tokens: number): string {
  const rounded = tokens < 1000 ? tokens : Math.round(tokens / 100) * 100
  return `~${rounded.toLocaleString()} tokens`
}
