import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import type { LucideIcon } from "lucide-react";
import {
  ArrowUpRight, BarChart3, BookOpen, Bot, CalendarDays, Check, ChevronDown, ChevronRight, ClipboardCheck, Clock, FileText, Globe, Home,
  Images, Inbox, LogOut, Megaphone, Mail, Menu, Plug, Settings, Sparkles, Telescope, Users, X, PanelLeftClose, PanelLeftOpen,
} from "lucide-react";
import { useJobs } from "../context/JobsContext.tsx";
import { cx } from "../lib/cx.ts";
import { CONTENT_TOOLS, goalOf } from "../lib/constants.js";
import { getLang } from "../lib/i18n.js";
import { APP_URLS, CONTENT } from "../lib/routes.js";
import { logout, useAuth } from "./AuthGate.tsx";
import CommandPalette from "./CommandPalette.tsx";
import ConfirmDialog from "./ConfirmDialog.tsx";
import { useTheme } from "./NavExtras.tsx";
const ChatWidget = lazy(() => import("./ChatWidget.tsx"));
// AI Social Media's sidebar counts and notifications bell (lazy: Social's data layer stays out of the first download).
const SocialSideExtras = lazy(() => import("../social/app/SocialChrome.tsx"));
const AppBell = lazy(() => import("../social/app/SocialChrome.tsx").then((m) => ({ default: m.AppBell })));
type SocialCounts = Record<string, number>;

/** AI Social Media's pages (src/social) inside this app: they bring their own AI chat, so Content's is hidden there. */
const SOCIAL_PAGE = /^\/aisocialmedia\/(agent|calendar|posts|approvals|inbox|campaigns|media|insights|channels)(\/|$)/;
export const isSocialPage = (path: string) =>
  path === CONTENT || path === `${CONTENT}/` || SOCIAL_PAGE.test(path) || (/^\/aisocialmedia\/settings\/[^/]/.test(path) && !/^\/aisocialmedia\/settings\/(usage|billing|account)$/.test(path));

const typing = (e: KeyboardEvent) => e.target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable);

// Shared class lists. Buttons name font-sans because there is no preflight, so form controls don't inherit the font.
/** Sidebar words in the UI language, worded like the pages they open (the page translator would pick generic ones). */
const tr = (vi: string, en: string) => (getLang() === "en" ? en : vi);
const ICON_BTN = "grid shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ink-subtle hover:bg-sunken hover:text-ink"; // + a size
const ROW = "relative flex h-10 cursor-pointer items-center gap-3 rounded-lg border-0 py-0 text-left font-sans text-[15px] leading-[normal] no-underline";

/** Close a popover on an outside click or Escape. */
function useDismiss(open: boolean, setOpen: (open: boolean) => void, box: RefObject<HTMLElement | null>) {
  const { pathname } = useLocation();
  useEffect(() => {
    setOpen(false);
  }, [pathname, setOpen]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) && setOpen(false);
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", close);
    };
  }, [open, setOpen, box]);
}

/** Sidebar text: gone on the collapsed rail, cut off with an ellipsis when too long. */
function Label({ collapsed, className, children }: { collapsed?: boolean; className?: string; children: ReactNode }) {
  return collapsed ? null : <span className={cx("truncate", className)}>{children}</span>;
}

interface NavItem {
  to: string;
  icon: LucideIcon;
  label: string;
  active?: boolean;
  badge?: number;
}

/** One sidebar row (36px, 18px icon; active = brand-50 background, brand-700 text). */
function Item({ to, icon: Icon, label, active, badge = 0, collapsed }: NavItem & { collapsed?: boolean }) {
  return (
    <NavLink
      to={to}
      end
      title={collapsed ? label : undefined}
      className={({ isActive }) =>
        cx(
          ROW,
          collapsed ? "w-10 justify-center p-0" : "w-full px-3",
          (active ?? isActive)
            ? cx("bg-brand-50 font-medium text-brand-700 ring-1 ring-brand-100 [&>svg]:text-brand-600", !collapsed && "before:absolute before:top-2 before:bottom-2 before:-left-3 before:w-1 before:rounded-r before:bg-brand-600")
            : "bg-transparent text-ink-muted hover:bg-sunken hover:text-ink",
        )
      }
    >
      <Icon size={19} aria-hidden="true" />
      <Label collapsed={collapsed} className="min-w-0 flex-1">{label}</Label>
      {badge > 0 && (
        <i className={cx("rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-800 not-italic", collapsed && "absolute -top-1 -right-1 px-1.5 py-0")} aria-label={`${badge} mới`}>
          {badge > 9 ? "9+" : badge}
        </i>
      )}
    </NavLink>
  );
}

/** The Virral services, as in the hub's service menu. One links out only when its address is set (VITE_WEBSITE_URL); otherwise "Coming soon". */
const SERVICES = [
  { name: "AI Website", icon: Globe, current: false, href: APP_URLS.website },
  { name: "AI Social Media", icon: Megaphone, current: true, href: null },
  { name: "AI Email & SMS", icon: Mail, current: false, href: null },
];

/** A round initial for the business, like the hub's business logo. */
function BusinessMark({ name, size = 24 }: { name: string; size?: number }) {
  return (
    <span className="grid shrink-0 place-items-center rounded-full bg-success-600 font-semibold text-white" style={{ width: size, height: size, fontSize: Math.round(size * 0.45) }} aria-hidden="true">
      {name.trim().charAt(0).toUpperCase() || "V"}
    </span>
  );
}

/** "AI Social Media ▾" in the top bar: the Virral services, one line each (the hub's service dropdown). */
function ServiceMenu() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(open, setOpen, box);
  return (
    <div className="relative min-w-0" ref={box}>
      <button
        type="button"
        className="flex cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-1.5 font-sans text-[15px] font-medium whitespace-nowrap text-ink hover:bg-sunken"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        AI Social Media
        <ChevronDown size={15} className="text-ink-subtle" aria-hidden="true" />
      </button>
      {open && (
        <div className="absolute top-full left-0 z-40 mt-1.5 w-72 rounded-[14px] border border-line bg-surface p-1.5 shadow-lg" role="menu">
          {SERVICES.map(({ name, icon: Icon, current, href }) => {
            const tile = <span className={cx("grid size-7 shrink-0 place-items-center rounded-lg", current ? "bg-brand-600 text-white" : "bg-canvas text-ink-muted")}><Icon size={15} /></span>;
            const row = "flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-[14px] no-underline";
            return href ? (
              <a key={name} href={href} role="menuitem" className={cx(row, "text-ink hover:bg-sunken")}>{tile}<span className="min-w-0 flex-1 truncate">{name}</span><ArrowUpRight size={14} className="text-ink-subtle" /></a>
            ) : (
              <div key={name} role="menuitem" aria-disabled={!current} aria-current={current || undefined} className={cx(row, current ? "bg-brand-50 font-medium text-brand-700" : "cursor-default text-ink-muted")}>
                {tile}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{name}</span>
                  {!current && <span className="block truncate text-xs text-ink-subtle">Coming soon</span>}
                </span>
                {current && <Check size={16} className="text-brand-600" />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** The account button in the top bar: initials in a tomato ring, then a menu (settings, billing, theme, sign out). */
function AccountMenu() {
  const { user } = useAuth();
  const { credits } = useJobs();
  const { dark, toggle } = useTheme();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(open, setOpen, box);
  if (!user) return null;
  const label = user.name || user.contact;
  const initials = label.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  const item = "block w-full cursor-pointer rounded-lg border-0 bg-transparent px-3 py-2 text-left font-sans text-[14px] text-ink no-underline hover:bg-sunken";
  return (
    <div className="relative" ref={box}>
      <button type="button" className="flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0" aria-expanded={open} aria-haspopup="menu" aria-label="Account" onClick={() => setOpen((v) => !v)}>
        <span className="grid size-10 place-items-center rounded-full bg-brand-50 font-sans text-[14px] font-semibold text-brand-800 ring-1 ring-brand-200">{initials}</span>
        <ChevronDown size={16} className="text-ink-subtle phone:hidden" />
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-60 rounded-[14px] border border-line bg-surface p-1.5 shadow-lg" role="menu">
          <div className="px-3 py-2">
            <p className="m-0 truncate text-[14px] font-medium">{label}</p>
            <p className="m-0 truncate text-xs text-ink-subtle">{user.contact}{user.role === "admin" ? " · Admin" : ""}</p>
          </div>
          <Link role="menuitem" className={item} to={`${CONTENT}/settings/account`}>Account settings</Link>
          {typeof credits === "number" && <Link role="menuitem" className={item} to={`${CONTENT}/settings/billing`}>Billing · {credits} credits</Link>}
          {user.role === "admin" && <Link role="menuitem" className={item} to={`${CONTENT}/admin`}>Manage accounts</Link>}
          <button type="button" role="menuitem" className={item} onClick={toggle}>{dark ? "Light theme" : "Dark theme"}</button>
          <button type="button" role="menuitem" className={cx(item, "text-red-600 hover:bg-red-50")} onClick={logout}>Sign out</button>
        </div>
      )}
    </div>
  );
}

/** The sidebar column, as a sticky rail on wide screens or inside the phone drawer. `vx-side` stays as a hook for the bell's CSS. */
const SIDE = "vx-side flex flex-col *:shrink-0 border-r border-line bg-surface";
const SCROLL = "overflow-x-hidden overflow-y-auto";

/** Credits left, at the foot of the sidebar like the hub's meter (metered accounts only). The bar fills against the 20 sign-up credits. */
function CreditsMeter() {
  const { credits } = useJobs();
  if (typeof credits !== "number") return null;
  const pct = Math.max(4, Math.min(100, (credits / 20) * 100));
  return (
    <Link to={`${CONTENT}/settings/billing`} className="mt-auto block border-t border-line bg-canvas/60 px-5 py-4 text-ink no-underline hover:bg-sunken">
      <span className="flex items-center justify-between text-[14px]">
        <span className="text-ink-muted">Credits</span>
        <span className="font-medium tabular-nums">{credits} left</span>
      </span>
      <span className="mt-2 block h-1.5 rounded-full bg-line">
        <span className={cx("block h-full rounded-full", credits < 5 ? "bg-amber-500" : "bg-brand-500")} style={{ width: `${pct}%` }} />
      </span>
    </Link>
  );
}

function Sidebar({ collapsed = false }: { collapsed?: boolean }) {
  const { pathname, search } = useLocation();
  const { user } = useAuth();
  const business = user?.restaurant || user?.name || "Your business";
  const { notices } = useJobs();
  const [counts, setCounts] = useState<SocialCounts>({});
  // On a tool page the sidebar follows the tool's goal: research and review tools light "Nghiên cứu"
  // (competitor research, §2.1), writing and video tools "Tạo nội dung".
  const tool = CONTENT_TOOLS.find((s) => s.path === pathname);
  const raw = tool ? goalOf(tool.id)?.id : new URLSearchParams(search).get("goal");
  const goal = raw === "reviews" ? "research" : raw;
  const onTools = pathname.startsWith(`${CONTENT}/tools`);
  const under = (p: string) => pathname === `${CONTENT}/${p}` || pathname.startsWith(`${CONTENT}/${p}/`);
  const unread = notices.filter((n) => !n.read).length; // runs that finished and are not opened yet
  // Virral: Content's tools and AI Social Media's pages, one sidebar (as in the Figma design).
  const groups: { label?: string; items: NavItem[] }[] = [
    {
      items: [
        { to: CONTENT, icon: Home, label: tr("Trang chủ", "Home") },
        { to: `${CONTENT}/agent`, icon: Bot, label: "AI Agent" },
      ],
    },
    {
      label: tr("Đăng bài", "Publishing"),
      items: [
        { to: `${CONTENT}/posts`, icon: FileText, label: tr("Bài đăng", "Posts"), active: under("posts") },
        { to: `${CONTENT}/calendar`, icon: CalendarDays, label: tr("Lịch đăng", "Calendar"), active: under("calendar") },
        { to: `${CONTENT}/approvals`, icon: ClipboardCheck, label: tr("Duyệt bài", "Approvals"), badge: counts[`${CONTENT}/approvals`] },
        { to: `${CONTENT}/inbox`, icon: Inbox, label: tr("Hộp thư", "Inbox"), badge: counts[`${CONTENT}/inbox`] },
        { to: `${CONTENT}/campaigns`, icon: Megaphone, label: tr("Chiến dịch", "Campaigns"), active: under("campaigns") },
      ],
    },
    {
      label: tr("Nghiên cứu", "Research"),
      items: [
        { to: `${CONTENT}/tools?goal=research`, icon: Telescope, label: tr("Nghiên cứu", "Research"), active: onTools && goal === "research" },
        { to: `${CONTENT}/tools?goal=create`, icon: Sparkles, label: tr("Tạo nội dung", "Create"), active: onTools && goal !== "research" },
        { to: `${CONTENT}/competitors`, icon: Users, label: tr("Đối thủ", "Competitors"), active: under("competitors") },
        { to: `${CONTENT}/insights`, icon: BarChart3, label: tr("Thống kê", "Insights"), active: under("insights") },
      ],
    },
    {
      label: tr("Thư viện", "Library"),
      items: [
        { to: `${CONTENT}/library`, icon: BookOpen, label: tr("Thư viện", "Library") },
        { to: `${CONTENT}/media`, icon: Images, label: tr("Ảnh & video", "Media") },
        { to: `${CONTENT}/history`, icon: Clock, label: tr("Lịch sử", "History"), badge: unread, active: under("history") || under("runs") },
      ],
    },
    {
      label: tr("Không gian làm việc", "Workspace"),
      items: [
        { to: `${CONTENT}/channels`, icon: Plug, label: tr("Kênh", "Channels"), badge: counts[`${CONTENT}/channels`], active: under("channels") },
        { to: `${CONTENT}/settings`, icon: Settings, label: tr("Cài đặt", "Settings"), active: under("settings") || under("admin") },
      ],
    },
  ];
  return (
    <>
      {!collapsed && (
        // The business you're working on, in the hub's card (no business list here, so it isn't a way out).
        <div className="mx-4 mt-4 mb-1 flex items-center gap-3 rounded-[14px] border border-line bg-surface p-2 pl-3 shadow-sm">
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block text-[11px] font-medium tracking-wide text-ink-subtle uppercase">Business</span>
            <span className="block truncate text-[14.5px] font-semibold" translate="no">{business}</span>
          </span>
          <BusinessMark name={business} size={26} />
        </div>
      )}
      <nav className={cx("flex-1 pt-3 pb-4", collapsed ? "px-2.5" : "px-3")} aria-label="Navigation">
        {groups.map((g, i) => (
          // No headings: groups are split by a thin line, as in the hub.
          <div key={i} role="group" aria-label={g.label} className={cx("grid gap-0.5", collapsed && "justify-items-center", i > 0 ? "mt-3 border-t border-line pt-3" : "mt-2")}>
            {g.items.map((it) => <Item key={it.label} {...it} collapsed={collapsed} />)}
          </div>
        ))}
      </nav>
      {!collapsed && <CreditsMeter />}
      <Suspense fallback={null}><SocialSideExtras onCounts={setCounts} /></Suspense>
    </>
  );
}

/**
 * Virral shell for Content (§2, §7): left sidebar (collapsible to an icon rail), a phone top bar with an
 * off-canvas menu, and the page area. No top bar, backdrop, footer or mascot inside the app.
 * `vx` on the root carries the page colours and font that the pages' own CSS still reads.
 */
export default function Shell() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { toggle } = useTheme();
  // The sidebar folds to an icon rail (desktop); the choice is kept on this browser.
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("vx-sidebar") === "rail");
  const toggleRail = () => setCollapsed((v) => {
    localStorage.setItem("vx-sidebar", v ? "open" : "rail");
    return !v;
  });
  const [drawer, setDrawer] = useState(false);
  const [palette, setPalette] = useState(false);
  const [needCredits, setNeedCredits] = useState<string | null>(null);
  const { user } = useAuth();
  const teamMember = !!user?.team;
  const business = user?.restaurant || user?.name || "Your business";
  const closePalette = useCallback(() => setPalette(false), []);

  useEffect(() => {
    setDrawer(false);
  }, [pathname, search]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  useEffect(() => {
    const ask = (e: Event) => setNeedCredits((e as CustomEvent).detail || "Bạn đã dùng hết credit.");
    window.addEventListener("need-credits", ask);
    return () => window.removeEventListener("need-credits", ask);
  }, []);
  // ⌘K / Ctrl+K: palette. "/": the tools list with its search box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((v) => !v);
      } else if (e.key === "/" && !typing(e) && !palette) {
        e.preventDefault();
        navigate(`${CONTENT}/tools`);
      } else if (e.key === "Escape") setDrawer(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [palette, navigate]);



  return (
    <div className="vx min-h-dvh">
      {/* The hub's top bar: Virral > business > AI Social Media ▾, then notifications, account and sign out. */}
      <header className="vx-topbar sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-surface px-5 phone:px-2">
        <button type="button" className={cx(ICON_BTN, "hidden size-9 phone:grid")} onClick={() => setDrawer(true)} aria-label="Open menu" aria-expanded={drawer}>
          <Menu size={20} />
        </button>
        <button type="button" className={cx(ICON_BTN, "size-9 phone:hidden")} onClick={toggleRail} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
          {collapsed ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}
        </button>
        <Link to={CONTENT} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[15px] font-medium text-ink no-underline hover:bg-sunken">
          <span className="grid size-9 place-items-center rounded-xl bg-brand-600 text-white"><Megaphone size={19} aria-hidden="true" /></span>
          <span translate="no">Virral</span>
        </Link>
        <ChevronRight size={16} className="shrink-0 text-ink-subtle phone:hidden" aria-hidden="true" />
        <span className="flex min-w-0 items-center gap-2 px-2 py-1.5 text-[15px] font-medium phone:hidden" translate="no">
          <BusinessMark name={business} />
          <span className="truncate">{business}</span>
        </span>
        <ChevronRight size={16} className="shrink-0 text-ink-subtle phone:hidden" aria-hidden="true" />
        <span className="phone:hidden"><ServiceMenu /></span>
        <div className="ml-auto flex items-center gap-2">
          <Suspense fallback={null}><AppBell side="bottom" /></Suspense>
          <AccountMenu />
          <button type="button" className="grid size-9 cursor-pointer place-items-center rounded-lg border border-line bg-transparent text-ink-muted hover:bg-sunken phone:hidden" onClick={logout} aria-label="Sign out" title="Sign out">
            <LogOut size={16} />
          </button>
        </div>
      </header>
      <div className={cx("grid phone:grid-cols-[minmax(0,1fr)]", collapsed ? "grid-cols-[72px_minmax(0,1fr)]" : "grid-cols-[280px_minmax(0,1fr)]")}>
        {/* The collapsed rail doesn't scroll, so its tooltips can open over the page. */}
        <aside className={cx(SIDE, "sticky top-14 h-[calc(100dvh-3.5rem)] phone:hidden", collapsed ? "z-10 items-stretch overflow-visible" : SCROLL)} aria-label="Sidebar">
          <Sidebar collapsed={collapsed} />
        </aside>
        {drawer && (
          <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Menu">
            <div className="absolute inset-0 bg-[rgb(28_25_23/.4)]" onClick={() => setDrawer(false)} />
            <aside className={cx(SIDE, SCROLL, "absolute inset-y-0 left-0 h-full w-[min(288px,86vw)] pt-10 shadow-[8px_0_32px_-12px_rgb(28_25_23/.4)]")}>
              <button type="button" className={cx(ICON_BTN, "absolute top-2 right-2.5 z-1 size-8")} onClick={() => setDrawer(false)} aria-label="Close menu"><X size={18} /></button>
              <Sidebar />
            </aside>
          </div>
        )}
        <main className="min-w-0">
          <div className="px-8 pt-7 pb-24 phone:px-4 phone:pt-5">
            <Suspense fallback={<div className="page-loading" aria-label="Loading" />}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>
      {!isSocialPage(pathname) && <Suspense fallback={null}><ChatWidget /></Suspense>}
      <CommandPalette open={palette} onClose={closePalette} onToggleTheme={toggle} />
      {needCredits && (
        // A team member spends the owner's credits and can't top up: just the message.
        <ConfirmDialog title="Hết credit" body={needCredits} okLabel={teamMember ? "Đã hiểu" : "Nạp credit"} cancelLabel={teamMember ? "Đóng" : "Để sau"} okClass="primary" onOk={() => (teamMember ? setNeedCredits(null) : navigate(`${CONTENT}/settings/billing`))} onClose={() => setNeedCredits(null)} />
      )}
    </div>
  );
}
