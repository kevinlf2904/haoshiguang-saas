import { isIP } from "node:net";

const TRUSTED_IP_HEADERS = {
  netlify: "x-nf-client-connection-ip",
  vercel: "x-vercel-forwarded-for",
};

/**
 * Resolve which single ingress-provided client-IP header is trusted for the
 * current deployment platform.
 *
 * Security rule: fail closed. Never accept headers from another platform and
 * never fall back to client-modifiable forwarding headers such as
 * x-forwarded-for.
 */
export function resolveTrustedClientIpHeader(env = process.env) {
  const configured = typeof env?.TRUSTED_CLIENT_IP_PROVIDER === "string"
    ? env.TRUSTED_CLIENT_IP_PROVIDER.trim().toLowerCase()
    : "";

  if (configured.length > 0) {
    return Object.hasOwn(TRUSTED_IP_HEADERS, configured)
      ? TRUSTED_IP_HEADERS[configured]
      : null;
  }

  const isNetlify = env?.NETLIFY === "true";
  const isVercel = env?.VERCEL === "1";

  // Fail closed if platform detection is missing or ambiguous.
  if (isNetlify && isVercel) return null;
  if (isNetlify) return TRUSTED_IP_HEADERS.netlify;
  if (isVercel) return TRUSTED_IP_HEADERS.vercel;
  return null;
}

function normalizeSingleIp(value) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 45 ||
    value !== value.trim() ||
    /[\s,]/.test(value)
  ) {
    return null;
  }

  const version = isIP(value);
  if (version === 0) return null;

  try {
    // URL canonicalizes equivalent IPv6 spellings so the same address cannot
    // rotate its rate-limit key by changing letter case or zero compression.
    const hostname = new URL(
      version === 6 ? `http://[${value}]/` : `http://${value}/`,
    ).hostname;
    const normalized = version === 6 ? hostname.slice(1, -1) : hostname;
    return isIP(normalized) === version ? normalized : null;
  } catch {
    return null;
  }
}

/**
 * Resolve and canonicalize the client IP address exclusively from the active
 * hosting platform's ingress-provided header.
 */
export function getTrustedClientIp(headers, env = process.env) {
  const headerName = resolveTrustedClientIpHeader(env);
  if (!headerName) return null;
  return normalizeSingleIp(headers.get(headerName));
}

/**
 * Backwards-compatible wrapper that strictly resolves Vercel's ingress header.
 */
export function getTrustedVercelClientIp(headers) {
  return getTrustedClientIp(headers, { TRUSTED_CLIENT_IP_PROVIDER: "vercel" });
}
