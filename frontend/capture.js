// Camera and MediaRecorder helpers.
import { DEFAULT_RECORDER_BPS, RECORDER_TYPES, RECORD_SECONDS } from "./config.js";

/** Why the camera cannot work here (a strings.js key), or null. */
export function cameraProblem() {
  if (!window.isSecureContext) return "cam_insecure";
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return "cam_unsupported";
  if (typeof window.MediaRecorder === "undefined") return "cam_norecorder";
  return null;
}

/** Rear camera when there is one ("ideal", not "exact", so laptops with a front camera work).
 * About 640x480 is plenty: the server analyses frames 160 px wide. */
export function openCamera() {
  return navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" }, width: { ideal: 640 }, height: { ideal: 480 } },
    audio: false,
  });
}

/** Bitrate that keeps a full recording within the server's upload cap, or 0 for the browser default. */
export function recorderBitrate(maxUploadMb) {
  const fit = Math.floor((0.85 * maxUploadMb * 1048576 * 8) / RECORD_SECONDS);
  return fit < DEFAULT_RECORDER_BPS ? fit : 0;
}

export function makeRecorder(stream, mime, maxUploadMb) {
  const opts = {};
  if (mime) opts.mimeType = mime;
  const bps = recorderBitrate(maxUploadMb);
  if (bps) opts.videoBitsPerSecond = bps;
  return new MediaRecorder(stream, opts);
}

export function cameraErrorKey(err) {
  switch (err && err.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "camDenied";
    case "NotFoundError":
    case "OverconstrainedError":
      return "camNone";
    case "NotReadableError":
    case "AbortError":
      return "camBusy";
    default:
      return "camFailed";
  }
}

export function pickRecorderType() {
  for (const m of RECORDER_TYPES) if (MediaRecorder.isTypeSupported(m)) return m;
  return "";
}

export function stopStream(stream) {
  if (stream) for (const track of stream.getTracks()) track.stop();
}
