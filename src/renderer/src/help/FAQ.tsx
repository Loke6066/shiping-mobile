import { BookOpen } from 'lucide-react'
import ShortcutRenderer from '@/components/ShortcutRenderer'
import { isMac, platformAlt } from '@/lib/utils/env'
import { HelpSection } from './components'

const faqs = [
  {
    question: 'How do I take a screenshot?',
    answer: (
      <span>
        Press
        <ShortcutRenderer shortcut={`${platformAlt}+Enter`} className="text-xs mx-1" />
        to capture the current screen. The screenshot appears in the app and is analyzed
        automatically.
      </span>
    )
  },
  {
    question: 'What if a problem spans multiple screens or pages?',
    answer: (
      <span>
        Press
        <ShortcutRenderer shortcut={`${platformAlt}+Shift+Enter`} className="text-xs mx-1" />
        to append another screenshot to the current conversation and analyze all screenshots
        together.
      </span>
    )
  },
  {
    question: 'Why do I see "API Request Failed" or stay stuck on Generating?',
    answer: (
      <span>
        Check the error message shown at the top of Screenshot Mode or inside the hint card in Live
        Mode. Usually the settings in Settings → AI Models do not match your provider: API Base URL
        typically ends with /v1 (without /chat/completions), API Key must belong to that URL, and
        Screenshot Mode requires a vision-capable model. See the{' '}
        <a
          href="https://github.com/ooboqoo/shiping/wiki/AI模型配置与调用失败"
          target="_blank"
          rel="noreferrer"
          className="text-blue-600 hover:underline"
        >
          GitHub Wiki
        </a>
        .
      </span>
    )
  },
  {
    question: 'How do I capture a specific monitor in a multi-display setup?',
    answer: (
      <span>
        By default, the display under your mouse cursor is captured. You can also lock a fixed
        display in Settings → Screenshot Mode → Capture Screen.
      </span>
    )
  },
  {
    question: 'How do I capture only a specific region of the screen?',
    answer: (
      <span>
        Click &ldquo;Select Region&rdquo; in Settings → Screenshot Mode → Capture Region, use the
        toolbar button, or press
        <ShortcutRenderer shortcut={`${platformAlt}+Shift+R`} className="text-xs mx-1" />. Drag a
        rectangle and confirm with Enter or double-click. Every screenshot will then crop to that
        region until you click &ldquo;Reset to Full Screen&rdquo;.
      </span>
    )
  },
  {
    question: 'Can it run in the background and snip areas on demand?',
    answer: (
      <span>
        Yes. Press
        <ShortcutRenderer shortcut={`${platformAlt}+H`} className="text-xs mx-1" />
        to hide the window while keeping it running in the background. While hidden, press
        <ShortcutRenderer
          shortcut={isMac ? 'Alt+Shift+S' : 'CommandOrControl+Alt+S'}
          className="text-xs mx-1"
        />{' '}
        (or click the tray/menu bar icon) to snip any region and send it to AI, then press Esc to
        hide again. Press
        <ShortcutRenderer
          shortcut={isMac ? 'Alt+Shift+A' : 'CommandOrControl+Alt+A'}
          className="text-xs mx-1"
        />{' '}
        to snip and append to the current conversation. Hold Shift on mouse release to toggle
        between sending directly and typing a question first.
      </span>
    )
  },
  {
    question: 'Does Stealth Mode hide the window during screen sharing?',
    answer: (
      <span className="block space-y-2">
        <span className="block">
          Stealth Mode is enabled by default in Settings → Appearance & Privacy → Stealth Mode to
          keep windows out of screenshots and screen shares (tray/menu bar icons are not hidden).
        </span>
        <span className="block font-semibold text-amber-900">
          Stealth Mode relies on OS and meeting app behavior and is not guaranteed in every
          environment. Always test it in your actual setup beforehand.
        </span>
        <span className="block">
          Test by joining a call from another device or checking{' '}
          <a
            href="https://mozilla.github.io/webrtc-landing/gum_test.html"
            target="_blank"
            rel="noreferrer"
            className="text-blue-600 hover:underline"
          >
            WebRTC Screen Capture Test
          </a>
          . Community test notes are on{' '}
          <a
            href="https://github.com/ooboqoo/shiping/issues/21"
            target="_blank"
            rel="noreferrer"
            className="text-blue-600 hover:underline"
          >
            GitHub Issue #21
          </a>
          .
        </span>
      </span>
    )
  },
  {
    question: 'How does Click-through (ignore mouse) work?',
    answer: (
      <span>
        Press <ShortcutRenderer shortcut={`${platformAlt}+M`} className="text-xs" /> to toggle
        click-through so mouse clicks pass right through the window to apps underneath.
      </span>
    )
  },
  {
    question: 'Can I use the mouse without shortcuts?',
    answer: (
      <span>
        Yes. Enable the Floating Toolbar in Settings → Appearance & Privacy → Overlay Toolbar for
        non-focus-stealing buttons above the main window.
      </span>
    )
  },
  {
    question: 'How does Voice Transcription work?',
    answer: (
      <span>
        Voice transcription converts spoken audio into text sent alongside screenshots. Add a Groq
        (gsk_...) or DashScope API Key in Settings → Voice, then press
        <ShortcutRenderer shortcut={`${platformAlt}+T`} className="text-xs mx-1" />
        to start or pause transcription.
      </span>
    )
  },
  {
    question: 'What is Live Mode?',
    answer: (
      <span>
        Live Mode listens to the other speaker in real time (left column) and generates concise
        answer hints (right column) without taking screenshots. Switch via header or press
        <ShortcutRenderer shortcut={`${platformAlt}+Shift+M`} className="text-xs mx-1" />, then press
        <ShortcutRenderer shortcut={`${platformAlt}+T`} className="text-xs mx-1" />
        to start listening. Press
        <ShortcutRenderer shortcut={`${platformAlt}+G`} className="text-xs mx-1" />
        for an immediate hint or
        <ShortcutRenderer shortcut={`${platformAlt}+Shift+G`} className="text-xs mx-1" />
        to toggle Auto / Manual mode.
      </span>
    )
  },
  {
    question: 'Can AI reference my resume or prepared notes?',
    answer: (
      <span>
        Yes. Import PDF, Word, Markdown, or TXT files (or paste text) in Settings → Knowledge Base
        and choose which mode uses each document.
      </span>
    )
  },
  {
    question: 'Can I view answers on my phone?',
    answer: (
      <span>
        Yes. Enable LAN Sync in Settings → Mobile Sync and scan the QR code on the same Wi-Fi, or
        connect a public relay server. Press
        <ShortcutRenderer shortcut="CommandOrControl+J" className="text-xs mx-1" />/
        <ShortcutRenderer shortcut="CommandOrControl+K" className="text-xs mx-1" />
        to scroll both desktop and phone.
      </span>
    )
  },
  {
    question: 'Can I clear the transcribed text?',
    answer: (
      <span>
        Yes. Press
        <ShortcutRenderer shortcut={`${platformAlt}+Shift+T`} className="text-xs mx-1" />
        to clear the current transcript without sending it to AI.
      </span>
    )
  }
]

export function FAQ() {
  return (
    <HelpSection Icon={BookOpen} title="FAQ">
      {faqs.map((faq, index) => (
        <div key={index} className="border border-gray-400 rounded-lg p-4">
          <h3 className="font-semibold mb-2">{faq.question}</h3>
          <p className="text-sm text-gray-700">{faq.answer}</p>
        </div>
      ))}
    </HelpSection>
  )
}
