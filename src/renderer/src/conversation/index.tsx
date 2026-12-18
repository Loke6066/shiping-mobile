import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { X } from 'lucide-react'
import { useAppStore } from '@/lib/store/app'
import { useSettingsStore } from '@/lib/store/settings'
import { useTranscriptionStore } from '@/lib/store/transcription'
import { useConversationStore } from '@/lib/store/conversation'
import { stopAudioCapture } from '@/lib/audio-capture'
import { useModePage } from '@/lib/use-mode-page'
import { AppHeader } from '@/coder/AppHeader'
import { PrerequisitesChecker } from '@/coder/PrerequisitesChecker'
import { ResumeJdFields } from '@/components/ResumeJdFields'
import { ScrollPanel } from '@/components/ScrollPanel'
import { TranscriptPanel } from './TranscriptPanel'
import { HintPanel } from './HintPanel'
import { QuestionClipboardBar } from './QuestionClipboardBar'
import { ConversationStatusBar } from './ConversationStatusBar'
import { setListening, toggleHintMode } from './listening'
import { splitTeleprompterLines } from '../../../shared/conversation'

/**
 * 对话模式: what the other side says on the left, the hints for it on the right.
 * Includes an expandable Resume & JD (Optional) drawer right underneath the panels.
 */
export default function ConversationPage() {
  const transcriptHidden = useSettingsStore((state) => state.conversationTranscriptHidden)
  const hintMode = useSettingsStore((state) => state.conversationHintMode)
  const autoCooldownMs = useSettingsStore((state) => state.conversationAutoCooldownMs)
  const conversationSceneId = useSettingsStore((state) => state.conversationSceneId)
  const scenes = useSettingsStore((state) => state.scenes)
  const autoScrollEnabled = useAppStore((state) => state.autoScrollEnabled)
  const [resumeOpen, setResumeOpen] = useState(false)

  useModePage('conversation')
  useConversationEvents()

  useEffect(() => {
    useConversationStore.getState().setHintMode(hintMode)
  }, [hintMode])

  useEffect(() => {
    useConversationStore.getState().setAutoCooldownMs(autoCooldownMs)
  }, [autoCooldownMs])

  useEffect(() => {
    const activeSceneName = scenes.find((s) => s.id === conversationSceneId)?.name ?? ''
    void window.api.syncConversationUiState({ autoScrollEnabled, sceneName: activeSceneName })
  }, [autoScrollEnabled, conversationSceneId, scenes])

  return (
    <div className="conversation-page flex h-dvh flex-col pb-[env(safe-area-inset-bottom)]">
      <AppHeader mode="conversation" />
      <div className="flex min-h-0 flex-1 max-[560px]:flex-col">
        {!transcriptHidden && <TranscriptPanel />}
        <HintPanel />
      </div>
      {resumeOpen && (
        <div className="shrink-0 border-t border-app-border bg-app-panel/90">
          <div className="flex items-center justify-between border-b border-app-border px-3 py-1.5 text-xs">
            <span className="font-medium">Resume &amp; Job Description (Optional)</span>
            <button
              type="button"
              aria-label="Close Resume & JD"
              className="cursor-pointer opacity-70 hover:opacity-100"
              onClick={() => setResumeOpen(false)}
            >
              <X className="size-3.5" />
            </button>
          </div>
          <ScrollPanel className="max-h-56" contentClassName="p-3">
            <ResumeJdFields compact />
          </ScrollPanel>
        </div>
      )}
      <QuestionClipboardBar />
      <ConversationStatusBar
        resumeOpen={resumeOpen}
        onToggleResume={() => setResumeOpen((v) => !v)}
      />
      <PrerequisitesChecker />
    </div>
  )
}

function useConversationEvents() {
  // Chunks come one IPC message each; writing them to the store once per frame
  // keeps a fast model from re-rendering the hint's markdown per chunk
  const pendingChunks = useRef(new Map<number, string>())
  const frameHandle = useRef<number | null>(null)

  useEffect(() => {
    const store = useConversationStore.getState()
    const flush = () => {
      frameHandle.current = null
      if (pendingChunks.current.size === 0) return
      useConversationStore.getState().appendHintText(pendingChunks.current)
      pendingChunks.current = new Map()
    }

    // Main may have moved on while this page was away (the settings, say)
    window.api.getConversationSnapshot().then((snapshot) => {
      store.applySnapshot(snapshot)
      const transcription = useTranscriptionStore.getState()
      // Recognition ended while no page was here to hear about it
      if (transcription.isTranscribing && !snapshot.listening) {
        stopAudioCapture()
        transcription.setIsTranscribing(false)
      }
    })

    window.api.onConversationUtterance((utterance) => store.upsertUtterance(utterance))
    window.api.onConversationUtteranceRemoved((id) => store.removeUtterance(id))
    window.api.onConversationHint((card) => {
      // Main's copy already holds every chunk sent before it
      pendingChunks.current.delete(card.id)
      store.upsertHint(card)
    })
    window.api.onConversationHintChunk((id, chunk) => {
      pendingChunks.current.set(id, (pendingChunks.current.get(id) ?? '') + chunk)
      if (frameHandle.current === null) {
        frameHandle.current = window.requestAnimationFrame(flush)
      }
    })
    window.api.onConversationCleared(() => {
      pendingChunks.current.clear()
      store.clear()
    })
    window.api.onConversationNotice((message) => toast(message, { duration: 2500 }))
    window.api.onConversationDraftUpdated((text) => {
      const current = useConversationStore.getState().draftQuestion
      if (current !== text) {
        useConversationStore.getState().setDraftQuestion(text)
      }
    })
    window.api.onToggleHintMode(toggleHintMode)
    window.api.onSetHintMode((mode) => {
      const current = useSettingsStore.getState().conversationHintMode
      if (current !== mode) {
        useSettingsStore.getState().updateSetting('conversationHintMode', mode)
        toast(mode === 'auto' ? 'Switched to Auto Hints' : 'Switched to Manual Hints', {
          duration: 2000
        })
      }
    })
    window.api.onToggleTranscript((hidden) => {
      useSettingsStore.getState().updateSetting('conversationTranscriptHidden', hidden)
    })
    window.api.onToggleTeleprompter((enabled) => {
      useSettingsStore.getState().updateSetting('teleprompterMode', enabled)
    })
    window.api.onSetAutoScroll((patch) => {
      if (typeof patch.enabled === 'boolean') {
        useAppStore.getState().setAutoScrollEnabled(patch.enabled)
      }
      if (typeof patch.speed === 'number') {
        useSettingsStore.getState().updateSetting('autoScrollSpeed', patch.speed)
      }
    })
    window.api.onToggleReadingLock(() => {
      const conv = useConversationStore.getState()
      if (conv.lockedCardId !== null) {
        conv.setLockedCardId(null)
        toast('Answer view unlocked', { duration: 1500 })
      } else {
        const active = conv.hints.at(-1)
        if (!active) return
        conv.setLockedCardId(active.id)
        toast('Answer view locked — newer hints will queue silently', { duration: 2000 })
      }
    })
    window.api.onAdvanceTeleprompter(() => {
      const conv = useConversationStore.getState()
      const targetId = conv.lockedCardId ?? conv.hints.at(-1)?.id
      const card = conv.hints.find((h) => h.id === targetId)
      if (!card?.text) return
      const lines = splitTeleprompterLines(card.text)
      conv.advanceTeleprompterLine(card.id, lines.length)
    })

    return () => {
      if (frameHandle.current !== null) window.cancelAnimationFrame(frameHandle.current)
      frameHandle.current = null
      pendingChunks.current.clear()
      window.api.removeConversationListeners()
    }
  }, [])

  useEffect(() => {
    const transcription = useTranscriptionStore.getState()
    window.api.onToggleTranscription(setListening)
    window.api.onTranscriptionError((message) => {
      useConversationStore.getState().setErrorMessage(message)
      stopAudioCapture()
      transcription.setIsTranscribing(false)
      useConversationStore.getState().syncHeardSpeechToDraft()
    })
    return () => {
      window.api.removeToggleTranscriptionListener()
      window.api.removeTranscriptionErrorListener()
    }
  }, [])
}
