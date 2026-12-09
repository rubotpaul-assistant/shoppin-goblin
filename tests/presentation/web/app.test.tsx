// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import type {
  CreateItem,
  ItemPatch,
  WishlistItem,
} from "../../../src/domain/wishlist-item";
import { WishlistApp } from "../../../src/presentation/web/app";
import {
  ItemDeletedError,
  type ItemApi,
} from "../../../src/presentation/web/api";

afterEach(cleanup);

describe("wishlist web app", () => {
  it("shows a calm empty state after loading", async () => {
    render(<WishlistApp api={new FakeItemApi()} />);

    expect(await screen.findByText("Room for one good idea")).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Shoppin' Goblin" }),
    ).toBeTruthy();
    expect(screen.getByLabelText("0 active items")).toBeTruthy();
  });

  it("keeps creation disabled until the initial list is authoritative", async () => {
    const api = new FakeItemApi();
    let releaseList = (): void => undefined;
    api.listGate = new Promise((resolve) => {
      releaseList = resolve;
    });
    render(<WishlistApp api={api} />);

    const editorFields = screen.getByLabelText(/Title/u).closest("fieldset");
    expect(editorFields).not.toBeNull();
    expect((editorFields as HTMLFieldSetElement).disabled).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "Add to wishlist",
        }) as HTMLButtonElement
      ).matches(":disabled"),
    ).toBe(true);

    await act(async () => {
      releaseList();
    });
    await screen.findByText("Room for one good idea");
    expect(
      (screen.getByLabelText(/Title/u) as HTMLInputElement).matches(
        ":disabled",
      ),
    ).toBe(false);
  });

  it("creates an item from the accessible editor", async () => {
    const api = new FakeItemApi();
    const user = userEvent.setup();
    render(<WishlistApp api={api} />);
    await screen.findByText("Room for one good idea");

    fireEvent.change(screen.getByLabelText(/Title/u), {
      target: { value: "Camp chair" },
    });
    fireEvent.change(screen.getByLabelText("Quantity"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByLabelText("Private notes"), {
      target: { value: "Packs small" },
    });
    await user.click(screen.getByRole("button", { name: "Add to wishlist" }));

    expect(
      await screen.findByRole("heading", { name: "Camp chair" }),
    ).toBeTruthy();
    expect(api.createCalls).toHaveLength(1);
    expect(api.createCalls[0]).toMatchObject({
      title: "Camp chair",
      desiredQuantity: 2,
      notes: "Packs small",
    });
  });

  it("saves a link through the dedicated accessible workflow", async () => {
    const api = new FakeItemApi();
    const user = userEvent.setup();
    render(<WishlistApp api={api} />);
    await screen.findByText("Room for one good idea");

    await user.type(
      screen.getByLabelText("Save a product link"),
      "https://example.test/item",
    );
    await user.click(screen.getByRole("button", { name: "Save link" }));

    expect(
      await screen.findByRole("heading", { name: "example.test" }),
    ).toBeTruthy();
    expect(api.saveLinkCalls).toEqual(["https://example.test/item"]);
    expect(
      await screen.findByText(
        /hostname fallback because metadata was unavailable/u,
      ),
    ).toBeTruthy();
  });

  it("locks conflicting interactions while a link save is pending", async () => {
    const api = new FakeItemApi([item({ title: "Camp chair" })]);
    let releaseSaveLink = (): void => undefined;
    api.saveLinkGate = new Promise((resolve) => {
      releaseSaveLink = resolve;
    });
    render(<WishlistApp api={api} />);
    await screen.findByRole("heading", { name: "Camp chair" });

    const linkInput = screen.getByLabelText("Save a product link");
    fireEvent.change(linkInput, {
      target: { value: "https://example.test/item" },
    });
    fireEvent.submit(linkInput.closest("form") as HTMLFormElement);
    await screen.findByRole("button", { name: "Checking link…" });

    expect(
      (screen.getByLabelText(/Title/u) as HTMLInputElement).matches(
        ":disabled",
      ),
    ).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "Edit Camp chair",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    await act(async () => {
      releaseSaveLink();
    });
    await screen.findByRole("heading", { name: "example.test" });
  });

  it("keeps a duplicate archived link out of the active wishlist", async () => {
    const api = new FakeItemApi();
    api.saveLinkResult = item({
      id: "item_archived",
      title: "Archived chair",
      sourceUrl: "https://example.test/item",
      status: "archived",
    });
    const user = userEvent.setup();
    render(<WishlistApp api={api} />);
    await screen.findByText("Room for one good idea");

    await user.type(
      screen.getByLabelText("Save a product link"),
      "https://example.test/item",
    );
    await user.click(screen.getByRole("button", { name: "Save link" }));

    expect(
      await screen.findByText("That link is already saved in your archived items."),
    ).toBeTruthy();
    expect(
      screen.queryByRole("heading", { name: "Archived chair" }),
    ).toBeNull();
  });

  it("loads an item into the editor and persists changes", async () => {
    const api = new FakeItemApi([item({ title: "Camp chair" })]);
    const user = userEvent.setup();
    render(<WishlistApp api={api} />);
    await screen.findByRole("heading", { name: "Camp chair" });

    await user.click(screen.getByRole("button", { name: "Edit Camp chair" }));
    const title = screen.getByLabelText(/Title/u);
    await user.clear(title);
    await user.type(title, "Trail chair");
    await user.selectOptions(screen.getByLabelText("Priority"), "high");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(
      await screen.findByRole("heading", { name: "Trail chair" }),
    ).toBeTruthy();
    expect(api.updateCalls).toEqual([
      {
        id: "item_one",
        patch: expect.objectContaining({
          title: "Trail chair",
          priority: "high",
        }),
      },
    ]);
  });

  it("locks conflicting editor interactions while a save is pending", async () => {
    const api = new FakeItemApi([
      item({ id: "item_one", title: "Camp chair" }),
      item({ id: "item_two", title: "Trail mug" }),
    ]);
    let releaseUpdate = (): void => undefined;
    api.updateGate = new Promise((resolve) => {
      releaseUpdate = resolve;
    });
    const user = userEvent.setup();
    render(<WishlistApp api={api} />);
    await screen.findByRole("heading", { name: "Camp chair" });

    await user.click(screen.getByRole("button", { name: "Edit Camp chair" }));
    const title = screen.getByLabelText(/Title/u) as HTMLInputElement;
    await user.clear(title);
    await user.type(title, "Patio chair");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(title.matches(":disabled")).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "Edit Trail mug",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    await act(async () => {
      releaseUpdate();
    });
    expect(
      await screen.findByRole("heading", { name: "Patio chair" }),
    ).toBeTruthy();
  });

  it("archives and deletes items without leaving stale cards", async () => {
    const api = new FakeItemApi([
      item({ id: "item_one", title: "Camp chair" }),
      item({ id: "item_two", title: "Trail mug" }),
    ]);
    const user = userEvent.setup();
    render(<WishlistApp api={api} />);
    await screen.findByRole("heading", { name: "Camp chair" });

    await user.click(
      screen.getByRole("button", { name: "Archive Camp chair" }),
    );
    await screen.findByLabelText("1 active items");
    await user.click(screen.getByRole("button", { name: "Delete Trail mug" }));

    expect(await screen.findByText("Room for one good idea")).toBeTruthy();
    expect(api.archiveCalls).toEqual(["item_one"]);
    expect(api.deleteCalls).toEqual(["item_two"]);
  });

  it("clears the editor when its active item is archived", async () => {
    const api = new FakeItemApi([item({ title: "Camp chair" })]);
    const user = userEvent.setup();
    render(<WishlistApp api={api} />);
    await screen.findByRole("heading", { name: "Camp chair" });

    await user.click(screen.getByRole("button", { name: "Edit Camp chair" }));
    await user.click(
      screen.getByRole("button", { name: "Archive Camp chair" }),
    );

    expect(await screen.findByText("Room for one good idea")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Add to wishlist" }),
    ).toBeTruthy();
  });

  it.each(["archive", "delete"] as const)(
    "preserves a newer draft when a pending %s completes",
    async (operation) => {
      const api = new FakeItemApi([
        item({ id: "item_one", title: "Camp chair" }),
        item({ id: "item_two", title: "Trail mug" }),
      ]);
      let releaseAction = (): void => undefined;
      const gate = new Promise<void>((resolve) => {
        releaseAction = resolve;
      });
      if (operation === "archive") {
        api.archiveGate = gate;
      } else {
        api.deleteGate = gate;
      }
      const user = userEvent.setup();
      render(<WishlistApp api={api} />);
      await screen.findByRole("heading", { name: "Camp chair" });

      await user.click(screen.getByRole("button", { name: `Edit Camp chair` }));
      await user.click(
        screen.getByRole("button", {
          name: `${sentenceCaseForTest(operation)} Camp chair`,
        }),
      );
      await user.click(screen.getByRole("button", { name: "Edit Trail mug" }));
      const title = screen.getByLabelText(/Title/u) as HTMLInputElement;
      await user.clear(title);
      await user.type(title, "Commuter mug");

      await act(async () => {
        releaseAction();
      });

      expect(title.value).toBe("Commuter mug");
      expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
    },
  );

  it("announces a safe service error and keeps the draft", async () => {
    const api = new FakeItemApi();
    api.createError = new Error("Title is already on your wishlist.");
    const user = userEvent.setup();
    render(<WishlistApp api={api} />);
    await screen.findByText("Room for one good idea");

    await user.type(screen.getByLabelText(/Title/u), "Camp chair");
    await user.click(screen.getByRole("button", { name: "Add to wishlist" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Title is already on your wishlist.",
    );
    expect((screen.getByLabelText(/Title/u) as HTMLInputElement).value).toBe(
      "Camp chair",
    );
  });

  it("announces load and item-action failures", async () => {
    const loadFailure = new FakeItemApi();
    loadFailure.listError = "Local database unavailable.";
    const firstRender = render(<WishlistApp api={loadFailure} />);

    expect(await screen.findByRole("alert")).toBeTruthy();
    firstRender.unmount();

    const actionFailure = new FakeItemApi([item({ title: "Camp chair" })]);
    actionFailure.archiveError = new Error("Archive failed safely.");
    const user = userEvent.setup();
    render(<WishlistApp api={actionFailure} />);
    await screen.findByRole("heading", { name: "Camp chair" });

    await user.click(
      screen.getByRole("button", { name: "Archive Camp chair" }),
    );

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Archive failed safely.",
    );
  });

  it("removes an item when a retry returns its deletion receipt", async () => {
    const api = new FakeItemApi([item({ title: "Camp chair" })]);
    api.updateError = new ItemDeletedError("item_one");
    const user = userEvent.setup();
    render(<WishlistApp api={api} />);
    await screen.findByRole("heading", { name: "Camp chair" });

    await user.click(screen.getByRole("button", { name: "Edit Camp chair" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText("Room for one good idea")).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "deleted by another client",
    );
  });

  it("validates a blank title and can cancel editing", async () => {
    const api = new FakeItemApi([item({ title: "Camp chair" })]);
    const user = userEvent.setup();
    render(<WishlistApp api={api} />);
    await screen.findByRole("heading", { name: "Camp chair" });

    const form = screen
      .getByRole("button", { name: "Add to wishlist" })
      .closest("form");
    if (form === null) {
      throw new Error("Expected editor form");
    }
    fireEvent.submit(form);
    expect(await screen.findByRole("alert")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Edit Camp chair" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      screen.getByRole("button", { name: "Add to wishlist" }),
    ).toBeTruthy();
  });

  it("edits optional fields and clears an active edit when deleted", async () => {
    const api = new FakeItemApi([
      item({
        title: "Camp chair",
        description: "Low and sturdy",
        category: "Outdoors",
        imageUrl: "https://example.test/chair.jpg",
        sourceUrl: "https://example.test/chair",
        notes: "Try in person",
        personalRating: 3,
        tags: ["home, office", "summer"],
      }),
    ]);
    const user = userEvent.setup();
    render(<WishlistApp api={api} />);
    await screen.findByText("Low and sturdy");

    await user.click(screen.getByRole("button", { name: "Edit Camp chair" }));
    expect(
      (screen.getByLabelText("Personal rating") as HTMLSelectElement).value,
    ).toBe("3");
    expect(
      (screen.getByLabelText("Image link") as HTMLInputElement).value,
    ).toBe("https://example.test/chair.jpg");
    expect(
      (screen.getByRole("textbox", { name: /Tags/u }) as HTMLTextAreaElement)
        .value,
    ).toBe("home, office\nsummer");
    await user.clear(screen.getByLabelText(/Title/u));
    await user.type(screen.getByLabelText(/Title/u), "Trail chair");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(api.updateCalls[0]?.patch.tags).toEqual(["home, office", "summer"]);
    await user.click(screen.getByRole("button", { name: "Edit Trail chair" }));
    await user.click(
      screen.getByRole("button", { name: "Delete Trail chair" }),
    );

    expect(await screen.findByText("Room for one good idea")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Add to wishlist" }),
    ).toBeTruthy();
  });
});

class FakeItemApi implements ItemApi {
  public readonly saveLinkCalls: string[] = [];
  public readonly createCalls: CreateItem[] = [];
  public readonly updateCalls: { id: string; patch: ItemPatch }[] = [];
  public readonly archiveCalls: string[] = [];
  public readonly deleteCalls: string[] = [];
  public createError: Error | null = null;
  public listError: unknown = null;
  public listGate: Promise<void> | null = null;
  public archiveError: Error | null = null;
  public archiveGate: Promise<void> | null = null;
  public deleteGate: Promise<void> | null = null;
  public updateGate: Promise<void> | null = null;
  public saveLinkGate: Promise<void> | null = null;
  public saveLinkResult: WishlistItem | null = null;
  public updateError: Error | null = null;

  public constructor(private items: WishlistItem[] = []) {}

  public async list(): Promise<WishlistItem[]> {
    await this.listGate;
    if (this.listError !== null) {
      throw this.listError;
    }
    return [...this.items];
  }

  public async create(input: CreateItem): Promise<WishlistItem> {
    if (this.createError !== null) {
      throw this.createError;
    }
    this.createCalls.push(input);
    const created = item({ ...input, id: "item_created" });
    this.items.push(created);
    return created;
  }

  public async saveLink(sourceUrl: string): Promise<WishlistItem> {
    await this.saveLinkGate;
    this.saveLinkCalls.push(sourceUrl);
    if (this.saveLinkResult !== null) {
      return this.saveLinkResult;
    }
    const normalizedUrl = new URL(sourceUrl).toString();
    const created = item({
      id: "item_link",
      title: new URL(normalizedUrl).hostname,
      sourceUrl: normalizedUrl,
      linkProvenance: {
        normalizedUrl,
        finalUrl: null,
        retrievalStatus: "failed",
        failureCode: "NETWORK_FAILURE",
        retrievedAt: "2026-12-09T12:00:00.000Z",
        fieldSources: {
          title: "fallback",
          description: "unavailable",
          imageUrl: "unavailable",
        },
      },
    });
    this.items.push(created);
    return created;
  }

  public async update(id: string, patch: ItemPatch): Promise<WishlistItem> {
    await this.updateGate;
    if (this.updateError !== null) {
      throw this.updateError;
    }
    this.updateCalls.push({ id, patch });
    const current = this.items.find((candidate) => candidate.id === id);
    if (current === undefined) {
      throw new Error("Missing fake item");
    }
    const updated = { ...current, ...patch };
    this.items = this.items.map((candidate) =>
      candidate.id === id ? updated : candidate,
    );
    return updated;
  }

  public async archive(id: string): Promise<WishlistItem> {
    await this.archiveGate;
    if (this.archiveError !== null) {
      throw this.archiveError;
    }
    this.archiveCalls.push(id);
    const current = this.items.find((candidate) => candidate.id === id);
    if (current === undefined) {
      throw new Error("Missing fake item");
    }
    return { ...current, status: "archived" };
  }

  public async delete(id: string): Promise<void> {
    await this.deleteGate;
    this.deleteCalls.push(id);
    this.items = this.items.filter((candidate) => candidate.id !== id);
  }
}

function sentenceCaseForTest(value: string): string {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

function item(overrides: Partial<WishlistItem> = {}): WishlistItem {
  return {
    id: "item_one",
    title: "Wishlist item",
    description: null,
    category: null,
    imageUrl: null,
    sourceUrl: null,
    notes: null,
    desiredQuantity: 1,
    priority: "normal",
    personalRating: null,
    tags: [],
    status: "considering",
    createdAt: "2026-12-09T12:00:00.000Z",
    updatedAt: "2026-12-09T12:00:00.000Z",
    ...overrides,
  };
}
