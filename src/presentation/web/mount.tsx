import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";

import { WishlistApp } from "./app";
import { HttpItemApi } from "./api";

export function mountWishlist(rootElement: HTMLElement | null): Root {
  if (rootElement === null) {
    throw new Error("Shoppin' Goblin could not find its page root.");
  }
  const root = createRoot(rootElement);
  root.render(
    <StrictMode>
      <WishlistApp api={new HttpItemApi()} />
    </StrictMode>,
  );
  return root;
}
