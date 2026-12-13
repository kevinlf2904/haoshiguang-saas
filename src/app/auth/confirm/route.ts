import { NextRequest, NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { safeAuthRedirect } from "@/lib/auth-redirect.mjs";

export const runtime = "nodejs";

// The link carries a one-time token: never cache the response or leak the URL
// to the next page through the Referer header.
function redirect(url: URL) {
  const response = NextResponse.redirect(url);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

// Only the two links this flow sends: signup confirmation and password reset.
const otpTypes: EmailOtpType[] = ["signup", "email", "recovery"];

// Landing point for Supabase email links (signup confirmation and password reset).
// Supports both the token_hash template and the PKCE code flow.
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const type = params.get("type") as EmailOtpType | null;
  // A password-reset link without an explicit next page still goes to the reset form.
  const next = safeAuthRedirect(params.get("next"), type === "recovery" ? "/merchant/reset-password" : "/merchant/onboarding");
  const failure = new URL("/merchant/login?error=link", request.nextUrl.origin);

  const supabase = await createSupabaseServerClient();
  const code = params.get("code");
  const tokenHash = params.get("token_hash");

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) return redirect(failure);
  } else if (tokenHash && type && otpTypes.includes(type)) {
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (error) return redirect(failure);
  } else {
    return redirect(failure);
  }

  return redirect(new URL(next, request.nextUrl.origin));
}
