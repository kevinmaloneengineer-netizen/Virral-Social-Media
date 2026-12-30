/**
 * Background read of Google reviews for every restaurant with a connected Business Profile location
 * (every 15 minutes with the post numbers, see host.mjs), so a new 1 to 2 star review rings the bell
 * and emails the owner even when nobody has the Inbox open.
 */
import { alertLowReviews } from '../alerts'
import { withRestaurant } from '../data/restaurants'
import { getStore } from '../data/store'
import { HttpError } from '../google/oauth'
import { googleReviews, type LiveReview } from '../google/reviews'
import { ReconnectError } from '../platforms/tokens'

type Reader = (restaurantId: string, externalAccountId: string) => Promise<LiveReview[]>

export async function refreshReviewsEverywhere({ read = googleReviews }: { read?: Reader } = {}) {
  const ids = await (await getStore()).listRestaurants()
  let low = 0
  for (const id of ids) {
    try {
      low += await refreshReviews(id, { read })
    } catch (e) {
      console.error(`[reviews] ${id}:`, e instanceof Error ? e.message : e)
    }
  }
  if (low) console.log(`[reviews] ${low} new low review(s) across ${ids.length} restaurant(s)`)
  return low
}

/** Reads one restaurant's locations; returns how many new low reviews it found. */
export async function refreshReviews(restaurantId: string, { read = googleReviews }: { read?: Reader } = {}): Promise<number> {
  const places = await withRestaurant(restaurantId, (core) => core.liveReviewAccounts())
  if (!places.length) return 0
  const got: { accountId: string; name: string; list: LiveReview[] }[] = []
  const expired = new Set<string>()
  for (const p of places) {
    try {
      got.push({ accountId: p.accountId, name: p.name, list: await read(restaurantId, p.externalAccountId) })
    } catch (e) {
      // A dead sign-in marks the location as needing to be reconnected; anything else waits for the next run.
      if (e instanceof ReconnectError || (e instanceof HttpError && e.status === 401)) expired.add(p.accountId)
      else console.warn(`[reviews] ${restaurantId} ${p.name}: ${e instanceof Error ? e.message : e}`)
    }
  }
  if (!got.length && !expired.size) return 0
  const found = await withRestaurant(restaurantId, (core) => {
    expired.forEach((id) => core.markAccountExpired(id))
    return got.map((g) => ({ name: g.name, low: core.mergeLiveComments(null, g.accountId, g.list).low }))
  })
  let n = 0
  for (const f of found) {
    n += f.low.length
    await alertLowReviews(restaurantId, f.name, f.low)
  }
  return n
}
