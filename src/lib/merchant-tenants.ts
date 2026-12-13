// Store review states that still belong in the merchant back office.
// Rejected or suspended stores are hidden from the store pickers so an owner
// who re-applied never lands on the old, rejected store by default.
export const LIVE_TENANT_STATUSES = ["pending_review", "active"] as const;

type TenantEmbed = { status?: string | null } | { status?: string | null }[] | null | undefined;

function embeddedStatus(tenants: TenantEmbed) {
  const tenant = Array.isArray(tenants) ? tenants[0] : tenants;
  return tenant?.status ?? "active";
}

export function isLiveTenantStatus(status: string | null | undefined) {
  return (LIVE_TENANT_STATUSES as readonly string[]).includes(status ?? "active");
}

export function liveMemberships<T extends { tenants?: TenantEmbed }>(rows: T[] | null | undefined): T[] {
  return (rows || []).filter(row => isLiveTenantStatus(embeddedStatus(row.tenants)));
}
