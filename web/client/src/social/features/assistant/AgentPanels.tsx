import { ArrowUpRight, ChevronRight, Eye, FileText, Film, FolderOpen, Image, Plus, Upload, Users, type LucideIcon } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { ReactNode } from 'react'
import type { Platform } from '@social/api/types'
import { PlatformIcon } from '@social/components/PlatformIcon'

/** Mock only: the four boxes under the Agent's start screen. Static demo rows, no data calls yet. */

type Tone = 'green' | 'amber' | 'blue' | 'stone'
type Row = { lead: ReactNode; title: string; sub: string; tag?: { text: string; tone: Tone } }
type Empty = { icon: LucideIcon; title: string; text: string; button: string; to: string; buttonIcon: LucideIcon }
type Panel = { icon: LucideIcon; chip: string; wash: string; edge: string; title: string; sub: string; action: string; numbered?: boolean; rows: Row[]; empty?: Empty }

const TAG: Record<Tone, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/15',
  amber: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  blue: 'bg-sky-50 text-sky-700 ring-sky-600/15',
  stone: 'bg-sunken text-ink-muted ring-line',
}

const platform = (p: Platform) => (
  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface shadow-[0_1px_2px_rgb(28_25_23/.06)] ring-1 ring-line">
    <PlatformIcon platform={p} className="size-[18px]" />
  </span>
)

/** A demo photo (client/public/demo) with a small platform or file-type badge in the corner. */
const photo = (name: string, badge?: Platform | LucideIcon, round = false) => (
  <span className="relative size-10 shrink-0">
    <img src={`/demo/${name}.jpg`} alt="" loading="lazy" className={`size-full object-cover ring-1 ring-black/5 ${round ? 'rounded-full' : 'rounded-xl'}`} />
    {badge ? (
      <span className="absolute -right-1 -bottom-1 flex size-[18px] items-center justify-center rounded-full bg-surface ring-2 ring-surface">
        {typeof badge === 'string' ? <PlatformIcon platform={badge} className="size-full" /> : (() => { const I = badge; return <span className="flex size-full items-center justify-center rounded-full bg-ink/80 text-white"><I className="size-2.5" /></span> })()}
      </span>
    ) : null}
  </span>
)

const PANELS: Panel[] = [
  {
    icon: Users,
    chip: 'bg-gradient-to-br from-sky-400 to-blue-600 text-white shadow-lg shadow-sky-500/30',
    wash: 'from-sky-100/80',
    edge: 'hover:border-sky-300',
    title: 'Accounts',
    sub: 'Connected channels',
    action: 'Manage',
    rows: [
      { lead: photo('dining-room-night', 'facebook', true), title: 'The Noodle House', sub: 'Facebook · 2.4K followers' },
      { lead: photo('pho-tai-bowl', 'instagram', true), title: '@thenoodlehouse', sub: 'Instagram · 1.1K followers' },
      { lead: photo('pho-tai-bowl', 'threads', true), title: '@thenoodlehouse', sub: 'Threads · 320 followers' },
      { lead: photo('team-kitchen', 'tiktok', true), title: '@noodlehouse.eats', sub: 'TikTok · sign-in expired' },
      { lead: photo('dining-room-night', 'google', true), title: 'The Noodle House', sub: 'Google Business · 4.7 ★' },
    ],
  },
  {
    icon: FileText,
    chip: 'bg-gradient-to-br from-orange-400 to-brand-600 text-white shadow-lg shadow-brand-500/30',
    wash: 'from-orange-100/80',
    edge: 'hover:border-brand-300',
    title: 'Posts',
    sub: 'Coming up next',
    action: 'Calendar',
    empty: { icon: FileText, title: 'No posts coming up', text: 'Ask the AI above, or write one yourself.', button: 'Create post', to: '/aisocialmedia/posts/new', buttonIcon: Plus },
    rows: [
      { lead: photo('pho-tai-bowl'), title: 'Pho Friday is back', sub: 'Fri 11:00 AM · Facebook, Instagram', tag: { text: 'Scheduled', tone: 'blue' } },
      { lead: photo('banh-mi-lunch'), title: 'Weekend brunch special', sub: 'Sat 9:30 AM · Instagram', tag: { text: 'Scheduled', tone: 'blue' } },
      { lead: photo('team-kitchen'), title: 'Meet our new chef', sub: 'Waiting for approval', tag: { text: 'Review', tone: 'amber' } },
      { lead: photo('thai-iced-tea'), title: 'Happy hour 3–6 PM', sub: 'Mon 2:00 PM · Threads', tag: { text: 'Draft', tone: 'stone' } },
      { lead: photo('spicy-garlic-noodles', Film), title: 'Behind the broth', sub: 'Tue 6:00 PM · TikTok', tag: { text: 'Draft', tone: 'stone' } },
    ],
  },
  {
    icon: Eye,
    chip: 'bg-gradient-to-br from-violet-400 to-purple-600 text-white shadow-lg shadow-violet-500/30',
    wash: 'from-violet-100/80',
    edge: 'hover:border-violet-300',
    title: 'Preview',
    sub: 'Your next post, everywhere',
    action: 'Open',
    empty: { icon: Eye, title: 'Nothing to preview yet', text: 'Your next post shows here, as it looks on each channel.', button: 'Write a post', to: '/aisocialmedia/posts/new', buttonIcon: Plus },
    rows: [
      { lead: photo('pho-tai-bowl', 'facebook'), title: 'Facebook feed', sub: 'Pho Friday is back 🍜 Every Friday…' },
      { lead: photo('chili-oil-dumplings', 'instagram'), title: 'Instagram feed', sub: 'Square photo · 8 hashtags' },
      { lead: photo('matcha-latte', 'instagram'), title: 'Instagram story', sub: '9:16 · link sticker' },
      { lead: photo('shrimp-fried-rice', 'threads'), title: 'Threads', sub: '212 / 500 characters' },
      { lead: photo('holiday-hot-pot', 'google'), title: 'Google Business', sub: 'Offer · “Order now” button' },
    ],
  },
  {
    icon: FolderOpen,
    chip: 'bg-gradient-to-br from-amber-300 to-orange-500 text-white shadow-lg shadow-amber-500/30',
    wash: 'from-amber-100/80',
    edge: 'hover:border-amber-300',
    title: 'Library',
    sub: 'Photos, videos, captions',
    action: 'Browse',
    empty: { icon: FolderOpen, title: 'Your library is empty', text: 'Add photos and videos once, use them in any post.', button: 'Upload files', to: '/aisocialmedia/media', buttonIcon: Upload },
    rows: [
      { lead: photo('pho-tai-bowl', Image), title: 'pho-bowl-top.jpg', sub: 'Photo · used in 3 posts' },
      { lead: photo('team-kitchen', Film), title: 'kitchen-reel.mp4', sub: 'Video · 0:24' },
      { lead: photo('crispy-spring-rolls', Image), title: 'spring-rolls.jpg', sub: 'Photo · added today', tag: { text: 'New', tone: 'green' } },
      { lead: photo('banh-mi-lunch', FileText), title: 'Brunch caption', sub: 'Saved caption · 2 days ago' },
      { lead: photo('mango-sticky-rice', FolderOpen), title: 'Menu board', sub: 'Folder · 12 files' },
    ],
  },
]

const CHANNELS: { p: Platform; name: string; sub: string }[] = [
  { p: 'facebook', name: 'Facebook', sub: 'Page posts, Reels, stories' },
  { p: 'instagram', name: 'Instagram', sub: 'Feed, Reels, stories' },
  { p: 'threads', name: 'Threads', sub: 'Text and photo posts' },
  { p: 'tiktok', name: 'TikTok', sub: 'Short videos' },
  { p: 'google', name: 'Google Business', sub: 'Updates and offers on Maps' },
]

/** Nothing yet: the channels to connect (Accounts), or a short note with one button (the others). */
function EmptyBody({ panel }: { panel: Panel }) {
  const navigate = useNavigate()
  if (panel.title === 'Accounts') {
    return (
      <ul className="relative flex-1 rounded-2xl bg-surface p-1.5 ring-1 ring-line/70">
        {CHANNELS.map((c) => (
          <li key={c.p} className="flex items-center gap-3 rounded-xl px-2 py-2">
            {platform(c.p)}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-semibold text-ink">{c.name}</span>
              <span className="block truncate text-xs text-ink-subtle">{c.sub}</span>
            </span>
            <button
              type="button"
              onClick={() => navigate('/aisocialmedia/channels/connect')}
              className="shrink-0 rounded-lg bg-surface px-2.5 py-1 text-xs font-semibold text-brand-700 ring-1 ring-line hover:bg-brand-50 hover:ring-brand-300"
            >
              Connect
            </button>
          </li>
        ))}
      </ul>
    )
  }
  const e = panel.empty!
  return (
    <div className="relative flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong bg-surface px-6 py-10 text-center">
      <span className={`flex size-12 items-center justify-center rounded-2xl ${panel.chip}`}>
        <e.icon className="size-6" />
      </span>
      <p className="mt-4 text-sm font-semibold text-ink">{e.title}</p>
      <p className="mt-1 max-w-[220px] text-xs leading-relaxed text-ink-subtle">{e.text}</p>
      <button
        type="button"
        onClick={() => navigate(e.to)}
        className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-surface px-3 py-1.5 text-xs font-semibold text-ink ring-1 ring-line hover:bg-sunken"
      >
        <e.buttonIcon className="size-3.5" />
        {e.button}
      </button>
    </div>
  )
}

/** Mock switch: VITE_AGENT_EMPTY=1 (or ?empty=1 in the address) shows the boxes with nothing in them. */
const showEmpty = () => import.meta.env.VITE_AGENT_EMPTY === '1' || new URLSearchParams(window.location.search).has('empty')

export function AgentPanels() {
  const empty = showEmpty()
  return (
    <section className="mx-auto w-full max-w-7xl pb-14">
      <div className="mb-4 flex items-end justify-between px-1">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-ink">Your workspace at a glance</h2>
          <p className="text-sm text-ink-subtle">Channels, what’s going out next, and the files you use most.</p>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {PANELS.map((p) => (
          <div
            key={p.title}
            className={`relative flex min-w-0 flex-col overflow-hidden rounded-[24px] border border-line bg-surface p-2 shadow-[0_1px_2px_rgb(28_25_23/.05),0_12px_32px_-14px_rgb(28_25_23/.22)] transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_2px_4px_rgb(28_25_23/.05),0_24px_48px_-18px_rgb(28_25_23/.3)] ${p.edge}`}
          >
            {/* A soft wash of the panel's colour behind the header. */}
            <div className={`pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b ${p.wash} to-transparent`} />
            <div className="relative flex items-center gap-3 px-3 pt-3.5 pb-4">
              <span className={`flex size-11 shrink-0 items-center justify-center rounded-2xl ${p.chip}`}>
                <p.icon className="size-[22px]" />
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="flex items-center gap-1.5 text-base leading-tight font-semibold text-ink">
                  {p.title}
                  {!empty && <span className="rounded-full bg-surface/80 px-1.5 text-[11px] font-semibold text-ink-muted ring-1 ring-line tabular-nums">{p.rows.length}</span>}
                </h3>
                <p className="truncate text-xs text-ink-subtle">{p.sub}</p>
              </div>
              <button type="button" className="flex shrink-0 items-center gap-0.5 rounded-lg bg-surface/70 px-2 py-1 text-xs font-medium text-ink-muted ring-1 ring-line backdrop-blur hover:bg-surface hover:text-ink">
                {p.action}
                <ChevronRight className="size-3.5" />
              </button>
            </div>
            {empty ? <EmptyBody panel={p} /> : <ul className="relative flex-1 rounded-2xl bg-surface p-1.5 ring-1 ring-line/70">
              {p.rows.map((r, i) => (
                <li key={r.title + i}>
                  <button type="button" className="group flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-sunken">
                    {p.numbered && (
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface text-xs font-semibold text-ink-muted ring-1 ring-line tabular-nums">{i + 1}</span>
                    )}
                    {r.lead}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-semibold text-ink">{r.title}</span>
                      <span className="block truncate text-xs text-ink-subtle">{r.sub}</span>
                    </span>
                    {r.tag ? (
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset group-hover:hidden ${TAG[r.tag.tone]}`}>{r.tag.text}</span>
                    ) : null}
                    <ArrowUpRight className={`size-4 shrink-0 text-ink-subtle transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink ${r.tag ? 'hidden group-hover:block' : ''}`} />
                  </button>
                </li>
              ))}
            </ul>}
          </div>
        ))}
      </div>
    </section>
  )
}
