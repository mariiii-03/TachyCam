// Deployment settings. No user-facing text here (see strings.js).

// Base URL of the TachyCam API: same origin by default. Deliberately a constant and never read
// from the page URL, so a crafted link cannot send a child's video to another server.
export const API_BASE = "";

export const RECORD_SECONDS = 30;
export const LEADIN_SECONDS = 3;     // countdown before recording, so the tap does not shake the phone
export const MANUAL_SECONDS = 60;    // hand count on RECOUNT (IMCI counts for a full minute)
export const THEME_KEY = "tachycam-theme";
export const MAX_AUTO_RETRIES = 3;
export const DEFAULT_RETRY_S = 10;

// Used only when GET /api/info is unreachable (values from docs/API.md). The server checks again.
export const FALLBACK_INFO = {
  version: "",
  accepted_extensions: [".3gp", ".avi", ".m4v", ".mkv", ".mov", ".mp4", ".webm"],
  max_upload_mb: 50,
  min_seconds: 10,
  max_seconds: 60,
  measurable_range_bpm: [6, 90],
  imci_bands: [
    { from_months: 0, to_months: 2, cutoff_bpm: 60 },
    { from_months: 2, to_months: 12, cutoff_bpm: 50 },
    { from_months: 12, to_months: 60, cutoff_bpm: 40 },
  ],
};

// MIME types the server maps to a video container when the file name has no extension.
export const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime", "video/x-matroska", "video/x-msvideo", "video/3gpp"];

// Browsers record at about 2.5 Mbit/s by default. When the server's upload cap is smaller than a
// 30 s clip at that rate (Vercel: 4 MB), recording drops to the bitrate that fills 85% of the cap.
// Lower bitrates make short clips (under about 20 s) fail the quality gate more often.
export const DEFAULT_RECORDER_BPS = 2500000;
// MediaRecorder formats, in order of preference.
export const RECORDER_TYPES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];

// Synthetic sample clips in samples/ (made with `python -m tachycam synth`). Labels are in strings.js.
// `wave` draws the card's small preview: breaths shown and their height (0 = flat line).
export const SAMPLES = [
  { file: "samples/synthetic-36.mp4", label: "sample36", meta: "sample36Meta", wave: { cycles: 4, amp: 1 } },
  { file: "samples/synthetic-52.mp4", label: "sample52", meta: "sample52Meta", wave: { cycles: 6, amp: 1 } },
  { file: "samples/synthetic-still.mp4", label: "sampleStill", meta: "sampleStillMeta", wave: { cycles: 4, amp: 0 } },
];
