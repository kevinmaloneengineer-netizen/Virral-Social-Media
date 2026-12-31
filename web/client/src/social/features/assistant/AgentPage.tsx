import { ArrowRight, BarChart3, CalendarDays, ClipboardCheck, FileText, Hand, PenSquare, Settings2, SquarePen } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { useSettings, useUpdateSettings } from '@social/api/hooks'
import { Modal } from '@social/components/ui/Overlay'
import { errorMessage, useToast } from '@social/components/ui/Toast'
import { AiSettingsFields } from '@social/features/settings/SettingsPage'
import { Button } from '@social/components/ui/Button'
import { useChat } from './ChatProvider'
import { AgentPanels } from './AgentPanels'
import { AiMark, ChatInput, ChatThread, PoweredBy } from './ChatParts'

const STARTERS = [
  { icon: PenSquare, title: 'Write a post', prompt: 'Write a post about our weekend brunch special' },
  { icon: CalendarDays, title: 'Schedule my posts', prompt: 'Schedule my posts for this week' },
  { icon: FileText, title: 'Template', prompt: 'Make a template for our weekly specials' },
  { icon: ClipboardCheck, title: 'Check approvals', prompt: 'What’s waiting for approval?' },
  { icon: BarChart3, title: 'Insights', prompt: 'How did my posts do this week?' },
]

/** Agent: run the workspace by chatting. Same conversation as the floating chat, full size. */
export function AgentPage() {
  const { messages, send, reset, shown, pending } = useChat()
  const navigate = useNavigate()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const empty = messages.length === 0

  // Follow the conversation as it grows.
  useEffect(() => {
    if (!empty) window.scrollTo({ top: document.documentElement.scrollHeight })
  }, [empty, messages, shown, pending])

  return (
    <div className="-mb-16 flex min-h-[calc(100dvh-5rem)] flex-col lg:min-h-[calc(100dvh-2rem)]">
      <div className="flex h-9 items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          aria-label="AI settings"
          title="AI settings"
          className="flex size-8 items-center justify-center rounded-lg text-ink-subtle transition-colors hover:bg-sunken hover:text-ink"
        >
          <Settings2 className="size-[18px]" />
        </button>
        {!empty && (
          <Button variant="secondary" size="sm" icon={<SquarePen className="size-4" />} onClick={reset}>
            New chat
          </Button>
        )}
      </div>
      {settingsOpen && <AiSettingsDialog onClose={() => setSettingsOpen(false)} />}

      {empty ? (
        <div className="flex flex-1 flex-col items-center justify-center pb-20 text-center">
          <AiMark className="size-14" />
          <h2 className="mt-7 max-w-4xl text-[34px] leading-[1.1] font-semibold tracking-tight sm:text-5xl">
            <span className="block sm:whitespace-nowrap">AI-Powered Social Media</span>
            <span className="block sm:whitespace-nowrap">Create one. Shared Everywhere.</span>
          </h2>
          <p className="mt-4 max-w-lg text-base text-ink-muted">Tell Virral in plain words. It can write posts, save drafts and check what needs your attention.</p>
          <div className="mt-9 w-full max-w-3xl text-left">
            <ChatInput large autoFocus placeholder="e.g. Create a draft about Pho Friday" />
          </div>
          <div className="mt-4 flex w-full max-w-3xl flex-wrap justify-center gap-2">
            {STARTERS.map((s) => (
              <button
                key={s.title}
                type="button"
                onClick={() => send(s.prompt)}
                className="group inline-flex items-center gap-2 rounded-full border border-line bg-surface py-1.5 pr-4 pl-1.5 transition-colors hover:border-brand-300 hover:bg-brand-50/50"
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-sunken text-ink-muted group-hover:bg-brand-100 group-hover:text-brand-700">
                  <s.icon className="size-4" />
                </span>
                <span className="text-sm font-medium whitespace-nowrap text-ink">{s.title}</span>
              </button>
            ))}
          </div>
          {/* No AI: straight to the composer to write and schedule the post by hand. */}
          <button
            type="button"
            onClick={() => navigate('/aisocialmedia/posts/new')}
            className="group mt-2.5 flex w-full max-w-3xl items-center gap-3 rounded-2xl border border-dashed border-line-strong bg-transparent p-4 text-left transition-colors hover:border-brand-300 hover:bg-surface"
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-sunken text-ink-muted group-hover:bg-brand-100 group-hover:text-brand-700">
              <Hand className="size-[18px]" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-ink">Do it yourself</span>
              <span className="mt-0.5 block text-sm text-ink-subtle">Write, pick channels and schedule a post by hand, no AI.</span>
            </span>
            <span className="flex shrink-0 items-center gap-1 text-sm font-medium text-ink-muted group-hover:text-brand-700">
              Open editor
              <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
            </span>
          </button>
          <div className="mt-8">
            <PoweredBy />
          </div>
        </div>
      ) : null}
      {empty && <AgentPanels />}
      {empty ? null : (
        <>
          <div className="mx-auto w-full max-w-3xl flex-1 pt-6 pb-8">
            <ChatThread large />
          </div>
          <div className="sticky bottom-0 mx-auto w-full max-w-3xl space-y-2 bg-gradient-to-t from-canvas from-70% to-transparent pt-6 pb-4">
            <ChatInput large autoFocus placeholder="Reply to Virral…" />
            <PoweredBy />
          </div>
        </>
      )}
    </div>
  )
}

/** Page type, voice, length, emoji and language, without leaving the chat. Saves as you click. */
function AiSettingsDialog({ onClose }: { onClose: () => void }) {
  const { data: settings } = useSettings()
  const update = useUpdateSettings()
  const toast = useToast()
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="AI settings"
      description="How Virral AI writes for this business. Changes save automatically."
      footer={<Button onClick={onClose}>Done</Button>}
    >
      {settings ? (
        <AiSettingsFields settings={settings} save={(patch) => update.mutate(patch, { onError: (e) => toast.error(errorMessage(e)) })} />
      ) : (
        <p className="text-sm text-ink-subtle">Loading…</p>
      )}
    </Modal>
  )
}
