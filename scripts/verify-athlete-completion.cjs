// Run against a locally served Capacitor webDir. Supply authorized local fixtures.
// node scripts/verify-athlete-completion.cjs URL prefix /tmp/result.json
// prefix-hold/double/exit/pullup/blank.mp4 are described in the QA report.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const [url, prefix, output] = process.argv.slice(2);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "movalyt-browser-"));
const key = "handstand-lab-analyses-v1",
  report = { runs: [], errors: [], external: [] };
let context, page;
async function open() {
  context = await chromium.launchPersistentContext(profile, {
    executablePath: "/usr/bin/chromium",
    args: ["--no-sandbox"],
    viewport: { width: 390, height: 844 },
  });
  page = context.pages()[0];
  page.on("pageerror", (error) => report.errors.push(error.message));
  page.on("request", (request) => {
    if (
      /^https?:/.test(request.url()) &&
      new URL(request.url()).origin !== new URL(url).origin
    )
      report.external.push(request.url());
  });
  await page.addInitScript(() =>
    addEventListener(
      "movalyt:analysis-timing",
      (e) => (window.lastOutcome = e.detail.outcome),
    ),
  );
  await page.goto(url);
}
async function run(name, { cancel = false } = {}) {
  await page.goto(url + "#analyze");
  await page.evaluate(() => {
    window.lastOutcome = null;
  });
  await page.locator("#file").setInputFiles(prefix + "-" + name + ".mp4");
  await page.locator("#startReviewedAnalysis").click();
  if (cancel) await page.locator("#cancelAnalysis").click();
  await page.waitForFunction(() => !!window.lastOutcome, null, {
    timeout: 180000,
  });
  const outcome = await page.evaluate(() => window.lastOutcome);
  report.runs.push({ name, cancel, outcome });
  console.log(name, outcome);
  return outcome;
}
const stored = () =>
  page.evaluate((k) => JSON.parse(localStorage.getItem(k) || "[]"), key);
(async () => {
  try {
    await open();
    await page.locator("#welcomeSkip").click();
    // Fill a fresh profile to its real quota, including its final few bytes.
    await page.evaluate(() => {
      let i = 0;
      for (const n of [65536, 1024, 16, 1])
        for (;;) {
          try {
            localStorage.setItem("qa-fill-" + i++, "x".repeat(n));
          } catch {
            break;
          }
        }
    });
    await run("hold");
    const retry = page.locator("#attemptSave button");
    await retry.waitFor();
    assert.equal((await stored()).length, 0);
    await page.evaluate(() => {
      for (const k of Object.keys(localStorage))
        if (k.startsWith("qa-fill-")) localStorage.removeItem(k);
    });
    await retry.evaluate((b) => {
      b.click();
      b.click();
    });
    await page.waitForFunction((k) => !!localStorage.getItem(k), key);
    const [attempt] = await stored();
    assert.equal((await stored()).length, 1);
    assert(attempt.hold.seconds >= 1.5);
    assert(!("score" in attempt));
    report.hold = attempt;
    await context.close();
    await open();
    await page.locator("#home-analysis-history [data-attempt-id]").click();
    assert(
      (await page.locator("#historyReportBody").innerText()).includes(
        attempt.hold.seconds.toFixed(1),
      ),
    );
    assert.equal((await stored())[0].id, attempt.id);
    await page.keyboard.press("Escape");
    await page.locator("#navHistory").click();
    await page.locator("#history-list button").first().click();
    await page.keyboard.press("Escape");
    for (const name of ["double", "exit", "pullup", "blank"]) {
      const count = (await stored()).length;
      await run(name);
      const entries = await stored();
      if (["double", "exit"].includes(name)) {
        assert.equal(entries.length, count + 1);
        report.runs.at(-1).hold = entries.at(-1).hold;
        if (name === "double")
          assert(
            entries.at(-1).hold.start >= 3.9,
            "two bouts joined or shorter bout selected",
          );
        if (name === "exit")
          assert.equal(entries.at(-1).hold.endObserved, false);
      } else assert.equal(entries.length, count);
    }
    const count = (await stored()).length;
    assert.equal(await run("hold", { cancel: true }), "cancelled");
    assert.equal((await stored()).length, count);
    await page
      .locator("#file")
      .setInputFiles({
        name: "broken.mp4",
        mimeType: "video/mp4",
        buffer: Buffer.from("invalid"),
      });
    await page.locator('#uploadReview[data-state="error"]').waitFor();
    assert(await page.locator("#startReviewedAnalysis").isDisabled());
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.external, []);
    report.passed = true;
  } finally {
    fs.writeFileSync(output, JSON.stringify(report, null, 2));
    await context?.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
