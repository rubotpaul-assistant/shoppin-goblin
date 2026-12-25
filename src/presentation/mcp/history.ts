/**
 * The Shoppin' history: a year of things let go or put away, by title. The
 * dashboard page asks for it when a person opens their history.
 *
 * The title is the only thing of the person's that may leave here. SettledItem
 * holds nothing else they wrote, so a note or a link can't slip in by mistake.
 */
import type { SettledItem } from "../../application/item-repository";

export const HISTORY_DESCRIPTION = [
  "The past year of wishlist items let go or put away, for the dashboard page:",
  "each one's title and when it last changed. The day it was decided isn't kept.",
].join(" ");
export const HISTORY_SUMMARY = "History for the dashboard page.";

const MOST_ITEMS = 200;
const LONGEST_TITLE = 48;
/** Rejected means decided against; archived only means out of the way. */
const HOW = { rejected: "let go", archived: "put away" } as const;

/** Lays out settled items, given newest first. */
export function buildHistory(settled: readonly SettledItem[]) {
  const letGo = settled.filter(({ status }) => status === "rejected").length;
  return {
    version: 1,
    goblin: "shoppin",
    kind: "decided",
    sums: { let_go: letGo, put_away: settled.length - letGo },
    items: settled.slice(0, MOST_ITEMS).map((item) => ({
      title: shorten(item.title),
      how: HOW[item.status],
      at: item.updatedAt,
    })),
    total: settled.length,
  };
}

/** Makes a title fit one row, cutting a long one at a word. */
function shorten(title: string): string {
  const whole = title.replace(/\s+/gu, " ");
  const letters = Array.from(whole);
  if (letters.length <= LONGEST_TITLE) {
    return whole;
  }
  const start = letters.slice(0, LONGEST_TITLE).join("");
  const words = start.slice(0, Math.max(0, start.lastIndexOf(" ")));
  return `${words || letters.slice(0, LONGEST_TITLE - 1).join("")}…`;
}
