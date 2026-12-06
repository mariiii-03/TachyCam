// Hand count for RECOUNT: a 60-second timer and a big tap target. It shows the count next to
// the cutoff for the child's age and leaves the decision to the health worker.
import { MANUAL_SECONDS } from "./config.js";
import { t } from "./strings.js";

const $ = (id) => document.getElementById(id);

export function createManualCount() {
  let count = 0, t0 = 0, timer = 0, endTimer = 0, cutoff = null, running = false;

  const ui = (mode) => { // "idle" | "running" | "done"
    $("manual-start").hidden = mode !== "idle";
    $("manual-run").hidden = mode !== "running";
    $("manual-result").hidden = mode !== "done";
    $("manual").dataset.mode = mode;
  };
  const tick = () => {
    const left = Math.max(0, MANUAL_SECONDS - (performance.now() - t0) / 1000);
    $("manual-time").textContent = t("manualLeft", { s: Math.ceil(left - 1e-6) });
    $("manual-ring").style.setProperty("--p", String(1 - left / MANUAL_SECONDS));
  };
  const finish = () => {
    stop();
    $("manual-total").textContent = t("manualTotal", { n: count });
    $("manual-cutoff").textContent = cutoff != null ? t("manualCutoff", { c: cutoff }) : t("manualNoCutoff");
    ui("done");
    if ("vibrate" in navigator) navigator.vibrate([80, 60, 80]);
    $("manual-again").focus();
  };
  const stop = () => {
    running = false;
    clearInterval(timer);
    clearTimeout(endTimer);
  };
  const start = () => {
    stop();
    count = 0;
    $("manual-count").textContent = "0";
    t0 = performance.now();
    running = true;
    ui("running");
    tick();
    timer = setInterval(tick, 250);
    endTimer = setTimeout(finish, MANUAL_SECONDS * 1000);
    $("manual-tap").focus();
  };
  const tap = () => {
    if (!running) return;
    count += 1;
    $("manual-count").textContent = String(count);
    if ("vibrate" in navigator) navigator.vibrate(12);
  };

  $("manual-start").addEventListener("click", start);
  $("manual-again").addEventListener("click", start);
  $("manual-stop").addEventListener("click", () => { stop(); ui("idle"); $("manual-start").focus(); });
  $("manual-tap").addEventListener("pointerdown", (e) => { if (e.pointerType !== "mouse" || e.button === 0) { e.preventDefault(); tap(); } });
  $("manual-tap").addEventListener("keydown", (e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); tap(); } });

  return {
    /** Show the tool for this result (cutoff may be null), or hide it with show(false). */
    show(on, ageCutoff = null) {
      stop();
      cutoff = ageCutoff;
      $("manual").hidden = !on;
      ui("idle");
    },
    stop,
  };
}
