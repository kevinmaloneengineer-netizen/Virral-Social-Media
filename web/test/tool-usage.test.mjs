import { test } from "node:test";
import assert from "node:assert/strict";
import { topTools } from "../client/src/lib/toolUsage.ts";

test("go-to tools: most runs first, the latest run breaks a tie, competitor watches count for their tool", () => {
  const jobs = [
    { type: "write", createdAt: "2026-12-01T10:00:00Z" },
    { type: "write", createdAt: "2026-12-02T10:00:00Z" },
    { type: "maps", createdAt: "2026-12-03T10:00:00Z" },
    { type: "rating-watch", createdAt: "2026-12-04T10:00:00Z" }, // counts as Google Maps reviews
    { type: "image", createdAt: "2026-12-05T10:00:00Z" },
    { type: "campaign", createdAt: "2026-12-06T10:00:00Z" },
    { type: "no-such-tool", createdAt: "2026-12-07T10:00:00Z" },
  ];
  // write and maps both ran twice: maps ran last, so it leads.
  assert.deepEqual(topTools(jobs, 3), ["maps", "write", "campaign"]);
  assert.deepEqual(topTools([]), []);
});
