#!/usr/bin/env node
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const appSource = fs.readFileSync(path.join(root, "app.js"), "utf8");
const initialGeneration = '  regenerate(["curve", "polyline"]);';
if (!appSource.includes(initialGeneration)) throw new Error("Could not find app initialization point");
const downloadCaptures = [];
const capturedObjectUrls = new Map();
let nextObjectUrl = 0;
const testURL = {
  createObjectURL(blob) {
    const url = `blob:test/${++nextObjectUrl}`;
    capturedObjectUrls.set(url, blob);
    return url;
  },
  revokeObjectURL(url) { capturedObjectUrls.delete(url); },
};

class FakeElement {
  constructor(id = "", dataset = {}) {
    this.id = id;
    this.tagName = id.toUpperCase();
    this.href = "";
    this.download = "";
    this.dataset = dataset;
    this.value = "";
    this.min = "0";
    this.max = "100";
    this.step = "1";
    this.valueAsNumber = NaN;
    this.textContent = "";
    this.innerHTML = "";
    this.placeholder = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.open = false;
    this.listeners = {};
    this.children = [];
    this.attributes = new Map();
    this.style = { setProperty() {} };
    this.classList = {
      values: new Set(),
      toggle(name, value) {
        if (value) this.values.add(name);
        else this.values.delete(name);
        return value;
      },
      add(name) { this.values.add(name); },
      remove(name) { this.values.delete(name); },
      contains(name) { return this.values.has(name); },
    };
  }
  addEventListener(type, callback) { (this.listeners[type] ??= []).push(callback); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name); }
  hasAttribute(name) { return this.attributes.has(name); }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.children.push(child); return child; }
  replaceChildren(...children) { this.children = children; }
  remove() {}
  click() {
    if (this.tagName === "A") {
      downloadCaptures.push({ filename: this.download, blob: capturedObjectUrls.get(this.href) });
    }
  }
  setPointerCapture() {}
  getScreenCTM() { return { inverse() { return {}; } }; }
  createSVGPoint() {
    return {
      x: 0,
      y: 0,
      matrixTransform() { return { x: this.x, y: this.y }; },
    };
  }
  showModal() { this.open = true; }
  close() { this.open = false; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 500, height: 700 }; }
  querySelector() { return new FakeElement(); }
}

const elements = new Map();
function getElement(id) {
  if (!elements.has(id)) elements.set(id, new FakeElement(id));
  return elements.get(id);
}
const rangeSettings = {
  "margin-range": [5, 50, 18],
  "length-range": [300, 5000, 1200],
  "density-range": [2, 6, 4],
  "amplitude-range": [10, 42, 20],
  "amplitude-variation-range": [0, 80, 45],
  "spacing-range": [0, 80, 50],
  "curve-length-range": [6, 40, 28],
  "wave-height-range": [0, 10, 3.5],
  "asymmetry-range": [-80, 80, 20],
  "angle-range": [60, 135, 90],
  "simplification-range": [0, 45, 25],
  "minimum-spacing-range": [6, 28, 12],
  "line-width-range": [0.4, 2.4, 1.2],
  "dash-length-range": [2, 10, 4],
  "dash-gap-range": [1, 8, 3],
};
for (const [id, [min, max, value]] of Object.entries(rangeSettings)) {
  const element = getElement(id);
  element.min = String(min);
  element.max = String(max);
  element.value = String(value);
}
getElement("paper-format").value = "B3-ISO";
getElement("paper-width").value = "353";
getElement("paper-height").value = "500";

const selectorElements = {
  "[data-orientation]": ["portrait", "landscape"].map((orientation) => new FakeElement("", { orientation })),
  "[data-density], [data-length]": [3, 4, 5].map((density) => new FakeElement("", { density: String(density) }))
    .concat([700, 1200].map((length) => new FakeElement("", { length: String(length) }))),
  "[data-path-card]": ["curve", "polyline"].map((pathCard) => new FakeElement("", { pathCard })),
  "[data-practice-type]": ["curve", "polyline"].map((practiceType) => new FakeElement("", { practiceType })),
  "[data-export-pdf]": ["curve", "polyline"].map((type) => new FakeElement("", { exportPdf: type })),
};
for (const element of selectorElements["[data-density], [data-length]"].slice(0, 3)) element.attributes.set("data-density", "");
for (const element of selectorElements["[data-density], [data-length]"].slice(3)) element.attributes.set("data-length", "");

const document = {
  body: new FakeElement("body"),
  querySelector(selector) { return getElement(selector.startsWith("#") ? selector.slice(1) : selector); },
  querySelectorAll(selector) { return selectorElements[selector] ?? []; },
  getElementById(id) { return getElement(id); },
  createElement(tag) { return new FakeElement(tag); },
  createElementNS(namespace, tag) { return new FakeElement(tag); },
};
const window = {
  innerWidth: 1280,
  innerHeight: 800,
  addEventListener() {},
  setTimeout() { return 1; },
  clearTimeout() {},
  setInterval(callback) { this.intervalCallback = callback; return 1; },
  clearInterval() { this.intervalCallback = null; },
};
const virtualClock = { now: Date.now() };
class TestDate extends Date {
  static now() { return virtualClock.now; }
}
const exposed = `globalThis.__workbench = { state, regenerate, getJsonExport, buildPdf, exportJson, exportPdf, updateCommonParameter, updateSpecificParameter, flushScheduledRegeneration, paperChanged, handleOrientationChange, render, makeDashIntervals, subpathBetweenDistances, createCandidate, smoothExistingLayout, translateToPaper, scoreCandidate, layoutAttempts, measureCoverage, practice, openPractice, closePractice, resetPractice, setPracticeType, updatePracticeClock, handlePracticePointerDown, handlePracticePointerMove, endPracticeStroke };\nglobalThis.__testClock = { advance(milliseconds) { virtualClock.now += milliseconds; } };\n`;
const instrumented = appSource.replace(initialGeneration, `${exposed}${initialGeneration}`);
const context = vm.createContext({
  document,
  window,
  virtualClock,
  crypto: require("node:crypto").webcrypto,
  Blob,
  TextEncoder,
  URL: testURL,
  console,
  Math,
  Date,
  Uint32Array,
  Number,
  Set,
  Map,
  Object,
  Array,
  String,
  Boolean,
  Date: TestDate,
  Infinity,
  NaN,
});
vm.runInContext(instrumented, context, { filename: "app.js", timeout: 30000 });
const workbench = context.__workbench;
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const metrics = (path) => ({
  lengthMm: Number(path.actualLength.toFixed(1)),
  turnCount: path.turnCount,
  densityPer100Mm: Number((path.turnCount / path.actualLength * 100).toFixed(2)),
  intersections: path.analysis.intersections,
  minimumSpacingMm: Number.isFinite(path.analysis.minimumDistance) ? path.analysis.minimumDistance : null,
  coverage: path.coverage.count,
  lowCurvatureRunMm: path.curveDiagnostics?.maximumLowCurvatureRunMm ?? null,
  joinGapMm: path.curveDiagnostics?.continuity?.maximumJoinPositionGapMm ?? null,
  tangentMismatchDegrees: path.curveDiagnostics?.continuity?.maximumTangentMismatchDegrees ?? null,
  curvatureJumpPerMm: path.curveDiagnostics?.continuity?.maximumCurvatureJumpPerMm ?? null,
  degenerateJoins: path.curveDiagnostics?.continuity?.degenerateJoinCount ?? null,
  sourceTurns: path.sourceTurnCount ?? null,
  retainedTurns: path.type === "polyline" ? path.turnCount : null,
});

async function main() {
const results = [];
workbench.state.parameters.curve.targetLength = 1200;
workbench.state.parameters.polyline.targetLength = 1200;
workbench.state.seed = 20261129;
const candidateSearch = [];
for (const attempt of workbench.layoutAttempts(["curve", "polyline"], true)) {
  const base = workbench.createCandidate("polyline", workbench.state.parameters.polyline, attempt);
  const candidate = workbench.translateToPaper(workbench.smoothExistingLayout(base, workbench.state.parameters.curve));
  candidateSearch.push({
    attempt,
    spacing: candidate.analysis.minimumDistance,
    crossings: candidate.analysis.intersections,
    lowCurvature: candidate.curveDiagnostics.maximumLowCurvatureRunMm,
    coverage: workbench.measureCoverage(candidate.points).count,
    fits: candidate.fits,
    score: workbench.scoreCandidate(candidate),
  });
}
for (const targetLength of [700, 1200]) {
  workbench.state.parameters.curve.targetLength = targetLength;
  workbench.state.parameters.polyline.targetLength = targetLength;
  for (const seed of [20261129, 20261130, 20261201]) {
    workbench.state.seed = seed;
    workbench.regenerate(["curve", "polyline"]);
    const curve = workbench.state.paths.curve;
    const polyline = workbench.state.paths.polyline;
    const result = { targetLength, seed, curve: metrics(curve), polyline: metrics(polyline) };
    for (const type of ["curve", "polyline"]) {
      const pathMetrics = result[type];
      assert(pathMetrics.intersections === 0, `${type} route has a self intersection for seed ${seed}`);
      assert(pathMetrics.minimumSpacingMm >= 12,
        `${type} route has ${pathMetrics.minimumSpacingMm} mm spacing for ${targetLength} mm and seed ${seed}; expected at least 12 mm`);
    }
    assert(result.curve.lowCurvatureRunMm <= 12, `Curve has a near-straight run over 12 mm for seed ${seed}`);
    assert(result.curve.joinGapMm <= 0.01 && result.curve.tangentMismatchDegrees <= 0.5
      && result.curve.curvatureJumpPerMm <= 0.001 && result.curve.degenerateJoins === 0,
    `Curve Bezier joins are not sufficiently smooth for seed ${seed}`);
    if (targetLength === 1200) assert(result.curve.coverage >= 8 && result.polyline.coverage >= 8,
      `The 1,200 mm B3 route left more than one area unvisited for seed ${seed}`);
    const missingAreas = 9 - Math.min(curve.coverage.count, polyline.coverage.count);
    const coverageMessage = getElement("layout-feedback").textContent;
    assert(missingAreas > 0 ? coverageMessage.includes(`有 ${missingAreas} 區還沒走足`) : !coverageMessage.includes("還沒走足"),
      `Coverage feedback must match the number of areas still missing for ${targetLength} mm and seed ${seed}`);
    assert(result.polyline.retainedTurns < result.polyline.sourceTurns,
      `Polyline simplification did not reduce turns for seed ${seed}`);
    results.push(result);
  }
}

const stableCurve = workbench.state.paths.curve;
const startBeforePaperChange = stableCurve.points[0].join(",");
workbench.state.paper.width = 250;
workbench.state.paper.height = 353;
workbench.state.paper.format = "B4";
workbench.paperChanged();
assert(workbench.state.paths.curve.points[0].join(",") === startBeforePaperChange, "Changing paper size must preserve the existing curve coordinates");
assert(workbench.state.paths.curve.fits === false || workbench.state.paths.curve.issues.length > 0, "Changing to a smaller sheet must report overflow or another issue");

workbench.state.paper.width = 353;
workbench.state.paper.height = 500;
workbench.state.paper.format = "B3-ISO";
workbench.state.paper.orientation = "portrait";
workbench.state.selected = { curve: true, polyline: false };
workbench.updateCommonParameter("density", 5);
workbench.flushScheduledRegeneration();
assert(workbench.state.parameters.curve.density === 5, "Single selection must update the selected path");
assert(workbench.state.parameters.polyline.density === 4, "Single selection must preserve the unselected path settings");
workbench.state.selected = { curve: true, polyline: true };
workbench.updateCommonParameter("density", 3);
workbench.flushScheduledRegeneration();
assert(workbench.state.parameters.curve.density === 3 && workbench.state.parameters.polyline.density === 3, "Paired selection must update both paths on interaction");

const beforeOrientation = workbench.state.paths.curve.points[0].join(",");
workbench.handleOrientationChange("landscape");
assert(workbench.state.paper.width === 500 && workbench.state.paper.height === 353, "Landscape selection must swap the B3 dimensions");
assert(workbench.state.paths.curve.points[0].join(",") === beforeOrientation, "Changing orientation must preserve the route coordinates");
workbench.handleOrientationChange("portrait");
assert(workbench.state.paper.width === 353 && workbench.state.paper.height === 500, "Portrait selection must restore the B3 dimensions");

const exported = workbench.getJsonExport();
assert(exported.schemaVersion === "1.3", "JSON schema version must be 1.3");
assert(exported.conditions.curve.curveModel.curveSegments.length > 0, "Curve JSON must include reconstructable cubic segments");
assert(exported.conditions.curve.points[0].distanceMm === 0, "Curve sample distance must start at zero");
assert(exported.conditions.polyline.points.length === workbench.state.paths.polyline.points.length, "Polyline point list must remain compatible with the final geometry");
assert(exported.conditions.polyline.points.some((point) => point.order === 1), "Polyline JSON must preserve ordered vertices");
assert(exported.conditions.curve.dashPattern.lineCap === "butt" && exported.conditions.polyline.dashPattern.lineCap === "butt",
  "Both conditions must use flat dash ends");
assert(exported.conditions.curve.dashPattern.visibleIntervals.length > 0 && exported.conditions.polyline.dashPattern.visibleIntervals.length > 0,
  "Unity JSON must include explicit dash intervals for both conditions");
assert(exported.conditions.curve.curveModel.diagnostics.maximumTangentMismatchDegrees <= 0.5,
  "Unity JSON must report smooth curve joins");
const curvePdf = await workbench.buildPdf("curve").text();
const polylinePdf = await workbench.buildPdf("polyline").text();
workbench.exportJson();
workbench.exportPdf("curve");
workbench.exportPdf("polyline");
assert(downloadCaptures.length === 3, "The JSON and both PDF export actions must each trigger a download link");
assert(downloadCaptures.map((download) => download.filename).join(",")
  === "tracing-paths-unity.json,curve-path-353x500mm.pdf,polyline-path-353x500mm.pdf",
"Export actions must use stable, descriptive filenames for JSON and both PDFs");
assert(downloadCaptures.every((download) => download.blob instanceof Blob),
"Every download link must point to a generated file blob");
const downloadedJson = JSON.parse(await downloadCaptures[0].blob.text());
assert(downloadedJson.schemaVersion === exported.schemaVersion
  && JSON.stringify(downloadedJson.conditions.curve.points) === JSON.stringify(exported.conditions.curve.points)
  && JSON.stringify(downloadedJson.conditions.polyline.points) === JSON.stringify(exported.conditions.polyline.points),
"Downloaded JSON must contain the current Unity route coordinates");
assert((await downloadCaptures[1].blob.text()).startsWith("%PDF-1.4")
  && (await downloadCaptures[2].blob.text()).startsWith("%PDF-1.4"),
"Both PDF download links must contain valid PDF data");
if (process.env.EXPORT_PDF_DIR) {
  fs.mkdirSync(process.env.EXPORT_PDF_DIR, { recursive: true });
  for (const type of ["curve", "polyline"]) {
    const pdfBlob = await workbench.buildPdf(type);
    fs.writeFileSync(path.join(process.env.EXPORT_PDF_DIR, `${type}-B3.pdf`), Buffer.from(await pdfBlob.arrayBuffer()));
  }
}
assert(curvePdf.startsWith("%PDF-1.4") && polylinePdf.startsWith("%PDF-1.4"), "Both PDF downloads must have valid PDF headers");
assert(curvePdf.includes("/Count 1") && polylinePdf.includes("/Count 1"), "Each PDF must contain one page");
const extractRoute = (pdfText) => {
  const page = pdfText.match(/stream\n([\s\S]*?)\nendstream/)[1];
  return page.split("0.45 G\n")[1].split("\nS\n")[0];
};
for (const [type, pdfText] of [["curve", curvePdf], ["polyline", polylinePdf]]) {
  const intervals = exported.conditions[type].dashPattern.visibleIntervals;
  const routeCommands = extractRoute(pdfText);
  const movePairs = [...routeCommands.matchAll(/(-?(?:\d*\.)?\d+) (-?(?:\d*\.)?\d+) m/g)];
  assert(movePairs.length === intervals.length, `${type} PDF dash count must match the Unity interval count`);
  const svgContent = getElement(`${type}-preview`).innerHTML;
  assert((svgContent.match(new RegExp(`class=\"route-line ${type}\"`, "g")) ?? []).length === intervals.length,
    `${type} preview dash count must match the Unity interval count`);
  for (let index = 0; index < intervals.length; index += 1) {
    const expectedStart = workbench.subpathBetweenDistances(workbench.state.paths[type],
      intervals[index].startDistanceMm, intervals[index].endDistanceMm)[0];
    assert(Number(movePairs[index][1]) === Number(expectedStart[0].toFixed(3))
      && Number(movePairs[index][2]) === Number(expectedStart[1].toFixed(3)),
    `${type} PDF dash ${index} must start at the same millimeter coordinate as Unity`);
  }
}
const expectedPdfWidth = workbench.state.paper.width * 72 / 25.4;
const expectedPdfHeight = workbench.state.paper.height * 72 / 25.4;
const mediaBox = curvePdf.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
assert(Math.abs(Number(mediaBox[1]) - expectedPdfWidth) < 1e-8
  && Math.abs(Number(mediaBox[2]) - expectedPdfHeight) < 1e-8, "PDF MediaBox must match the paper's physical dimensions");

workbench.openPractice();
const practice = workbench.practice;
const practiceDialog = elements.get("practice-dialog");
assert(practiceDialog.open, "Opening practice must show the drawing dialog");
assert(practice.startedAt === null && practice.secondsLeft === 180, "A new practice session must wait at 03:00");
const practicePoint = (point, pointerId) => ({
  clientX: point[0],
  clientY: point[1],
  pointerId,
  pointerType: "pen",
  button: 0,
  preventDefault() {},
});
const start = workbench.state.paths[practice.type].points[0];
const corners = [[0, 0], [workbench.state.paper.width, 0], [0, workbench.state.paper.height],
  [workbench.state.paper.width, workbench.state.paper.height]];
const incorrectStart = corners.sort((first, second) =>
  Math.hypot(second[0] - start[0], second[1] - start[1]) - Math.hypot(first[0] - start[0], first[1] - start[1]))[0];
workbench.handlePracticePointerDown(practicePoint(incorrectStart, 1));
assert(practice.startedAt === null && practice.secondsLeft === 180,
  "A pen landing away from the green start must not start the timer");
const firstDown = practicePoint(start, 2);
workbench.handlePracticePointerDown(firstDown);
assert(practice.startedAt !== null && practice.secondsLeft === 180,
  "Landing within 10 mm of the green start must start the 180-second timer");
const freehandPoint = [Math.min(workbench.state.paper.width, start[0] + 5),
  Math.min(workbench.state.paper.height, start[1] + 5)];
workbench.handlePracticePointerMove(practicePoint(freehandPoint, 2));
assert(practice.currentStroke.length === 2
  && practice.currentStroke[1][0] === freehandPoint[0]
  && practice.currentStroke[1][1] === freehandPoint[1],
"Practice ink must retain the pen's actual position instead of snapping to the guide");
workbench.endPracticeStroke(practicePoint(freehandPoint, 2));
assert(practice.pointerId === null && practice.strokes.length === 1,
  "Lifting the pen must end the current stroke without stopping the session");
const continuationPoint = [workbench.state.paper.width / 2, workbench.state.paper.height / 2];
workbench.handlePracticePointerDown(practicePoint(continuationPoint, 3));
assert(practice.pointerId === 3 && practice.strokes.length === 2,
  "After lifting, the participant must be able to continue from any in-page position");
workbench.handlePracticePointerMove(practicePoint([continuationPoint[0] + 5, continuationPoint[1] + 5], 3));
workbench.endPracticeStroke(practicePoint(continuationPoint, 3));
workbench.setPracticeType("polyline");
assert(practice.type === "polyline" && practice.startedAt === null && practice.strokes.length === 0,
  "Switching the practice path must clear ink and reset the timer");
workbench.handlePracticePointerDown(practicePoint(workbench.state.paths.polyline.points[0], 4));
assert(practice.startedAt !== null, "The polyline path must start the timer from its own green start");
context.__testClock.advance(180000);
window.intervalCallback();
assert(practice.complete && practice.secondsLeft === 0
  && elements.get("practice-timer").textContent === "00:00",
"At 180 seconds, the timer must reach zero and mark the trial complete");
assert(elements.get("practice-status").textContent === "時間到，描繪已停止"
  && practice.pointerId === null && window.intervalCallback === null,
"When time expires, drawing input and the timer must stop");
const strokesAtEnd = practice.strokes.length;
workbench.handlePracticePointerDown(practicePoint(workbench.state.paths.polyline.points[0], 5));
assert(practice.strokes.length === strokesAtEnd, "No new ink may be added after time expires");
workbench.resetPractice();
assert(!practice.complete && practice.startedAt === null && practice.secondsLeft === 180
  && practice.strokes.length === 0 && elements.get("practice-timer").textContent === "03:00",
"Reset must clear all practice ink and restore the 03:00 ready state");
workbench.handlePracticePointerDown(practicePoint(workbench.state.paths.polyline.points[0], 6));
workbench.closePractice();
assert(!practiceDialog.open && window.intervalCallback === null && practice.pointerId === null,
"Closing practice must stop the timer and release the active pointer");

console.log(JSON.stringify({
  checks: [
    "B3 700 mm and 1,200 mm routes across three seeds",
    "coverage feedback reflects the areas still missing and is omitted when all nine are visited",
    "paper changes preserve existing millimeter coordinates and report fit issues",
    "single and paired path parameter editing",
    "paper orientation preserves route coordinates and exports the matching physical page size",
    "Unity JSON includes curve segments, ordered samples and legacy polyline points",
    "JSON and both PDF export actions trigger downloads with valid contents and filenames",
    "both PDFs use the same explicit dash geometry and coordinates as preview and Unity JSON",
    "practice rejects an incorrect start, records unsnapped ink, allows continuation, times out at 180 seconds and resets",
  ],
  resultCount: results.length,
  candidateSearch: {
    attempts: candidateSearch.length,
    spacingPassCount: candidateSearch.filter((candidate) => candidate.spacing >= 12).length,
    noCrossingCount: candidateSearch.filter((candidate) => candidate.crossings === 0).length,
    bestSpacing: Math.max(...candidateSearch.map((candidate) => candidate.spacing)),
    fullCoverageCount: candidateSearch.filter((candidate) => candidate.coverage === 9).length,
    spacingAndCoveragePassCount: candidateSearch.filter((candidate) => candidate.spacing >= 12 && candidate.coverage === 9).length,
    bestCandidates: candidateSearch.sort((first, second) => second.score - first.score).slice(0, 3),
  },
  results,
  export: {
    schemaVersion: exported.schemaVersion,
    curveSegmentCount: exported.conditions.curve.curveModel.curveSegments.length,
    curveSampleCount: exported.conditions.curve.points.length,
    polylinePointCount: exported.conditions.polyline.points.length,
    curvePdfBytes: new TextEncoder().encode(curvePdf).length,
    polylinePdfBytes: new TextEncoder().encode(polylinePdf).length,
    mediaBox: curvePdf.match(/\/MediaBox \[([^\]]+)\]/)?.[1],
  },
}, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
