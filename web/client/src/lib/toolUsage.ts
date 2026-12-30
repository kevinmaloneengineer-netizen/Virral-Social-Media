import { skillByType } from "./constants.js";

/**
 * The tools this person runs most, from their recent runs (the last 200 the app keeps loaded):
 * skill ids, most runs first, the latest run breaking a tie. Watch jobs count for their tool.
 */
export function topTools(jobs: { type: string; createdAt: string }[], limit = 4): string[] {
  const by = new Map<string, { n: number; last: string }>();
  for (const j of jobs) {
    const id = skillByType(j.type)?.id;
    if (!id) continue;
    const row = by.get(id) ?? { n: 0, last: "" };
    row.n++;
    if (j.createdAt > row.last) row.last = j.createdAt;
    by.set(id, row);
  }
  return [...by.entries()]
    .sort((a, b) => b[1].n - a[1].n || b[1].last.localeCompare(a[1].last))
    .slice(0, limit)
    .map(([id]) => id);
}
