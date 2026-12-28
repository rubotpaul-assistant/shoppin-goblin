import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  expect,
  test,
  type FrameLocator,
  type Page,
  type TestInfo,
} from "@playwright/test";

import { histories } from "./fixtures/dashboard-histories";
import samples from "./fixtures/dashboard-samples.json";

/*
 * The dashboard page in a real browser, inside a stand-in for a chat that
 * supports MCP Apps. Every goblin serves this same page, so every goblin's
 * made-up sample is drawn here. None of it touches our own web application.
 */

interface RpcMessage {
  readonly id?: number;
  readonly method?: string;
  readonly params?: {
    readonly height?: number;
    readonly [key: string]: unknown;
  };
}

interface Chat {
  /** Every message the page sent, in order. */
  readonly heard: RpcMessage[];
  goFullscreen(): void;
  setHeight(height: number): void;
}

type ChatWindow = Window & { readonly chat: Chat };

interface ChatSetup {
  readonly html: string;
  readonly result: object;
  readonly theme: Theme;
  readonly history?: object;
}

type Theme = "light" | "dark";

const PAGE_HTML = readFileSync(
  resolve("dashboard/goblin-dashboard.html"),
  "utf8",
);
const GOBLINS = Object.values(samples);
const THEMES = ["light", "dark"] as const;
const CARD_WIDTHS = [330, 390];
const PHONE = { width: 390, height: 844 };
const MINIMUM_TAP = 44;
/** Something that only the goblin's history says, and says once. */
const HISTORY_WORDS = {
  macro: "Each dot is a day",
  iron: "Each dot is a workout",
  habit: "A bigger bubble means more",
  mood: "Press a week and the circles",
  gumption: "Nerves go from 0 to 4",
  freedom: "A year of moments",
  shoppin: "Grouped by the month",
};

for (const sample of GOBLINS) {
  for (const theme of THEMES) {
    for (const width of CARD_WIDTHS) {
      test(`${sample.goblin} card fits a ${theme} chat at ${width}px`, async ({
        page,
      }, testInfo) => {
        const requests = watchRequests(page);
        await page.setViewportSize({ width, height: PHONE.height });
        const card = await openCard(page, sample, theme);

        await expect(
          card.locator(".hero").getByText(sample.main.value, { exact: true }),
        ).toBeVisible();
        await expectNoSidewaysOverflow(card, width);
        await expectNothingScrolls(card);
        await expectEasyButtons(card, 2);
        const picture = `${sample.goblin}-card-${width}-${theme}.png`;
        await attachPicture(page, testInfo, picture);

        await card
          .getByRole("button", { name: sample.action.label, exact: true })
          .click();
        await expect
          .poll(() => paramsOf(page, "ui/message"))
          .toEqual([
            {
              role: "user",
              content: [{ type: "text", text: sample.action.say }],
            },
          ]);
        expect(requests).toEqual([]);
      });
    }

    test(`${sample.goblin} opens as a full ${theme} page`, async ({
      page,
    }, testInfo) => {
      const requests = watchRequests(page);
      await page.setViewportSize(PHONE);
      const card = await openCard(page, sample, theme);

      await card.getByRole("button", { name: "Open", exact: true }).click();
      await expect
        .poll(() => paramsOf(page, "ui/request-display-mode"))
        .toEqual([{ mode: "fullscreen" }]);
      await page.evaluate(() =>
        (window as unknown as ChatWindow).chat.goFullscreen(),
      );

      await expect(card.locator("#app.page")).toBeVisible();
      // Mood's page says its number above the circles.
      const { value, label } = sample.main;
      const said = sample.goblin === "mood" ? `${value} ${label}` : value;
      await expect(
        card.locator(".sky").getByText(said, { exact: true }),
      ).toBeVisible();
      await expectNoSidewaysOverflow(card, PHONE.width);
      await expectEasyButtons(card, 2);
      await attachPicture(page, testInfo, `${sample.goblin}-page-${theme}.png`);
      expect(requests).toEqual([]);
    });
  }
}

for (const goblin of Object.keys(histories) as (keyof typeof histories)[]) {
  for (const theme of THEMES) {
    test(`${goblin} draws its history on a ${theme} phone`, async ({
      page,
    }, testInfo) => {
      const requests = watchRequests(page);
      const card = await openHistory(page, histories[goblin], theme);

      await expect(card.getByText(HISTORY_WORDS[goblin])).toBeVisible();
      await expectNoSidewaysOverflow(card, PHONE.width);
      await expectEasyButtons(card, 20);
      await attachPicture(page, testInfo, `${goblin}-history-${theme}.png`);
      await expect
        .poll(() => paramsOf(page, "tools/call"))
        .toEqual([
          { name: expect.stringMatching(/_show_history$/u), arguments: {} },
        ]);
      expect(requests).toEqual([]);
    });
  }
}

test("a card asks for no history until it is opened", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openCard(page, samples.macro, "light", histories.macro);
  expect(await paramsOf(page, "tools/call")).toEqual([]);
});

test("a line shows, hides and is read with the slider", async ({ page }) => {
  const card = await openHistory(page, histories.macro, "light");
  const strips = card.locator(".strip");
  await expect(strips).toHaveCount(2);

  const fiber = card.locator(".chips").getByRole("button", { name: "Fiber" });
  await fiber.click();
  await expect(strips).toHaveCount(3);
  await expect(fiber).toBeFocused();
  await expectNoSidewaysOverflow(card, PHONE.width);

  const slider = card.getByRole("slider");
  const newest = await slider.getAttribute("aria-valuetext");
  await slider.press("ArrowLeft");
  await expect(slider).toBeFocused();
  await expect(slider).not.toHaveAttribute("aria-valuetext", newest ?? "");

  for (const range of ["3 months", "Year"]) {
    await card.getByRole("button", { name: range, exact: true }).click();
    await expectNoSidewaysOverflow(card, PHONE.width);
  }
});

test("a finger on the graph moves every line to the same day", async ({
  page,
}) => {
  const card = await openHistory(page, histories.macro, "light");
  const words = card.locator("[data-when]");
  const before = await words.textContent();
  const plot = card.locator("[data-plot]").first();
  await plot.scrollIntoViewIfNeeded();
  const box = await plot.boundingBox();
  const [x, y] = [(box?.x ?? 0) + 200, (box?.y ?? 0) + 30];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 60, y);
  const middle = await words.textContent();
  await page.mouse.move(x - 150, y);
  const end = await words.textContent();
  await page.mouse.up();
  expect(new Set([before, middle, end]).size).toBe(3);
});

test("Mood fills the screen and turns back a week", async ({ page }) => {
  const card = await openHistory(page, histories.mood, "light");
  const circles = card.locator('.big [role="img"] .rim');
  const widths = await circles.evaluateAll((all) =>
    all.map((circle) => circle.getBoundingClientRect().width),
  );
  expect(Math.min(...widths)).toBeGreaterThan(PHONE.width / 2);

  await card.getByRole("button", { name: "Earlier" }).click();
  await expect(card.locator(".steps")).toContainText("8 check-ins");
  // Letters stay inside the bubble they name, however long the word is.
  const spills = await card.locator(".big text").evaluateAll((all) =>
    all
      .filter((words) => {
        // A shade's name comes after its number, and that after its bubble.
        const bubble =
          words.getAttribute("font-weight") === "600"
            ? words.previousElementSibling?.previousElementSibling
            : words.parentElement?.querySelector(".rim");
        const [inner, outer] = [words, bubble].map((part) =>
          part?.getBoundingClientRect(),
        );
        return (
          !inner ||
          !outer ||
          inner.left < outer.left ||
          inner.right > outer.right
        );
      })
      .map((words) => words.textContent),
  );
  expect(spills).toEqual([]);
});

/** Put the page in a chat, and wait until the chat has sized its card. */
async function openCard(
  page: Page,
  result: object,
  theme: Theme,
  history?: object,
): Promise<FrameLocator> {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
  await page.setContent(
    '<!doctype html><title>Chat</title><body style="margin: 0"></body>',
  );
  await page.evaluate(startChat, { html: PAGE_HTML, result, theme, history });
  const card = page.frameLocator("iframe");
  await expect(card.locator("#app.card")).toBeVisible();
  await card.locator("html").evaluate(async () => {
    await document.fonts.ready;
  });
  await expectFrameToFit(page, card);
  return card;
}

/** Open a goblin's full page, and wait for its history. */
async function openHistory(
  page: Page,
  history: { goblin: string },
  theme: Theme,
): Promise<FrameLocator> {
  await page.setViewportSize(PHONE);
  const sample = GOBLINS.find(({ goblin }) => goblin === history.goblin);
  const card = await openCard(page, sample ?? {}, theme, history);
  await page.evaluate(() =>
    (window as unknown as ChatWindow).chat.goFullscreen(),
  );
  await expect(card.locator("#app.page")).toBeVisible();
  await expect(card.getByText("Getting your history")).toHaveCount(0);
  await expect(card.getByText("history didn’t load")).toHaveCount(0);
  return card;
}

/** The chat's side of MCP Apps (2026-01-26). It runs in the browser. */
function startChat({ html, result, theme, history }: ChatSetup): void {
  const frame = document.createElement("iframe");
  frame.title = "Dashboard";
  frame.setAttribute("sandbox", "allow-scripts");
  frame.style.cssText = "display: block; width: 100%; border: 0";
  const setHeight = (height: number) => {
    frame.style.height = `${height}px`;
  };

  let fullscreen = false;
  const heard: RpcMessage[] = [];
  const post = (message: object) =>
    frame.contentWindow?.postMessage({ jsonrpc: "2.0", ...message }, "*");
  const answers = new Map<string | undefined, object>([
    [
      "ui/initialize",
      {
        protocolVersion: "2026-01-26",
        hostInfo: { name: "test", version: "1" },
        hostCapabilities: {
          message: {},
          openLinks: {},
          ...(history && { serverTools: {} }),
        },
        hostContext: {
          theme,
          displayMode: "inline",
          availableDisplayModes: ["inline", "fullscreen"],
        },
      },
    ],
    ["ui/message", {}],
    ["ui/request-display-mode", { mode: "fullscreen" }],
  ]);
  if (history) {
    answers.set("tools/call", { content: [], structuredContent: history });
  }

  window.addEventListener("message", (event: MessageEvent<RpcMessage>) => {
    if (event.source !== frame.contentWindow) {
      return;
    }
    const { id, method, params } = event.data;
    heard.push(event.data);
    if (id !== undefined) {
      const answer = answers.get(method);
      post(
        answer === undefined
          ? { id, error: { code: -32601, message: "Method not found" } }
          : { id, result: answer },
      );
    } else if (method === "ui/notifications/initialized") {
      post({
        method: "ui/notifications/tool-result",
        params: { content: [], structuredContent: result },
      });
    } else if (
      method === "ui/notifications/size-changed" &&
      params?.height !== undefined &&
      !fullscreen
    ) {
      setHeight(params.height);
    }
  });

  const chat: Chat = {
    heard,
    goFullscreen() {
      fullscreen = true;
      setHeight(window.innerHeight);
      post({
        method: "ui/notifications/host-context-changed",
        params: { displayMode: "fullscreen" },
      });
    },
    setHeight,
  };
  Object.assign(window, { chat });
  frame.srcdoc = html;
  document.body.append(frame);
}

/** What the page sent with each message of one kind. */
function paramsOf(page: Page, method: string): Promise<unknown[]> {
  return page.evaluate(
    (wanted) =>
      (window as unknown as ChatWindow).chat.heard
        .filter((message) => message.method === wanted)
        .map((message) => message.params),
    method,
  );
}

/** Note anything the page tries to load. Its fonts are inlined as data. */
function watchRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (request) => {
    if (!/^(?:about|data):/u.test(request.url())) {
      seen.push(request.url());
    }
  });
  page.on("websocket", (socket) => seen.push(socket.url()));
  return seen;
}

/** The chat has given the card exactly the height it asked for. */
async function expectFrameToFit(page: Page, card: FrameLocator): Promise<void> {
  await expect
    .poll(async () => {
      const frame = await page.locator("iframe").boundingBox();
      const drawn = await card.locator("#app").boundingBox();
      return Math.abs((frame?.height ?? 0) - (drawn?.height ?? Infinity));
    })
    .toBeLessThanOrEqual(1);
}

/** The card clips what sticks out, so look at each part and not only the page. */
async function expectNoSidewaysOverflow(
  card: FrameLocator,
  width: number,
): Promise<void> {
  const found = await card.locator("#app").evaluate((app) => {
    const parts = app.querySelectorAll(
      "h1, p, b, span:not(.hidden), li, button, summary, svg",
    );
    return {
      pageWidth: document.documentElement.scrollWidth,
      appWidth: app.scrollWidth,
      outside: [...parts]
        // Wide drawings slide sideways in a box of their own.
        .filter((part) => !part.closest(".over"))
        .filter((part) => {
          const { left, right } = part.getBoundingClientRect();
          return left < -0.5 || right > window.innerWidth + 0.5;
        })
        .map((part) => part.outerHTML.slice(0, 80)),
    };
  });
  expect(found).toEqual({ pageWidth: width, appWidth: width, outside: [] });
}

async function expectNothingScrolls(card: FrameLocator): Promise<void> {
  const scrolling = await card.locator("html").evaluate((root) => {
    const parts = [...root.querySelectorAll("*")].filter((part) => {
      const { overflowX, overflowY } = getComputedStyle(part);
      const scrolls = (overflow: string) => /auto|scroll/u.test(overflow);
      return (
        (scrolls(overflowX) && part.scrollWidth > part.clientWidth) ||
        (scrolls(overflowY) && part.scrollHeight > part.clientHeight)
      );
    });
    return {
      page: root.scrollHeight > root.clientHeight,
      parts: parts.map((part) => part.outerHTML.slice(0, 80)),
    };
  });
  expect(scrolling).toEqual({ page: false, parts: [] });
}

async function expectEasyButtons(
  card: FrameLocator,
  most: number,
): Promise<void> {
  const buttons = card.locator("button:visible");
  const heights = await buttons.evaluateAll((all) =>
    all.map((button) => button.getBoundingClientRect().height),
  );
  expect(heights.length).toBeGreaterThan(0);
  expect(heights.length).toBeLessThanOrEqual(most);
  for (const height of heights) {
    // Layout works in 64ths of a pixel, so allow for that rounding alone.
    expect(height).toBeGreaterThan(MINIMUM_TAP - 1 / 32);
  }
}

/** Keep the whole drawing, also where a full page runs past the screen. */
async function attachPicture(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  const height = await page
    .frameLocator("iframe")
    .locator("#app")
    .evaluate((app) => Math.ceil(app.getBoundingClientRect().height));
  await page.evaluate(
    (wanted) => (window as unknown as ChatWindow).chat.setHeight(wanted),
    height,
  );
  const body = await page
    .locator("iframe")
    .screenshot({ path: testInfo.outputPath(name) });
  await testInfo.attach(name, { body, contentType: "image/png" });
}
