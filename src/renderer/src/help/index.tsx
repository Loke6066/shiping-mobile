import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import {
  ArrowLeft,
  Lightbulb,
  MessageCircle,
  Camera,
  PictureInPicture2,
  EyeOff,
  Info
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import ShortcutRenderer from '@/components/ShortcutRenderer'
import { platformAlt } from '@/lib/utils/env'
import { useSettingsStore } from '@/lib/store/settings'
import { MODE_PATHS } from '@/lib/use-mode-page'
import { HelpSection } from './components'
import { Shortcuts } from './Shortcuts'
import { OverlayToolbarHelp } from './OverlayToolbar'
import { FAQ } from './FAQ'
import { UpdateNotice } from './UpdateNotice'
import { ScrollPanel } from '@/components/ScrollPanel'

export default function HelpPage() {
  const [appVersion, setAppVersion] = useState('')
  const lastMode = useSettingsStore((state) => state.lastMode)
  // Opened from the settings nav: back returns there, else to the mode page
  const from = (useLocation().state as { from?: string } | null)?.from
  const backTo = from?.startsWith('/settings') ? from : MODE_PATHS[lastMode]

  useEffect(() => {
    window.api.getAppVersion().then(setAppVersion)
  }, [])

  return (
    <>
      {/* Header */}
      <div id="app-header" className="flex items-center">
        <div className="actions">
          <Button variant="ghost" asChild size="icon" className="w-12 mr-2 rounded-none">
            <Link to={backTo}>
              <ArrowLeft className="h-5 w-5" />
            </Link>
          </Button>
        </div>
        <h1>Help Center</h1>
      </div>

      {/* Help Content */}
      <ScrollPanel id="app-content" contentClassName="flex flex-col gap-4 p-8">
        {/* Introduction */}
        <HelpSection Icon={Info} title="Overview" description={appVersion && `Version v${appVersion}`}>
          <UpdateNotice />
          <p className="text-gray-700">
            Welcome to Shiping! Capture questions, code, errors, diagrams, or documents on your
            screen with a shortcut and get instant AI explanations. Visit the{' '}
            <a
              href="https://github.com/ooboqoo/shiping/wiki"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-blue-600 hover:underline"
            >
              GitHub Wiki
            </a>{' '}
            for setup guides, provider examples, and troubleshooting.
          </p>
          <div className="bg-gray-700/10 rounded-lg p-4">
            <h3 className="font-semibold mb-2">Key Features:</h3>
            <ul className="space-y-1 text-gray-700 list-disc list-inside">
              <li className="flex gap-2">
                <Camera className="h-6 w-4" />
                <span>Quickly capture your screen via shortcuts and get AI solutions.</span>
              </li>
              <li className="flex gap-2">
                <EyeOff className="h-6 w-4" />
                <span>
                  Stealth Mode helps hide app windows from screen sharing and screen recording.
                  Effectiveness varies by OS and meeting software —{' '}
                  <strong className="font-semibold">always test it in your own setup</strong> (see
                  FAQ below).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <PictureInPicture2 className="h-6 w-4" />
                <span>
                  Translucent always-on-top window keeps focus on your active application without
                  switching away.
                </span>
              </li>
            </ul>
          </div>
        </HelpSection>

        {/* Quick Start */}
        <HelpSection Icon={Lightbulb} title="Quick Start">
          <div className="border border-gray-400 rounded-lg p-4">
            <h3 className="font-semibold mb-2">1. Capture Screen</h3>
            <p className="text-sm text-gray-700">
              Press{' '}
              <ShortcutRenderer shortcut={`${platformAlt}+Enter`} className="text-xs mx-1" />
              to capture the current screen. The screenshot appears immediately in the app.
            </p>
          </div>
          <div className="border border-gray-400 rounded-lg p-4">
            <h3 className="font-semibold mb-2">2. View Solution</h3>
            <p className="text-sm text-gray-700">
              After capturing, the AI analyzes the image using your active prompt scene and streams
              the explanation and answer.
            </p>
          </div>
          <div className="border border-gray-400 rounded-lg p-4">
            <h3 className="font-semibold mb-2">3. Live Mode for Voice Calls</h3>
            <p className="text-sm text-gray-700">
              Click &ldquo;Live&rdquo; in the header to switch to Live Mode, then press
              <ShortcutRenderer shortcut={`${platformAlt}+T`} className="text-xs mx-1" />
              to start listening. When the other person finishes a sentence, hints appear on the
              right; press
              <ShortcutRenderer shortcut={`${platformAlt}+G`} className="text-xs mx-1" />
              anytime to generate a hint immediately.
            </p>
          </div>
        </HelpSection>

        {/* Keyboard Shortcuts */}
        <Shortcuts />

        {/* Overlay Toolbar */}
        <OverlayToolbarHelp />

        {/* FAQ */}
        <FAQ />

        {/* Contact Support */}
        <HelpSection Icon={MessageCircle} title="Support">
          <p className="text-gray-700">Need help or have feedback? Reach out through:</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
            <div className="border border-gray-400 rounded-lg p-4">
              <h3 className="font-semibold mb-2 ">Troubleshooting</h3>
              <p className="text-gray-700">
                Browse solutions by error or symptom on the{' '}
                <a
                  href="https://github.com/ooboqoo/shiping/wiki"
                  target="_blank"
                  rel="noreferrer"
                  className="text-blue-600 hover:underline"
                >
                  GitHub Wiki
                </a>
              </p>
            </div>
            <div className="border border-gray-400 rounded-lg p-4">
              <h3 className="font-semibold mb-2 ">GitHub Issues</h3>
              <p className="text-gray-700">
                Report bugs or request features on{' '}
                <a
                  href="https://github.com/ooboqoo/shiping/issues"
                  target="_blank"
                  rel="noreferrer"
                  className="text-blue-600 hover:underline"
                >
                  GitHub Issues
                </a>
              </p>
            </div>
          </div>
        </HelpSection>
      </ScrollPanel>
    </>
  )
}
