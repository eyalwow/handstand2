// Exercise onboarding, settings, plan navigation and workout restoration through both shipped entry points.
const { chromium } = require("playwright"),
  assert = require("assert/strict"),
  fs = require("fs");
(async () => {
  const b = await chromium.launch({
    executablePath: "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  const root = process.argv[2] || "http://localhost:8800/";
  const evidence = { routes: [], errors: [] };
  try {
    for (const width of [320, 390, 1440])
      for (const surface of ["vercel-app", "mobile/ios/App/App/public"]) {
        const p = await b.newPage({
          viewport: { width, height: 844 },
          reducedMotion: "reduce",
        });
        p.on("pageerror", (e) => evidence.errors.push(e.message));
        const base = new URL(surface + "/", root).href;
        await p.goto(base);
        const click = (sel) => p.locator(sel).first().click();
        await click("#welcomeStart");
        await click("#goalChoices label");
        await click("#onboardingNext");
        await click("#interest-handstand");
        await click("#onboardingNext");
        await click("#onboardingNext");
        await click("#onboardingNext");
        await click("#aboutButton");
        await click(".privacy-details summary");
        await click("#cloudRequest");
        await click("#closeAbout");
        await p.reload();
        await click("#navTraining");
        await click("#start-workout");
        await click("#begin");
        await click("#next");
        await p.waitForFunction(
          () =>
            document
              .querySelector("#exercise-tabs button:nth-child(2)")
              .getAttribute("aria-pressed") === "true",
        );
        const name = await p.locator("#exercise-name").textContent();
        await p.locator("#set-list input").first().check();
        await p.reload();
        assert(await p.locator("#set-list input").first().isChecked());
        assert.equal(await p.locator("#exercise-name").textContent(), name);
        await click("#start-rest");
        const key = "handstand-lab-active-workout-v1";
        await p.waitForFunction(
          (k) => JSON.parse(localStorage.getItem(k)).restEndsAt !== null,
          key,
        );
        const deadline = await p.evaluate(
          (k) => JSON.parse(localStorage.getItem(k)).restEndsAt,
          key,
        );
        const cdp = await p.context().newCDPSession(p);
        await cdp.send("Page.setWebLifecycleState", { state: "frozen" });
        await new Promise((r) => setTimeout(r, 1100));
        await cdp.send("Page.setWebLifecycleState", { state: "active" });
        await p.reload();
        assert.equal(
          await p.evaluate(
            (k) => JSON.parse(localStorage.getItem(k)).restEndsAt,
            key,
          ),
          deadline,
        );
        await click(".exercise-guidance summary");
        await click("#exercise-details");
        await click("#detail-return-workout");
        assert.equal(await p.locator("#exercise-name").textContent(), name);
        await click("#finish");
        await p.locator("#confirm-finish").evaluate((btn) => {
          btn.click();
          btn.click();
        });
        await p.locator("#summary").waitFor();
        await click("#back-to-training");
        assert.equal(await p.locator("#history article").count(), 1);
        await p.evaluate(() => {
          const k = "handstand-lab-training-ui-v1",
            data = JSON.parse(localStorage.getItem(k));
          for (let i = 0; i < 6; i++)
            data.sessions.push({
              ...data.sessions[0],
              id: "qa" + i,
              name: "אימון " + i,
              date: "2020-01-0" + (i + 1),
            });
          localStorage.setItem(k, JSON.stringify(data));
        });
        await p.reload();
        assert.equal(await p.locator("#history article").count(), 7);
        await click("#nav-library");
        for (const q of [
          "handstand",
          "front lever",
          "planche",
          "פלאנץ׳",
          "פלאנץ",
        ]) {
          await p.locator("#library-search").fill(q);
          assert((await p.locator("#library-list article").count()) > 0, q);
        }
        assert.equal(
          await p.evaluate(
            () => document.documentElement.scrollWidth > innerWidth,
          ),
          false,
        );
        evidence.routes.push({ width, surface });
        await p.close();
      }
    assert.deepEqual(evidence.errors, []);
    console.log(evidence);
  } finally {
    await b.close();
    if (process.argv[3])
      fs.writeFileSync(process.argv[3], JSON.stringify(evidence, null, 2));
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
