import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
} from "react";

import {
  ITEM_PRIORITIES,
  ITEM_STATUSES,
  type CreateItem,
  type ItemPatch,
  type WishlistItem,
} from "../../domain/wishlist-item";
import { ItemDeletedError, type ItemApi } from "./api";

const EDITABLE_STATUSES = ITEM_STATUSES.filter(
  (status) => status !== "purchased" && status !== "archived",
);

interface WishlistAppProperties {
  readonly api: ItemApi;
}

interface FormState {
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly imageUrl: string;
  readonly sourceUrl: string;
  readonly notes: string;
  readonly desiredQuantity: string;
  readonly priority: CreateItem["priority"];
  readonly personalRating: string;
  readonly tags: string;
  readonly status: CreateItem["status"];
}

const EMPTY_FORM: FormState = {
  title: "",
  description: "",
  category: "",
  imageUrl: "",
  sourceUrl: "",
  notes: "",
  desiredQuantity: "1",
  priority: "normal",
  personalRating: "",
  tags: "",
  status: "considering",
};

export function WishlistApp({ api }: WishlistAppProperties): ReactElement {
  const [items, setItems] = useState<WishlistItem[]>([]);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editingIdRef = useRef<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingLink, setSavingLink] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    api
      .list()
      .then((loadedItems) => {
        if (active) {
          setItems(loadedItems);
          setLoading(false);
        }
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(messageFor(reason));
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [api]);

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setError(null);
    setNotice("");
    const input = formToItem(form);
    if (input.title.length === 0) {
      setError("Give this wishlist item a title before saving it.");
      return;
    }
    setSaving(true);
    const operation =
      editingId === null
        ? api.create(input)
        : api.update(editingId, input as ItemPatch);
    operation
      .then((savedItem) => {
        setItems((current) => upsertItem(current, savedItem));
        clearEditor();
        setNotice(editingId === null ? "Item added." : "Changes saved.");
      })
      .catch((reason: unknown) => {
        if (reason instanceof ItemDeletedError) {
          setItems((current) =>
            current.filter((item) => item.id !== reason.itemId),
          );
          clearEditorFor(reason.itemId);
        }
        setError(messageFor(reason));
      })
      .finally(() => {
        setSaving(false);
      });
  }

  function submitLink(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setError(null);
    setNotice("");
    const sourceUrl = linkUrl.trim();
    if (sourceUrl.length === 0) {
      setError("Paste an HTTP or HTTPS link before saving it.");
      return;
    }
    setSavingLink(true);
    api
      .saveLink(sourceUrl)
      .then((savedItem) => {
        setItems((current) =>
          savedItem.status === "archived"
            ? current.filter((item) => item.id !== savedItem.id)
            : upsertItem(current, savedItem),
        );
        setLinkUrl("");
        if (savedItem.status === "archived") {
          setNotice("That link is already saved in your archived items.");
        } else {
          setNotice(
            savedItem.linkProvenance?.retrievalStatus === "failed"
              ? "Link saved with a hostname fallback because metadata was unavailable."
              : "Link saved.",
          );
        }
      })
      .catch((reason: unknown) => {
        setError(messageFor(reason));
      })
      .finally(() => {
        setSavingLink(false);
      });
  }

  function beginEdit(item: WishlistItem): void {
    editingIdRef.current = item.id;
    setEditingId(item.id);
    setForm(itemToForm(item));
    setError(null);
    setNotice(`Editing ${item.title}.`);
  }

  function cancelEdit(): void {
    clearEditor();
    setError(null);
    setNotice("Editing cancelled.");
  }

  function archive(item: WishlistItem): void {
    runItemAction(
      api.archive(item.id),
      () => {
        setItems((current) =>
          current.filter((candidate) => candidate.id !== item.id),
        );
        clearEditorFor(item.id);
        setNotice(`${item.title} archived.`);
      },
      setError,
    );
  }

  function remove(item: WishlistItem): void {
    runItemAction(
      api.delete(item.id),
      () => {
        setItems((current) =>
          current.filter((candidate) => candidate.id !== item.id),
        );
        clearEditorFor(item.id);
        setNotice(`${item.title} deleted.`);
      },
      setError,
    );
  }

  function clearEditor(): void {
    editingIdRef.current = null;
    setEditingId(null);
    setForm(EMPTY_FORM);
  }

  function clearEditorFor(itemId: string): void {
    if (editingIdRef.current === itemId) {
      clearEditor();
    }
  }

  return (
    <main className="shell">
      <header className="hero">
        <p className="eyebrow">Private · local-first · yours</p>
        <h1>Shoppin' Goblin</h1>
        <p className="lede">
          Keep the ideas worth considering. Buy only when the moment is right.
        </p>
      </header>

      <div className="workspace">
        <section className="editor" aria-labelledby="editor-heading">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Thoughtful finds</p>
              <h2 id="editor-heading">
                {editingId === null ? "Add an item" : "Edit item"}
              </h2>
            </div>
            {editingId !== null && (
              <button
                className="quiet"
                type="button"
                onClick={cancelEdit}
                disabled={saving || savingLink}
              >
                Cancel
              </button>
            )}
          </div>

          {error !== null && (
            <div className="alert alert-error" role="alert">
              <strong>That didn't save.</strong> {error}
            </div>
          )}
          <p className="sr-only" aria-live="polite">
            {notice}
          </p>

          {editingId === null && (
            <form className="link-import" onSubmit={submitLink}>
              <fieldset disabled={saving || savingLink || loading}>
                <label>
                  Save a product link
                  <input
                    name="shoppingLink"
                    type="url"
                    placeholder="https://"
                    value={linkUrl}
                    onChange={(event) => setLinkUrl(event.currentTarget.value)}
                  />
                </label>
                <button className="quiet" type="submit">
                  {savingLink ? "Checking link…" : "Save link"}
                </button>
              </fieldset>
            </form>
          )}

          <form onSubmit={submit}>
            <fieldset
              className="editor-fields"
              disabled={saving || savingLink || loading}
            >
              <label>
                Title <span aria-hidden="true">*</span>
                <input
                  name="title"
                  required
                  value={form.title}
                  onChange={(event) =>
                    setForm({ ...form, title: event.currentTarget.value })
                  }
                  autoComplete="off"
                />
              </label>

              <div className="field-pair">
                <label>
                  Category
                  <input
                    name="category"
                    value={form.category}
                    onChange={(event) =>
                      setForm({ ...form, category: event.currentTarget.value })
                    }
                    autoComplete="off"
                  />
                </label>
                <label>
                  Quantity
                  <input
                    name="desiredQuantity"
                    type="number"
                    min="1"
                    step="1"
                    required
                    value={form.desiredQuantity}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        desiredQuantity: event.currentTarget.value,
                      })
                    }
                  />
                </label>
              </div>

              <label>
                Description
                <textarea
                  name="description"
                  rows={2}
                  value={form.description}
                  onChange={(event) =>
                    setForm({ ...form, description: event.currentTarget.value })
                  }
                />
              </label>

              <div className="field-pair">
                <label>
                  Source link
                  <input
                    name="sourceUrl"
                    type="url"
                    placeholder="https://"
                    value={form.sourceUrl}
                    onChange={(event) =>
                      setForm({ ...form, sourceUrl: event.currentTarget.value })
                    }
                  />
                </label>
                <label>
                  Image link
                  <input
                    name="imageUrl"
                    type="url"
                    placeholder="https://"
                    value={form.imageUrl}
                    onChange={(event) =>
                      setForm({ ...form, imageUrl: event.currentTarget.value })
                    }
                  />
                </label>
              </div>

              <div className="field-pair">
                <label>
                  Priority
                  <select
                    name="priority"
                    value={form.priority}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        priority: event.currentTarget
                          .value as CreateItem["priority"],
                      })
                    }
                  >
                    {ITEM_PRIORITIES.map((priority) => (
                      <option key={priority} value={priority}>
                        {sentenceCase(priority)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Personal rating
                  <select
                    name="personalRating"
                    value={form.personalRating}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        personalRating: event.currentTarget.value,
                      })
                    }
                  >
                    <option value="">Not rated</option>
                    {[0, 1, 2, 3, 4].map((rating) => (
                      <option key={rating} value={rating}>
                        {rating}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {editingId !== null && (
                <label>
                  Status
                  <select
                    name="status"
                    value={form.status}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        status: event.currentTarget
                          .value as CreateItem["status"],
                      })
                    }
                  >
                    {EDITABLE_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {sentenceCase(status)}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label>
                Tags <span className="hint">One per line</span>
                <textarea
                  name="tags"
                  rows={2}
                  value={form.tags}
                  onChange={(event) =>
                    setForm({ ...form, tags: event.currentTarget.value })
                  }
                  autoComplete="off"
                />
              </label>

              <label>
                Private notes
                <textarea
                  name="notes"
                  rows={3}
                  value={form.notes}
                  onChange={(event) =>
                    setForm({ ...form, notes: event.currentTarget.value })
                  }
                />
              </label>

              <button
                className="primary"
                type="submit"
                disabled={saving || savingLink}
              >
                {saving
                  ? "Saving…"
                  : editingId === null
                    ? "Add to wishlist"
                    : "Save changes"}
              </button>
            </fieldset>
          </form>
        </section>

        <section
          className="wishlist"
          aria-labelledby="wishlist-heading"
          aria-busy={loading}
        >
          <div className="section-heading">
            <div>
              <p className="eyebrow">The shortlist</p>
              <h2 id="wishlist-heading">Your wishlist</h2>
            </div>
            <span className="count" aria-label={`${items.length} active items`}>
              {items.length}
            </span>
          </div>

          {loading ? (
            <p role="status">Gathering your wishlist…</p>
          ) : items.length === 0 ? (
            <div className="empty-state">
              <span aria-hidden="true">✦</span>
              <h3>Room for one good idea</h3>
              <p>Add something you want to remember. No urgency required.</p>
            </div>
          ) : (
            <div className="card-grid">
              {items.map((item) => (
                <article className="item-card" key={item.id}>
                  <div className="item-card-heading">
                    <div>
                      <span className={`badge priority-${item.priority}`}>
                        {sentenceCase(item.priority)}
                      </span>
                      <h3>{item.title}</h3>
                    </div>
                    <span className="quantity" aria-label="Desired quantity">
                      ×{item.desiredQuantity}
                    </span>
                  </div>
                  {item.description !== null && <p>{item.description}</p>}
                  <dl>
                    {item.category !== null && (
                      <>
                        <dt>Category</dt>
                        <dd>{item.category}</dd>
                      </>
                    )}
                    <dt>Status</dt>
                    <dd>{sentenceCase(item.status)}</dd>
                  </dl>
                  {item.tags.length > 0 && (
                    <ul className="tag-list" aria-label="Tags">
                      {item.tags.map((tag) => (
                        <li key={tag}>{tag}</li>
                      ))}
                    </ul>
                  )}
                  <div className="card-actions">
                    <button
                      type="button"
                      className="quiet"
                      onClick={() => beginEdit(item)}
                      aria-label={`Edit ${item.title}`}
                      disabled={saving || savingLink}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="quiet"
                      onClick={() => archive(item)}
                      aria-label={`Archive ${item.title}`}
                      disabled={saving || savingLink}
                    >
                      Archive
                    </button>
                    <button
                      type="button"
                      className="danger"
                      onClick={() => remove(item)}
                      aria-label={`Delete ${item.title}`}
                      disabled={saving || savingLink}
                    >
                      Delete
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function formToItem(form: FormState): CreateItem {
  return {
    title: form.title.trim(),
    description: nullableText(form.description),
    category: nullableText(form.category),
    imageUrl: nullableText(form.imageUrl),
    sourceUrl: nullableText(form.sourceUrl),
    notes: nullableText(form.notes),
    desiredQuantity: Number(form.desiredQuantity),
    priority: form.priority,
    personalRating:
      form.personalRating === "" ? null : Number(form.personalRating),
    tags: form.tags
      .split(/\r?\n/u)
      .map((tag) => tag.trim())
      .filter((tag) => tag.length > 0),
    status: form.status,
  };
}

function itemToForm(item: WishlistItem): FormState {
  return {
    title: item.title,
    description: item.description ?? "",
    category: item.category ?? "",
    imageUrl: item.imageUrl ?? "",
    sourceUrl: item.sourceUrl ?? "",
    notes: item.notes ?? "",
    desiredQuantity: String(item.desiredQuantity),
    priority: item.priority,
    personalRating:
      item.personalRating === null ? "" : String(item.personalRating),
    tags: item.tags.join("\n"),
    status: item.status,
  };
}

function nullableText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function upsertItem(
  items: WishlistItem[],
  savedItem: WishlistItem,
): WishlistItem[] {
  return [...items.filter((item) => item.id !== savedItem.id), savedItem].sort(
    (left, right) =>
      left.title.localeCompare(right.title) || left.id.localeCompare(right.id),
  );
}

function runItemAction(
  operation: Promise<unknown>,
  onSuccess: () => void,
  setError: (message: string | null) => void,
): void {
  setError(null);
  operation.then(onSuccess).catch((reason: unknown) => {
    setError(messageFor(reason));
  });
}

function messageFor(reason: unknown): string {
  return reason instanceof Error
    ? reason.message
    : "The local application could not complete that request.";
}

function sentenceCase(value: string): string {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}
