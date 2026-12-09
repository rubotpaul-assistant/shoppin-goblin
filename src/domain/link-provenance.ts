import { z } from "zod";

export const LINK_RETRIEVAL_FAILURE_CODES = [
  "BLOCKED_ADDRESS",
  "BODY_TOO_LARGE",
  "INVALID_CONTENT",
  "INVALID_REDIRECT",
  "NETWORK_FAILURE",
  "RESPONSE_STATUS",
  "TIMEOUT",
  "TOO_MANY_REDIRECTS",
] as const;

export const LINK_FIELD_SOURCES = [
  "retrieved",
  "fallback",
  "unavailable",
] as const;

export type LinkRetrievalFailureCode =
  (typeof LINK_RETRIEVAL_FAILURE_CODES)[number];
export type LinkFieldSource = (typeof LINK_FIELD_SOURCES)[number];

export interface LinkProvenance {
  readonly normalizedUrl: string;
  readonly finalUrl: string | null;
  readonly retrievalStatus: "succeeded" | "failed";
  readonly failureCode: LinkRetrievalFailureCode | null;
  readonly retrievedAt: string;
  readonly fieldSources: Readonly<{
    title: LinkFieldSource;
    description: LinkFieldSource;
    imageUrl: LinkFieldSource;
  }>;
}

export const saveLinkSchema = z.strictObject({
  sourceUrl: z.string().trim().min(1, "Source URL is required"),
});

export type SaveLinkInput = z.output<typeof saveLinkSchema>;

export function parseSaveLink(input: unknown): SaveLinkInput {
  return saveLinkSchema.parse(input);
}
