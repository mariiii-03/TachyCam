// Browser E2E for the TachyCam frontend. Starts its own API on 127.0.0.1:8811 and always stops it.
// Run: make e2e   (or: cd tests/e2e && npm install && node ui.e2e.mjs)
import { chromium } from "playwright";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../..");
const PY = process.env.PY || path.join(REPO, ".venv/bin/python");
const PORT = 8811, BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = "/tmp/tachycam-shots";
const DESKTOP = { viewport: { width: 1280, height: 800 } };
const MOBILE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function assert(c, msg) { if (!c) throw new Error(msg); }
async function check(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log(`PASS ${name}`); }
  catch (e) { results.push({ name, ok: false }); console.log(`FAIL ${name}\n     ${String(e.message).split("\n")[0]}`); }
}

// ---- server ----
try { await fetch(`${BASE}/api/health`); console.error(`port ${PORT} is already in use`); process.exit(2); } catch { /* free */ }
const server = spawn(PY, ["-m", "uvicorn", "tachycam.api:app", "--host", "127.0.0.1", "--port", String(PORT)],
  { cwd: REPO, stdio: ["ignore", "ignore", "pipe"] });
const stopServer = () => { if (server.exitCode === null && !server.killed) server.kill("SIGTERM"); };
process.on("exit", stopServer);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { stopServer(); process.exit(130); });

let browser;
try {
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch { /* starting */ }
    if (i > 120) throw new Error("server did not start");
    await sleep(250);
  }
  const info = await (await fetch(`${BASE}/api/info`)).json();

  // ---- clips ----
  const tmp = mkdtempSync(path.join(tmpdir(), "tachycam-e2e-"));
  mkdirSync(SHOTS, { recursive: true });
  const synth = (name, args) => {
    const out = path.join(tmp, `${name}.mp4`);
    execFileSync(PY, ["-m", "tachycam", "synth", out, "--seconds", "20", ...args], { cwd: REPO, timeout: 120000, stdio: "ignore" });
    return out;
  };
  const clip36 = synth("bpm36", ["--bpm", "36"]);
  const clip52 = synth("bpm52", ["--bpm", "52"]);
  const still = synth("still", ["--bpm", "30", "--amp-px", "0"]);
  // the synth clips are MPEG-4 Part 2, which browsers cannot play; phones record H.264 like this copy
  const clip36h264 = path.join(tmp, "bpm36-h264.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", clip36, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", clip36h264], { timeout: 120000 });
  const y4m = path.join(tmp, "bpm36.y4m");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", clip36, "-pix_fmt", "yuv420p", y4m], { timeout: 120000 });

  browser = await chromium.launch({
    channel: "chrome", headless: true,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${y4m}`],
  });

  const watch = (page) => {
    const problems = [];
    page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text()}`); });
    page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
    page.on("requestfailed", (r) => problems.push(`requestfailed: ${r.url()}`));
    page.on("response", (r) => { if (r.status() >= 400) problems.push(`HTTP ${r.status()} ${r.url()}`); });
    return problems;
  };
  const open = async (opts, prep) => {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      window.__csp = [];
      const send = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.send = function (body) {
        if (body instanceof FormData) { const v = body.get("video"); window.__sent = { name: v.name, type: v.type, size: v.size }; }
        return send.call(this, body);
      };
      document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    const problems = watch(page);
    if (prep) await prep(page);
    await page.goto(`${BASE}/`);
    await page.waitForFunction(() => document.getElementById("disclaimer").textContent.length > 20);
    return { ctx, page, problems };
  };
  const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled" });
  const text = (page, sel) => page.locator(sel).innerText();
  const upload = async (page, file, age, unit = "m") => {
    await page.fill("#age", age == null ? "" : String(age));
    await page.click(`label[for=unit-${unit}]`);
    const resp = page.waitForResponse((r) => r.url().endsWith("/api/analyze"), { timeout: 60000 });
    await page.setInputFiles("#file", file);
    const r = await resp;
    const body = await r.json().catch(() => null);
    return body;
  };
  const waitResult = (page) => page.waitForSelector("#r-result:not([hidden])", { timeout: 60000 });
  const level = (page) => page.getAttribute("#r-result", "data-level");

  // ---- a. page load ----
  for (const [label, opts] of [["desktop", DESKTOP], ["mobile", MOBILE]]) {
    await check(`a. page load clean (${label})`, async () => {
      const { ctx, page, problems } = await open(opts);
      await page.waitForLoadState("networkidle");
      await page.waitForFunction((d) => document.getElementById("disclaimer").textContent === d, info.disclaimer, { timeout: 5000 });
      const csp = await page.evaluate(() => window.__csp);
      await shot(page, `idle-${label}`);
      await ctx.close();
      assert(problems.length === 0, problems.join(" | "));
      assert(csp.length === 0, `CSP: ${csp.join(" | ")}`);
    });
  }

  // ---- b. real backend (mobile) ----
  const real = {};
  {
    const { ctx, page } = await open(MOBILE);
    const runs = [
      ["notfast-36", clip36, 8, "m", async (b) => {
        assert(await level(page) === "notfast", `level ${await level(page)}`);
        assert((await text(page, "#r-rate")) === "36", "rate not 36");
        assert((await text(page, "#r-cutoff")).includes("50"), "cutoff 50 missing");
        const ticks = await page.locator("#strip .breath-tick").count();
        assert(ticks === b.waveform.breath_times_s.length, `ticks ${ticks} != ${b.waveform.breath_times_s.length}`);
      }],
      ["fast-52", clip52, 8, "m", async () => assert(await level(page) === "fast", `level ${await level(page)}`)],
      ["recount", still, 8, "m", async () => {
        assert(await level(page) === "recount", `level ${await level(page)}`);
        assert(!(await page.isVisible("#r-reading")) && !(await page.isVisible("#ruler-fig")), "number or ruler shown");
        const summary = (await text(page, "#r-summary")).replace("Count manually for 60 seconds.", "");
        assert(!/\d/.test(summary), `digits in summary: ${summary}`);
        assert(await page.locator("#strip .breath-tick").count() === 0, "ticks on recount");
        assert((await text(page, "#strip-caption")).startsWith("Not counted"), "no Not counted label");
      }],
      ["out-of-scope", clip36, 6, "y", async () => {
        assert(await level(page) === "out", `level ${await level(page)}`);
        assert((await text(page, "#r-cutoff")).includes("IMCI cutoffs are for children under 5"), "out text");
        assert((await text(page, "#r-rate")) === "36", "rate missing");
      }],
      ["no-age", clip36, null, "m", async () => {
        assert(await level(page) === "none", `level ${await level(page)}`);
        assert((await text(page, "#r-cutoff")) === "Add the child's age to apply the IMCI cutoff.", "add-age text");
      }],
    ];
    for (const [name, file, age, unit, verify] of runs) {
      await check(`b. real ${name}`, async () => {
        const body = await upload(page, file, age, unit);
        await waitResult(page);
        real[name] = body;
        await verify(body);
        await shot(page, `result-${name}-mobile`);
      });
      await page.click("#new-btn");
    }

    // ---- g. replay: the clip plays next to its breath marks, and tapping the trace seeks ----
    await check("g. replay is hidden when the browser cannot play the file", async () => {
      await upload(page, clip36, 8, "m");
      await waitResult(page);
      await page.waitForSelector("#replay-btn", { state: "hidden", timeout: 5000 });
      assert(await level(page) === "notfast", "result missing");
    });
    await page.click("#new-btn");
    await check("g. replay moves the playhead over the breath marks", async () => {
      await upload(page, clip36h264, 8, "m");
      await waitResult(page);
      assert(await level(page) === "notfast", `level ${await level(page)}`);
      await page.click("#replay-btn");
      await page.waitForFunction(() => document.getElementById("replay").currentTime > 1.5, null, { timeout: 15000 });
      const passed = await page.locator("#strip .breath-tick.passed").count();
      assert(passed >= 1, `no breath marks passed (${passed})`);
      assert((await text(page, "#replay-count")).startsWith("Breath "), "no breath counter");
      await shot(page, "replay-mobile");
      await page.click("#replay-btn");
      const box = await page.locator("#strip").boundingBox();
      await page.locator("#strip").click({ position: { x: box.width * 0.9, y: box.height / 2 } });
      await page.waitForFunction(() => document.getElementById("replay").currentTime > 12, null, { timeout: 5000 });
      const after = await page.locator("#strip .breath-tick.passed").count();
      assert(after > passed, `seek did not pass more marks (${after} <= ${passed})`);
    });
    await page.click("#new-btn");

    // ---- h. change age: the same clip is analysed again with the new age ----
    await check("h. change age re-sends the same video", async () => {
      await upload(page, clip36, 8, "m");
      await waitResult(page);
      await page.click("#change-age");
      await page.waitForSelector("#age:visible");
      await page.fill("#age", "14");
      await page.waitForSelector("#resend-box:not([hidden])");
      const resp = page.waitForResponse((r) => r.url().endsWith("/api/analyze"), { timeout: 60000 });
      await page.click("#resend");
      await resp;
      await waitResult(page);
      assert(await level(page) === "notfast", `level ${await level(page)}`);
      assert((await text(page, "#r-cutoff")).includes("40"), `cutoff not 40: ${await text(page, "#r-cutoff")}`);
      assert((await text(page, "#r-context")).includes("14 months"), "context age not updated");
    });
    await ctx.close();
  }

  // ---- c. mocked responses ----
  const okBody = (over = {}) => ({
    ...real["fast-52"], raw_estimate_bpm: 77.7, rate_bpm: 41.6, rate_rounded: 42,
    triage: { level: "FAST_BREATHING", cutoff_bpm: 40, message: "Fast breathing: 42/min is at or above the 40/min cutoff for this age. Follow IMCI pneumonia guidance and check danger signs." },
    ...over,
  });
  const json = (status, body, headers = {}) => ({ status, contentType: "application/json", headers, body: JSON.stringify(body) });
  const mocked = async (label, opts, handler, verify, prep) => {
    await check(label, async () => {
      const { ctx, page } = await open(opts, prep);
      if (handler) await page.route("**/api/analyze", handler);
      await verify(page);
      await ctx.close();
    });
  };
  await mocked("c. raw_estimate_bpm 77.7 never shown", MOBILE, (r) => r.fulfill(json(200, okBody())), async (page) => {
    await page.fill("#age", "14");
    await page.setInputFiles("#file", clip36);
    await waitResult(page);
    // chart geometry (path data, coordinates) is drawing, not data: leave it out of the search
    const all = await page.evaluate(() => document.body.innerText + document.body.outerHTML
      .replace(/\s(d|x|y|x1|x2|y1|y2|cx|cy|r|rx|width|height|viewBox|transform|style)="[^"]*"/g, ""));
    assert(!all.includes("77.7") && !all.includes("41.6"), "raw or decimal rate shown");
    assert((await text(page, "#r-rate")) === "42", "rate_rounded not shown");
  });
  const errors = [
    [413, { detail: "Video is larger than 50 MB." }, "Video is larger than 50 MB."],
    [415, { detail: "Unsupported file type. Send one of: .mp4." }, "Unsupported file type. Send one of: .mp4."],
    [422, { detail: "Video is too short: 4.0 s." }, "Video is too short: 4.0 s."],
    [422, { detail: [{ msg: "Input should be greater than or equal to 0" }, { msg: "Field required" }] }, "Input should be greater than or equal to 0; Field required"],
  ];
  for (const [status, body, expected] of errors) {
    await mocked(`c. ${status} shows detail (${Array.isArray(body.detail) ? "list" : "string"})`, MOBILE, (r) => r.fulfill(json(status, body)), async (page) => {
      await page.setInputFiles("#file", clip36);
      await page.waitForSelector("#r-error:not([hidden])");
      assert((await text(page, "#error-text")) === expected, `got ${await text(page, "#error-text")}`);
      if (status === 413) { await shot(page, "error-mobile"); }
    });
  }
  let calls = 0;
  await mocked("c. 503 retried automatically then result", MOBILE, (r) => {
    calls += 1;
    return calls === 1 ? r.fulfill(json(503, { detail: "Server is busy. Try again in a few seconds." }, { "Retry-After": "2" })) : r.fulfill(json(200, okBody()));
  }, async (page) => {
    await page.setInputFiles("#file", clip36);
    await page.waitForSelector("#r-error:not([hidden])");
    assert((await text(page, "#retry-text")).includes("Trying again in"), "no countdown");
    assert(await page.isVisible("#retry-now"), "no Try now button");
    await shot(page, "error-503-mobile");
    await waitResult(page);
    assert(calls === 2, `calls ${calls}`);
  });
  await mocked("c. network abort has its own message", MOBILE, (r) => r.abort("failed"), async (page) => {
    await page.setInputFiles("#file", clip36);
    await page.waitForSelector("#r-error:not([hidden])");
    assert((await text(page, "#error-text")).startsWith("Could not reach the server"), "network text");
  });
  await mocked("c. /api/info failing shows fallback disclaimer", MOBILE, null, async (page) => {
    await page.waitForSelector("#notice-offline:not([hidden])");
    assert((await text(page, "#disclaimer")) === info.disclaimer, "fallback disclaimer differs from server text");
  }, (page) => page.route("**/api/info", (r) => r.fulfill(json(500, { detail: "boom" }))));
  await mocked("c. ffmpeg false shows warning", MOBILE, null, async (page) => {
    await page.waitForSelector("#notice-ffmpeg:not([hidden])");
    assert((await text(page, "#notice-ffmpeg")).includes("cannot read browser videos"), "ffmpeg text");
  }, (page) => page.route("**/api/health", (r) => r.fulfill(json(200, { status: "ok", version: "0.3.0", ffmpeg: false, config_sha: "x" }))));

  // analysing state + desktop result states (replayed real responses)
  for (const [label, opts] of [["desktop", DESKTOP], ["mobile", MOBILE]]) {
    await mocked(`f. analysing + cancel, real server (${label})`, opts, null, async (page) => {
      await page.setInputFiles("#file", clip36);
      await page.waitForFunction(() => document.getElementById("progress-text").textContent === "Analysing", null, { timeout: 5000 });
      await sleep(1200);
      await shot(page, `analysing-${label}`);
      await page.click("#cancel");
      await page.waitForSelector("#r-empty:not([hidden])");
    });
  }
  for (const [name, age, unit] of [["notfast-36", 8, "m"], ["fast-52", 8, "m"], ["recount", 8, "m"], ["out-of-scope", 6, "y"], ["no-age", null, "m"]]) {
    await mocked(`f. desktop ${name}`, DESKTOP, (r) => r.fulfill(json(200, real[name])), async (page) => {
      await upload(page, clip36, age, unit);
      await waitResult(page);
      await shot(page, `result-${name}-desktop`);
    });
  }
  await mocked("f. desktop error", DESKTOP, (r) => r.fulfill(json(415, errors[1][1])), async (page) => {
    await page.setInputFiles("#file", clip36);
    await page.waitForSelector("#r-error:not([hidden])");
    await shot(page, "error-desktop");
  });

  // ---- i. manual count on RECOUNT (fake clock: no 60 s wait) ----
  await mocked("i. manual 60 s count shows the count next to the cutoff", MOBILE, (r) => r.fulfill(json(200, real["recount"])), async (page) => {
    await upload(page, still, 8, "m");
    await waitResult(page);
    assert(await page.isVisible("#manual"), "manual tool hidden on recount");
    await page.click("#manual-start");
    await page.waitForSelector("#manual-run:not([hidden])");
    for (let i = 0; i < 7; i++) await page.locator("#manual-tap").tap();
    assert((await text(page, "#manual-count")) === "7", `count ${await text(page, "#manual-count")}`);
    await shot(page, "manual-running-mobile");
    await page.clock.fastForward(61000);
    await page.waitForSelector("#manual-result:not([hidden])");
    assert((await text(page, "#manual-total")) === "7 breaths in 60 seconds", `total ${await text(page, "#manual-total")}`);
    assert((await text(page, "#manual-cutoff")).includes("50"), "cutoff missing");
    await shot(page, "manual-done-mobile");
  }, (page) => page.clock.install());
  await mocked("i. manual count is not offered for a counted result", MOBILE, (r) => r.fulfill(json(200, real["notfast-36"])), async (page) => {
    await upload(page, clip36, 8, "m");
    await waitResult(page);
    assert(!(await page.isVisible("#manual")), "manual tool shown on a counted result");
  });

  // ---- j. theme and print ----
  await mocked("j. dark theme switch is applied and remembered", DESKTOP, (r) => r.fulfill(json(200, real["fast-52"])), async (page) => {
    await page.click("#theme-btn");
    const bg = await page.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor]);
    assert(bg[0] === "dark" && bg[1] === "rgb(14, 16, 19)", `theme ${bg}`);
    await page.reload();
    await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    await upload(page, clip52, 8, "m");
    await waitResult(page);
    await shot(page, "result-fast-52-dark-desktop");
  });
  await mocked("j. print shows the report without the controls", DESKTOP, (r) => r.fulfill(json(200, real["notfast-36"])), async (page) => {
    await upload(page, clip36, 8, "m");
    await waitResult(page);
    await page.emulateMedia({ media: "print" });
    assert(!(await page.isVisible("#setup")) && !(await page.isVisible("#new-btn")), "controls visible in print");
    assert(await page.isVisible("#r-rate") && await page.isVisible("#disclaimer"), "report or disclaimer missing in print");
    await shot(page, "print-desktop");
  });

  // ---- d. recording with the fake camera ----
  for (const [label, opts] of [["mobile", MOBILE], ["desktop", DESKTOP]]) {
    await check(`d. recording (${label})`, async () => {
      const { ctx, page } = await open({ ...opts, permissions: ["camera"] });
      await page.fill("#age", "8");
      await page.click("#cam-open");
      await page.waitForSelector("#viewfinder:not([hidden])");
      await page.waitForFunction(() => document.getElementById("preview").readyState >= 2, null, { timeout: 10000 });
      assert((await text(page, "#frame-text")).toLowerCase().includes("chest fills this box"), "framing text");
      await page.waitForFunction(() => document.getElementById("live-light").dataset.state !== "wait", null, { timeout: 5000 });
      assert((await text(page, "#live-light")).length > 0 && (await text(page, "#live-steady")).length > 0, "live checks empty");
      await shot(page, `camera-live-${label}`);
      await page.click("#rec-btn");
      await page.waitForSelector("#leadin:not([hidden])", { timeout: 2000 });
      await page.waitForSelector("#rec-btn.is-recording", { timeout: 6000 });
      await sleep(2000);
      const left = Number(await text(page, "#count-digits"));
      assert(await page.isVisible("#countdown") && left < 30 && left >= 26, `countdown ${left}`);
      await shot(page, `recording-${label}`);
      if (label === "desktop") { await page.click("#cam-close"); await ctx.close(); return; }
      await sleep(10200);
      const req = page.waitForRequest((r) => r.url().endsWith("/api/analyze"));
      const resp = page.waitForResponse((r) => r.url().endsWith("/api/analyze"), { timeout: 60000 });
      await page.click("#rec-btn");
      await req;
      const sent = await page.evaluate(() => window.__sent);
      console.log(`     recording upload: ${JSON.stringify(sent)}`);
      assert(sent && sent.name === "recording.webm" && sent.type === "video/webm" && sent.size > 0, "not a WebM upload");
      const tracks = await page.evaluate(() => document.getElementById("preview").srcObject);
      assert(tracks === null, "camera still attached");
      const r = await resp;
      const body = await r.json();
      await waitResult(page);
      const lv = await level(page);
      console.log(`     recording: HTTP ${r.status()}, level ${lv}, rate_rounded ${body.rate_rounded}, accepted ${body.accepted}, duration ${body.duration_s} s`);
      assert(["notfast", "fast", "recount", "out", "none"].includes(lv), "no valid state");
      await shot(page, "result-recorded-mobile");
      await ctx.close();
    });
  }

  // ---- e. keyboard ----
  await check("e. keyboard flow with visible focus", async () => {
    const { ctx, page } = await open(DESKTOP);
    const seen = [];
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press("Tab");
      const f = await page.evaluate(() => {
        const a = document.activeElement, s = getComputedStyle(a);
        return { id: a.id, outline: s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2 };
      });
      seen.push(f);
      if (f.id === "upload-btn") break;
    }
    const ids = seen.map((s) => s.id);
    assert(ids.includes("age") && ids.includes("cam-open") && ids.includes("upload-btn"), `tab order ${ids.join(",")}`);
    assert(seen.filter((s) => ["age", "cam-open", "upload-btn"].includes(s.id)).every((s) => s.outline), "focus not visible");
    await shot(page, "focus-upload-desktop");
    await page.route("**/api/analyze", (r) => r.fulfill(json(200, real["notfast-36"])));
    const chooser = page.waitForEvent("filechooser");
    await page.keyboard.press("Enter");
    await (await chooser).setFiles(clip36);
    await waitResult(page);
    await page.waitForFunction(() => document.activeElement.id === "r-heading");
    await ctx.close();
  });
} catch (e) {
  results.push({ name: `setup: ${e.message}`, ok: false });
  console.log(`FAIL setup: ${e.stack}`);
} finally {
  if (browser) await browser.close();
  stopServer();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed. Screenshots in ${SHOTS}`);
process.exit(failed ? 1 : 0);
