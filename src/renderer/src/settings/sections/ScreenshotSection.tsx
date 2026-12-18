import { Camera, ClipboardCopy, FileCode, SquareTerminal } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  useSettingsStore,
  type ClipboardContent,
  type CodeNamingMode,
  type ScreenshotDisplay,
  type SnipMode
} from '@/lib/store/settings'
import { CaptureTargetFields } from '../CaptureTargetFields'
import { KnowledgeField } from '../KnowledgeField'
import { ModeProfileSelect } from '../ModeProfileSelect'
import { SceneEditor } from '../SceneEditor'
import { Field, SaveDirField, SettingsCard } from '../components'

export function ScreenshotSection({
  onEditProfile,
  onOpenKnowledge
}: {
  onEditProfile: (id: string) => void
  onOpenKnowledge: () => void
}) {
  const {
    screenshotDisplay,
    snipMode,
    screenshotAutoSave,
    screenshotDir,
    codeAutoSave,
    codeSaveDir,
    codeFileBaseName,
    codeNamingMode,
    codeCopyToClipboard,
    clipboardContent,
    updateSetting
  } = useSettingsStore()

  // Mirrors save-code.ts: a blank or unusable name falls back to `Test`
  const baseNamePreview = codeFileBaseName.trim() || 'Test'

  return (
    <>
      <SettingsCard Icon={SquareTerminal} title="AI & Prompts">
        <div className="space-y-4">
          <ModeProfileSelect mode="screenshot" onEdit={onEditProfile} />
          <SceneEditor mode="screenshot" />
          <KnowledgeField mode="screenshot" onOpen={onOpenKnowledge} />
        </div>
      </SettingsCard>

      <SettingsCard Icon={Camera} title="Screenshots">
        <div className="space-y-4">
          <CaptureTargetFields />

          <Field
            label="Screenshot Display"
            note="How captured screenshots appear in the main window (always sent to AI regardless)"
          >
            <Select
              value={screenshotDisplay}
              onValueChange={(val) => updateSetting('screenshotDisplay', val as ScreenshotDisplay)}
            >
              <SelectTrigger className="w-60 shrink-0 bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Hidden</SelectItem>
                <SelectItem value="count">Count Badge</SelectItem>
                <SelectItem value="gallery">Thumbnails (Default)</SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <Field
            label="After Snip Drag"
            note="Default action on mouse release; hold Shift to swap to the other option"
          >
            <Select
              value={snipMode}
              onValueChange={(val) => updateSetting('snipMode', val as SnipMode)}
            >
              <SelectTrigger className="w-60 shrink-0 bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="send">Send Directly (Default)</SelectItem>
                <SelectItem value="ask">Ask Question First</SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <Field
            label="Auto-Save Screenshots"
            note="Automatically save every captured screenshot to the selected folder"
          >
            <Switch
              className="scale-y-90"
              checked={screenshotAutoSave}
              onCheckedChange={(checked) => updateSetting('screenshotAutoSave', checked)}
            />
          </Field>
          {screenshotAutoSave && (
            <SaveDirField
              dir={screenshotDir}
              placeholder="Default: Pictures/Shiping"
              pick={window.api.selectScreenshotDir}
              onChange={(dir) => updateSetting('screenshotDir', dir)}
            />
          )}
        </div>
      </SettingsCard>

      <SettingsCard Icon={ClipboardCopy} title="Clipboard">
        <div className="space-y-4">
          <Field
            label="Auto-Copy Completed Answer"
            note="Automatically copies finished answers to the system clipboard (skipped on stop/error)"
          >
            <Switch
              className="scale-y-90"
              checked={codeCopyToClipboard}
              onCheckedChange={(checked) => updateSetting('codeCopyToClipboard', checked)}
            />
          </Field>
          {codeCopyToClipboard && (
            <Field
              label="Content to Copy"
              note={
                clipboardContent === 'answer'
                  ? 'Copies the full Markdown answer (excluding thinking)'
                  : 'Copies only the first code block from the answer'
              }
            >
              <Select
                value={clipboardContent}
                onValueChange={(val) => updateSetting('clipboardContent', val as ClipboardContent)}
              >
                <SelectTrigger className="w-60 shrink-0 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="code">First Code Block (Default)</SelectItem>
                  <SelectItem value="answer">Full Answer</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          )}
        </div>
      </SettingsCard>

      <SettingsCard Icon={FileCode} title="Save Generated Code">
        <div className="space-y-4">
          <Field
            label="Auto-Save Code to File"
            note="Automatically saves code blocks from finished answers with language-based extensions"
          >
            <Switch
              className="scale-y-90"
              checked={codeAutoSave}
              onCheckedChange={(checked) => updateSetting('codeAutoSave', checked)}
            />
          </Field>
          {codeAutoSave && (
            <>
              <SaveDirField
                dir={codeSaveDir}
                placeholder="No folder selected (won't save)"
                pick={window.api.selectCodeDir}
                onChange={(dir) => updateSetting('codeSaveDir', dir)}
              />

              <Field label="Base File Name" note="Without extension; defaults to Test if blank">
                <Input
                  value={codeFileBaseName}
                  onChange={(e) => updateSetting('codeFileBaseName', e.target.value)}
                  placeholder="Test"
                  className="h-9 w-60 shrink-0 bg-white"
                />
              </Field>

              <Field
                label="Duplicate Names"
                note={
                  codeNamingMode === 'overwrite'
                    ? 'Overwrites the same file in the target folder each time'
                    : `Numbers files sequentially: ${baseNamePreview}1.java, ${baseNamePreview}2.java, etc.`
                }
              >
                <Select
                  value={codeNamingMode}
                  onValueChange={(val) => updateSetting('codeNamingMode', val as CodeNamingMode)}
                >
                  <SelectTrigger className="w-60 shrink-0 bg-white">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="sequence">
                      Sequential ({baseNamePreview}1, {baseNamePreview}2)
                    </SelectItem>
                    <SelectItem value="overwrite">Overwrite ({baseNamePreview})</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </>
          )}
        </div>
      </SettingsCard>
    </>
  )
}
