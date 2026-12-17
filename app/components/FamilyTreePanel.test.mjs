import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { chromium } from "playwright";
import { syntheticFamily } from "../../prototypes/family-tree/synthetic-data.mjs";
import { translations } from "../translations.js";

const baseUrl = process.env.FAMILY_TREE_TEST_BASE_URL;
const screenshotDir = process.env.FAMILY_TREE_SCREENSHOT_DIR;
const password = "synthetic-visitor-passphrase";

test("tree labels are present in both site languages and component text uses them", () => {
  const vi = translations.vi.familyTree;
  const en = translations.en.familyTree;
  assert.deepEqual(Object.keys(vi).sort(), Object.keys(en).sort());
  for (const key of Object.keys(en)) {
    assert.ok(vi[key] && en[key], `Missing translation: ${key}`);
    assert.notEqual(vi[key], en[key], `Untranslated label: ${key}`);
  }
  for (const file of ["app/components/FamilyTreePanel.jsx", "prototypes/family-tree/FamilyTree.jsx", "app/admin/genealogy/password-form.jsx"]) {
    const source = readFileSync(file, "utf8");
    for (const label of Object.values(en)) {
      assert.equal(source.includes(`"${label}"`), false, `${file} hard-codes ${label}`);
    }
  }
});

test("article tree switches language and fits desktop and mobile without overflow", {
  timeout: 180000,
  skip: !baseUrl && "Set FAMILY_TREE_TEST_BASE_URL to a loopback Next.js server",
}, async () => {
  const url = new URL(baseUrl);
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.protocol, "http:");
  const executable = [
    chromium.executablePath(),
    process.env.PROGRAMFILES && `${process.env.PROGRAMFILES}\\Google\\Chrome\\Application\\chrome.exe`,
    process.env["PROGRAMFILES(X86)"] && `${process.env["PROGRAMFILES(X86)"]}\\Microsoft\\Edge\\Application\\msedge.exe`,
    process.env.PROGRAMFILES && `${process.env.PROGRAMFILES}\\Microsoft\\Edge\\Application\\msedge.exe`,
  ].find((candidate) => candidate && existsSync(candidate));
  assert.ok(executable, "A local browser is required");
  const browser = await chromium.launch({ headless: true, executablePath: executable });
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 700 }, { width: 768, height: 900 }]) {
      const context = await browser.newContext({ viewport });
      try {
        const page = await context.newPage();
        await page.addInitScript(() => localStorage.setItem("language", "vi"));
        await page.route("**/api/posts/my-family-tree", (route) => route.fulfill({ json: {
          id: "2", slug: "my-family-tree", title_vi: "Bài viết mẫu", title_en: "Synthetic article",
          excerpt_vi: "Mẫu", excerpt_en: "Sample", content_vi: '["Bài viết công khai."]',
          content_en: '["Public article."]', date_publish: "2026-03-15",
        } }));
        await page.route("**/api/posts", (route) => route.fulfill({ json: [] }));
        await page.route("**/api/genealogy/login", async (route) => {
          const valid = new URLSearchParams(route.request().postData()).get("password") === password;
          await route.fulfill(valid
            ? { status: 200, json: { ok: true }, headers: { "Set-Cookie": "synthetic_tree=1; Path=/; SameSite=Strict" } }
            : { status: 401, json: { error: "Authentication failed." } });
        });
        await page.route("**/api/genealogy/tree", (route) => route.fulfill(
          route.request().headers().cookie?.includes("synthetic_tree=1")
            ? { status: 200, json: syntheticFamily }
            : { status: 401, json: { error: "Authentication failed." } }
        ));
        await page.goto(`${url.origin}/blog/my-family-tree`, { waitUntil: "domcontentloaded" });
        const panel = page.locator(".family-tree-scope");
        await panel.getByLabel(translations.vi.familyTree.password).waitFor();
        const baselineScrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        await panel.getByRole("button", { name: translations.vi.familyTree.requestAccess }).click();
        assert.ok(await panel.getByText(translations.vi.familyTree.contactPrompt).isVisible());
        await panel.getByLabel(translations.vi.familyTree.password).fill("wrong-password");
        await panel.getByRole("button", { name: translations.vi.familyTree.unlock }).click();
        await panel.getByRole("alert").waitFor();
        assert.equal(await panel.getByRole("alert").textContent(), translations.vi.familyTree.wrongPassword);
        await panel.getByLabel(translations.vi.familyTree.password).fill(password);
        await panel.getByRole("button", { name: translations.vi.familyTree.unlock }).click();
        await panel.locator(".person-card").first().waitFor();
        await page.waitForTimeout(600);
        for (const language of ["vi", "en"]) {
          const labels = translations[language].familyTree;
          assert.ok(await panel.getByRole("searchbox", { name: labels.search }).isVisible());
          assert.ok(await panel.getByRole("button", { name: labels.fit }).isVisible());
          assert.ok(await panel.getByText(labels.immediateFamily).isVisible());
          const geometry = await page.evaluate(() => {
            const scope = document.querySelector(".family-tree-scope").getBoundingClientRect();
            const search = document.querySelector(".search-wrap input").getBoundingClientRect();
            const toolbar = document.querySelector(".tree-toolbar").getBoundingClientRect();
            const canvas = document.querySelector(".canvas").getBoundingClientRect();
            const details = document.querySelector(".details-panel").getBoundingClientRect();
            return { scope: scope.toJSON(), search: search.toJSON(), toolbar: toolbar.toJSON(), canvas: canvas.toJSON(), details: details.toJSON(), scroll: document.documentElement.scrollWidth, width: innerWidth, height: innerHeight };
          });
          assert.ok(geometry.scope.width >= viewport.width - 34 && geometry.scope.right <= viewport.width);
          assert.ok(geometry.scroll <= Math.max(geometry.width, baselineScrollWidth), `Tree increases horizontal scrolling at ${viewport.width}px (${geometry.scroll}px; baseline ${baselineScrollWidth}px)`);
          assert.ok(geometry.search.left >= geometry.toolbar.left - 1 && geometry.search.right <= geometry.toolbar.right + 1);
          if (viewport.width > 700) {
            assert.ok(geometry.details.width >= 300 && geometry.details.width <= 320);
            assert.ok(geometry.canvas.height >= Math.max(550, geometry.height * 0.8) - 1);
          } else {
            assert.ok(geometry.canvas.top >= geometry.details.bottom - 1);
          }
          if (screenshotDir && (viewport.width === 1440 || viewport.width === 390)) {
            await panel.screenshot({ path: path.join(screenshotDir, `family-tree-${viewport.width}-${language}.png`) });
          }
          if (language === "vi") {
            if (viewport.width >= 768) await page.getByRole("button", { name: "Switch Language" }).click();
            else await page.locator("header button").filter({ has: page.locator('img[alt="Flag"]') }).click();
            await page.getByRole("heading", { name: "Synthetic article" }).waitFor();
          }
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
