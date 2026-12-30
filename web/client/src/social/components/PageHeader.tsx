import clsx from 'clsx'
import { Fragment, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'

export interface Crumb {
  label: string
  to?: string
}

/**
 * Every page starts with the same header: where you are (breadcrumbs),
 * what this page is (title + one line), and what you can do (actions, top-right).
 */
export function PageHeader({
  title,
  description,
  crumbs,
  actions,
  meta,
  sticky,
}: {
  title: ReactNode
  description?: ReactNode
  crumbs?: Crumb[]
  actions?: ReactNode
  meta?: ReactNode
  /** Keep the header (and its actions) visible while scrolling long forms. */
  sticky?: boolean
}) {
  return (
    // A white title bar across the top of the page, like the Virral hub (the Shell pads px-8 pt-7). It always stays on screen on wide screens.
    <div className={clsx('sticky top-14 z-10 -mx-8 -mt-7 mb-6 flex min-h-[72px] flex-col justify-center border-b border-line bg-surface px-8 py-3.5 phone:static phone:-mx-4 phone:-mt-5 phone:px-4', sticky && 'phone:sticky')}>
      {crumbs && crumbs.length > 0 && (
        <nav aria-label="Breadcrumb" className="mb-2 flex flex-wrap items-center gap-1 text-[13px] text-ink-muted">
          {crumbs.map((c, i) => (
            <Fragment key={i}>
              {i > 0 && <ChevronRight className="size-3.5 text-ink-subtle" />}
              {c.to ? (
                <Link to={c.to} className="hover:text-ink hover:underline">
                  {c.label}
                </Link>
              ) : (
                <span className="text-ink">{c.label}</span>
              )}
            </Fragment>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-80">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            {meta}
          </div>
          {description && <p className="mt-1 text-sm text-ink-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  )
}
