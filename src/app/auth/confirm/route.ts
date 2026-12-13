import { NextRequest, NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { safeAuthRedirect } from "@/lib/auth-redirect.mjs";

export const runtime = "nodejs";

const otpTypes: EmailOtpType[] = ["signup", "email", "recovery", "invite", "magiclink", "email_change"];

// Landing point for Supabase email links (signup confirmation and password reset).
// Supports both the token_hash template and the PKCE code flow.
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const next = safeAuthRedirect(params.get("next"));
  const failure = new URL("/merchant/login?error=link", request.nextUrl.origin);

  const supabase = await createSupabaseServerClient();
  const code = params.get("code");
  const tokenHash = params.get("token_hash");
  const type = params.get("type") as EmailOtpType | null;

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) return NextResponse.redirect(failure);
  } else if (tokenHash && type && otpTypes.includes(type)) {
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (error) return NextResponse.redirect(failure);
  } else {
    return NextResponse.redirect(failure);
  }

  return NextResponse.redirect(new URL(next, request.nextUrl.origin));
}
