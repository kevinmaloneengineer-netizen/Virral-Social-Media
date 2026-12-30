import { useEffect, useState } from "react";
import { api } from "./api.ts";

/** Credits each run type takes (server/billing.mjs CREDIT_COST); a type not listed takes 1. */
export type CostTable = Record<string, number>;

// Fetched once per page load. null: the account isn't metered (admin, staff), so no prices show.
let costs: Promise<CostTable | null> | undefined;
export const loadCosts = () => (costs ??= api("/billing").then((d: { metered?: boolean; costs?: CostTable }) => (d.metered ? (d.costs ?? null) : null), () => null));

/** The cost table, or null while loading and for accounts that aren't metered. */
export function useCreditCosts() {
  const [table, setTable] = useState<CostTable | null>(null);
  useEffect(() => {
    let alive = true;
    loadCosts().then((t) => alive && setTable(t));
    return () => {
      alive = false;
    };
  }, []);
  return table;
}

/** What one run of this tool takes: nothing for tools that don't run (Library, Calendar) or a combo (its steps pay). */
export const creditsFor = (table: CostTable | null, type?: string) => (table && type && type !== "combo" ? (table[type] ?? 1) : null);
export const creditLabel = (n: number) => `${n} credit${n === 1 ? "" : "s"}`;
