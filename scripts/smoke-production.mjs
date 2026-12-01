#!/usr/bin/env node
// Post-deploy check (Ch. 10, continuous deployment): run by .github/workflows/cd.yml after a release.
//
//   node scripts/smoke-production.mjs <base-url> [expected-short-sha]
//
// 1. Waits until GET /health answers 200 with the database reachable. With an expected commit, it also
//    waits until /health reports that commit, i.e. until Render has finished deploying this release.
// 2. Checks that production enforces sign-in (threat model, attack 1): no token, the old X-User-Id dev
//    header and an unsigned `alg: none` token must all get the same 401.
// 3. For an https:// URL, checks that plain HTTP is redirected to HTTPS.
//
// Exits 1 if anything fails, so the CD run turns red and the release is investigated (or rolled back from
// Render's dashboard). Writes a table to $GITHUB_STEP_SUMMARY when it runs in GitHub Actions.
// Needs Node 22 (global fetch). No dependencies.

import { appendFileSync } from "node:fs";

const [baseArg, expectedArg] = process.argv.slice(2);
if (!baseArg) {
  console.error("usage: node scripts/smoke-production.mjs <base-url> [expected-short-sha]");
  process.exit(2);
}
const base = baseArg.replace(/\/+$/, "");
const expected = expectedArg ? expectedArg.trim().toLowerCase().slice(0, 7) : null;
const waitMs = Number(process.env.SMOKE_WAIT_SECONDS ?? 900) * 1000; // Render build + free-tier wake-up
const pollMs = Number(process.env.SMOKE_POLL_SECONDS ?? 15) * 1000;

// Seeded demo ids (apps/api/prisma/seed.ts). In production they must be worth nothing without a token.
const SEEDED_USER = "11111111-1111-4111-8111-111111111111";
const SEEDED_GROUP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
// Header {"alg":"none","typ":"JWT"}, payload {"sub":"attacker"}, no signature.
const UNSIGNED_TOKEN = "eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiJhdHRhY2tlciJ9.";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function get(path, headers = {}) {
  const res = await fetch(`${base}${path}`, { headers, signal: AbortSignal.timeout(30_000) });
  let body = null;
  try {
    body = await res.json();
  } catch {
    // not JSON; leave null
  }
  return { status: res.status, body };
}

async function waitForRelease() {
  const deadline = Date.now() + waitMs;
  let last = "no answer yet";
  while (Date.now() < deadline) {
    try {
      const { status, body } = await get("/health");
      last = `HTTP ${status}, ${JSON.stringify(body)}`;
      const healthy = status === 200 && body?.status === "ok" && body?.database === "ok";
      if (healthy && (!expected || body.version === expected)) return { ok: true, detail: last };
    } catch (error) {
      last = String(error?.cause?.code ?? error?.message ?? error);
    }
    console.log(`waiting for ${expected ? `version ${expected}` : "a healthy instance"}: ${last}`);
    await sleep(pollMs);
  }
  return { ok: false, detail: `gave up after ${waitMs / 1000}s; last: ${last}` };
}

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  (${detail})`);
}

async function expect401(name, path, headers) {
  try {
    const { status, body } = await get(path, headers);
    const ok = status === 401 && body?.error?.code === "unauthenticated";
    record(name, ok, `HTTP ${status}${body?.error?.code ? `, ${body.error.code}` : ""}`);
  } catch (error) {
    record(name, false, String(error?.message ?? error));
  }
}

const release = await waitForRelease();
record(expected ? `/health is up and reports ${expected}` : "/health is up", release.ok, release.detail);

if (release.ok) {
  await expect401("no token: 401", "/users/me", {});
  await expect401("dev X-User-Id header is refused: 401", `/groups/${SEEDED_GROUP}/balances`, { "X-User-Id": SEEDED_USER });
  await expect401("unsigned alg:none token: 401", "/users/me", { Authorization: `Bearer ${UNSIGNED_TOKEN}` });

  if (base.startsWith("https://")) {
    try {
      const res = await fetch(`${base.replace(/^https:/, "http:")}/health`, {
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      });
      const location = res.headers.get("location") ?? "";
      record("plain HTTP redirects to HTTPS", [301, 302, 307, 308].includes(res.status) && location.startsWith("https://"), `HTTP ${res.status} → ${location || "no Location"}`);
    } catch (error) {
      record("plain HTTP redirects to HTTPS", false, String(error?.message ?? error));
    }
  }
}

const failed = results.filter((r) => !r.ok).length;
if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = results.map((r) => `| ${r.ok ? "✅" : "❌"} | ${r.name} | ${r.detail.replace(/\|/g, "\\|")} |`).join("\n");
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `### Production check: ${base}\n\n| | Check | Result |\n| --- | --- | --- |\n${rows}\n\n${failed ? `**${failed} check(s) failed.**` : "All checks passed."}\n`,
  );
}
console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
