import assert from "node:assert/strict";

// Read-only raw HTTP checks. No browser, inquiry submissions, or Preview bypass.
const base = new URL(process.argv[2] ?? "http://localhost:3000");
const production = process.argv.includes("--production");
const canonical = (
  process.env.NEXT_PUBLIC_SITE_URL ||
  (production ? "https://thefoleycollective.com" : "")
).replace(/\/$/, "");
const publicPaths = ["/", "/idea-studio/", "/contact/", "/privacy/"];
async function request(path) {
  const result = await fetch(new URL(path, base), {
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
  });
  if (result.headers.get("location")?.includes("vercel.com/sso"))
    throw new Error("Preview requires authentication; application not tested.");
  return result;
}
for (const path of publicPaths) {
  const response = await request(path);
  assert.equal(response.status, 200, path);
  const html = await response.text();
  assert.match(html, /<h1[\s>]/, `Missing initial heading: ${path}`);
  assert.match(
    html,
    /<meta name="description" content="[^"]+"/,
    `Missing description: ${path}`,
  );
  if (canonical)
    assert.ok(
      html.includes(`rel="canonical" href="${canonical}${path}"`),
      `Missing canonical: ${path}`,
    );
  else
    assert.ok(
      !html.includes('rel="canonical"'),
      "Unconfigured preview must not invent a canonical origin",
    );
  assert.ok(!/crypto and gold investment/i.test(html), "Retired brand copy");
  console.log(
    `PASS ${path}: initial HTML, metadata, 200${canonical ? " and canonical" : "; canonical intentionally omitted"}`,
  );
}
const sitemap = await request("/sitemap.xml");
assert.equal(sitemap.status, 200);
const locations = [
  ...(await sitemap.text()).matchAll(/<loc>(.*?)<\/loc>/g),
].map((match) => match[1]);
assert.deepEqual(
  locations.sort(),
  canonical ? publicPaths.map((path) => `${canonical}${path}`).sort() : [],
);
const robots = await request("/robots.txt");
assert.equal(robots.status, 200);
const rules = await robots.text();
if (canonical) {
  assert.ok(rules.includes(`Sitemap: ${canonical}/sitemap.xml`));
  assert.ok(rules.includes("Disallow: /staff/"));
  assert.ok(
    !/^Disallow:\s*\/\s*$/m.test(rules),
    "Configured public site blocks crawling",
  );
} else
  assert.match(
    rules,
    /Disallow:\s*\//,
    "Unconfigured preview must not be indexed",
  );
const staff = await request("/staff/");
assert.equal(staff.status, 200);
assert.match(await staff.text(), /name="robots" content="noindex/);
assert.equal((await request("/this-route-does-not-exist/")).status, 404);
console.log("PASS sitemap, robots, staff noindex and missing-route status");
if (!production) {
  for (const path of ["/c/blog/", "/c/blog/b/example-legacy-article/"]) {
    const response = await request(path);
    assert.equal(response.status, 410, path);
    assert.equal(response.headers.get("x-robots-tag"), "noindex");
  }
  const normalized = await request("/c/blog/b/example-legacy-article");
  assert.equal(normalized.status, 308);
  assert.equal(
    new URL(normalized.headers.get("location"), base).pathname,
    "/c/blog/b/example-legacy-article/",
  );
  for (const path of ["/c/", "/c/blogger/"])
    assert.equal((await request(path)).status, 404, path);
  console.log("PASS legacy retirement boundary and slash normalization");
}
assert.equal((await request("/api/inquiries/")).status, 405);
console.log("PASS existing inquiry endpoint preserved; no email sent");
