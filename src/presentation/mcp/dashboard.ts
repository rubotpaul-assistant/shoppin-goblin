/**
 * The Shoppin' dashboard: how the wishlist stands, drawn as a card in the chat.
 *
 * dashboard/goblin-dashboard.html is an exact copy of the page built in
 * workshop-dashboard/ in Geoffe-Ga/geoffe-gallinger. Change it there, then copy
 * it here.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { StatusCounts } from "../../application/item-repository";

export const DASHBOARD_LINK =
  "https://geoffe-gallinger.com/workshop/shoppin-goblin/dashboard/";
export const PAGE_URI = "ui://shoppin-goblin/dashboard.html";
export const PAGE_TYPE = "text/html;profile=mcp-app";
export const DASHBOARD_DESCRIPTION = [
  "Show the Shoppin' dashboard: how many things are on the wishlist, and how",
  "many are being thought over, waiting or ready to decide. Call this when the",
  "person asks to see, open, check on or link it, or asks where their wishlist",
  "stands. You may also offer it once in a conversation, in one short sentence,",
  "after an item is added. Wait for a yes, and drop it after a no. Never use it",
  "to encourage buying. If the chat can't draw the card, give the one-line",
  "summary and the link from the result. When the card shows, don't repeat it in",
  "words.",
].join(" ");

// Three folders up is the repository root from src/ and from the built dist/,
// and /app in the Docker image.
const PAGE_PATH = join(__dirname, "../../../dashboard/goblin-dashboard.html");

export function readDashboardPage(): string {
  return readFileSync(PAGE_PATH, "utf8");
}

/** What the page draws. It holds counts only, never anything about an item. */
export function buildDashboard(counts: StatusCounts) {
  const { onList, thinking, waiting, ready } = tally(counts);
  const empty = onList === 0;
  return {
    version: 1,
    goblin: "shoppin",
    empty,
    main: empty ? null : { value: display(onList), label: "on the list" },
    line: empty ? "Nothing on the list yet" : readyLine(ready),
    bubbles: empty
      ? []
      : [
          { glyph: "think", value: display(thinking), label: "thinking" },
          { glyph: "wait", value: display(waiting), label: "waiting" },
          { glyph: "bag", value: display(ready), label: "ready" },
        ],
    action: {
      label: "Add something",
      say: "I'd like to add something to my wishlist.",
    },
    link: DASHBOARD_LINK,
  };
}

/** The same in one line, for a chat that can't draw the card. */
export function summarizeDashboard(counts: StatusCounts): string {
  return `${standing(counts)} Dashboard: ${DASHBOARD_LINK}`;
}

function standing(counts: StatusCounts): string {
  const { onList, ready } = tally(counts);
  if (onList === 0) {
    return "Nothing on the list yet.";
  }
  const things = `${display(onList)} ${onList === 1 ? "thing" : "things"}`;
  const decisions =
    ready === 0
      ? "nothing needs deciding"
      : `${display(ready)} ready to decide`;
  return `${things} on the list, ${decisions}.`;
}

/** Purchased, rejected and archived items are settled, so they don't count. */
function tally(counts: StatusCounts) {
  const thinking = counts.considering + counts.researching;
  const { waiting, ready } = counts;
  return { onList: thinking + waiting + ready, thinking, waiting, ready };
}

function readyLine(ready: number): string {
  if (ready === 0) {
    return "Nothing needs deciding";
  }
  return ready === 1
    ? "One is ready to decide"
    : `${display(ready)} are ready to decide`;
}

function display(count: number): string {
  return count.toLocaleString("en-US");
}
