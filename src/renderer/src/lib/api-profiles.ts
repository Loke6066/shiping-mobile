import { findProvider, knownVision } from './providers'
import type { ApiProfile, ReasoningEffort } from '../../../shared/api-profile'

export type { ApiProfile, ReasoningEffort }

/** 「思考强度」 as the settings page and the profile tags name it */
export const REASONING_EFFORT_LABELS: Record<ReasoningEffort, string> = {
  '': 'Default',
  low: 'Low',
  medium: 'Medium',
  high: 'High'
}

export function thinkingTag(profile: ApiProfile): string {
  if (profile.disableThinking) return 'Thinking Off'
  if (profile.reasoningEffort)
    return `Effort: ${REASONING_EFFORT_LABELS[profile.reasoningEffort]}`
  return ''
}

let profileSeq = 0

/** Ids only need to be unique within one installation, so a counter suffices */
export function createProfileId(): string {
  profileSeq += 1
  return `profile-${Date.now().toString(36)}-${profileSeq}`
}

export function createProfile(partial?: Partial<ApiProfile>): ApiProfile {
  const baseURL = partial?.apiBaseURL ?? ''
  const model = partial?.model ?? findProvider(baseURL)?.defaultModel ?? ''
  return {
    id: createProfileId(),
    name: partial?.name || 'New Profile',
    apiBaseURL: baseURL,
    apiKey: partial?.apiKey ?? '',
    apiHeaders: partial?.apiHeaders ?? '',
    model,
    disableThinking: partial?.disableThinking ?? false,
    reasoningEffort: partial?.reasoningEffort ?? '',
    vision: partial?.vision ?? knownVision(model)
  }
}
