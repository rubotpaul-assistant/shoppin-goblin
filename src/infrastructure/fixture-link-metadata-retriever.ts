import {
  LinkRetrievalError,
  type LinkMetadataRetriever,
  type LinkRetrievalFailureCode,
  type RetrievedLinkMetadata,
} from "../application/link-metadata";
import { normalizeSourceUrl } from "../application/link-normalization";

export type FixtureLinkResult =
  | Readonly<Omit<RetrievedLinkMetadata, "finalUrl"> & { finalUrl?: string }>
  | Readonly<{ failure: LinkRetrievalFailureCode }>;

export class FixtureLinkMetadataRetriever implements LinkMetadataRetriever {
  private readonly fixtures: ReadonlyMap<string, FixtureLinkResult>;

  public constructor(fixtures: Readonly<Record<string, FixtureLinkResult>>) {
    this.fixtures = new Map(
      Object.entries(fixtures).map(([url, fixture]) => [
        normalizeSourceUrl(url),
        fixture,
      ]),
    );
  }

  public retrieve(sourceUrl: string): Promise<RetrievedLinkMetadata> {
    const normalizedUrl = normalizeSourceUrl(sourceUrl);
    const fixture = this.fixtures.get(normalizedUrl);
    if (fixture === undefined) {
      return Promise.reject(
        new LinkRetrievalError(
          "NETWORK_FAILURE",
          "No deterministic retrieval fixture exists for this source URL",
        ),
      );
    }
    if ("failure" in fixture) {
      return Promise.reject(
        new LinkRetrievalError(
          fixture.failure,
          "The deterministic retrieval fixture failed",
        ),
      );
    }
    return Promise.resolve({
      title: fixture.title,
      description: fixture.description,
      imageUrl: fixture.imageUrl,
      finalUrl: normalizeSourceUrl(fixture.finalUrl ?? normalizedUrl),
    });
  }
}
