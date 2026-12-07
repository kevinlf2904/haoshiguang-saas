import { defineConfig } from "@playwright/test";

const trustedIpProvider =
  (process.env.TRUSTED_CLIENT_IP_PROVIDER || "netlify").trim().toLowerCase() === "vercel"
    ? "vercel"
    : "netlify";
const trustedIpHeader =
  trustedIpProvider === "vercel" ? "x-vercel-forwarded-for" : "x-nf-client-connection-ip";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  timeout: 60_000,
  use: {
    baseURL: "http://127.0.0.1:3000",
    // Local-only fixture that simulates the active hosting platform's ingress header.
    extraHTTPHeaders: { [trustedIpHeader]: "203.0.113.10" },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "npm run start -- --hostname 127.0.0.1",
    url: "http://127.0.0.1:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      ...process.env,
      TRUSTED_CLIENT_IP_PROVIDER: trustedIpProvider,
    },
  },
});
