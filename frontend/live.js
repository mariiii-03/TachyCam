// Live filming guidance, computed on the phone from a tiny copy of each camera frame.
// It only says "hold still" or "too dark". It never counts breaths: the server does that.

const W = 64, H = 48, EVERY_MS = 125;
const DARK_BELOW = 40;    // mean brightness 0-255
const SHAKY_ABOVE = 3.2;  // mean change per pixel between frames, after removing exposure changes

/** Start sampling `video`. onUpdate({ steady: "ok"|"shaky"|null, light: "ok"|"dark"|null }). Returns stop(). */
export function startLiveCheck(video, onUpdate) {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return () => {};
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  let prev = null, motion = 0, frames = 0, last = "";

  const sample = () => {
    if (video.readyState < 2 || !video.videoWidth) return;
    let data;
    try {
      ctx.drawImage(video, 0, 0, W, H);
      data = ctx.getImageData(0, 0, W, H).data;
    } catch {
      return;
    }
    const n = W * H, cur = new Float32Array(n);
    let sum = 0;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const y = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      cur[i] = y;
      sum += y;
    }
    const mean = sum / n;
    if (prev) {
      const shift = mean - prev.mean;
      let diff = 0;
      for (let i = 0; i < n; i++) diff += Math.abs(cur[i] - prev.px[i] - shift);
      motion = frames < 2 ? diff / n : 0.75 * motion + 0.25 * (diff / n);
    }
    prev = { px: cur, mean };
    frames += 1;
    const state = {
      steady: frames < 4 ? null : motion > SHAKY_ABOVE ? "shaky" : "ok",
      light: frames < 2 ? null : mean < DARK_BELOW ? "dark" : "ok",
    };
    const key = `${state.steady}|${state.light}`;
    if (key !== last) { last = key; onUpdate(state); }
  };

  onUpdate({ steady: null, light: null });
  const timer = setInterval(sample, EVERY_MS);
  return () => clearInterval(timer);
}
