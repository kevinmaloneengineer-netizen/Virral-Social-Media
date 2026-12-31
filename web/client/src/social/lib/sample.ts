/**
 * Sample data for pages that have nothing real to show yet (mock UI): the demo restaurant from
 * the seed, built once in the browser. Nothing is saved; pages mark it as sample.
 */
import { addDays, format, startOfDay } from 'date-fns'
import type { AccountInsights, SocialAccount } from '@social/api/types'
import { createSeed, seeded, type Db } from '@social/api/mock/seed'

let db: Db | null = null
export const sample = (): Db => (db ??= createSeed())

/** Numbers for one sample channel over the last `days` days (same idea as the demo API). */
export function sampleInsights(account: SocialAccount, days: number): AccountInsights {
  const rand = seeded(account.id + days)
  const base = account.followers || 1800
  const today = startOfDay(new Date())
  const series = Array.from({ length: days }, (_, i) => {
    const date = addDays(today, i - days + 1)
    const weekend = [5, 6].includes(date.getDay()) ? 1.25 : 1
    const reach = Math.round(base * (0.04 + rand() * 0.05) * weekend * (rand() > 0.8 ? 1.8 : 1))
    return {
      date: format(date, 'yyyy-MM-dd'),
      reach,
      engagement: Math.round(reach * (0.05 + rand() * 0.05)),
      followers: Math.round(base - (days - i) * base * 0.0009 * (0.5 + rand())),
    }
  })
  const sum = (k: 'reach' | 'engagement') => series.reduce((a, p) => a + p[k], 0)
  return {
    accountId: account.id,
    rangeDays: days,
    followers: base,
    followersDelta: base - (series[0]?.followers ?? base),
    reach: sum('reach'),
    reachDelta: Math.round((rand() - 0.3) * 30),
    engagement: sum('engagement'),
    engagementDelta: Math.round((rand() - 0.35) * 40),
    postsPublished: Math.round(days / 3),
    series,
    source: 'sample',
  }
}
