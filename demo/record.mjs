// Records every demo scene as 1920x1080 frames (Chrome DevTools screencast) and turns them into
// constant-30-fps clips in build/video/. App scenes drive the real TachyCam UI on the running API
// (make api); actions fire when the matching narration sentence starts (build/voice/*.srt).
// Run from demo/: node record.mjs [scene ids...]
import { chromium } from "../tests/e2e/node_modules/playwright/index.mjs";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUILD = path.join(HERE, "build");
const API = process.env.TACHYCAM_URL || "http://127.0.0.1:8000";
const narration = JSON.parse(readFileSync(path.join(HERE, "narration.json"), "utf8"));
const only = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const srtStarts = (id) => readFileSync(path.join(BUILD, "voice", `${id}.srt`), "utf8")
  .split(/\r?\n/).filter((l) => l.includes("-->"))
  .map((l) => { const [h, m, s] = l.split(" --> ")[0].split(":"); return +h * 3600 + +m * 60 + parseFloat(s.replace(",", ".")); });
const audioDur = (id) => parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path.join(BUILD, "voice", `${id}.mp3`)]).toString());
const sceneDur = (id) => audioDur(id) + narration.scenes.find((s) => s.id === id).pad;

// ---- screencast capture ----
async function capture(page, id, run) {
  const dir = path.join(BUILD, "frames", id);
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  cdp.on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
    const f = path.join(dir, `${String(frames.length).padStart(5, "0")}.jpg`);
    writeFileSync(f, Buffer.from(data, "base64"));
    frames.push({ f, t: Date.now() / 1000 }); // arrival time: the CDP timestamp clock can be offset from Date.now
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  const t0 = Date.now() / 1000;
  const dur = sceneDur(id);
  const at = async (sec) => { const wait = (t0 + sec) * 1000 - Date.now(); if (wait > 0) await sleep(wait); };
  await run(at, srtStarts(id));
  await at(dur);
  await cdp.send("Page.stopScreencast");
  await sleep(150);
  await cdp.detach();
  // ffconcat with real frame timings, then resample to constant 30 fps of exactly `dur` seconds
  const lines = ["ffconcat version 1.0"];
  frames.forEach((fr, i) => {
    const next = i + 1 < frames.length ? frames[i + 1].t : t0 + dur;
    const start = i === 0 ? t0 : fr.t;
    lines.push(`file '${fr.f}'`, `duration ${Math.max(0.001, next - start).toFixed(4)}`);
  });
  lines.push(`file '${frames.at(-1).f}'`);
  writeFileSync(path.join(dir, "list.txt"), lines.join("\n"));
  mkdirSync(path.join(BUILD, "video"), { recursive: true });
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"),
    "-vf", "scale=1920:1080:flags=lanczos,fps=30,format=yuv420p", "-t", dur.toFixed(3),
    "-c:v", "libx264", "-preset", "medium", "-crf", "16", path.join(BUILD, "video", `${id}.mp4`)]);
  console.log(`${id}: ${frames.length} frames, ${dur.toFixed(1)} s`);
}

// ---- HTML scenes ----
async function htmlScene(browser, id, prep) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await ctx.newPage();
  await page.goto("file://" + path.join(HERE, `scenes.html?s=${id}`));
  await page.evaluate(() => document.fonts.ready);
  if (prep) await prep(page);
  await capture(page, id, async (at, cues) => {
    for (let i = 0; i < cues.length; i++) { await at(cues[i]); await page.evaluate((n) => window.cue(n), i); }
  });
  await ctx.close();
}

// ---- app scenes (one page, so the story continues from one result to the next) ----
const OVERLAY = () => {
  const css = document.createElement("style");
  css.textContent = `
    #demo-cursor { position: fixed; z-index: 99999; width: 26px; height: 26px; margin: -4px 0 0 -4px; pointer-events: none;
      background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M3 2l7 19 2.6-7.4L20 11z' fill='%23111' stroke='%23fff' stroke-width='1.6' stroke-linejoin='round'/%3E%3C/svg%3E") no-repeat; transition: transform .12s; }
    #demo-cursor.down { transform: scale(.82); }
    #demo-ring { position: fixed; z-index: 99998; width: 46px; height: 46px; margin: -23px 0 0 -23px; border-radius: 50%; border: 3px solid #E0552E; opacity: 0; pointer-events: none; }
    #demo-ring.go { animation: ring .5s ease-out; }
    @keyframes ring { from { opacity: .9; transform: scale(.4); } to { opacity: 0; transform: scale(1.6); } }
    #demo-badge { position: fixed; z-index: 99997; left: 50%; top: 128px; transform: translateX(-50%); font: 600 13px "IBM Plex Mono", monospace;
      letter-spacing: .1em; background: #1d2a2e; color: #F5B93C; padding: 7px 14px; border-radius: 6px; pointer-events: none; opacity: 0; transition: opacity .5s; }
    #demo-badge.on { opacity: .96; }`;
  document.head.append(css);
  const c = Object.assign(document.createElement("div"), { id: "demo-cursor" });
  const r = Object.assign(document.createElement("div"), { id: "demo-ring" });
  const b = Object.assign(document.createElement("div"), { id: "demo-badge", textContent: "SYNTHETIC TEST CLIP · NOT A REAL CHILD" });
  document.body.append(c, r, b);
  c.style.left = "760px"; c.style.top = "420px";
  addEventListener("mousemove", (e) => { c.style.left = e.clientX + "px"; c.style.top = e.clientY + "px"; }, true);
  addEventListener("mousedown", (e) => { c.classList.add("down"); r.style.left = e.clientX + "px"; r.style.top = e.clientY + "px"; r.classList.remove("go"); void r.offsetWidth; r.classList.add("go"); }, true);
  addEventListener("mouseup", () => c.classList.remove("down"), true);
};

let mouse = { x: 760, y: 420 };
async function moveTo(page, sel, steps = 28) {
  const box = await page.locator(sel).first().boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y, { steps }); mouse = { x, y };
}
async function clickOn(page, sel) { await moveTo(page, sel); await sleep(180); await page.mouse.down(); await sleep(90); await page.mouse.up(); }
async function scrollToSel(page, sel, offset = 150) {
  await page.evaluate(([s, o]) => { const el = document.querySelector(s); window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - o, behavior: "smooth" }); }, [sel, offset]);
}
async function scrollTop(page) { await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" })); }
const sample = (n) => `button.sample[data-sample$="${n}.mp4"]`;
const waitLevel = (page, lvl) => page.waitForFunction((l) => { const r = document.getElementById("r-result"); return r && !r.hidden && r.dataset.level === l; }, lvl, { timeout: 30000 });

async function appScenes(browser, ids) {
  const ctx = await browser.newContext({ viewport: { width: 1536, height: 864 }, deviceScaleFactor: 1.25 });
  const page = await ctx.newPage();
  await page.addInitScript(() => { try { localStorage.clear(); } catch {} });
  await page.goto(API + "/");
  await page.waitForFunction(() => document.getElementById("disclaimer").textContent.length > 20);
  await page.evaluate(OVERLAY);
  await page.evaluate(() => document.fonts.ready);
  await sleep(500);

  if (ids.includes("s3_fast")) await capture(page, "s3_fast", async (at, c) => {
    await at(c[1]); await clickOn(page, "#age"); await sleep(250); await page.keyboard.type("14", { delay: 260 });
    await at(c[2] - 0.6); await clickOn(page, "label[for=unit-m]");
    await at(c[3]); await scrollToSel(page, "#samples", 330); await sleep(700);
    await page.evaluate(() => document.getElementById("demo-badge").classList.add("on"));
    await moveTo(page, sample("synthetic-52"), 30);
    await at(c[4] + 0.4); await clickOn(page, sample("synthetic-52"));
    await waitLevel(page, "fast"); await sleep(250); await scrollTop(page);
    await at(c[7] - 0.2); await scrollToSel(page, "#strip", 260); await moveTo(page, "#strip", 35);
    await at(c[8]); await scrollToSel(page, "#checks", 140); await moveTo(page, "#checks-list", 35);
    await at(c[9] - 0.3); await scrollToSel(page, "#strip", 300); await sleep(600); await clickOn(page, "#replay-btn");
  });

  if (ids.includes("s4_notfast")) await capture(page, "s4_notfast", async (at, c) => {
    await scrollToSel(page, "#samples", 330); await sleep(800);
    await moveTo(page, sample("synthetic-36"), 30); await clickOn(page, sample("synthetic-36"));
    await waitLevel(page, "notfast"); await sleep(200); await scrollTop(page);
    await at(c[2] + 0.2); await moveTo(page, "#r-result", 30);
  });

  if (ids.includes("s5_refuse")) await capture(page, "s5_refuse", async (at, c) => {
    await scrollToSel(page, "#samples", 330); await sleep(800);
    await moveTo(page, sample("synthetic-still"), 30);
    await at(c[0] + 1.8); await clickOn(page, sample("synthetic-still"));
    await waitLevel(page, "recount"); await sleep(200); await scrollTop(page);
    await at(c[3] - 0.3); await scrollToSel(page, "#manual", 200); await sleep(800); await moveTo(page, "#manual-start", 30);
    await at(c[4] + 1.8); await clickOn(page, "#manual-start"); await sleep(900);
    for (let i = 0; i < 6; i++) { await clickOn(page, "#manual-tap"); await sleep(650); }
  });
  await ctx.close();
}

// ---- run ----
const want = (id) => only.length === 0 || only.includes(id);
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--hide-scrollbars", "--force-color-profile=srgb"] });
try {
  const termHtml = () => {
    const log = existsSync("/tmp/tc_synth.log") ? readFileSync("/tmp/tc_synth.log", "utf8") : "";
    const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const tail = log.trim().split("\n").filter((l) => l.trim()).slice(-16).map((l) => {
      const e = esc(l.length > 84 ? l.slice(0, 83) + "…" : l);
      return /MAE|accepted|refused|within|sensitivity/i.test(l) ? `<span class="hl">${e}</span>` : e;
    });
    return `<span class="p">$</span> make synthetic\n` + tail.join("\n");
  };
  const html = (async () => {
    for (const id of ["s1_cold", "s2_title", "s6_pipeline", "s7_eval", "s8_honest", "s9_close"].filter(want))
      await htmlScene(browser, id, id === "s8_honest" ? (p) => p.evaluate((h) => window.setTerm(h), termHtml()) : null);
  })();
  await html; // one scene at a time, so screencast frames are not starved of CPU
  await appScenes(browser, ["s3_fast", "s4_notfast", "s5_refuse"].filter(want));
} finally { await browser.close(); }
