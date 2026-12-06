// TachyCam frontend: age -> video (record, upload or sample) -> report.
// Talks only to the API in docs/API.md. Views: setup | camera | progress | error | report.
import { DEFAULT_RETRY_S, FALLBACK_INFO, LEADIN_SECONDS, MAX_AUTO_RETRIES, RECORD_SECONDS, SAMPLES, VIDEO_TYPES } from "./config.js";
import { applyStrings, t } from "./strings.js";
import { analyze, detailText, getJSON } from "./api.js";
import { renderIcon, renderRuler, renderSpark, renderStrip, setPlayhead } from "./chart.js";
import { cameraErrorKey, cameraProblem, makeRecorder, openCamera, pickRecorderType, stopStream } from "./capture.js";
import { startLiveCheck } from "./live.js";
import { createManualCount } from "./manual.js";
import { initTheme } from "./theme.js";

const $ = (id) => document.getElementById(id);
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const wide = window.matchMedia("(min-width: 1024px)");
const SVG_NS = "http://www.w3.org/2000/svg";
const CHECK_KEYS = ["irregular_motion", "not_periodic", "estimates_disagree", "too_little_motion", "edge_of_range"];
const PANELS = { setup: "r-empty", camera: "camera", progress: "r-progress", error: "r-error", report: "r-result" };

const state = {
  info: FALLBACK_INFO,
  infoOk: false,
  view: "setup",
  file: null,          // last video sent (kept in memory only, for "change age" and replay)
  source: "uploaded",  // recorded | uploaded | sample
  ageMonths: null,
  xhr: null,
  retries: 0,
  timers: [],
  result: null,
  cam: null,
  replayUrl: null,
  replayRaf: 0,
  chartW: 0,
};
let manual;

// ---------- small helpers ----------
function show(el, on = true) { el.hidden = !on; }
function setText(el, s) { el.textContent = s; }
function clearTimers() { for (const id of state.timers) { clearTimeout(id); clearInterval(id); } state.timers = []; }
function later(fn, ms) { state.timers.push(setTimeout(fn, ms)); }
function every(fn, ms) { state.timers.push(setInterval(fn, ms)); }
function oneDecimal(n) { return (Math.round(n * 10) / 10).toString(); }
function span(cls, s) { const e = document.createElement("span"); e.className = cls; e.textContent = s; return e; }
function vibrate(p) { try { if ("vibrate" in navigator) navigator.vibrate(p); } catch { /* not supported */ } }

function setView(v) {
  state.view = v;
  document.body.dataset.view = v;
  for (const [name, id] of Object.entries(PANELS)) show($(id), name === v);
  $("setup").inert = v === "camera" || v === "progress";
  show($("back-result"), v === "setup" && Boolean(state.result));
  updateFlow();
}

function ageShort(months) {
  return months < 24 ? t("ageMonthsShort", { m: oneDecimal(months) }) : t("ageYearsShort", { y: oneDecimal(months / 12) });
}

/** The Age -> Video -> Result bar: where the user is, and what each step holds. */
function updateFlow() {
  const v = state.view, reported = v === "report" && Boolean(state.result);
  const age = readAge();
  const months = reported ? state.ageMonths : !age.error && age.months != null ? age.months : null;
  const step = (n, st, sub) => {
    const li = $(`flow-${n}`);
    li.dataset.state = st;
    if (st === "current") li.setAttribute("aria-current", "step");
    else li.removeAttribute("aria-current");
    setText($(`flow-${n}-sub`), sub);
  };
  const ageDone = months != null;
  step(1, ageDone ? "done" : v === "setup" ? "current" : "skip",
    ageDone ? ageShort(months) : v === "setup" ? t("flowOptional") : t("flowNoAge"));
  const src = { recorded: "flowSrcRecorded", uploaded: "flowSrcUploaded", sample: "flowSrcSample" }[state.source] || "flowSrcUploaded";
  const vid = { setup: [ageDone ? "current" : "upcoming", t("flowChoose")], camera: ["current", t("flowFilming")],
    progress: ["current", t("flowSending")], error: ["current", t("flowFailed")], report: ["done", t(src)] }[v];
  step(2, vid[0], vid[1]);
  step(3, reported ? "done" : "upcoming", reported ? t(`level_${levelOf(state.result)}`) : v === "progress" ? t("flowWaiting") : "");
}

function setDisclaimer(text) { setText($("disclaimer"), text); }

function setStatus(kind) { // checking | ok | warn | down
  $("server-status").dataset.status = kind;
  setText($("server-status-text"), t({ checking: "statusChecking", ok: "statusOk", warn: "statusWarn", down: "statusDown" }[kind]));
}

// ---------- server info ----------
async function loadInfo() {
  try {
    const info = await getJSON("/api/info");
    state.info = { ...FALLBACK_INFO, ...info };
    state.infoOk = true;
    setDisclaimer(info.disclaimer || t("disclaimerFallback"));
    if (info.version) setText($("version"), t("version", { v: info.version }));
  } catch {
    state.infoOk = false;
    setDisclaimer(t("disclaimerFallback"));
    setText($("notice-offline"), t("serverUnreachable"));
    show($("notice-offline"));
    setStatus("down");
  }
  setUploadSub();
  renderBands();
  updateAgeHelp();
}

async function loadHealth() {
  try {
    const h = await getJSON("/api/health");
    if (h && h.ffmpeg === false) {
      setText($("notice-ffmpeg"), t("ffmpegMissing"));
      show($("notice-ffmpeg"));
      setStatus("warn");
    } else if ($("server-status").dataset.status !== "down") {
      setStatus("ok");
    }
  } catch {
    setStatus("down");
  }
}

function setUploadSub() {
  const i = state.info;
  setText($("upload-sub"), t("uploadSub", { mb: i.max_upload_mb, min: i.min_seconds, max: i.max_seconds }));
}

// ---------- step 1: age ----------
function unitIsYears() { return $("unit-y").checked; }

function readAge() {
  const input = $("age");
  if (input.validity.badInput) return { error: t("ageInvalid") };
  const raw = input.value.trim();
  if (raw === "") return { months: null };
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return { error: t("ageInvalid") };
  const months = unitIsYears() ? n * 12 : n;
  if (months > 1200) return { error: t("ageTooHigh") };
  return { months: Math.round(months * 100) / 100 };
}

function bandFor(months) {
  return state.info.imci_bands.find((b) => months >= b.from_months && months < b.to_months) || null;
}

function bandRange(b) {
  return b.from_months === 0 ? t("bandUnder", { to: b.to_months }) : t("bandRange", { from: b.from_months, to: b.to_months });
}

function renderBands(activeMonths = null) {
  const list = $("bands");
  list.replaceChildren();
  const active = activeMonths == null ? null : bandFor(activeMonths);
  for (const b of state.info.imci_bands) {
    const li = document.createElement("li");
    li.className = "band";
    const on = active === b;
    if (on) li.setAttribute("aria-current", "true");
    li.append(span("band-range", bandRange(b)), span("band-cut mono", t("perMin", { c: b.cutoff_bpm })));
    if (on) li.append(span("band-tag", t("applies")));
    list.append(li);
  }
}

function updateAgeHelp() {
  ageHelp();
  updateFlow();
}

function ageHelp() {
  const age = readAge();
  const help = $("age-help"), err = $("age-error");
  $("age").setAttribute("aria-invalid", age.error ? "true" : "false");
  show(err, Boolean(age.error));
  setText(err, age.error || "");
  if (age.error) { setText(help, ""); renderBands(); updateResend(); return; }
  if (age.months == null) { setText(help, t("ageOptional")); renderBands(); updateResend(); return; }
  const months = unitIsYears() ? t("ageMonths", { m: oneDecimal(age.months) }) : "";
  const b = bandFor(age.months);
  setText(help, b ? t("ageBand", { months, range: bandRange(b), cutoff: b.cutoff_bpm }) : t("ageOver", { months }));
  renderBands(age.months);
  updateResend();
}

function stepAge(dir) {
  const input = $("age");
  const cur = Number(input.value);
  const base = Number.isFinite(cur) && input.value.trim() !== "" ? cur : 0;
  input.value = String(Math.max(0, Math.round((base + dir) * 10) / 10));
  updateAgeHelp();
}

function updateResend() {
  const age = readAge();
  const changed = !age.error && age.months !== state.ageMonths;
  show($("resend-box"), Boolean(state.file && state.result && changed && !state.xhr));
}

function ageText(months) {
  if (months == null) return t("ctxNoAge");
  return t("ctxAge", { a: months < 24 ? t("ageMonthsShort", { m: oneDecimal(months) }) : t("ageYearsShort", { y: oneDecimal(months / 12) }) });
}

// ---------- step 2: video ----------
function videoError(msg) {
  const el = $("video-error");
  setText(el, msg || "");
  show(el, Boolean(msg));
}

function extOf(name) {
  const m = /\.[^./\\]+$/.exec(name || "");
  return m ? m[0].toLowerCase() : "";
}

function probeDuration(file) {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(file);
    let done = false;
    const finish = (d) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(d);
    };
    const timer = setTimeout(() => finish(NaN), 4000);
    v.preload = "metadata";
    v.muted = true;
    v.addEventListener("loadedmetadata", () => finish(v.duration));
    v.addEventListener("error", () => finish(NaN));
    v.src = url;
  });
}

async function checkFile(file, { probe = true } = {}) {
  const info = state.info;
  const type = (file.type || "").split(";")[0].trim().toLowerCase();
  if (!info.accepted_extensions.includes(extOf(file.name)) && !VIDEO_TYPES.includes(type)) {
    return t("badType", { list: info.accepted_extensions.join(", ") });
  }
  if (file.size === 0) return t("emptyFile");
  if (file.size > info.max_upload_mb * 1024 * 1024) return t("tooBig", { mb: info.max_upload_mb });
  if (probe) {
    const d = await probeDuration(file);
    if (Number.isFinite(d) && d > 0 && d < info.min_seconds) return t("tooShort", { s: oneDecimal(d), min: info.min_seconds });
  }
  return null;
}

async function submit(file, opts = {}) {
  videoError("");
  const age = readAge();
  if (age.error) {
    updateAgeHelp();
    setView("setup");
    $("age").focus();
    return;
  }
  const problem = await checkFile(file, opts);
  if (problem) {
    videoError(problem);
    if (state.view !== "report") setView("setup");
    return;
  }
  state.file = file;
  if (opts.source) state.source = opts.source;
  state.ageMonths = age.months;
  state.retries = 0;
  send();
}

// ---------- camera ----------
function camUi(mode) { // "off" | "ready" | "leadin" | "recording"
  const on = mode !== "off";
  show($("viewfinder"), on);
  show($("rec-controls"), on);
  show($("countdown"), mode === "ready" || mode === "recording");
  show($("leadin"), mode === "leadin");
  show($("rec-badge"), mode === "recording");
  const btn = $("rec-btn");
  btn.classList.toggle("is-recording", mode === "recording");
  btn.classList.toggle("is-leadin", mode === "leadin");
  setText($("rec-label"), mode === "recording" ? t("recStop") : mode === "leadin" ? t("recCancelStart") : t("recStart"));
  btn.setAttribute("aria-label", mode === "recording" ? t("recStopAria")
    : mode === "leadin" ? t("recCancelAria") : t("recStartAria", { s: RECORD_SECONDS }));
  setText($("cam-hint"), mode === "ready" ? t("recReady", { s: RECORD_SECONDS })
    : mode === "leadin" ? t("recLeadIn") : mode === "recording" ? t("recOn", { min: state.info.min_seconds }) : "");
  if (mode !== "recording") { setSweep(0, RECORD_SECONDS); setRecTime(0); }
}

function setSweep(elapsed, total) {
  const left = Math.max(0, total - elapsed);
  const f = Math.min(1, elapsed / total);
  setText($("count-digits"), String(Math.ceil(left - 1e-6)));
  $("sweep-arc").style.strokeDashoffset = String(100 - f * 100);
  $("cam-progress-bar").style.transform = `scaleX(${f.toFixed(4)})`;
}

/** Fit the framing guide to the picture actually shown (object-fit: contain leaves bars). */
function fitOverlay() {
  const v = $("preview"), box = $("vf-fit");
  const W = v.clientWidth, H = v.clientHeight, vw = v.videoWidth, vh = v.videoHeight;
  const s = W && H && vw && vh ? Math.min(W / vw, H / vh) : 0;
  const w = s ? vw * s : W, h = s ? vh * s : H;
  box.style.left = `${Math.round((W - w) / 2)}px`;
  box.style.top = `${Math.round((H - h) / 2)}px`;
  box.style.width = `${Math.round(w)}px`;
  box.style.height = `${Math.round(h)}px`;
}

function setRecTime(s) {
  const sec = Math.floor(s);
  setText($("rec-time"), `0:${String(sec).padStart(2, "0")}`);
}

function renderLive({ steady, light }) {
  const put = (id, st, okKey, badKey) => {
    const li = $(id);
    li.dataset.state = st == null ? "wait" : st === "ok" ? "ok" : "warn";
    setText(li.querySelector(".chip-text"), st == null ? t("liveWait") : st === "ok" ? t(okKey) : t(badKey));
  };
  put("live-steady", steady, "liveSteady", "liveShaky");
  put("live-light", light, "liveLight", "liveDark");
}

async function keepAwake(cam) {
  try {
    if (!("wakeLock" in navigator)) return;
    const lock = await navigator.wakeLock.request("screen");
    if (state.cam === cam) cam.wake = lock;
    else lock.release().catch(() => {});
  } catch { /* not allowed here: the screen may dim, recording still works */ }
}

async function openCam() {
  videoError("");
  const problem = cameraProblem();
  if (problem) { videoError(t(problem)); return; }
  let stream;
  try {
    stream = await openCamera();
  } catch (e) {
    videoError(t(cameraErrorKey(e)));
    return;
  }
  const cam = { stream, rec: null, chunks: [], t0: 0, seconds: 0, mime: "", discard: false,
    raf: 0, stopTimer: 0, tick: 0, leadTimer: 0, leadTick: 0, stopLive: null, wake: null, from: state.view };
  state.cam = cam;
  $("preview").srcObject = stream;
  setView("camera");
  camUi("ready");
  fitOverlay();
  cam.stopLive = startLiveCheck($("preview"), renderLive);
  keepAwake(cam);
  $("rec-btn").focus();
}

function closeCam({ back = true } = {}) {
  const cam = state.cam;
  if (!cam) return;
  if (cam.rec && cam.rec.state === "recording") { cam.discard = true; cam.rec.stop(); }
  endTimers(cam);
  if (cam.stopLive) cam.stopLive();
  if (cam.wake) cam.wake.release().catch(() => {});
  stopStream(cam.stream);
  $("preview").srcObject = null;
  state.cam = null;
  camUi("off");
  if (back && state.view === "camera") setView(cam.from === "report" && state.result ? "report" : "setup");
}

function endTimers(cam) {
  cancelAnimationFrame(cam.raf);
  clearTimeout(cam.stopTimer);
  clearInterval(cam.tick);
  clearTimeout(cam.leadTimer);
  clearInterval(cam.leadTick);
  cam.leadTimer = 0;
}

function startLeadIn() {
  const cam = state.cam;
  if (!cam) return;
  let n = LEADIN_SECONDS;
  camUi("leadin");
  setText($("leadin"), String(n));
  cam.leadTick = setInterval(() => { n -= 1; if (n > 0) setText($("leadin"), String(n)); }, 1000);
  cam.leadTimer = setTimeout(() => { clearInterval(cam.leadTick); cam.leadTimer = 0; startRec(); }, LEADIN_SECONDS * 1000);
}

function cancelLeadIn() {
  const cam = state.cam;
  if (!cam) return;
  clearTimeout(cam.leadTimer);
  clearInterval(cam.leadTick);
  cam.leadTimer = 0;
  camUi("ready");
}

function startRec() {
  const cam = state.cam;
  if (!cam) return;
  const mime = pickRecorderType();
  try {
    cam.rec = makeRecorder(cam.stream, mime, state.info.max_upload_mb);
  } catch {
    closeCam();
    videoError(t("cam_norecorder"));
    return;
  }
  cam.mime = cam.rec.mimeType || mime || "video/webm";
  cam.chunks = [];
  cam.rec.addEventListener("dataavailable", (e) => { if (e.data && e.data.size) cam.chunks.push(e.data); });
  cam.rec.addEventListener("stop", () => onRecStop(cam));
  cam.rec.start(1000);
  cam.t0 = performance.now();
  camUi("recording");
  vibrate(30);
  cam.stopTimer = setTimeout(stopRec, RECORD_SECONDS * 1000);
  const update = () => {
    const s = (performance.now() - cam.t0) / 1000;
    setSweep(s, RECORD_SECONDS);
    setRecTime(s);
  };
  if (reduceMotion.matches) cam.tick = setInterval(update, 250);
  else {
    const frame = () => { update(); cam.raf = requestAnimationFrame(frame); };
    cam.raf = requestAnimationFrame(frame);
  }
}

function stopRec() {
  const cam = state.cam;
  if (!cam || !cam.rec || cam.rec.state !== "recording") return;
  cam.seconds = Math.min(RECORD_SECONDS, (performance.now() - cam.t0) / 1000);
  endTimers(cam);
  vibrate([60, 50, 60]);
  cam.rec.stop();
}

function onRecStop(cam) {
  if (cam.discard) return;
  const base = cam.mime.split(";")[0].trim() || "video/webm";
  const ext = base === "video/mp4" ? ".mp4" : ".webm";
  const blob = new Blob(cam.chunks, { type: base });
  closeCam({ back: false });
  if (cam.seconds < state.info.min_seconds) {
    setView("setup");
    videoError(t("recTooShort", { s: Math.floor(cam.seconds), min: state.info.min_seconds }));
    $("cam-open").focus();
    return;
  }
  submit(new File([blob], `recording${ext}`, { type: base }), { probe: false, source: "recorded" });
}

// ---------- sending ----------
function setPhase(phase) { // upload | analyse
  $("ph-upload").dataset.state = phase === "upload" ? "active" : "done";
  $("ph-analyse").dataset.state = phase === "analyse" ? "active" : "pending";
}

function send() {
  clearTimers();
  teardownReplay();
  setView("progress");
  show($("resend-box"), false);
  setPhase("upload");
  setText($("progress-text"), t("uploading", { pct: 0 }));
  $("progress-bar").value = 0;
  setText($("elapsed"), "");
  let shownPct = -1;
  state.xhr = analyze(state.file, state.ageMonths, {
    progress: (f) => {
      const pct = Math.min(100, Math.floor(f * 100));
      $("progress-bar").value = pct;
      if (pct >= shownPct + 10 || pct === 100) { shownPct = pct; setText($("progress-text"), t("uploading", { pct })); }
    },
    uploaded: () => {
      if (!state.xhr || state.xhr.analysing) return;
      state.xhr.analysing = true;
      setPhase("analyse");
      $("progress-bar").removeAttribute("value"); // indeterminate while the server analyses
      setText($("progress-text"), t("analysing"));
      const t0 = performance.now();
      setText($("elapsed"), t("elapsed", { s: 0 }));
      every(() => setText($("elapsed"), t("elapsed", { s: Math.floor((performance.now() - t0) / 1000) })), 500);
    },
    done: (status, body, retryAfter) => { state.xhr = null; clearTimers(); onResponse(status, body, retryAfter); },
    networkError: () => { state.xhr = null; clearTimers(); showError(t("networkError"), { retry: true }); },
    aborted: () => { state.xhr = null; clearTimers(); },
  });
}

function cancel() {
  const xhr = state.xhr;
  state.xhr = null;
  clearTimers();
  if (xhr) xhr.abort();
  state.result = null;
  setView("setup");
  drawEmpty();
  setText($("rec-status"), t("cancelled"));
  $("upload-btn").focus();
}

function onResponse(status, body, retryAfter) {
  if (status === 200 && body && typeof body.accepted === "boolean") { showResult(body); return; }
  const detail = detailText(body) || t("httpError", { status });
  if (status === 503 && state.retries < MAX_AUTO_RETRIES) {
    state.retries += 1;
    const secs = Number.parseInt(retryAfter, 10);
    scheduleRetry(Number.isFinite(secs) && secs >= 0 ? secs : DEFAULT_RETRY_S, detail);
    return;
  }
  showError(detail, { retry: status === 503 || status === 0 });
}

function scheduleRetry(seconds, detail) {
  showError(detail, { retry: true, label: t("tryNow") });
  let left = seconds;
  const tick = () => setText($("retry-text"), t("retryIn", { s: left, n: state.retries, max: MAX_AUTO_RETRIES }));
  tick();
  every(() => { left = Math.max(0, left - 1); tick(); }, 1000);
  later(() => send(), seconds * 1000);
}

function showError(message, { retry = false, label = t("tryAgain") } = {}) {
  setView("error");
  setText($("error-text"), message);
  setText($("retry-text"), "");
  const btn = $("retry-now");
  setText(btn, label);
  show(btn, retry && Boolean(state.file));
}

// ---------- report ----------
function levelOf(r) {
  if (!r.accepted || (r.triage && r.triage.level === "RECOUNT")) return "recount";
  if (!r.triage) return "none";
  return { FAST_BREATHING: "fast", NOT_FAST: "notfast", OUT_OF_SCOPE: "out" }[r.triage.level] || "none";
}

function isCounted(r) { return Boolean(r) && levelOf(r) !== "recount" && Number.isInteger(r.rate_rounded); }

function showResult(r) {
  state.result = r;
  if (!state.infoOk && r.disclaimer) setDisclaimer(r.disclaimer);
  const level = levelOf(r);
  const counted = isCounted(r);
  setView("report");
  $("r-result").dataset.level = level;
  $("verdict").dataset.level = level;
  renderIcon($("verdict-icon"), level);
  setText($("r-heading"), t(`level_${level}`));
  const when = new Date();
  setText($("r-context"), `${ageText(state.ageMonths)} · ${when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
  setText($("print-head"), `${t("printTitle")} · ${when.toLocaleDateString()} ${when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);

  show($("r-reading"), counted);
  setText($("r-rate"), counted ? String(r.rate_rounded) : "");
  const tri = r.triage;
  let cutoffText = "";
  if (level === "fast" || level === "notfast") cutoffText = t("cutoffLine", { c: tri.cutoff_bpm });
  else if (level === "out") cutoffText = t("outOfScope");
  else if (level === "none") cutoffText = t("addAge");
  setText($("r-cutoff"), cutoffText);
  show($("r-cutoff"), Boolean(cutoffText));
  const message = (level === "fast" || level === "notfast") && tri ? tri.message : "";
  setText($("r-message"), message);
  show($("r-message"), Boolean(message));

  const list = $("r-quality");
  list.replaceChildren();
  for (const m of (r.quality && r.quality.messages) || []) {
    const li = document.createElement("li");
    li.textContent = m;
    list.append(li);
  }
  show(list, list.children.length > 0);
  setText($("r-manual"), level === "recount" ? t("countManually") : "");
  show($("r-manual"), level === "recount");
  show($("ruler-fig"), counted);
  const band = state.ageMonths == null ? null : bandFor(state.ageMonths);
  manual.show(level === "recount", band ? band.cutoff_bpm : null);
  const src = { recorded: "srcRecorded", uploaded: "srcUploaded", sample: "srcSample" }[state.source] || "srcUploaded";
  setText($("r-meta"), t("meta", { src: t(src), d: Math.round(r.duration_s || 0), p: oneDecimal((r.processing_ms || 0) / 1000) }));
  setText($("r-plain-text"), t(`plain_${level}`, {
    r: r.rate_rounded, c: tri && tri.cutoff_bpm, age: state.ageMonths == null ? "" : ageShort(state.ageMonths) }));
  show($("legend"), counted);
  renderChecks(r);
  setupReplay(state.file);
  drawCharts(!reduceMotion.matches);
  updateResend();
  window.scrollTo({ top: 0 });
  $("r-heading").focus({ preventScroll: true });
}

/** The five checks the server runs before it gives a number; failed ones come from quality.reasons. */
function renderChecks(r) {
  const failed = new Set((r.quality && r.quality.reasons) || []);
  const keys = [...CHECK_KEYS, ...[...failed].filter((k) => !CHECK_KEYS.includes(k))];
  const list = $("checks-list");
  list.replaceChildren();
  let nFailed = 0;
  for (const k of keys) {
    const ok = !failed.has(k);
    if (!ok) nFailed += 1;
    const li = document.createElement("li");
    li.className = "check";
    li.dataset.ok = String(ok);
    const ico = span("check-ico", "");
    ico.setAttribute("aria-hidden", "true");
    const label = CHECK_KEYS.includes(k) ? t(`check_${k}`) : (state.info.refusal_reasons || {})[k] || k;
    li.append(ico, span("check-label", label), span("check-state", ok ? t("checkPass") : t("checkFail")));
    list.append(li);
  }
  setText($("checks-sum"), nFailed ? t("checksSomeFailed", { f: nFailed, n: keys.length }) : t("checksAllPassed", { n: keys.length }));
  $("checks").dataset.ok = String(nFailed === 0);
}

function drawCharts(animate = false) {
  const r = state.result;
  if (!r) return;
  const level = levelOf(r);
  const counted = isCounted(r);
  const wf = r.waveform || {};
  state.chartW = $("strip-wrap").clientWidth;
  const n = renderStrip($("strip"), {
    width: state.chartW,
    duration: r.duration_s,
    signal: wf.signal,
    sampleRate: wf.sample_rate_hz,
    breaths: wf.breath_times_s,
    counted,
    animate,
  });
  setText($("strip-caption"), counted ? t("stripCaption", { n, d: Math.round(r.duration_s || 0) }) : t("stripNotCounted"));
  if (counted) {
    const [lo, hi] = state.info.measurable_range_bpm;
    const cutoff = level === "fast" || level === "notfast" ? r.triage.cutoff_bpm : null;
    renderRuler($("ruler"), { width: $("ruler").parentElement.clientWidth, lo, hi, rate: r.rate_rounded, cutoff });
  }
  if (!$("replay-box").hidden) updatePlayhead();
}

function drawEmpty() {
  const w = $("strip-empty").parentElement.clientWidth;
  if (w) renderStrip($("strip-empty"), { width: w, duration: RECORD_SECONDS });
}

// ---------- replay: the clip stays in this browser, next to its breath marks ----------
function setupReplay(file) {
  teardownReplay();
  show($("replay-btn"), Boolean(file));
  if (!file) return;
  const url = URL.createObjectURL(file);
  state.replayUrl = url;
  $("r-result").dataset.replay = "on";
  const v = $("replay");
  // some formats (for example MPEG-4 Part 2) cannot be played by the browser: then offer no replay
  v.onerror = () => { if (state.replayUrl === url) hideReplay(); };
  v.src = url;
  v.addEventListener("loadedmetadata", () => {
    if (Number.isFinite(v.duration)) return;
    // MediaRecorder WebM has no duration until the browser has seen the end
    const reset = () => { v.removeEventListener("durationchange", reset); v.currentTime = 0; };
    v.addEventListener("durationchange", reset);
    v.currentTime = 1e6;
  }, { once: true });
  setReplayLabel(false);
}

function teardownReplay() {
  cancelAnimationFrame(state.replayRaf);
  const v = $("replay");
  v.pause();
  if (state.replayUrl) {
    v.removeAttribute("src");
    v.load();
    URL.revokeObjectURL(state.replayUrl);
  }
  state.replayUrl = null;
  $("r-result").dataset.replay = "off";
  show($("replay-box"), false);
  setText($("replay-count"), "");
  setPlayhead($("strip"), null);
  setReplayLabel(false);
}

function hideReplay() {
  cancelAnimationFrame(state.replayRaf);
  show($("replay-btn"), false);
  show($("replay-box"), false);
  $("r-result").dataset.replay = "off";
  setPlayhead($("strip"), null);
}

function setReplayLabel(playing) {
  $("replay-btn").dataset.playing = playing ? "true" : "false";
  setText($("replay-label"), playing ? t("pause") : t("replay"));
}

function updatePlayhead() {
  const v = $("replay");
  const n = setPlayhead($("strip"), v.currentTime);
  const total = ((state.result && state.result.waveform && state.result.waveform.breath_times_s) || []).length;
  setText($("replay-count"), isCounted(state.result) ? t("replayCount", { n, total }) : "");
}

function loopReplay() {
  const v = $("replay");
  updatePlayhead();
  if (!v.paused && !v.ended) state.replayRaf = requestAnimationFrame(loopReplay);
  else setReplayLabel(false);
}

async function toggleReplay() {
  if (!state.replayUrl) return;
  const v = $("replay");
  show($("replay-box"), true);
  if (v.paused || v.ended) {
    if (v.ended) v.currentTime = 0;
    try {
      await v.play();
    } catch (e) {
      setReplayLabel(false);
      if (e && e.name === "NotSupportedError") hideReplay();
      return;
    }
    setReplayLabel(true);
    cancelAnimationFrame(state.replayRaf);
    loopReplay();
  } else {
    v.pause();
    setReplayLabel(false);
    updatePlayhead();
  }
}

function seekReplay(e) {
  if (!state.replayUrl || !state.result) return;
  const svg = $("strip");
  const rect = svg.getBoundingClientRect();
  if (!rect.width || !svg._scale) return;
  const tm = svg._scale.toTime(((e.clientX - rect.left) / rect.width) * svg.viewBox.baseVal.width);
  show($("replay-box"), true);
  const v = $("replay");
  try { v.currentTime = tm; } catch { /* not seekable yet */ }
  setPlayhead(svg, tm);
  updatePlayhead();
}

// ---------- resetting ----------
function newMeasurement() {
  cancelQuiet();
  closeCam({ back: false });
  teardownReplay();
  manual.show(false);
  state.file = null;
  state.result = null;
  state.ageMonths = null;
  state.retries = 0;
  $("age").value = "";
  $("unit-m").checked = true;
  $("file").value = "";
  videoError("");
  setText($("rec-status"), "");
  updateAgeHelp();
  show($("resend-box"), false);
  setView("setup");
  drawEmpty();
  window.scrollTo({ top: 0 });
  $("age").focus();
}

function cancelQuiet() {
  const xhr = state.xhr;
  state.xhr = null;
  clearTimers();
  if (xhr) xhr.abort();
}

/** From an error: keep the age, drop the pending retry, and pick a video again. */
function backToSetup() {
  cancelQuiet();
  setView("setup");
  drawEmpty();
  $("cam-open").focus();
}

function changeAge() {
  if (!wide.matches) setView("setup");
  $("age").focus();
  $("age").select();
}

// ---------- samples ----------
function renderSamples() {
  const list = $("samples");
  for (const s of SAMPLES) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sample";
    btn.dataset.sample = s.file;
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "spark-svg");
    svg.setAttribute("aria-hidden", "true");
    renderSpark(svg, s.wave);
    const head = document.createElement("span");
    head.className = "sample-head";
    head.append(span("sample-name", t(s.label)), span("sample-meta mono", t(s.meta)));
    btn.setAttribute("aria-label", `${t(s.label)}, ${t(s.meta)}. ${t("sampleTag")}`);
    btn.title = t("sampleTag");
    btn.append(svg, head, span("sample-tag", t("samplesBadge")));
    btn.addEventListener("click", () => useSample(s.file));
    li.append(btn);
    list.append(li);
  }
}

async function useSample(path) {
  videoError("");
  setText($("rec-status"), t("loadingSample"));
  try {
    const r = await fetch(path);
    if (!r.ok) throw new Error(String(r.status));
    const blob = await r.blob();
    setText($("rec-status"), "");
    await submit(new File([blob], path.split("/").pop(), { type: blob.type || "video/mp4" }), { source: "sample" });
  } catch {
    setText($("rec-status"), "");
    videoError(t("sampleFailed"));
  }
}

// ---------- layout helpers ----------
function trackStatusbar() {
  const bar = $("statusbar");
  const set = () => document.documentElement.style.setProperty("--status-h", `${Math.ceil(bar.getBoundingClientRect().height)}px`);
  set();
  new ResizeObserver(set).observe(bar);
}

// ---------- wiring ----------
function init() {
  applyStrings();
  initTheme($("theme-btn"));
  setStatus("checking");
  setDisclaimer(t("disclaimerFallback"));
  setUploadSub();
  renderBands();
  updateAgeHelp();
  renderSamples();
  manual = createManualCount();
  setView("setup");
  camUi("off");
  renderLive({ steady: null, light: null });
  trackStatusbar();
  drawEmpty();

  $("age").addEventListener("input", updateAgeHelp);
  for (const id of ["unit-m", "unit-y"]) $(id).addEventListener("change", updateAgeHelp);
  $("age-minus").addEventListener("click", () => stepAge(-1));
  $("age-plus").addEventListener("click", () => stepAge(1));
  $("cam-open").addEventListener("click", openCam);
  $("cam-close").addEventListener("click", () => { closeCam(); $("cam-open").focus(); });
  $("rec-btn").addEventListener("click", () => {
    const cam = state.cam;
    if (!cam) return;
    if (cam.rec && cam.rec.state === "recording") stopRec();
    else if (cam.leadTimer) cancelLeadIn();
    else startLeadIn();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.view === "camera") { closeCam(); $("cam-open").focus(); }
  });
  $("upload-btn").addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", () => {
    const f = $("file").files && $("file").files[0];
    if (f) submit(f, { source: "uploaded" });
    $("file").value = "";
  });
  $("cancel").addEventListener("click", cancel);
  $("retry-now").addEventListener("click", () => { clearTimers(); send(); });
  $("error-back").addEventListener("click", backToSetup);
  $("new-btn").addEventListener("click", newMeasurement);
  $("change-age").addEventListener("click", changeAge);
  $("back-result").addEventListener("click", () => { setView("report"); $("r-heading").focus(); });
  $("resend").addEventListener("click", () => { if (state.file) submit(state.file, { probe: false }); });
  for (const ev of ["loadedmetadata", "resize"]) $("preview").addEventListener(ev, fitOverlay);
  new ResizeObserver(fitOverlay).observe($("viewfinder"));
  $("replay-btn").addEventListener("click", toggleReplay);
  $("replay").addEventListener("ended", () => { setReplayLabel(false); updatePlayhead(); });
  $("strip-wrap").addEventListener("click", seekReplay);
  $("print-btn").addEventListener("click", () => window.print());

  let resizeTimer = 0;
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (state.result && state.view === "report") {
        if ($("strip-wrap").clientWidth !== state.chartW) drawCharts(false);
      } else drawEmpty();
    }, 120);
  }).observe($("step-result"));

  loadInfo();
  loadHealth();
}

init();
