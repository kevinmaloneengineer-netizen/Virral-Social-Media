import type { ReactNode } from "react";
import { Link } from "react-router-dom";

export interface Crumb {
  to?: string;
  label: ReactNode;
}

/**
 * Virral page header (§2), a white title bar across the top of the page like the hub's (the Shell pads px-8 pt-7): breadcrumbs, title, one line of description, meta chips, actions on the right.
 * crumbs: [{ to, label }] — the last crumb is the current page and is not a link.
 * On phones the actions take the full width and their buttons share it.
 */
export default function PageHeader({ title, description, crumbs: given, meta, actions, icon }: { title?: ReactNode; description?: ReactNode; crumbs?: Crumb[]; meta?: ReactNode; actions?: ReactNode; icon?: ReactNode }) {
  // As in the hub: no "Content ›" root, and a top-level page (one crumb left) shows no breadcrumb at all.
  const rest = (given ?? []).filter((c, i) => !(i === 0 && c.label === "Content"));
  const crumbs = rest.length > 1 ? rest : undefined;
  return (
    <header className="sticky top-14 z-10 -mx-8 -mt-7 mb-6 flex min-h-[72px] flex-col justify-center border-b border-line bg-surface px-8 py-3.5 phone:static phone:-mx-4 phone:-mt-5 phone:px-4" data-head="">
      {crumbs && crumbs.length > 0 && (
        <nav className="mb-2 flex flex-wrap items-center gap-1.5 text-[13px] text-ink-muted" aria-label="Breadcrumb">
          {crumbs.map((c, i) => (
            <span key={i} className="inline-flex min-w-0 items-center gap-1.5">
              {i > 0 && <i className="text-ink-subtle not-italic" aria-hidden="true">›</i>}
              {c.to && i < crumbs.length - 1 ? (
                <Link className="text-inherit no-underline hover:text-ink hover:underline" to={c.to}>{c.label}</Link>
              ) : (
                <span className="max-w-[48ch] truncate" aria-current={i === crumbs.length - 1 ? "page" : undefined}>{c.label}</span>
              )}
            </span>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-[1_1_420px]">
          <h1 className="m-0 flex items-center gap-2.5 [font:600_24px/1.25_var(--font-sans)] tracking-[-.01em] wrap-anywhere text-ink phone:text-[22px]">
            {icon && (
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 has-[.vx-art]:size-auto has-[.vx-art]:rounded-none has-[.vx-art]:bg-transparent" aria-hidden="true">
                {icon}
              </span>
            )}
            {title}
          </h1>
          {description && <p className="mx-0 mt-1.5 mb-0 max-w-[72ch] text-[14px] text-ink-muted">{description}</p>}
          {meta && <div className="mt-3 flex flex-wrap items-center gap-1.5">{meta}</div>}
        </div>
        {actions && <div className="flex flex-wrap gap-2 phone:w-full phone:[&_.btn]:flex-auto phone:[&_.btn]:justify-center">{actions}</div>}
      </div>
    </header>
  );
}
