// Skipli Social inside this server: its routes under /api/social, its uploaded files under /media/social,
// and the job that publishes scheduled posts. The Social code is TypeScript shared with the browser
// (client/src/social); Node runs it directly (./loader.mjs fills in its import paths).
//
// Who is calling comes from this app's own sign-in (req.user): every owner account has its own restaurant,
// made empty on the first visit, and the account holder is its owner. Team members (invited by email,
// server/team.mjs) work in their owner's restaurant under their own name and role.
import "./loader.mjs";
import { existsSync } from "node:fs";
import { emailHtml, pill } from "../emailLayout.mjs";
import { hueOf, memberId } from "../team.mjs";

const PUBLISH_EVERY_MS = 5 * 60_000;
/** Real post numbers (Facebook) are read every 3rd publisher run; each post at most once an hour. */
const METRICS_EVERY_RUNS = 3;

/** The restaurant of an account (one per account). */
export const restaurantOf = (user) => `acct_${String(user.id).replace(/[^\w-]/g, "_")}`;

/**
 * @param {{ db: import("firebase-admin/firestore").Firestore | null, prefix: string, dataDir: string,
 *   store?: object, billing?: object | null, fb?: object | null }} opts
 *   db: the app's Firestore (null with STORE=memory: files under dataDir/social)
 *   store: the app's accounts (team members find their owner), billing: credits for the paid AI actions,
 *   fb: the Content Facebook connect, whose Pages move to Channels on the owner's next visit
 */
export async function createSocial({ db, prefix, dataDir, store = null, billing = null, fb = null, mailer = null, hub = null, publicUrl = process.env.PUBLIC_URL ?? "" }) {
  const { configureSocial } = await import("./config.ts");
  configureSocial({ db, prefix: `${prefix}social_`, dataDir });
  const [{ route }, { toRequest, sendResponse }, { attachSession }, { ensureRestaurant, restaurantExists, syncProfile, withRestaurant, OWNER_ID }, { mediaFilePath }] = await Promise.all([
    import("./routes.ts"),
    import("./node.ts"),
    import("./session.ts"),
    import("./data/restaurants.ts"),
    import("./data/media.ts"),
  ]);

  const nameOf = (owner) => owner.lead?.restaurant || owner.restaurant || owner.name || "";

  // A new 1 to 2 star Google review: one email to the restaurant's owner (the bell notice is added with the review).
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const { setLowReviewMailer } = await import("./alerts.ts");
  setLowReviewMailer(
    mailer && store
      ? async (r, place, reviews) => {
          if (!mailer.enabled) return;
          // Virral hub businesses: the owner's email lives in the hub (no user token here); the bell notice still shows.
          if (r.startsWith("biz_")) return;
          const owner = store.listUsers().find((u) => !u.workspaceOf && restaurantOf(u) === r);
          if (!owner?.email || owner.disabled) return;
          const base = publicUrl.replace(/\/+$/, "");
          const link = base ? `${base}/aisocialmedia/inbox${reviews.length === 1 ? `?comment=${encodeURIComponent(reviews[0].id)}` : ""}` : "";
          const one = reviews.length === 1;
          const lead = one ? `${reviews[0].author} left a ${reviews[0].rating}-star review of ${place} on Google.` : `${reviews.length} new 1 to 2 star reviews of ${place} on Google.`;
          const lines = reviews.slice(0, 5).map((v) => `${"★".repeat(v.rating)}${"☆".repeat(5 - v.rating)} ${v.author}${v.text ? `: “${v.text.slice(0, 280)}”` : ""}`);
          const tail = "A quick, calm reply shows other customers you care. Virral can suggest one in the Inbox.";
          await mailer.send({
            to: owner.email,
            subject: one ? `${reviews[0].rating}★ review on Google: reply to ${reviews[0].author}` : `${reviews.length} low reviews on Google need a reply`,
            text: `${lead}\n\n${lines.join("\n\n")}\n\n${tail}${link ? `\n\nReply: ${link}` : ""}`,
            html: emailHtml({
              preheader: lead,
              kicker: pill(one ? `${reviews[0].rating}★ review` : `${reviews.length} low reviews`),
              title: one ? "A low review needs your reply" : "Low reviews need your reply",
              intro: esc(lead),
              body: lines.map((l) => `<p style="margin:0 0 12px;padding:12px 14px;border-radius:10px;background:#f6f3ee">${esc(l)}</p>`).join(""),
              button: link ? { href: link, label: "Reply in the Inbox" } : undefined,
              footer: tail,
            }),
          });
        }
      : null,
  );
  /** The hub profile last copied into each restaurant (this process): unchanged ones aren't read again. */
  const profiles = new Map();
  /** Team members already in their restaurant's people list, by what they look like (this process). */
  const synced = new Map();

  /** A team member as a person in the owner's restaurant (name and role kept up to date). */
  async function syncMember(owner, user) {
    const r = restaurantOf(owner);
    const id = memberId(user);
    const key = `${user.name}|${user.teamRole}`;
    if (synced.get(`${r}/${id}`) === key) return;
    await ensureRestaurant(r, nameOf(owner), owner.name || "");
    await withRestaurant(r, (core) => core.syncMember({ id, name: user.name || user.email || "Team member", role: user.teamRole === "manager" ? "manager" : "staff", avatarHue: hueOf(id) }));
    synced.set(`${r}/${id}`, key);
  }
  async function removeMember(owner, user) {
    const r = restaurantOf(owner);
    const id = memberId(user);
    synced.delete(`${r}/${id}`);
    await withRestaurant(r, (core) => core.removeMember(id));
  }

  /** Pages connected with the old Content "Kết nối Facebook": once per account, they become channels here. */
  const moving = new Map();
  function adoptOldFacebook(user, r) {
    if (!fb || !store || !user.fbPages?.length || user.fbMovedToSocial) return Promise.resolve();
    let p = moving.get(user.id);
    if (!p) {
      p = (async () => {
        const { adoptFacebookPages } = await import("./meta/facebook.ts");
        const n = await adoptFacebookPages(r, OWNER_ID, fb.pageTokens(user));
        await store.updateUser(user.id, { fbMovedToSocial: new Date().toISOString() });
        if (n) console.log(`[social] ${r}: ${n} Facebook Page(s) moved to Channels`);
      })()
        .catch((e) => console.error(`[social] ${r}: moving Facebook Pages failed: ${e.message}`)) // tried again next visit
        .finally(() => moving.delete(user.id));
      moving.set(user.id, p);
    }
    return p;
  }

  /** check/charge for the paid AI actions (server/social/ai/http.ts); nothing when credits aren't on. */
  const creditsFor = (user) =>
    billing && {
      check: (kind) => billing.check(user, kind),
      charge: (kind) => billing.charge(store?.getUser(user.id) ?? user, kind),
    };

  /** Express handler for /api/social/*. Mount it before any body parser: the Social code reads the body itself. */
  async function api(req, res, next) {
    try {
      if (!req.user) return res.status(401).json({ error: "Please sign in again.", code: "unauthenticated" });
      const member = !!req.user.workspaceOf;
      const owner = member ? store?.getUser(req.user.workspaceOf) : req.user;
      if (!owner || owner.disabled) return res.status(401).json({ error: "You’re no longer on this team. Ask the owner to invite you again.", code: "unauthenticated" });
      const r = restaurantOf(owner);
      await ensureRestaurant(r, nameOf(owner), owner.name || "");
      if (member) await syncMember(owner, req.user);
      else await adoptOldFacebook(req.user, r);
      const request = await toRequest(req);
      attachSession(request, { r, u: member ? memberId(req.user) : OWNER_ID, self: `http://127.0.0.1:${req.socket.localPort}`, credits: creditsFor(req.user) || undefined });
      await sendResponse(await route(`/api${req.path}`, request), res);
    } catch (e) {
      next(e);
    }
  }

  /**
   * Virral hub step 1: a business the hub created (server/hubAuth.mjs readBusiness). Sent again, it keeps
   * everything already there.
   */
  async function receiveBusiness({ businessId, name, type, timezone, ownerUserId, ownerName }) {
    await ensureRestaurant(businessId, name, ownerName ?? "", { ownerId: ownerUserId, timezone, hub: true, type });
  }

  /**
   * /api/social/* for someone the Virral hub signed in (server/hubAuth.mjs identify): the business is the
   * restaurant, the hub's user id is the person, the hub's role decides what they may do. The hub owns the
   * business's profile (copied in when it changes), and AI goes through the hub's /ai/run, which charges
   * the credits: no credits here.
   * @param {{ userId: string, businessId: string, role: "owner" | "manager" | "staff", name: string, profile: object | null }} who
   */
  async function hubApi(req, res, next, who) {
    try {
      const r = who.businessId;
      if (!(await restaurantExists(r))) return res.status(404).json({ error: "This business isn’t ready in AI Social Media yet. Try again in a minute.", code: "business_not_found" });
      // Name, time zone, phone, website and address from the hub: written only when one changed.
      const profileKey = who.profile && JSON.stringify(who.profile);
      if (profileKey && profiles.get(r) !== profileKey) {
        await syncProfile(r, who.profile);
        profiles.set(r, profileKey);
      }
      // The person in the restaurant's people list, with the hub's name and role. The restaurant's own
      // owner stays its owner; other hub owners work as managers (one owner per restaurant here).
      const key = `${who.name}|${who.role}`;
      if (synced.get(`${r}/${who.userId}`) !== key) {
        await withRestaurant(r, (core) => core.syncMember({ id: who.userId, name: who.name || "Team member", role: who.role === "staff" ? "staff" : "manager", avatarHue: hueOf(who.userId) }));
        synced.set(`${r}/${who.userId}`, key);
      }
      const request = await toRequest(req);
      attachSession(request, { r, u: who.userId, self: `http://127.0.0.1:${req.socket.localPort}`, hub: hub ? { url: hub.url, secret: hub.secret, userId: who.userId, businessId: r } : undefined });
      await sendResponse(await route(req.path, request), res);
    } catch (e) {
      next(e);
    }
  }

  /** /api/social/hooks/:platform/:action: removal and data deletion requests from Meta (public, signed by Meta). */
  async function hooks(req, res, next) {
    try {
      const { handleHook } = await import("./platforms/hooks.ts");
      await sendResponse(await handleHook(req.params.platform, req.params.action, await toRequest(req)), res);
    } catch (e) {
      next(e);
    }
  }

  /** GET /media/social/:restaurant/:file: an uploaded photo or video (public: platforms fetch them). */
  function media(req, res) {
    const file = mediaFilePath(req.params.restaurant, req.params.file);
    if (!file || !existsSync(file)) return res.status(404).send("Not found");
    res.set({ "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=31536000, immutable" }).sendFile(file, { dotfiles: "allow" });
  }

  let timer = null;
  /** Reads Google reviews of connected locations: new low ones ring the bell and email the owner. */
  async function refreshReviews(opts) {
    const { refreshReviewsEverywhere } = await import("./jobs/refreshReviews.ts");
    return refreshReviewsEverywhere(opts);
  }
  /** Reads the real numbers of posts on connected Facebook Pages (Insights, post page). */
  async function refreshMetrics(opts) {
    const { refreshMetricsEverywhere } = await import("./jobs/refreshMetrics.ts");
    return refreshMetricsEverywhere(opts);
  }

  /**
   * Publishes due posts for every restaurant every few minutes, and now and then reads the numbers
   * of posts already out (one server process: see store/index.mjs).
   */
  function startPublisher() {
    if (timer) return;
    let runs = 0;
    const run = async () => {
      try {
        const { publishDueEverywhere } = await import("./jobs/publishDue.ts");
        await publishDueEverywhere();
      } catch (e) {
        console.error("[publish-due] failed:", e);
      }
      if (runs++ % METRICS_EVERY_RUNS === 0) {
        await refreshMetrics().catch((e) => console.error("[post-metrics] failed:", e));
        await refreshReviews().catch((e) => console.error("[reviews] failed:", e));
      }
    };
    timer = setInterval(run, PUBLISH_EVERY_MS);
    timer.unref();
    setTimeout(run, 30_000).unref();
  }

  return { api, hubApi, receiveBusiness, media, hooks, startPublisher, refreshMetrics, refreshReviews, syncMember, removeMember };
}
