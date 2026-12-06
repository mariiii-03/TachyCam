// TachyCam frontend: age -> video (record or upload) -> result. Talks only to the API in docs/API.md.
import { DEFAULT_RETRY_S, FALLBACK_INFO, MAX_AUTO_RETRIES, RECORD_SECONDS, SAMPLES, VIDEO_TYPES } from "./config.js";
import { applyStrings, t } from "./strings.js";
import { analyze, detailText, getJSON } from "./api.js";
import { renderIcon, renderRuler, renderStrip } from "./chart.js";
import { cameraErrorKey, cameraProblem, makeRecorder, openCamera, pickRecorderType, stopStream } from "./capture.js";

const $ = (id) => document.getElementById(id);
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const state = {
  info: FALLBACK_INFO,
  infoOk: false,
  file: null,          // last video sent (kept in memory only, for "change age")
  ageMonths: null,
  xhr: null,
  retries: 0,
  timers: [],
  result: null,
  cam: null,           // { stream, rec, chunks, t0, seconds, mime, discard, raf, stopTimer, tick }
};

// ---------- small helpers ----------
function show(el, on = true) { el.hidden = !on; }
function setText(el, s) { el.textContent = s; }
function clearTimers() { for (const id of state.timers) { clearTimeout(id); clearInterval(id); } state.timers = []; }
function later(fn, ms) { state.timers.push(setTimeout(fn, ms)); }
function every(fn, ms) { state.timers.push(setInterval(fn, ms)); }
function oneDecimal(n) { return (Math.round(n * 10) / 10).toString(); }

function setDisclaimer(text) { setText($("disclaimer"), text); }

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
  }
  renderBands();
  updateAgeHelp();
}

async function loadHealth() {
  try {
    const h = await getJSON("/api/health");
    if (h && h.ffmpeg === false) {
      setText($("notice-ffmpeg"), t("ffmpegMissing"));
      show($("notice-ffmpeg"));
    }
  } catch { /* an unreachable server is reported by loadInfo */ }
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
  const body = $("bands");
  body.replaceChildren();
  const active = activeMonths == null ? null : bandFor(activeMonths);
  for (const b of state.info.imci_bands) {
    const tr = document.createElement("tr");
    const on = active === b;
    if (on) tr.setAttribute("aria-current", "true");
    const a = document.createElement("td"); a.textContent = bandRange(b);
    const c = document.createElement("td"); c.className = "mono-nums"; c.textContent = t("perMin", { c: b.cutoff_bpm });
    const m = document.createElement("td"); m.className = "applies"; m.textContent = on ? t("applies") : "";
    tr.append(a, c, m);
    body.append(tr);
  }
}

function updateAgeHelp() {
  const age = readAge();
  const help = $("age-help"), err = $("age-error");
  $("age").setAttribute("aria-invalid", age.error ? "true" : "false");
  show(err, Boolean(age.error));
  setText(err, age.error || "");
  if (age.error) { setText(help, ""); renderBands(); return; }
  if (age.months == null) { setText(help, t("ageOptional")); renderBands(); updateResend(); return; }
  const months = unitIsYears() ? t("ageMonths", { m: oneDecimal(age.months) }) : "";
  const b = bandFor(age.months);
  setText(help, b ? t("ageBand", { months, range: bandRange(b), cutoff: b.cutoff_bpm }) : t("ageOver", { months }));
  renderBands(age.months);
  updateResend();
}

function updateResend() {
  const age = readAge();
  const changed = !age.error && age.months !== state.ageMonths;
  show($("resend-box"), Boolean(state.file && state.result && changed && !state.xhr));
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
  if (age.error) { updateAgeHelp(); $("age").focus(); return; }
  const problem = await checkFile(file, opts);
  if (problem) { videoError(problem); return; }
  state.file = file;
  state.ageMonths = age.months;
  state.retries = 0;
  send();
}

// ---------- camera ----------
function camUi(mode) { // "off" | "ready" | "recording"
  const on = mode !== "off";
  show($("viewfinder"), on);
  show($("rec-controls"), on);
  show($("cam-open"), !on);
  show($("countdown"), on);
  const btn = $("rec-btn");
  btn.classList.toggle("is-recording", mode === "recording");
  setText($("rec-label"), mode === "recording" ? t("recStop") : t("recStart"));
  btn.setAttribute("aria-label", mode === "recording" ? t("recStopAria") : t("recStartAria", { s: RECORD_SECONDS }));
  setText($("rec-status"), mode === "ready" ? t("recReady", { s: RECORD_SECONDS })
    : mode === "recording" ? t("recOn", { min: state.info.min_seconds }) : "");
  if (mode !== "recording") setSweep(0, RECORD_SECONDS);
}

function setSweep(elapsed, total) {
  const left = Math.max(0, total - elapsed);
  setText($("count-digits"), String(Math.ceil(left - 1e-6)));
  $("sweep-arc").style.strokeDashoffset = String(100 - Math.min(100, (elapsed / total) * 100));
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
  state.cam = { stream, rec: null, chunks: [], t0: 0, seconds: 0, mime: "", discard: false, raf: 0, stopTimer: 0, tick: 0 };
  $("preview").srcObject = stream;
  camUi("ready");
  $("rec-btn").focus();
}

function closeCam() {
  const cam = state.cam;
  if (!cam) return;
  if (cam.rec && cam.rec.state === "recording") { cam.discard = true; cam.rec.stop(); }
  endTimers(cam);
  stopStream(cam.stream);
  $("preview").srcObject = null;
  state.cam = null;
  camUi("off");
}

function endTimers(cam) {
  cancelAnimationFrame(cam.raf);
  clearTimeout(cam.stopTimer);
  clearInterval(cam.tick);
}

function startRec() {
  const cam = state.cam;
  if (!cam) return;
  const mime = pickRecorderType();
  try {
    cam.rec = makeRecorder(cam.stream, mime, state.info.max_upload_mb);
  } catch {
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
  cam.stopTimer = setTimeout(stopRec, RECORD_SECONDS * 1000);
  const frame = () => {
    const s = (performance.now() - cam.t0) / 1000;
    setSweep(s, RECORD_SECONDS);
    cam.raf = requestAnimationFrame(frame);
  };
  if (reduceMotion.matches) cam.tick = setInterval(() => setSweep(Math.floor((performance.now() - cam.t0) / 1000), RECORD_SECONDS), 250);
  else cam.raf = requestAnimationFrame(frame);
}

function stopRec() {
  const cam = state.cam;
  if (!cam || !cam.rec || cam.rec.state !== "recording") return;
  cam.seconds = Math.min(RECORD_SECONDS, (performance.now() - cam.t0) / 1000);
  endTimers(cam);
  cam.rec.stop();
}

function onRecStop(cam) {
  if (cam.discard) return;
  const base = cam.mime.split(";")[0].trim() || "video/webm";
  const ext = base === "video/mp4" ? ".mp4" : ".webm";
  const blob = new Blob(cam.chunks, { type: base });
  closeCam();
  if (cam.seconds < state.info.min_seconds) {
    videoError(t("recTooShort", { s: Math.floor(cam.seconds), min: state.info.min_seconds }));
    $("cam-open").focus();
    return;
  }
  submit(new File([blob], `recording${ext}`, { type: base }), { probe: false });
}

// ---------- step 3: send and show ----------
function panel(name) { // "empty" | "progress" | "error" | "result"
  for (const p of ["empty", "progress", "error", "result"]) show($(`r-${p}`), p === name);
  document.body.dataset.state = name;
}

function send() {
  clearTimers();
  panel("progress");
  show($("resend-box"), false);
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
  panel("empty");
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
  panel("error");
  setText($("error-text"), message);
  setText($("retry-text"), "");
  const btn = $("retry-now");
  setText(btn, label);
  show(btn, retry && Boolean(state.file));
}

function levelOf(r) {
  if (!r.accepted || (r.triage && r.triage.level === "RECOUNT")) return "recount";
  if (!r.triage) return "none";
  return { FAST_BREATHING: "fast", NOT_FAST: "notfast", OUT_OF_SCOPE: "out" }[r.triage.level] || "none";
}

function showResult(r) {
  state.result = r;
  if (!state.infoOk && r.disclaimer) setDisclaimer(r.disclaimer);
  const level = levelOf(r);
  const counted = level !== "recount" && Number.isInteger(r.rate_rounded);
  panel("result");
  $("r-result").dataset.level = level;
  $("verdict").dataset.level = level;
  renderIcon($("verdict-icon"), level);
  setText($("r-heading"), t(`level_${level}`));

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
  setText($("r-meta"), t("meta", { d: Math.round(r.duration_s || 0), p: oneDecimal((r.processing_ms || 0) / 1000) }));
  drawCharts(!reduceMotion.matches);
  updateResend();
  $("r-heading").focus();
}

function drawCharts(animate = false) {
  const r = state.result;
  if (!r) return;
  const level = levelOf(r);
  const counted = level !== "recount" && Number.isInteger(r.rate_rounded);
  const wf = r.waveform || {};
  const n = renderStrip($("strip"), {
    width: $("strip").parentElement.clientWidth,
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
}

function drawEmpty() {
  renderStrip($("strip-empty"), { width: $("strip-empty").parentElement.clientWidth, duration: RECORD_SECONDS });
}

function newMeasurement() {
  cancelQuiet();
  closeCam();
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
  panel("empty");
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

// ---------- samples ----------
function renderSamples() {
  const list = $("samples");
  for (const s of SAMPLES) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn sample";
    btn.dataset.sample = s.file;
    const name = document.createElement("span");
    name.textContent = t(s.label);
    const tag = document.createElement("span");
    tag.className = "sample-tag";
    tag.textContent = t("sampleTag");
    btn.append(name, tag);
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
    await submit(new File([blob], path.split("/").pop(), { type: blob.type || "video/mp4" }));
  } catch {
    setText($("rec-status"), "");
    videoError(t("sampleFailed"));
  }
}

// ---------- wiring ----------
function init() {
  applyStrings();
  setDisclaimer(t("disclaimerFallback"));
  renderBands();
  updateAgeHelp();
  renderSamples();
  panel("empty");
  drawEmpty();
  camUi("off");

  $("age").addEventListener("input", updateAgeHelp);
  for (const id of ["unit-m", "unit-y"]) $(id).addEventListener("change", updateAgeHelp);
  $("cam-open").addEventListener("click", openCam);
  $("cam-close").addEventListener("click", () => { closeCam(); $("cam-open").focus(); });
  $("rec-btn").addEventListener("click", () => {
    if (state.cam && state.cam.rec && state.cam.rec.state === "recording") stopRec();
    else startRec();
  });
  $("upload-btn").addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", () => {
    const f = $("file").files && $("file").files[0];
    if (f) submit(f);
    $("file").value = "";
  });
  $("cancel").addEventListener("click", cancel);
  $("retry-now").addEventListener("click", () => { clearTimers(); send(); });
  $("error-new").addEventListener("click", newMeasurement);
  $("new-btn").addEventListener("click", newMeasurement);
  $("change-age").addEventListener("click", () => { $("age").focus(); $("age").select(); });
  $("resend").addEventListener("click", () => { if (state.file) submit(state.file, { probe: false }); });

  let resizeTimer = 0;
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (state.result) drawCharts(false); else drawEmpty(); }, 120);
  }).observe($("step-result"));

  loadInfo();
  loadHealth();
}

init();
