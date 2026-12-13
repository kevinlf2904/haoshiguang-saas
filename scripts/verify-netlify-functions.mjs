import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const repoRoot = resolve(import.meta.dirname, "..");
const functionsDir = join(repoRoot, "netlify", "functions");
const tempDir = mkdtempSync(join(tmpdir(), "haoshiguang-netlify-fn-verify-"));
const manifestPath = join(tempDir, "manifest.json");
const NETLIFY_BUNDLER_PACKAGE = "@netlify/zip-it-and-ship-it@16.7.0";

try {
  // Use Netlify's official bundler at a pinned version offline (no Netlify account,
  // no deployment) to confirm the scheduled function resolves @supabase/supabase-js
  // and shared helpers reproducibly.
  const bundlerStdout = execFileSync(
    "npx",
    [
      "--yes",
      NETLIFY_BUNDLER_PACKAGE,
      functionsDir,
      tempDir,
      "--archive-format",
      "none",
      "--config",
      JSON.stringify({ "*": { nodeBundler: "esbuild" } }),
      "--manifest",
      manifestPath,
    ],
    { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );

  assert.ok(existsSync(manifestPath), "Expected Netlify functions manifest.json to be generated.");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  assert.ok(Array.isArray(manifest.functions), "Expected manifest.functions to be an array.");

  const retentionFn = manifest.functions.find(fn => fn.name === "order-retention");
  assert.ok(retentionFn, "Expected order-retention function in Netlify manifest.");
  assert.equal(
    retentionFn.schedule,
    "17 3 * * *",
    "Expected order-retention to be recognized as a Netlify Scheduled Function at 17 3 * * *.",
  );
  assert.equal(retentionFn.runtime, "js");
  assert.equal(retentionFn.buildData?.runtimeAPIVersion, 2);

  const bundleDir = retentionFn.path;
  assert.ok(existsSync(bundleDir), `Expected bundled function directory at ${bundleDir}.`);
  const bundledFunctionEntry = join(bundleDir, "netlify", "functions", "order-retention.mjs");
  const bundledSupabasePkg = join(bundleDir, "node_modules", "@supabase", "supabase-js", "package.json");

  assert.ok(existsSync(bundledFunctionEntry), "Expected bundled order-retention.mjs entry file.");
  assert.ok(existsSync(bundledSupabasePkg), "Expected @supabase/supabase-js resolved inside bundle.");
  const bundledWebPushPkg = join(bundleDir, "node_modules", "web-push", "package.json");
  assert.ok(existsSync(bundledWebPushPkg), "Expected web-push (cleanup failure alerts) resolved inside bundle.");

  const bundledSource = readFileSync(bundledFunctionEntry, "utf8");
  assert.ok(
    bundledSource.includes("runOrderRetentionCleanup") &&
      bundledSource.includes("cleanup_all_public_order_retention"),
    "Expected shared src/lib/order-retention.mjs helper to be bundled into order-retention.mjs.",
  );
  assert.ok(
    !bundledSource.includes("server-only"),
    "Bundled Netlify Scheduled Function must not import Next.js server-only.",
  );

  // Execute the bundled artifact in an isolated child Node process (from the
  // standalone temp bundle directory) to verify runtime module resolution and
  // fail-closed env handling.
  const entryUrl = pathToFileURL(bundledFunctionEntry).href;
  const smokeOutput = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
        import handler, { config } from ${JSON.stringify(entryUrl)};
        if (config?.schedule !== "17 3 * * *") {
          throw new Error("Unexpected bundled schedule: " + JSON.stringify(config));
        }
        let threwExpected = false;
        try {
          await handler({ async json() { return { next_run: "2026-12-08T03:17:00Z" }; } });
        } catch (err) {
          if (String(err?.message || "").includes("排程維護服務尚未設定")) {
            threwExpected = true;
          } else {
            throw err;
          }
        }
        if (!threwExpected) {
          throw new Error("Bundled scheduled function did not fail closed without env.");
        }
        console.log("BUNDLED_SCHEDULED_FUNCTION_SMOKE_OK");
      `,
    ],
    {
      cwd: bundleDir,
      env: { PATH: process.env.PATH || "" },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  assert.ok(
    smokeOutput.includes("BUNDLED_SCHEDULED_FUNCTION_SMOKE_OK"),
    "Expected bundled scheduled function smoke test to succeed.",
  );

  // Confirm the bundler output itself did not emit empty metadata.
  assert.ok(bundlerStdout.length > 0, "Expected bundler metadata output.");

  console.log(
    JSON.stringify({
      ok: true,
      function: retentionFn.name,
      schedule: retentionFn.schedule,
      runtime: retentionFn.runtime,
      runtimeAPIVersion: retentionFn.buildData?.runtimeAPIVersion,
      bundler: retentionFn.bundler,
      verifiedBundleArtifacts: [
        "netlify/functions/order-retention.mjs (inlined src/lib/order-retention.mjs)",
        "node_modules/@supabase/supabase-js/package.json", "node_modules/web-push/package.json",
      ],
    }),
  );
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
