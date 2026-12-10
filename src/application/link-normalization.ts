const TRACKING_PARAMETER_NAMES = new Set([
  "_ga",
  "dclid",
  "fbclid",
  "gclid",
  "mc_cid",
  "mc_eid",
  "msclkid",
]);

/**
 * Returns the canonical identity used to deduplicate an imported source URL.
 * Unknown query parameters are retained because they can select a product
 * variant; only parameters with an explicitly-known tracking purpose are
 * discarded.
 */
export function normalizeSourceUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new TypeError("Source URL must be an absolute HTTP or HTTPS URL");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new TypeError("Source URL must use HTTP or HTTPS");
  }
  if (url.username !== "" || url.password !== "") {
    throw new TypeError("Source URL must not contain embedded credentials");
  }

  // A terminal DNS dot is semantically equivalent but otherwise defeats
  // duplicate detection and can make hostname policy checks inconsistent.
  url.hostname = url.hostname.replace(/\.$/u, "");
  url.hash = "";

  const retainedParameters = new URLSearchParams();
  for (const [name, value] of url.searchParams) {
    const normalizedName = name.toLowerCase();
    const isTrackingParameter =
      normalizedName.startsWith("utm_") ||
      TRACKING_PARAMETER_NAMES.has(normalizedName);
    if (!isTrackingParameter) {
      retainedParameters.append(name, value);
    }
  }
  retainedParameters.sort();
  url.search = retainedParameters.toString();

  return url.toString();
}
