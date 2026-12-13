// Only same-site merchant or platform-admin pages may be used as a post-auth redirect.
// Anything else (absolute URLs, protocol-relative URLs, backslashes, encoded tricks)
// falls back to the default so an email link cannot send users to another site.
const allowedPrefixes = ["/merchant/", "/admin/"];

export function safeAuthRedirect(value, fallback = "/merchant/onboarding") {
  if (typeof value !== "string" || value.length === 0 || value.length > 200) return fallback;
  if (!value.startsWith("/") || value.startsWith("//")) return fallback;
  if (/[\\\s]/.test(value) || value.includes("%") || value.includes("..")) return fallback;
  if (!/^[A-Za-z0-9/_?=&.-]+$/.test(value)) return fallback;
  const path = value.split("?")[0];
  if (!allowedPrefixes.some(prefix => path.startsWith(prefix))) return fallback;
  return value;
}

export const storeSlugPattern = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;

export function normalizeStoreSlug(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function isValidStoreSlug(value) {
  const slug = normalizeStoreSlug(value);
  return storeSlugPattern.test(slug) && !slug.includes("--");
}
