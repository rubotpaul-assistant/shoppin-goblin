/**
 * How this server introduces itself in the MCP handshake.
 *
 * Claude reads the icon only as an inline PNG or JPEG of 64 to 128 px under 10 KB,
 * and drops serverInfo past about 16,000 characters, so the PNG is written out
 * here instead of linked. The drawing it comes from is
 * public/goblins/shoppin.svg in Geoffe-Ga/creekmasons-auth.
 */
const icon = [
  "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",
  "YII=",
].join("");

export const identity = {
  title: "Shoppin' Goblin",
  description:
    "A private wishlist for thinking a purchase over, with no checkout and no pressure.",
  websiteUrl: "https://geoffe-gallinger.com/workshop/shoppin-goblin/",
  icons: [
    {
      src: `data:image/png;base64,${icon}`,
      mimeType: "image/png",
      sizes: ["128x128"],
    },
  ],
};

export const instructions = [
  "Shoppin' Goblin keeps a private wishlist for the signed-in",
  "account: what caught someone's eye, why, and what they decided. It",
  "cannot buy anything or contact a seller. Archiving keeps an item",
  "out of the way; deleting is permanent. shoppin_show_dashboard draws",
  "where the wishlist stands as a card.",
].join(" ");
