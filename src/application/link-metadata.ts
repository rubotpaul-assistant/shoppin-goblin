export interface RetrievedLinkMetadata {
  readonly title: string | null;
  readonly description: string | null;
  readonly imageUrl: string | null;
  readonly finalUrl: string;
}

export interface LinkMetadataRetriever {
  retrieve(sourceUrl: string): Promise<RetrievedLinkMetadata>;
}

export type LinkRetrievalFailureCode =
  | "BLOCKED_ADDRESS"
  | "BODY_TOO_LARGE"
  | "INVALID_CONTENT"
  | "INVALID_REDIRECT"
  | "NETWORK_FAILURE"
  | "RESPONSE_STATUS"
  | "TIMEOUT"
  | "TOO_MANY_REDIRECTS";

export class LinkRetrievalError extends Error {
  public constructor(
    public readonly code: LinkRetrievalFailureCode,
    message: string,
  ) {
    super(message);
    this.name = "LinkRetrievalError";
  }
}
