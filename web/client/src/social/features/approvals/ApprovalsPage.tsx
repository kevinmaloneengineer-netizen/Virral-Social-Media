import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Check, ClipboardCheck, MessageSquareText } from 'lucide-react'
import type { Post, User } from '@social/api/types'
import { Modal } from '@social/components/ui/Overlay'
import { PlatformIcon } from '@social/components/PlatformIcon'
import { useCampaigns, usePostActions, usePosts, useSession, useSettings, useUsers } from '@social/api/hooks'
import { Button } from '@social/components/ui/Button'
import { Card, EmptyState, Skeleton, Tabs } from '@social/components/ui/Misc'
import { errorMessage, useToast } from '@social/components/ui/Toast'
import { PostRow } from '@social/components/PostCard'
import { StatusBadge } from '@social/components/StatusBadge'
import { PageHeader } from '@social/components/PageHeader'
import { isReviewer } from '@social/domain/permissions'
import { formatWhen, timeAgo } from '@social/lib/format'
import { sample } from '@social/lib/sample'

type View = 'awaiting_approval' | 'changes_requested'

export function ApprovalsPage() {
  const [params, setParams] = useSearchParams()
  const view: View = params.get('view') === 'changes_requested' ? 'changes_requested' : 'awaiting_approval'
  const { data: session } = useSession()
  const { data: settings } = useSettings()
  const { data: realUsers = [] } = useUsers()
  const { data: realCampaigns = [] } = useCampaigns()
  const { data: realPosts = [], isLoading } = usePosts({ statuses: ['awaiting_approval', 'changes_requested'] })
  // Mock UI: nothing to review yet → the demo restaurant's posts, marked as sample (no actions).
  const demo = !isLoading && realPosts.length === 0
  // Sample posts approved or sent back here: kept on this page only, nothing is saved.
  const [moved, setMoved] = useState<Record<string, Post['status']>>({})
  const [opened, setOpened] = useState<Post | null>(null)
  const posts = demo
    ? sample()
        .posts.map((p) => (moved[p.id] ? { ...p, status: moved[p.id] } : p))
        .filter((p) => p.status === 'awaiting_approval' || p.status === 'changes_requested')
    : realPosts
  const users = demo ? sample().users : realUsers
  const campaigns = demo ? sample().campaigns : realCampaigns
  const actions = usePostActions()
  const navigate = useNavigate()
  const toast = useToast()
  const reviewer = session && settings ? isReviewer(session.user, settings) : false
  const mine = posts.filter((p) => demo || reviewer || p.createdBy === session?.user.id)
  const count = (v: View) => mine.filter((p) => p.status === v).length
  // Oldest first: whoever has waited longest gets reviewed first.
  const list = mine.filter((p) => p.status === view).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))

  return (
    <>
      <PageHeader
        title="Approvals"
        description={reviewer ? 'Posts your team sent for review. Oldest first.' : 'Posts you sent for review and their feedback.'}
      />
      <Tabs
        value={view}
        onChange={(v) => setParams(v === 'awaiting_approval' ? {} : { view: v })}
        tabs={[
          { value: 'awaiting_approval', label: reviewer ? 'Needs your review' : 'Waiting for review', count: count('awaiting_approval') },
          { value: 'changes_requested', label: 'Changes requested', count: count('changes_requested') },
        ]}
        className="mb-5"
      />
      {isLoading ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ClipboardCheck className="size-5" />}
            title={view === 'awaiting_approval' ? 'Nothing to review' : 'No posts need changes'}
            description={
              view === 'awaiting_approval'
                ? 'When staff submit posts, they show up here. You’ll also get a notification.'
                : 'Posts sent back with notes appear here until they’re resubmitted.'
            }
          />
        </Card>
      ) : (
        <div className="space-y-2">
          {list.map((p) => {
            const event = [...p.activity].reverse().find((e) => e.type === (view === 'awaiting_approval' ? 'submitted' : 'changes_requested'))
            return (
              <PostRow
                key={p.id}
                post={p}
                author={users.find((u) => u.id === p.createdBy)}
                campaign={campaigns.find((c) => c.id === p.campaignId)}
                time={p.scheduledAt ? `For ${formatWhen(p.scheduledAt)}` : 'Publish when approved'}
                onOpen={() => (demo ? setOpened(p) : navigate(`/aisocialmedia/posts/${p.id}`))}
                trailing={
                  <>
                    <span className="text-xs text-ink-subtle">{event ? `${view === 'awaiting_approval' ? 'Sent' : 'Returned'} ${timeAgo(event.at)}` : ''}</span>
                    {demo ? (
                      <div onClick={(e) => e.stopPropagation()}>
                        <Button size="sm" onClick={() => setOpened(p)}>
                          Review
                        </Button>
                      </div>
                    ) : reviewer && view === 'awaiting_approval' ? (
                      <div className="flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                        <Button size="sm" onClick={() => navigate(`/aisocialmedia/posts/${p.id}`)}>
                          Review
                        </Button>
                        <Button
                          size="sm"
                          variant="success"
                          icon={<Check className="size-3.5" />}
                          loading={actions.approve.isPending && actions.approve.variables?.id === p.id}
                          onClick={() =>
                            actions.approve.mutate(
                              { id: p.id },
                              {
                                onSuccess: (r) => toast.success(r.status === 'scheduled' ? 'Approved and scheduled' : r.status === 'published' ? 'Approved and published' : r.status === 'publishing' ? 'Approved and publishing now' : 'Approved, but some channels failed'),
                                onError: (e) => toast.error(errorMessage(e)),
                              },
                            )
                          }
                        >
                          Approve
                        </Button>
                      </div>
                    ) : view === 'changes_requested' && p.createdBy === session?.user.id ? (
                      <div onClick={(e) => e.stopPropagation()}>
                        <Button size="sm" variant="primary" onClick={() => navigate(`/aisocialmedia/posts/${p.id}/edit`)}>
                          Fix and resubmit
                        </Button>
                      </div>
                    ) : (
                      <StatusBadge status={p.status} />
                    )}
                  </>
                }
              />
            )
          })}
        </div>
      )}
      {opened && (
        <SamplePostModal
          post={opened}
          author={users.find((u) => u.id === opened.createdBy)}
          onClose={() => setOpened(null)}
          onDecide={(status) => {
            setMoved((m) => ({ ...m, [opened.id]: status }))
            setOpened(null)
            toast.success(status === 'scheduled' ? 'Approved and scheduled' : 'Sent back with your notes')
          }}
        />
      )}
    </>
  )
}

/** A sample post opened from the list (mock UI): what the reviewer reads before deciding. */
function SamplePostModal({ post, author, onClose, onDecide }: { post: Post; author?: User; onClose: () => void; onDecide: (status: Post['status']) => void }) {
  const waiting = post.status === 'awaiting_approval'
  const note = [...post.activity].reverse().find((e) => e.note)
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={waiting ? 'Review post' : 'Changes requested'}
      description={`${author ? `From ${author.name} · ` : ''}${post.scheduledAt ? `For ${formatWhen(post.scheduledAt)}` : 'Publish when approved'}`}
      footer={
        waiting ? (
          <>
            <Button variant="secondary" icon={<MessageSquareText className="size-4" />} onClick={() => onDecide('changes_requested')}>
              Request changes
            </Button>
            <Button variant="success" icon={<Check className="size-4" />} onClick={() => onDecide('scheduled')}>
              Approve
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Close</Button>
        )
      }
    >
      <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="space-y-2">
          {post.media.length ? (
            post.media.slice(0, 1).map((m) => <img key={m.url} src={m.url} alt="" className="aspect-square w-full rounded-xl object-cover" />)
          ) : (
            <div className="flex aspect-square w-full items-center justify-center rounded-xl bg-sunken text-sm text-ink-subtle">No photo</div>
          )}
        </div>
        <div className="min-w-0 space-y-4">
          <div>
            <div className="mb-1.5 text-xs font-medium text-ink-subtle">Caption</div>
            <p className="text-sm leading-relaxed whitespace-pre-line text-ink">{post.caption}</p>
          </div>
          <div>
            <div className="mb-1.5 text-xs font-medium text-ink-subtle">Channels</div>
            <div className="flex flex-wrap gap-1.5">
              {post.targets.map((t) => (
                <span key={t.accountId} className="inline-flex items-center gap-1.5 rounded-full bg-sunken px-2.5 py-1 text-xs font-medium text-ink">
                  <PlatformIcon platform={t.platform} className="size-3.5" />
                  {t.platform === 'google' ? 'Google Business' : t.platform[0].toUpperCase() + t.platform.slice(1)}
                </span>
              ))}
            </div>
          </div>
          {note?.note && (
            <div className="rounded-xl border border-warning-500/30 bg-warning-50 px-3.5 py-2.5 text-sm text-warning-700">
              <div className="mb-0.5 text-xs font-semibold">Note</div>
              {note.note}
            </div>
          )}
          <StatusBadge status={post.status} />
        </div>
      </div>
    </Modal>
  )
}
