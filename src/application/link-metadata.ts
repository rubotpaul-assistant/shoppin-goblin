import type { LinkRetrievalFailureCode } from "../domain/link-provenance";

export interface RetrievedLinkMetadata {
  readonly title: string | null;
  readonly description: string | null;
  readonly imageUrl: string | null;
  readonly finalUrl: string;
}

export interface LinkMetadataRetriever {
  retrieve(sourceUrl: string): Promise<RetrievedLinkMetadata>;
}

export type { LinkRetrievalFailureCode } from "../domain/link-provenance";

export class LinkRetrievalError extends Error {
  public constructor(
    public readonly code: LinkRetrievalFailureCode,
    message: string,
  ) {
    super(message);
    this.name = "LinkRetrievalError";
  }
}
