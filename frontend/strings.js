// Every user-facing string of the app. To add a language (for example Urdu), add a second
// dictionary with the same keys and set LANG (and dir="rtl" on <html> for Urdu).
// Clinical wording comes from the API (triage.message, quality.messages, disclaimer) or from
// docs/PHASE4_FRONTEND.md, never from here. Filming tips paraphrase the README's limitations.

const en = {
  title: "TachyCam: breath count",
  skip: "Skip to the check",
  tagline: "Breath count from a chest video · WHO IMCI fast-breathing check",
  version: "v{v}",
  disclaimerFallback:
    "Research prototype, not a medical device. Not validated on infants or sick children. " +
    "Never use it to override IMCI danger signs or clinical judgement.",
  serverUnreachable: "Server unreachable. Analysis will not work until it is back. Limits shown are defaults.",
  ffmpegMissing: "Server problem: it cannot read browser videos (ffmpeg is missing). Results may be wrong.",
  statusChecking: "Connecting",
  statusOk: "Server ready",
  statusWarn: "Decoder missing",
  statusDown: "Offline",
  themeToDark: "Switch to dark theme",
  themeToLight: "Switch to light theme",
  setupLabel: "Set up a check",

  // step 1
  stepChild: "Child",
  stepChildSub: "Age sets the IMCI cutoff",
  ageLabel: "Age",
  optional: "optional",
  ageUnit: "Age unit",
  months: "Months",
  years: "Years",
  ageDec: "Decrease age",
  ageInc: "Increase age",
  ageOptional: "Add the child's age to apply the IMCI cutoff.",
  ageBand: "{months}Band {range}: cutoff {cutoff} breaths/min.",
  ageMonths: "{m} months. ",
  ageOver: "{months}IMCI cutoffs are for children under 5. The rate is shown without a cutoff.",
  ageInvalid: "Enter the age as a number, for example 8.",
  ageTooHigh: "Age must be 1200 months (100 years) or less.",
  bandsCaption: "IMCI fast-breathing cutoffs",
  bandUnder: "under {to} months",
  bandRange: "{from} up to {to} months",
  perMin: "{c}/min",
  applies: "This child",
  resend: "Re-analyse the same video with this age",
  resendNote: "The server keeps nothing, so the video is uploaded again.",
  backToResult: "Back to the result",

  // step 2
  stepVideo: "Video",
  stepVideoSub: "Record 30 seconds or upload a clip",
  camOpen: "Record video",
  camOpenSub: "30 seconds, rear camera",
  upload: "Upload a video",
  uploadSub: "Up to {mb} MB, {min} to {max} seconds",
  privacy: "The video is sent for analysis and deleted when the request ends. Nothing is stored.",
  samplesTitle: "No child to film? Try a sample clip",
  samplesNote: "Synthetic test clips, not real people. They go through the same upload and analysis.",
  sample36: "Steady breathing",
  sample36Meta: "36/min",
  sample52: "Fast, steady breathing",
  sample52Meta: "52/min",
  sampleStill: "No visible breathing",
  sampleStillMeta: "refusal",
  sampleTag: "Synthetic test clip, not a real person",
  loadingSample: "Loading the sample clip.",
  sampleFailed: "The sample clip could not be loaded.",

  // guide (idle stage)
  guideKicker: "Before you film",
  guideTitle: "Four things that make a reading possible",
  guide1Title: "Calm child",
  guide1Text: "Wait until the child is calm and still. Movement other than breathing makes the app refuse.",
  guide2Title: "Steady phone",
  guide2Text: "Rest your arms or the phone on something. A hand-held phone that moves is refused.",
  guide3Title: "Chest in the box",
  guide3Text: "Fill the box with the chest and belly. Keep the face out of the picture.",
  guide4Title: "Light and texture",
  guide4Text: "Film in good light. Plain clothing in dim light gives too little movement to measure.",
  emptySlip: "Breaths will be marked here",

  // camera
  camTitle: "Film the chest",
  camClose: "Cancel",
  frameText: "Chest fills this box, no face",
  secondsLeft: "s left",
  recStart: "Record",
  recStop: "Stop",
  recCancelStart: "Cancel",
  recStartAria: "Start recording ({s} seconds)",
  recStopAria: "Stop recording",
  recCancelAria: "Cancel the countdown",
  recReady: "Hold still. Recording starts after a 3-second countdown and stops by itself after {s} s.",
  recLeadIn: "Starting. Hold the phone still.",
  recOn: "Recording. You can stop after {min} s.",
  recTooShort: "The recording was {s} s. At least {min} s is needed. Record again.",
  recBadge: "REC",
  liveSteady: "Steady",
  liveShaky: "Hold still",
  liveLight: "Light OK",
  liveDark: "Too dark",
  liveWait: "Checking",
  liveLabel: "Live checks",
  liveNote: "Live checks are a guide only. The server decides.",
  cam_insecure: "The camera needs a secure (https) connection. Use Upload a video instead.",
  cam_unsupported: "This browser cannot open the camera. Use Upload a video instead.",
  cam_norecorder: "This browser cannot record video. Use Upload a video instead.",
  camDenied: "Camera permission was refused. Allow the camera in the browser settings, or use Upload a video.",
  camNone: "No camera was found. Use Upload a video instead.",
  camBusy: "The camera is in use by another app. Close it and try again, or use Upload a video.",
  camFailed: "The camera could not be opened. Use Upload a video instead.",

  // checks before sending
  badType: "This file type is not accepted. Send one of: {list}.",
  emptyFile: "The file is empty.",
  tooBig: "The video is larger than {mb} MB.",
  tooShort: "The video is {s} s long. At least {min} s is needed.",

  // progress and errors
  uploading: "Uploading {pct}%",
  analysing: "Analysing",
  phaseUpload: "Upload",
  phaseAnalyse: "Analysis",
  usually: "Analysis usually takes about 5 seconds.",
  elapsed: "{s} s",
  cancel: "Cancel",
  cancelled: "Cancelled. Nothing was analysed.",
  errorLabel: "Not analysed",
  networkError: "Could not reach the server. Check the connection and try again.",
  httpError: "The server returned an error ({status}).",
  retryIn: "Trying again in {s} s (retry {n} of {max}).",
  tryNow: "Try now",
  tryAgain: "Try again",
  chooseAnother: "Choose another video",
  newMeasurement: "New measurement",

  // report
  reportKicker: "Result",
  level_fast: "Fast breathing",
  level_notfast: "Not fast breathing",
  level_recount: "Recount",
  level_out: "Out of scope",
  level_none: "Breathing rate",
  ctxAge: "Age {a}",
  ctxNoAge: "Age not given",
  ageMonthsShort: "{m} months",
  ageYearsShort: "{y} years",
  unit: "breaths/min",
  cutoffLine: "Cutoff for this age: {c} breaths/min",
  outOfScope: "IMCI cutoffs are for children under 5.",
  addAge: "Add the child's age to apply the IMCI cutoff.",
  countManually: "Count manually for 60 seconds.",
  rateScale: "Rate scale",
  traceTitle: "Breathing trace",
  replay: "Replay clip",
  pause: "Pause",
  replayCount: "Breath {n} of {total}",
  replayHint: "Tap the trace to jump to that moment.",
  meta: "{src} · {d} s clip · analysed in {p} s",
  srcRecorded: "Recorded in the app",
  srcUploaded: "Uploaded file",
  srcSample: "Synthetic sample",
  stripCaption: "Each mark is one detected breath: {n} marks in {d} s",
  stripNotCounted: "Not counted. The trace is shown dimmed, without breath marks.",
  notCounted: "Not counted",
  stripAria: "Breathing trace over {d} seconds with {n} breaths marked.",
  stripAriaNot: "Breathing trace over {d} seconds. Breaths were not counted.",
  stripAriaEmpty: "Empty breathing chart.",
  axisSeconds: "{s} s",
  rulerBelow: "Not fast",
  rulerAbove: "Fast",
  rulerCutoff: "cutoff {c}",
  rulerAria: "Scale from {lo} to {hi} breaths/min. Reading {r}.",
  rulerAriaCutoff: "Scale from {lo} to {hi} breaths/min. Reading {r}, cutoff {c}.",
  changeAge: "Change age",
  print: "Print",
  printTitle: "TachyCam breathing check",

  // manual count (RECOUNT)
  manualTitle: "Count by hand",
  manualKicker: "60-second timer",
  manualHelp: "Start the timer, then tap once for every breath you see. It stops by itself after 60 seconds.",
  manualStart: "Start the 60-second count",
  manualTap: "Tap for each breath",
  manualLeft: "{s} s left",
  manualTotal: "{n} breaths in 60 seconds",
  manualCutoff: "Cutoff for this age: {c} breaths/min",
  manualNoCutoff: "No IMCI cutoff for this age.",
  manualAgain: "Count again",
  manualStop: "Stop",
};

export const STRINGS = { en };
export const LANG = "en";

/** Look up a string and fill {placeholders}. */
export function t(key, vars = {}) {
  const s = STRINGS[LANG][key] ?? STRINGS.en[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? "").toString());
}

/** Fill every element that has data-i18n="key" (text) or data-i18n-aria="key" (aria-label). */
export function applyStrings(root = document) {
  document.documentElement.lang = LANG;
  document.title = t("title");
  for (const el of root.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll("[data-i18n-aria]")) el.setAttribute("aria-label", t(el.dataset.i18nAria));
}
