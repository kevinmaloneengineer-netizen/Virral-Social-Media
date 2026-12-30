/**
 * Alerts for new low (1 to 2 star) Google reviews. The bell notice is added where the review joins
 * the Inbox (mergeLiveComments); this sends the email, set up by the host (host.mjs) when mail works.
 * Called both by the background review read (jobs/refreshReviews.ts) and when the Inbox reads them
 * first, so each new review is mailed once, wherever it was first seen.
 */
export type LowReview = { id: string; author: string; rating: number; text: string; at: string }
type Sender = (restaurantId: string, place: string, reviews: LowReview[]) => Promise<void>

let sender: Sender | null = null
export function setLowReviewMailer(fn: Sender | null) {
  sender = fn
}

export async function alertLowReviews(restaurantId: string, place: string, reviews: LowReview[]) {
  if (!sender || !reviews.length) return
  try {
    await sender(restaurantId, place, reviews)
  } catch (e) {
    console.error(`[reviews] ${restaurantId}: alert mail failed:`, e instanceof Error ? e.message : e)
  }
}
