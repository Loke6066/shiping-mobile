import { useState } from 'react'
import { Info, Plus, RotateCcw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import {
  useSettingsStore,
  scenesOf,
  hasRemovedPresets,
  PRESET_SCENE_PROMPTS,
  type AppMode
} from '@/lib/store/settings'

const PLACEHOLDERS: Record<AppMode, { name: string; prompt: string }> = {
  screenshot: {
    name: 'Scene name, e.g. Math Exam',
    prompt:
      'Enter the system prompt for this scene, e.g. You are a problem-solving assistant. Analyze the screenshot and transcript to provide a clear answer.'
  },
  conversation: {
    name: 'Scene name, e.g. PM Interview',
    prompt:
      'Enter the system prompt for this scene, e.g. You are a live interview coach. Provide concise talking points for what the interviewer just said.'
  }
}

/**
 * One mode's prompt scenes: pick, edit, add and delete. Each mode keeps its own
 * list and its own active scene, and the shortcut cycles only through these.
 */
export function SceneEditor({ mode }: { mode: AppMode }) {
  const {
    scenes: allScenes,
    activeSceneId,
    conversationSceneId,
    removedPresetSceneIds,
    setActiveScene,
    updateScenePrompt,
    addScene,
    removeScene,
    restorePresetScenes
  } = useSettingsStore()
  const [addSceneOpen, setAddSceneOpen] = useState(false)
  const [newSceneName, setNewSceneName] = useState('')
  const [sceneToDelete, setSceneToDelete] = useState<string | null>(null)

  const scenes = scenesOf(allScenes, mode)
  const activeId = mode === 'screenshot' ? activeSceneId : conversationSceneId
  const activeScene = scenes.find((s) => s.id === activeId)
  const deletingScene = scenes.find((s) => s.id === sceneToDelete)
  // Restoring brings back only this mode's deleted presets
  const canRestore = hasRemovedPresets(removedPresetSceneIds, mode)

  const handleAddScene = () => {
    const name = newSceneName.trim()
    if (!name) return
    addScene(name, mode)
    setNewSceneName('')
    setAddSceneOpen(false)
  }

  return (
    <div className="space-y-4">
      <div>
        <label className="text-sm font-medium">
          Prompt Scenes
          <span className="ml-2 text-xs font-light">
            Select a scene to edit its system prompt (auto-saved). Add or remove scenes anytime.
          </span>
        </label>
        <div className="flex flex-wrap items-center gap-2 mt-2">
          {scenes.map((scene) => (
            <div
              key={scene.id}
              className={cn(
                'group flex items-center rounded-full border text-sm transition-colors cursor-pointer select-none',
                scene.id === activeId
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : 'bg-white border-gray-300 hover:border-blue-400'
              )}
              onClick={() => setActiveScene(scene.id)}
            >
              <span className={cn('py-1 pl-3', scenes.length > 1 ? 'pr-1' : 'pr-3')}>
                {scene.name}
              </span>
              {/* The last scene stays: there must be a prompt to use */}
              {scenes.length > 1 && (
                <button
                  className="mr-1.5 p-0.5 rounded-full opacity-60 hover:opacity-100 hover:bg-black/10"
                  title="Delete scene"
                  onClick={(e) => {
                    e.stopPropagation()
                    setSceneToDelete(scene.id)
                  }}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
          <button
            className="flex items-center gap-1 rounded-full border border-dashed border-gray-400 bg-transparent px-3 py-1 text-sm text-gray-600 hover:border-blue-500 hover:text-blue-600 transition-colors"
            onClick={() => setAddSceneOpen(true)}
          >
            <Plus className="h-3.5 w-3.5" />
            New Scene
          </button>
          {canRestore && (
            <button
              className="flex items-center gap-1 rounded-full border border-dashed border-gray-400 bg-transparent px-3 py-1 text-sm text-gray-600 hover:border-blue-500 hover:text-blue-600 transition-colors"
              onClick={() => restorePresetScenes(mode)}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restore Presets
            </button>
          )}
        </div>
      </div>

      {activeScene && (
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-sm font-medium">
              System Prompt
              <span className="ml-2 text-xs font-light">&ldquo;{activeScene.name}&rdquo;</span>
            </label>
            {activeScene.isPreset && (
              <button
                className="flex items-center gap-1 text-xs text-gray-600 hover:text-gray-900 transition-colors"
                title="Restore default prompt for this scene"
                onClick={() =>
                  updateScenePrompt(activeScene.id, PRESET_SCENE_PROMPTS[activeScene.id] ?? '')
                }
              >
                <RotateCcw className="h-3 w-3" />
                Reset Default
              </button>
            )}
          </div>
          <Textarea
            value={activeScene.prompt}
            onChange={(e) => updateScenePrompt(activeScene.id, e.target.value)}
            placeholder={PLACEHOLDERS[mode].prompt}
            className="w-full min-h-24 max-h-100 bg-white"
            rows={6}
          />
          {/* Empty is kept as is, so say what it means before the next request */}
          {!activeScene.prompt.trim() && (
            <p className="mt-1.5 flex items-start gap-1 text-xs text-gray-700">
              <Info className="mt-px h-3.5 w-3.5 shrink-0" />
              <span>
                Prompt is empty — requests in this scene will run without a system prompt
                {activeScene.isPreset && '; click "Reset Default" to restore'}
              </span>
            </p>
          )}
        </div>
      )}

      <Dialog open={addSceneOpen} onOpenChange={setAddSceneOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>New Scene</DialogTitle>
            <DialogDescription>Create a scene and customize its system prompt</DialogDescription>
          </DialogHeader>
          <Input
            value={newSceneName}
            onChange={(e) => setNewSceneName(e.target.value)}
            placeholder={PLACEHOLDERS[mode].name}
            maxLength={20}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddScene()
            }}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddSceneOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleAddScene} disabled={!newSceneName.trim()}>
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!sceneToDelete} onOpenChange={(open) => !open && setSceneToDelete(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete Scene</DialogTitle>
            <DialogDescription>
              {deletingScene?.isPreset
                ? `Delete preset scene "${deletingScene.name}"? You can restore it later with its default prompt.`
                : `Delete scene "${deletingScene?.name}"? Its prompt will be permanently removed.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSceneToDelete(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (sceneToDelete) removeScene(sceneToDelete)
                setSceneToDelete(null)
              }}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
