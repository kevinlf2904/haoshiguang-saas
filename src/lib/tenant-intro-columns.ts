// Storefront intro columns (area_label, tagline) arrive with migration
// 20261216000100_store_intro_fields.sql. Netlify deploys main as soon as a PR
// merges, which can be before that migration is applied to the hosted
// database, so readers fall back to the legacy column list instead of failing.
// They also fall back when the columns exist but the role cannot read them
// (42501): a later migration that rebuilds tenants' column grants without
// listing area_label/tagline must not take the storefront down.

type MaybeError = { code?: string | null; message?: string | null } | null | undefined;

/**
 * True when the intro columns cannot be used: they do not exist yet, or the
 * caller's role has no column privilege on them.
 */
export function isMissingColumnError(error: MaybeError) {
  if (!error) return false;
  if (error.code === "42703" || error.code === "PGRST204" || error.code === "42501") return true;
  return /column .* does not exist|could not find the .* column|permission denied for (table|column)/i.test(error.message || "");
}

export const TENANT_INTRO_DEFAULTS = { area_label: null, tagline: null } as const;
