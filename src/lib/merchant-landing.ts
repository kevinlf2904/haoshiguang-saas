import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { liveMemberships } from "@/lib/merchant-tenants";

// Where a signed-in merchant should land: the order page when they belong to a
// store that is live or under review, otherwise store setup (no store yet, or
// their only application was rejected).
export async function merchantLandingPath(supabase: ReturnType<typeof createSupabaseBrowserClient>) {
  const { data, error } = await supabase.from("memberships").select("tenant_id,tenants(status)");
  if (error) return "/merchant/orders";
  return liveMemberships(data).length > 0 ? "/merchant/orders" : "/merchant/onboarding";
}
