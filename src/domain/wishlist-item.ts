import { z } from "zod";

import type { LinkProvenance } from "./link-provenance";

export const ITEM_PRIORITIES = ["low", "normal", "high"] as const;
export const ITEM_STATUSES = [
  "considering",
  "researching",
  "waiting",
  "ready",
  "purchased",
  "rejected",
  "archived",
] as const;

const nullableTrimmedString = z.string().trim().nullable();
const nullableUrl = z.url().nullable();
const personalRating = z
  .number({
    error: "Personal rating must be an integer from 0 through 4 or null",
  })
  .int("Personal rating must be an integer")
  .min(0, "Personal rating must be at least 0")
  .max(4, "Personal rating must be at most 4")
  .nullable();
const tags = z
  .array(z.string().trim().min(1))
  .transform((values) => [...new Set(values)]);

export const createItemSchema = z
  .strictObject({
    title: z.string().trim().min(1, "Title is required"),
    description: nullableTrimmedString.default(null),
    category: nullableTrimmedString.default(null),
    imageUrl: nullableUrl.default(null),
    sourceUrl: nullableUrl.default(null),
    notes: nullableTrimmedString.default(null),
    desiredQuantity: z.number().int().min(1).default(1),
    priority: z.enum(ITEM_PRIORITIES).default("normal"),
    personalRating: personalRating.default(null),
    tags: tags.default([]),
    status: z.enum(ITEM_STATUSES).default("considering"),
  })
  .superRefine((item, context) => {
    if (item.status === "purchased") {
      context.addIssue({
        code: "custom",
        path: ["status"],
        message: "Use record_purchase to set purchased status",
      });
    }
  });

export const itemPatchSchema = z
  .strictObject({
    title: z.string().trim().min(1, "Title is required").optional(),
    description: nullableTrimmedString.optional(),
    category: nullableTrimmedString.optional(),
    imageUrl: nullableUrl.optional(),
    sourceUrl: nullableUrl.optional(),
    notes: nullableTrimmedString.optional(),
    desiredQuantity: z.number().int().min(1).optional(),
    priority: z.enum(ITEM_PRIORITIES).optional(),
    personalRating: personalRating.optional(),
    tags: tags.optional(),
    status: z.enum(ITEM_STATUSES).optional(),
  })
  .superRefine((patch, context) => {
    if (patch.status === "purchased") {
      context.addIssue({
        code: "custom",
        path: ["status"],
        message: "Use record_purchase to set purchased status",
      });
    }
  });

export type CreateItem = z.output<typeof createItemSchema>;
export type ItemPatch = z.output<typeof itemPatchSchema>;
export type ItemPriority = (typeof ITEM_PRIORITIES)[number];
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export interface WishlistItem extends CreateItem {
  readonly id: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly linkProvenance?: LinkProvenance;
}

export function parseCreateItem(input: unknown): CreateItem {
  return createItemSchema.parse(input);
}

export function parseItemPatch(input: unknown): ItemPatch {
  return itemPatchSchema.parse(input);
}
