import test from "node:test";
import assert from "node:assert/strict";
import {
  getTrustedClientIp,
  getTrustedVercelClientIp,
  resolveTrustedClientIpHeader,
} from "../../src/lib/trusted-client-ip.mjs";

function makeHeaders(values = {}) {
  return {
    get(name) {
      return Object.hasOwn(values, name) ? values[name] : null;
    },
  };
}

test("resolves trusted header per configured provider and fails closed otherwise", () => {
  assert.equal(resolveTrustedClientIpHeader({ TRUSTED_CLIENT_IP_PROVIDER: "netlify" }), "x-nf-client-connection-ip");
  assert.equal(resolveTrustedClientIpHeader({ TRUSTED_CLIENT_IP_PROVIDER: "NETLIFY" }), "x-nf-client-connection-ip");
  assert.equal(resolveTrustedClientIpHeader({ TRUSTED_CLIENT_IP_PROVIDER: "vercel" }), "x-vercel-forwarded-for");
  assert.equal(resolveTrustedClientIpHeader({ TRUSTED_CLIENT_IP_PROVIDER: "cloudflare" }), null);
  assert.equal(resolveTrustedClientIpHeader({ NETLIFY: "true" }), "x-nf-client-connection-ip");
  assert.equal(resolveTrustedClientIpHeader({ VERCEL: "1" }), "x-vercel-forwarded-for");
  assert.equal(resolveTrustedClientIpHeader({ NETLIFY: "true", VERCEL: "1" }), null);
  assert.equal(resolveTrustedClientIpHeader({}), null);
});

test("accepts and preserves a valid Vercel IPv4 address", () => {
  assert.equal(
    getTrustedVercelClientIp(makeHeaders({ "x-vercel-forwarded-for": "203.0.113.8" })),
    "203.0.113.8",
  );
  assert.equal(
    getTrustedClientIp(
      makeHeaders({ "x-vercel-forwarded-for": "203.0.113.8" }),
      { TRUSTED_CLIENT_IP_PROVIDER: "vercel" },
    ),
    "203.0.113.8",
  );
});

test("accepts and canonicalizes valid Netlify IPv4 and IPv6 addresses", () => {
  assert.equal(
    getTrustedClientIp(
      makeHeaders({ "x-nf-client-connection-ip": "203.0.113.21" }),
      { TRUSTED_CLIENT_IP_PROVIDER: "netlify" },
    ),
    "203.0.113.21",
  );
  assert.equal(
    getTrustedClientIp(
      makeHeaders({ "x-nf-client-connection-ip": "2001:0DB8:0000:0000:0000:0000:0000:0002" }),
      { TRUSTED_CLIENT_IP_PROVIDER: "netlify" },
    ),
    "2001:db8::2",
  );
});

test("rejects cross-platform spoofed headers (fail-closed)", () => {
  assert.equal(
    getTrustedClientIp(
      makeHeaders({
        "x-vercel-forwarded-for": "203.0.113.8",
        "x-forwarded-for": "198.51.100.77",
      }),
      { TRUSTED_CLIENT_IP_PROVIDER: "netlify" },
    ),
    null,
  );
  assert.equal(
    getTrustedClientIp(
      makeHeaders({
        "x-nf-client-connection-ip": "203.0.113.21",
        "x-forwarded-for": "198.51.100.77",
      }),
      { TRUSTED_CLIENT_IP_PROVIDER: "vercel" },
    ),
    null,
  );
  assert.equal(
    getTrustedClientIp(
      makeHeaders({
        "x-nf-client-connection-ip": "203.0.113.21",
        "x-vercel-forwarded-for": "203.0.113.8",
      }),
      {},
    ),
    null,
  );
});

test("canonicalizes IPv6 addresses before hashing", () => {
  assert.equal(
    getTrustedVercelClientIp(makeHeaders({
      "x-vercel-forwarded-for": "2001:0DB8:0000:0000:0000:0000:0000:0001",
    })),
    "2001:db8::1",
  );
});

test("does not fall back to a client-supplied x-forwarded-for header", () => {
  assert.equal(
    getTrustedVercelClientIp(makeHeaders({ "x-forwarded-for": "198.51.100.77" })),
    null,
  );
  assert.equal(
    getTrustedClientIp(
      makeHeaders({ "x-forwarded-for": "198.51.100.77" }),
      { TRUSTED_CLIENT_IP_PROVIDER: "netlify" },
    ),
    null,
  );
});

test("ignores a spoofed x-forwarded-for when the active platform header is present", () => {
  assert.equal(
    getTrustedVercelClientIp(makeHeaders({
      "x-vercel-forwarded-for": "203.0.113.8",
      "x-forwarded-for": "198.51.100.77",
    })),
    "203.0.113.8",
  );
  assert.equal(
    getTrustedClientIp(
      makeHeaders({
        "x-nf-client-connection-ip": "203.0.113.21",
        "x-vercel-forwarded-for": "198.51.100.88",
        "x-forwarded-for": "198.51.100.77",
      }),
      { TRUSTED_CLIENT_IP_PROVIDER: "netlify" },
    ),
    "203.0.113.21",
  );
});

test("rejects empty, malformed, chained, whitespace and oversized values on both providers", () => {
  for (const value of [
    "",
    "not-an-ip",
    "203.0.113.8, 198.51.100.77",
    " 203.0.113.8",
    "203.0.113.8 ",
    "2001:db8::1%eth0",
    "a".repeat(46),
  ]) {
    assert.equal(
      getTrustedVercelClientIp(makeHeaders({ "x-vercel-forwarded-for": value })),
      null,
      `expected Vercel rejection for ${JSON.stringify(value)}`,
    );
    assert.equal(
      getTrustedClientIp(
        makeHeaders({ "x-nf-client-connection-ip": value }),
        { TRUSTED_CLIENT_IP_PROVIDER: "netlify" },
      ),
      null,
      `expected Netlify rejection for ${JSON.stringify(value)}`,
    );
  }
});
