// SVG drawings: the breath strip, the rate scale, result icons and sample previews.
// Drawn at the container's pixel width so text stays readable on small phones.
import { t } from "./strings.js";

const NS = "http://www.w3.org/2000/svg";

function el(name, attrs, parent) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent.appendChild(e);
  return e;
}

function text(parent, x, y, str, cls, anchor = "middle") {
  const e = el("text", { x, y, class: cls, "text-anchor": anchor }, parent);
  e.textContent = str;
  return e;
}

function reset(svg, w, h) {
  while (svg.firstChild) svg.firstChild.remove();
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.setAttribute("width", w);
  svg.setAttribute("height", h);
}

/**
 * Breath strip. opts: { width, duration, signal, sampleRate, breaths, counted, animate }.
 * Without a signal it draws the empty grid. Returns the number of breath marks drawn.
 */
export function renderStrip(svg, opts) {
  const W = Math.max(280, Math.round(opts.width || 320));
  const H = 178;
  const tickY = 46, top = 54, bottom = 148, padL = 8, padR = 8;
  const dur = Math.max(1, opts.duration || 30);
  const pxs = (W - padL - padR) / dur;
  const x = (s) => padL + Math.min(dur, Math.max(0, s)) * pxs;
  reset(svg, W, H);
  svg._scale = { dur, toTime: (px) => Math.min(dur, Math.max(0, (px - padL) / pxs)), x };
  svg._marks = [];

  const grid = el("g", { class: "grid" }, svg);
  el("rect", { x: padL, y: top, width: W - padL - padR, height: bottom - top, class: "plot" }, grid);
  const rows = 4;
  for (let i = 1; i < rows; i++) {
    const y = top + ((bottom - top) * i) / rows;
    el("line", { x1: padL, x2: W - padR, y1: y, y2: y, class: i === rows / 2 ? "mid" : "minor" }, grid);
  }
  const labelStep = pxs * 5 >= 56 ? 5 : 10;
  const lastLabel = Math.floor(dur / labelStep) * labelStep;
  for (let s = 0; s <= Math.floor(dur + 1e-6); s++) {
    const major = s % 5 === 0;
    if (s > 0 && x(s) < W - padR - 0.5) el("line", { x1: x(s), x2: x(s), y1: top, y2: bottom, class: major ? "major" : "minor" }, grid);
    if (s % labelStep === 0) {
      const anchor = s === 0 ? "start" : x(s) > W - 26 ? "end" : "middle";
      if (s !== 0 && s !== lastLabel && x(lastLabel) - x(s) < 40 && x(lastLabel) > W - 26) continue;
      text(grid, s === 0 ? padL : x(s), H - 8, t("axisSeconds", { s }), "axis-label", anchor);
    }
  }

  const signal = opts.signal || [];
  if (!signal.length) {
    svg.setAttribute("aria-label", t("stripAriaEmpty"));
    return 0;
  }
  const fs = opts.sampleRate || 10;
  const mid = (top + bottom) / 2, amp = (bottom - top) / 2 - 6;
  const yv = (v) => mid - Math.max(-1, Math.min(1, Number(v) || 0)) * amp;
  let d = "";
  signal.forEach((v, i) => { d += `${i ? "L" : "M"}${x(i / fs).toFixed(1)} ${yv(v).toFixed(1)}`; });
  if (opts.counted) {
    const x0 = x(0).toFixed(1), x1 = x((signal.length - 1) / fs).toFixed(1);
    const area = el("path", { d: `${d}L${x1} ${bottom}L${x0} ${bottom}Z`, class: "trace-area" }, svg);
    if (opts.animate) { area.style.setProperty("--d", "700ms"); area.classList.add("reveal"); }
  }
  const path = el("path", { d, class: opts.counted ? "trace" : "trace dim" }, svg);
  if (opts.animate) {
    path.style.setProperty("--len", `${Math.ceil(path.getTotalLength())}px`);
    path.classList.add("pen");
  }

  const head = el("g", { class: "playhead", visibility: "hidden" }, svg);
  el("line", { x1: 0, x2: 0, y1: 4, y2: bottom, class: "playhead-line" }, head);
  el("circle", { cx: 0, cy: 4, r: 3.5, class: "playhead-dot" }, head);
  svg._head = head;

  if (!opts.counted) {
    const g = el("g", { class: "stamp" }, svg);
    const label = t("notCounted").toUpperCase();
    const w = Math.max(124, label.length * 8.6 + 28);
    el("rect", { x: W / 2 - w / 2, y: 12, width: w, height: 26, rx: 13 }, g);
    text(g, W / 2, 29.5, label, "stamp-text");
    svg.setAttribute("aria-label", t("stripAriaNot", { d: Math.round(dur) }));
    return 0;
  }

  const breaths = opts.breaths || [];
  const g = el("g", { class: "ticks" }, svg);
  let minGap = Infinity;
  for (let i = 1; i < breaths.length; i++) minGap = Math.min(minGap, (breaths[i] - breaths[i - 1]) * pxs);
  const labelAll = minGap >= 18;
  breaths.forEach((tm, i) => {
    const n = i + 1, fifth = n % 5 === 0, tx = x(tm);
    const tick = el("line", { x1: tx, x2: tx, y1: fifth ? 20 : 28, y2: tickY, class: fifth ? "breath-tick fifth" : "breath-tick" }, g);
    const dot = el("circle", { cx: tx, cy: yv(signal[Math.round(tm * fs)] ?? 0), r: 3, class: "breath-dot" }, g);
    const parts = [tick, dot];
    if (labelAll || fifth || n === 1) parts.push(text(g, tx, 14, String(n), fifth ? "tick-label fifth" : "tick-label"));
    svg._marks.push({ t: tm, parts });
    if (opts.animate) {
      for (const p of parts) {
        p.style.setProperty("--d", `${Math.round((tm / dur) * 1300)}ms`);
        p.classList.add("reveal");
      }
    }
  });
  svg.setAttribute("aria-label", t("stripAria", { d: Math.round(dur), n: breaths.length }));
  return breaths.length;
}

/** Move the replay playhead to `time` seconds (null hides it). Returns how many breath marks it has passed. */
export function setPlayhead(svg, time) {
  const head = svg._head, scale = svg._scale;
  if (!head || !scale) return 0;
  svg.classList.toggle("replaying", time != null);
  if (time == null) {
    head.setAttribute("visibility", "hidden");
    for (const m of svg._marks || []) for (const p of m.parts) p.classList.remove("passed");
    return 0;
  }
  head.setAttribute("visibility", "visible");
  head.setAttribute("transform", `translate(${scale.x(time).toFixed(1)} 0)`);
  let passed = 0;
  for (const m of svg._marks || []) {
    const on = m.t <= time;
    if (on) passed += 1;
    for (const p of m.parts) p.classList.toggle("passed", on);
  }
  return passed;
}

/** Rate scale over the measurable range. opts: { width, lo, hi, rate, cutoff }. */
export function renderRuler(svg, { width, lo, hi, rate, cutoff }) {
  const W = Math.max(280, Math.round(width || 320));
  const H = 100, padL = 14, padR = 14, trackY = 34, trackH = 20;
  const x = (v) => padL + ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (W - padL - padR);
  reset(svg, W, H);
  const clip = el("clipPath", { id: "ruler-clip" }, el("defs", {}, svg));
  el("rect", { x: x(lo), y: trackY, width: x(hi) - x(lo), height: trackH, rx: trackH / 2 }, clip);
  const track = el("g", { "clip-path": "url(#ruler-clip)" }, svg);
  if (cutoff != null) {
    el("rect", { x: x(lo), y: trackY, width: x(cutoff) - x(lo), height: trackH, class: "zone below" }, track);
    el("rect", { x: x(cutoff), y: trackY, width: x(hi) - x(cutoff), height: trackH, class: "zone above" }, track);
    if (x(cutoff) - x(lo) > 78) text(svg, x(lo) + 12, trackY + 14, t("rulerBelow").toUpperCase(), "zone-label below", "start");
    if (x(hi) - x(cutoff) > 50) text(svg, x(hi) - 12, trackY + 14, t("rulerAbove").toUpperCase(), "zone-label above", "end");
  } else {
    el("rect", { x: x(lo), y: trackY, width: x(hi) - x(lo), height: trackH, class: "zone plain" }, track);
  }
  for (let v = Math.ceil(lo / 5) * 5; v <= hi; v += 5) {
    const major = v % 10 === 0;
    el("line", { x1: x(v), x2: x(v), y1: trackY + trackH + 3, y2: trackY + trackH + (major ? 10 : 6), class: "scale-tick" }, svg);
    if (major) text(svg, x(v), trackY + trackH + 24, String(v), "axis-label");
  }
  if (cutoff != null) {
    el("line", { x1: x(cutoff), x2: x(cutoff), y1: trackY - 4, y2: trackY + trackH + 12, class: "cutoff" }, svg);
    text(svg, x(cutoff), H - 3, t("rulerCutoff", { c: cutoff }).toUpperCase(), "cutoff-label");
  }
  if (rate != null) {
    const xr = x(rate), label = String(rate);
    const w = Math.max(34, label.length * 9.5 + 18);
    const px = Math.min(W - padR - w / 2, Math.max(padL + w / 2, xr));
    const g = el("g", { class: "marker" }, svg);
    el("rect", { x: px - w / 2, y: 2, width: w, height: 22, rx: 6, class: "marker-pill" }, g);
    el("path", { d: `M${xr - 5} 23.5H${xr + 5}L${xr} 30Z`, class: "marker-pill" }, g);
    text(g, px, 17.5, label, "marker-label");
    el("line", { x1: xr, x2: xr, y1: trackY - 2, y2: trackY + trackH + 2, class: "marker-line" }, g);
  }
  svg.setAttribute("aria-label", cutoff != null
    ? t("rulerAriaCutoff", { lo, hi, r: rate, c: cutoff })
    : t("rulerAria", { lo, hi, r: rate }));
}

/** Shape icon per result level, so the level never depends on colour alone. */
export function renderIcon(svg, level) {
  while (svg.firstChild) svg.firstChild.remove();
  if (level === "fast") {
    el("path", { d: "M12 3 22 20.5H2Z", class: "ico-fill" }, svg);
    el("path", { d: "M12 9.5v5", class: "ico-cut" }, svg);
    el("circle", { cx: 12, cy: 17.4, r: 1.1, class: "ico-cut-dot" }, svg);
  } else if (level === "notfast") {
    el("circle", { cx: 12, cy: 12, r: 10, class: "ico-fill" }, svg);
    el("path", { d: "m7.5 12.2 3 3 6-6.4", class: "ico-cut" }, svg);
  } else if (level === "recount") {
    el("rect", { x: 3, y: 3, width: 18, height: 18, rx: 3, class: "ico-line" }, svg);
    el("path", { d: "M6.5 17.5 17.5 6.5", class: "ico-line" }, svg);
  } else if (level === "out") {
    el("circle", { cx: 12, cy: 12, r: 9.5, class: "ico-line dashed" }, svg);
    el("path", { d: "M8 12h8", class: "ico-line" }, svg);
  } else {
    el("path", { d: "M2 13.5c2.2 0 2.8-6 5-6s2.8 9 5 9 2.8-9 5-9 2.8 6 5 6", class: "ico-line" }, svg);
  }
}

/** Small breathing preview for a sample card: `cycles` breaths, amp 0 draws a flat line. */
export function renderSpark(svg, { cycles = 4, amp = 1 } = {}) {
  const W = 72, H = 28;
  reset(svg, W, H);
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  let d = "";
  for (let i = 0; i <= 72; i++) {
    const px = (i / 72) * W;
    const y = H / 2 - amp * 9 * Math.sin((i / 72) * cycles * 2 * Math.PI);
    d += `${i ? "L" : "M"}${px.toFixed(1)} ${y.toFixed(1)}`;
  }
  el("path", { d, class: amp ? "spark" : "spark flat" }, svg);
}
