#!/usr/bin/env node
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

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
const exposed = `globalThis.__workbench = { state, regenerate, getJsonExport, buildPdf, routeShapeDifference, exportJson, exportPdf, updateCommonParameter, updateSpecificParameter, updateCrossingTarget, cancelScheduledRegeneration, flushScheduledRegeneration, paperChanged, handleOrientationChange, render, makeDashIntervals, subpathBetweenDistances, createCandidate, smoothExistingLayout, translateToPaper, scoreCandidate, layoutAttempts, measureCoverage, measureSegmentCells, analyzeGeometry, createRandom, mixedBendScales, crossingConnectorCount, practice, openPractice, closePractice, resetPractice, setPracticeType, updatePracticeClock, handlePracticePointerDown, handlePracticePointerMove, endPracticeStroke };\nglobalThis.__testClock = { advance(milliseconds) { virtualClock.now += milliseconds; } };\n`;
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
const mixedBendScaleCheck = (() => {
  const scales = workbench.mixedBendScales(12, workbench.createRandom(20261201), {
    amplitudeVariation: 45,
    spacingVariation: 50,
  });
  const groups = scales.map((scale) => scale < 0.5 ? "small" : "large");
  const transitions = groups.slice(1).filter((group, index) => group !== groups[index]).length;
  assert(Math.min(...scales) < 0.38 && Math.max(...scales) > 0.62
    && new Set(groups).size === 2 && transitions >= 2,
  "Multi-crossing bends must interleave clearly different small and large turns");
  return { minimumScale: Number(Math.min(...scales).toFixed(2)),
    maximumScale: Number(Math.max(...scales).toFixed(2)), transitions };
})();
const geometryChecks = (() => {
  const measure = (points, crossingTarget = 0) => workbench.analyzeGeometry(points, 12, 0, crossingTarget);
  const noCrossing = measure([[0, 0], [10, 0], [10, 10], [0, 10]]);
  const oneCrossingPath = [[-10, 0], [10, 0], [15, 5], [15, 10], [15, 20], [15, 30], [0, 30], [0, -10]];
  const oneCrossing = measure(oneCrossingPath);
  const interiorCrossing = measure([[0, 0], [20, 20], [0, 20], [20, 0]]);
  const spacingCrossingPath = [
    [-30, 0], [30, 0], [45, 15], [60, 30], [90, 30], [105, 15], [105, -30], [90, -45], [0, -45], [0, 30],
  ];
  const oneCrossingWithSpacingException = workbench.analyzeGeometry(spacingCrossingPath, 12, 0, 1);
  const spacingViolationOutsideCrossing = workbench.analyzeGeometry([
    [-30, 0], [30, 0], [30, -10], [50, -10], [50, 30], [0, 30], [0, -20],
    [-35, -20], [-35, 10], [-30, 10], [-30, 5], [-20, 5],
  ], 12, 0, 1);
  const threeCrossingPath = [[-10, 0], [10, 0], [15, 0], [15, 10], [10, 10], [-10, 10], [-15, 10], [-15, 20], [-10, 20], [10, 20], [15, 25], [15, 30], [0, 30], [0, -10]];
  const threeCrossings = measure(threeCrossingPath);
  const subdivided = oneCrossingPath.flatMap((point, index) => {
    if (index === oneCrossingPath.length - 1) return [point];
    const next = oneCrossingPath[index + 1];
    return [point, [(point[0] + next[0]) / 2, (point[1] + next[1]) / 2]];
  });
  const repeatedSamples = measure(subdivided);
  const closeCrossingsPath = [[-10, 0], [10, 0], [15, 5], [15, 10], [10, 0.2], [-10, 0.2], [-15, 5], [-15, 12], [10, 12], [10, 5], [0, 5], [0, -1]];
  const closeCrossings = measure(closeCrossingsPath);
  const contact = measure([[-10, 0], [10, 0], [15, 5], [15, 10], [10, 10], [5, 0], [0, 10]]);
  const overlap = measure([[-10, 0], [10, 0], [15, 5], [15, 10], [5, 10], [5, 0], [-5, 0]]);
  for (const endpoint of [[20, 0], [0, 0]]) {
    const retraced = measure([[0, 0], [30, 0], endpoint]);
    assert(retraced.intersections === 0 && retraced.overlapCount === 1 && retraced.minimumDistance === 0,
      "Adjacent segments must report partial and complete retracing as overlap");
  }
  for (const endpoint of [[40, 0], [30, 10]]) {
    const adjacent = measure([[0, 0], [30, 0], endpoint]);
    assert(adjacent.overlapCount === 0 && adjacent.contactCount === 0,
      "Straight continuation and an ordinary turn must share an endpoint without a geometry warning");
  }
  const sharedJunction = measure([
    [-10, 0], [10, 0], [20, 0], [20, 20], [-10, 20], [-20, 20], [-20, -10], [0, -10], [0, 10],
    [15, 15], [20, 20], [20, -15], [-15, -15], [-10, -10], [10, 10],
  ]);
  assert(noCrossing.intersections === 0, "A simple route must have zero crossings");
  assert(oneCrossing.intersections === 1, "The known single-crossing route must count once");
  assert(interiorCrossing.intersections === 1 && interiorCrossing.minimumDistance === 0,
    "A proper intersection inside both line segments must have zero centerline distance");
  assert(oneCrossingWithSpacingException.intersections === 1
    && oneCrossingWithSpacingException.minimumDistance >= 12,
  "A requested crossing may waive spacing only in its local crossing neighborhood");
  assert(spacingViolationOutsideCrossing.intersections === 1
    && spacingViolationOutsideCrossing.minimumDistance < 12,
  "A close pass outside the requested crossing neighborhood must still fail spacing");
  assert(threeCrossings.intersections === 3, "The known three-crossing route must count three events");
  assert(repeatedSamples.intersections === 1, "Resampling one crossing must not duplicate its event");
  assert(closeCrossings.intersections === 2, "Two crossings 0.2 mm apart must remain distinct");
  assert(contact.intersections === 0 && contact.contactCount > 0, "A touch that turns back to the same side must be invalid and not count as a crossing");
  assert(overlap.intersections === 0 && overlap.overlapCount > 0, "Collinear route overlap must be invalid and not count as a crossing");
  assert(sharedJunction.junctionCount > 0, "Three path visits through a shared crossing point must be marked as an invalid junction");
  return { zero: noCrossing.intersections, one: oneCrossing.intersections,
    interiorCrossingMinimumSpacing: interiorCrossing.minimumDistance,
    spacingViolationOutsideCrossing: spacingViolationOutsideCrossing.minimumDistance,
    three: threeCrossings.intersections,
    repeatedSamples: repeatedSamples.intersections, close: closeCrossings.intersections,
    requestedCrossingMinimumSpacing: oneCrossingWithSpacingException.minimumDistance,
    contacts: contact.contactCount, overlaps: overlap.overlapCount, sharedJunctions: sharedJunction.junctionCount };
})();
const crossingInputChecks = (() => {
  workbench.updateCrossingTarget("curve", 2);
  assert(workbench.state.parameters.curve.crossingTarget === 2
    && workbench.state.parameters.polyline.crossingTarget === 2,
  "Editing a crossing target with both paths selected must update both");
  workbench.cancelScheduledRegeneration();
  workbench.state.selected.polyline = false;
  workbench.updateCrossingTarget("curve", 1);
  assert(workbench.state.parameters.curve.crossingTarget === 1
    && workbench.state.parameters.polyline.crossingTarget === 2,
  "Editing one selected path must preserve the other path's crossing target");
  workbench.cancelScheduledRegeneration();
  workbench.state.selected.polyline = true;
  workbench.updateCrossingTarget("curve", 0);
  workbench.cancelScheduledRegeneration();
  workbench.state.showGrid = true;
  workbench.render();
  assert((elements.get("curve-preview").innerHTML.match(/class="coverage-label"/g) ?? []).length === 9
    && (elements.get("polyline-preview").innerHTML.match(/class="coverage-label"/g) ?? []).length === 9,
  "Showing the grid must display each of the nine cell length shares on both previews");
  workbench.state.showGrid = false;
  workbench.render();
  return { pairedUpdate: true, singleUpdate: true, labeledGridCellsPerPreview: 9 };
})();
const metrics = (path) => ({
  attempt: path.attempt,
  targetLengthMm: path.targetLength,
  lengthMm: Number(path.actualLength.toFixed(1)),
  turnCount: path.turnCount,
  densityPer100Mm: Number((path.turnCount / path.actualLength * 100).toFixed(2)),
  intersections: path.analysis.intersections,
  minimumSpacingMm: Number.isFinite(path.analysis.minimumDistance) ? path.analysis.minimumDistance : null,
  coverage: path.coverage.count,
  cellLengthSharesPercent: path.coverage.cellShares.map((share) => Number((share * 100).toFixed(2))),
  fineGridPeakSharePercent: Number((path.coverage.maximumFineCellShare * 100).toFixed(1)),
  meanAbsoluteShareErrorPercent: Number((path.coverage.meanAbsoluteError * 100).toFixed(2)),
  outOfBoundsLengthMm: Number(path.coverage.outsideLength.toFixed(2)),
  fitsPaperBounds: path.fits,
  crossingTarget: path.parameters.crossingTarget ?? 0,
  crossingTargetMet: path.analysis.intersections === (path.parameters.crossingTarget ?? 0),
  satisfiesGeometryConstraints: Boolean(path.satisfiesGeometryConstraints),
  lowCurvatureRunMm: path.curveDiagnostics?.maximumLowCurvatureRunMm ?? null,
  joinGapMm: path.curveDiagnostics?.continuity?.maximumJoinPositionGapMm ?? null,
  tangentMismatchDegrees: path.curveDiagnostics?.continuity?.maximumTangentMismatchDegrees ?? null,
  curvatureJumpPerMm: path.curveDiagnostics?.continuity?.maximumCurvatureJumpPerMm ?? null,
  degenerateJoins: path.curveDiagnostics?.continuity?.degenerateJoinCount ?? null,
  sourceTurns: path.sourceTurnCount ?? null,
  retainedTurns: path.type === "polyline" ? path.turnCount : null,
});

function compareWithV100(targetLengths, currentResults) {
  let baselineSource = execFileSync("git", ["show", "v1.0.0:app.js"], { cwd: root, encoding: "utf8" });
  if (!baselineSource.includes(initialGeneration)) throw new Error("Could not find v1.0.0 initialization point");
  const oldSearchLimit = "const count = fullSearch ? 336 : longestTarget >= 1200 ? 252 : 168;";
  const matchedBudgetSearchLimit = "const count = longestTarget >= 2400 ? 48 : fullSearch ? 336 : longestTarget >= 1200 ? 252 : 168;";
  if (!baselineSource.includes(oldSearchLimit)) throw new Error("Could not find the v1.0.0 candidate search limit");
  baselineSource = baselineSource.replace(oldSearchLimit, matchedBudgetSearchLimit);
  const baselineInstrumented = baselineSource.replace(initialGeneration,
    "  globalThis.__baselineWorkbench = { state, regenerate };");
  vm.runInContext(baselineInstrumented, context, { filename: "v1.0.0/app.js", timeout: 30000 });
  const baseline = context.__baselineWorkbench;
  baseline.state.selected = { curve: true, polyline: true };
  baseline.state.paper.width = 353;
  baseline.state.paper.height = 500;
  baseline.state.paper.margin = 18;
  baseline.state.paper.orientation = "portrait";
  baseline.state.paper.format = "B3-ISO";
  baseline.state.minimumSpacing = 12;
  baseline.state.lineWidth = 1.2;
  baseline.state.seed = 20261129;

  const baselineMetrics = (path) => {
    const cellTotal = path.coverage.lengths.reduce((sum, length) => sum + length, 0);
    const cellLengthSharesPercent = path.coverage.lengths.map((length) => Number((cellTotal > 0 ? length / cellTotal * 100 : 0).toFixed(2)));
    return {
      attempt: path.attempt,
      targetLengthMm: path.targetLength,
      lengthMm: Number(path.actualLength.toFixed(1)),
      intersections: path.analysis.intersections,
      minimumSpacingMm: Number.isFinite(path.analysis.minimumDistance) ? Number(path.analysis.minimumDistance.toFixed(2)) : null,
      coverage: path.coverage.count,
      cellLengthSharesPercent,
      maximumCellSharePercent: Number(Math.max(...cellLengthSharesPercent).toFixed(2)),
      meanAbsoluteShareErrorPercent: Number((cellLengthSharesPercent.reduce((sum, share) => sum + Math.abs(share - 100 / 9), 0) / 9).toFixed(2)),
      outOfBoundsLengthMm: Number(Math.max(0, path.actualLength - cellTotal).toFixed(2)),
      fits: path.fits,
    };
  };

  const baselineResults = [];
  for (const targetLength of targetLengths) {
    baseline.state.paths = { curve: null, polyline: null };
    baseline.state.parameters.curve.targetLength = targetLength;
    baseline.state.parameters.polyline.targetLength = targetLength;
    baseline.state.seed = 20261129;
    baseline.regenerate(["curve", "polyline"]);
    baselineResults.push({
      targetLength,
      seed: 20261129,
      attemptLimit: targetLength >= 2400 ? 48 : targetLength >= 1200 ? 252 : 168,
      curve: baselineMetrics(baseline.state.paths.curve),
      polyline: baselineMetrics(baseline.state.paths.polyline),
    });
  }

  const comparisons = targetLengths.map((targetLength) => {
    const before = baselineResults.find((result) => result.targetLength === targetLength);
    const after = currentResults.find((result) => result.targetLength === targetLength && result.seed === 20261129);
    const comparison = { targetLength, seed: 20261129 };
    for (const type of ["curve", "polyline"]) {
      const oldPath = before[type];
      const newPath = after[type];
      comparison[type] = {
        old: oldPath,
        new: newPath,
        peakCellShareChangePercentagePoints: Number((Math.max(...newPath.cellLengthSharesPercent)
          - oldPath.maximumCellSharePercent).toFixed(2)),
        meanAbsoluteShareErrorChangePercentagePoints: Number((newPath.meanAbsoluteShareErrorPercent
          - oldPath.meanAbsoluteShareErrorPercent).toFixed(2)),
      };
    }
    return comparison;
  });
  return { baselineResults, comparisons };
}

async function main() {
const polylineTurns = (path) => path.points.slice(1, -1).map(([x, y], index) => {
  const [beforeX, beforeY] = path.points[index];
  const [afterX, afterY] = path.points[index + 2];
  const first = Math.atan2(y - beforeY, x - beforeX);
  const second = Math.atan2(afterY - y, afterX - x);
  return (second - first + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
});
const clearCornerShare = (path) => {
  const turns = polylineTurns(path);
  return turns.filter((turn) => Math.abs(turn) >= 50 * Math.PI / 180).length / turns.length;
};
const results = [];
let seedReplaySnapshot = null;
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
for (const targetLength of [700, 4_885, 5_000, 1200]) {
  workbench.state.parameters.curve.targetLength = targetLength;
  workbench.state.parameters.polyline.targetLength = targetLength;
  const seeds = targetLength > 2400 ? [20261129] : [20261129, 20261130, 20261201];
  for (const seed of seeds) {
    workbench.state.seed = seed;
    workbench.regenerate(["curve", "polyline"]);
    assert(workbench.state.minimumSpacing === 12
      && workbench.state.parameters.curve.targetLength === targetLength
      && workbench.state.parameters.polyline.targetLength === targetLength,
    `Generation must preserve the ${targetLength} mm target and 12 mm spacing setting`);
    const curve = workbench.state.paths.curve;
    const polyline = workbench.state.paths.polyline;
    const result = { targetLength, seed, curve: metrics(curve), polyline: metrics(polyline) };
    if (targetLength === 700 && seed === 20261129) {
      seedReplaySnapshot = { curve: JSON.stringify(curve.points), polyline: JSON.stringify(polyline.points) };
    }
    for (const type of ["curve", "polyline"]) {
      const pathMetrics = result[type];
      if (targetLength <= 1200) {
        assert(pathMetrics.intersections === 0, `${type} route has a self crossing for ${targetLength} mm and seed ${seed}`);
        assert(workbench.state.paths[type].analysis.overlapCount === 0,
          `${type} route overlaps itself for ${targetLength} mm and seed ${seed}`);
        assert(pathMetrics.minimumSpacingMm >= 12,
          `${type} route has ${pathMetrics.minimumSpacingMm} mm spacing for ${targetLength} mm and seed ${seed}; expected at least 12 mm`);
      } else {
        const path = workbench.state.paths[type];
        assert(pathMetrics.satisfiesGeometryConstraints
          && pathMetrics.intersections === 0
          && pathMetrics.minimumSpacingMm >= 12
          && pathMetrics.coverage === 9
          && pathMetrics.fitsPaperBounds
          && path.analysis.contactCount === 0
          && path.analysis.overlapCount === 0
          && path.analysis.junctionCount === 0,
        `${type} route must meet all final geometry constraints for ${targetLength} mm and seed ${seed}`);
        const peakShare = Math.max(...pathMetrics.cellLengthSharesPercent);
        const peakShareLimit = targetLength === 4885
          ? (type === "curve" ? 15.99 : 16.21)
          : (type === "curve" ? 15.73 : 16.01);
        assert(peakShare <= peakShareLimit,
          `${type} route peak grid share ${peakShare}% exceeds ${peakShareLimit}% at ${targetLength} mm`);
      }
      assert(Math.abs(workbench.state.paths[type].coverage.cellShares.reduce((sum, share) => sum + share, 0) - 1) < 1e-8,
        `${type} cell shares should account for all in-bounds path length for ${targetLength} mm and seed ${seed}`);
    }
    if (targetLength <= 1200) {
      assert(result.curve.lowCurvatureRunMm <= 12, `Curve has a near-straight run over 12 mm for seed ${seed}`);
      assert(result.curve.joinGapMm <= 0.01 && result.curve.tangentMismatchDegrees <= 0.5
        && result.curve.curvatureJumpPerMm <= 0.001 && result.curve.degenerateJoins === 0,
      `Curve Bezier joins are not sufficiently smooth for seed ${seed}`);
    } else {
      const curveIssues = workbench.state.paths.curve.issues;
      assert(result.curve.lowCurvatureRunMm <= 12 || curveIssues.some((issue) => issue.includes("持續近似直線")),
        `A long pressure-test curve with a near-straight run must display a shape warning for seed ${seed}`);
      assert((result.curve.joinGapMm <= 0.01 && result.curve.tangentMismatchDegrees <= 0.5
        && result.curve.curvatureJumpPerMm <= 0.001 && result.curve.degenerateJoins === 0)
        || curveIssues.some((issue) => issue.includes("曲線接點")),
      `A long pressure-test curve with a join warning must report it for seed ${seed}`);
    }
    if (targetLength >= 1200) assert(result.curve.coverage >= 8 && result.polyline.coverage >= 8,
      `The 1,200 mm B3 route left more than one area unvisited for seed ${seed}`);
    const missingAreas = 9 - Math.min(curve.coverage.count, polyline.coverage.count);
    const coverageMessage = getElement("layout-feedback").textContent;
    assert(missingAreas > 0 ? coverageMessage.includes(`有 ${missingAreas} 區還沒走足`) : !coverageMessage.includes("還沒走足"),
      `Coverage feedback must match the number of areas still missing for ${targetLength} mm and seed ${seed}`);
    if (targetLength >= 2400) {
      assert(clearCornerShare(polyline) >= 0.8, `The long polyline must retain clear corners for seed ${seed}`);
    } else {
      assert(result.polyline.retainedTurns < result.polyline.sourceTurns,
        `Polyline simplification did not reduce turns for seed ${seed}`);
    }
    results.push(result);
  }
}

workbench.state.selected = { curve: true, polyline: true };
workbench.state.parameters.curve.targetLength = 700;
workbench.state.parameters.polyline.targetLength = 700;
workbench.state.parameters.curve.crossingTarget = 0;
workbench.state.parameters.polyline.crossingTarget = 0;
workbench.state.seed = 20261129;
workbench.regenerate(["curve", "polyline"]);
const seedReplayCheck = {
  curve: JSON.stringify(workbench.state.paths.curve.points) === seedReplaySnapshot.curve,
  polyline: JSON.stringify(workbench.state.paths.polyline.points) === seedReplaySnapshot.polyline,
};
assert(seedReplayCheck.curve && seedReplayCheck.polyline,
  "The same seed and settings must reproduce the same final curve and polyline geometry");

workbench.state.selected = { curve: true, polyline: false };
workbench.state.parameters.curve.targetLength = 700;
workbench.state.parameters.curve.crossingTarget = 1;
workbench.state.seed = 20261129;
workbench.regenerate(["curve"]);
const generatedCrossingPath = workbench.state.paths.curve;
const generatedCrossingLabel = elements.get("curve-crossings").textContent;
const generatedCrossingUnmetClass = elements.get("curve-crossings").classList.contains("is-unmet");
assert(generatedCrossingLabel.startsWith(`交叉 ${generatedCrossingPath.analysis.intersections} / 目標 1 · 分布 `),
  "The preview must show the measured crossing count and the requested target");
assert(generatedCrossingUnmetClass === (generatedCrossingPath.analysis.intersections !== 1
  || generatedCrossingPath.analysis.contactCount > 0
  || generatedCrossingPath.analysis.overlapCount > 0
  || generatedCrossingPath.analysis.junctionCount > 0),
"The crossing status style must distinguish a reached target from an unmet crossing target");
assert(generatedCrossingPath.satisfiesGeometryConstraints
  === (generatedCrossingPath.analysis.intersections === 1
    && generatedCrossingPath.analysis.overlapCount === 0
    && generatedCrossingPath.analysis.contactCount === 0
    && generatedCrossingPath.analysis.junctionCount === 0
    && generatedCrossingPath.analysis.minimumDistance >= workbench.state.minimumSpacing
    && generatedCrossingPath.fits),
"The path must report whether the generated target and geometric constraints were all met");
assert(generatedCrossingPath.analysis.intersections === 1
  && generatedCrossingPath.analysis.minimumDistance >= 12
  && generatedCrossingPath.satisfiesGeometryConstraints,
"The fixed-seed B3 route with one requested crossing must retain 12 mm clearance outside its local exception");
const pairedCrossingCases = [];
for (const seed of [20261129, 0xF057718C]) {
  workbench.state.selected = { curve: true, polyline: true };
  workbench.state.parameters.polyline.targetLength = 700;
  workbench.state.parameters.polyline.crossingTarget = 1;
  workbench.state.seed = seed;
  workbench.regenerate(["curve", "polyline"]);
  const conditions = workbench.getJsonExport().conditions;
  for (const type of ["curve", "polyline"]) {
    const path = workbench.state.paths[type];
    const diagnostic = path.analysis.crossingDiagnostics[0];
    assert(path.analysis.intersections === 1 && path.satisfiesGeometryConstraints
      && path.analysis.minimumDistance >= 12
      && diagnostic.angleDegrees >= 65
      && diagnostic.approachDepartureTurnDegrees <= 30
      && diagnostic.accessDistanceMm >= 18
      && !elements.get(`${type}-crossings`).classList.contains("is-unmet")
      && conditions[type].crossingTargetMet,
    `The finalized ${type} must meet the B3 700 mm single-crossing constraints for seed ${seed}`);
    pairedCrossingCases.push({ seed, type, minimumSpacingMm: path.analysis.minimumDistance, ...diagnostic });
  }
}
workbench.state.selected = { curve: true, polyline: false };
workbench.state.paths.curve = generatedCrossingPath;
const generatedCrossingCase = {
  measured: generatedCrossingPath.analysis.intersections,
  target: 1,
  matched: generatedCrossingPath.analysis.intersections === 1,
  markedUnmet: generatedCrossingUnmetClass,
  feasible: generatedCrossingPath.satisfiesGeometryConstraints,
  label: generatedCrossingLabel,
  minimumSpacingMm: Number(generatedCrossingPath.analysis.minimumDistance.toFixed(2)),
  contacts: generatedCrossingPath.analysis.contactCount,
  overlaps: generatedCrossingPath.analysis.overlapCount,
  sharedJunctions: generatedCrossingPath.analysis.junctionCount,
  paired: pairedCrossingCases,
};
const fourCrossingCases = [];
for (const seed of [20261129, 0xFFDEC075]) {
  for (const types of [["curve"], ["polyline"], ["curve", "polyline"]]) {
    workbench.state.selected = Object.fromEntries(["curve", "polyline"].map((type) => [type, types.includes(type)]));
    for (const type of types) {
      Object.assign(workbench.state.parameters[type], { targetLength: 1200, crossingTarget: 4 });
    }
    workbench.state.seed = seed;
    workbench.regenerate(types);
    const conditions = workbench.getJsonExport().conditions;
    for (const type of types) {
      const path = workbench.state.paths[type];
      assert(path.analysis.intersections === 4 && path.satisfiesGeometryConstraints
        && path.analysis.minimumDistance >= 12 && path.fits
        && path.analysis.contactCount === 0 && path.analysis.overlapCount === 0 && path.analysis.junctionCount === 0
        && path.analysis.crossingDiagnostics.every((crossing) => crossing.angleDegrees >= 65
          && crossing.approachDepartureTurnDegrees <= 30 && crossing.accessDistanceMm >= 18),
      `The finalized ${type} must meet all four-crossing constraints for seed ${seed} (${types.join("+")}). Actual geometry: ${JSON.stringify({
        intersections: path.analysis.intersections,
        minimumDistance: path.analysis.minimumDistance,
        fits: path.fits,
        contacts: path.analysis.contactCount,
        overlaps: path.analysis.overlapCount,
        junctions: path.analysis.junctionCount,
        diagnostics: path.analysis.crossingDiagnostics,
        distribution: path.analysis.crossingGrid,
        issues: path.issues,
      })}`);
      assert(elements.get(`${type}-crossings`).textContent.startsWith("交叉 4 / 目標 4 · 分布 ")
        && elements.get(`${type}-compact-status`).textContent.includes("交叉 4 / 目標 4 · 分布 ")
        && conditions[type].crossingTargetMet && conditions[type].selfIntersectionCount === 4,
      `Both previews and Unity JSON must report the four finalized ${type} crossings`);
      fourCrossingCases.push({ seed, type, paired: types.length === 2, ...metrics(path) });
    }
  }
}
workbench.state.selected = { curve: true, polyline: true };
workbench.state.parameters.curve.targetLength = 1200;
workbench.state.parameters.polyline.targetLength = 1200;
workbench.state.parameters.curve.crossingTarget = 5;
workbench.state.parameters.polyline.crossingTarget = 5;
workbench.state.seed = 20261129;
workbench.regenerate(["curve", "polyline"]);
const fiveCrossingPaths = Object.fromEntries(["curve", "polyline"].map((type) => [type, workbench.state.paths[type]]));
const fiveCrossingCases = [];
for (const type of ["curve", "polyline"]) {
  const path = fiveCrossingPaths[type];
  const action = elements.get(`${type}-actual-length-action`);
  const button = elements.get(`${type}-use-actual-length`);
  assert(path.analysis.intersections === 5 && path.satisfiesGeometryConstraints
    && path.analysis.minimumDistance >= 12 && path.analysis.contactCount === 0
    && path.analysis.overlapCount === 0 && path.analysis.junctionCount === 0,
  `The fixed-seed B3 1,200 mm ${type} route must validate all five crossings and clearance`);
  assert(action.hidden === false
    && button.textContent === `採用實測線長 ${Math.round(path.actualLength).toLocaleString("zh-TW")} mm`
    && button.listeners.click?.length > 0,
  `A validated ${type} route with a longer measured length must offer that exact length for adoption`);
  fiveCrossingCases.push({ type, ...metrics(path) });
}
const fiveCrossingAdoptions = {};
for (const type of ["curve", "polyline"]) {
  const path = fiveCrossingPaths[type];
  const originalPoints = JSON.stringify(path.points);
  const targetLength = Math.round(path.actualLength);
  elements.get(`${type}-use-actual-length`).listeners.click[0]();
  assert(workbench.state.parameters[type].targetLength === targetLength
    && path.targetLength === targetLength && path.parameters.targetLength === targetLength,
  `Adopting the ${type} measurement must set its target length to the measured whole millimeter`);
  assert(JSON.stringify(path.points) === originalPoints
    && !path.issues.some((issue) => issue.includes("目標線長")),
  `Adopting the ${type} measurement must retain the validated route and clear its length warning`);
  assert(elements.get(`${type}-actual-length-action`).hidden,
    `The ${type} adoption action must disappear after accepting its measured length`);
  fiveCrossingAdoptions[type] = targetLength;
}
assert(workbench.state.parameters.curve.targetLength !== workbench.state.parameters.polyline.targetLength
  && elements.get("length-number").placeholder === "兩張不同"
  && elements.get("selection-note").textContent.includes("目前線長不同"),
"Adopting each path separately must preserve distinct measured lengths and explain the mixed setting");
const adoptedExport = workbench.getJsonExport();
assert(adoptedExport.conditions.curve.parameters.targetLength === fiveCrossingAdoptions.curve
  && adoptedExport.conditions.polyline.parameters.targetLength === fiveCrossingAdoptions.polyline
  && adoptedExport.conditions.curve.crossingTargetMet && adoptedExport.conditions.polyline.crossingTargetMet,
"Unity JSON must export both adopted lengths and their validated crossing status");

const waveHeight = workbench.state.parameters.curve.waveHeight;
for (const type of ["curve", "polyline"]) {
  workbench.state.parameters[type].targetLength = 2400;
}
workbench.state.paths = { curve: null, polyline: null };
workbench.regenerate(["curve", "polyline"]);
const longFiveCrossingPaths = { ...workbench.state.paths };
for (const type of ["curve", "polyline"]) {
  const path = longFiveCrossingPaths[type];
  assert(path.satisfiesGeometryConstraints && path.analysis.intersections === 5
    && path.analysis.minimumDistance >= 12 && Math.abs(path.actualLength - 2400) <= 2400 * 0.08,
  `The fixed-seed B3 2,400 mm ${type} must reach five crossings, clearance, and length tolerance: ${JSON.stringify({
    length: path.actualLength,
    crossings: path.analysis.intersections,
    spacing: path.analysis.minimumDistance,
    fits: path.fits,
    issues: path.issues,
  })}`);
}
const waveHeightInput = elements.get("wave-height-range");
waveHeightInput.value = "0";
waveHeightInput.listeners.input[0]();
workbench.flushScheduledRegeneration();
const flattenedCurve = workbench.state.paths.curve;
const originalCurve = longFiveCrossingPaths.curve;
assert(originalCurve.effectiveWaveHeightMm > 0 && flattenedCurve.effectiveWaveHeightMm === 0
  && JSON.stringify(flattenedCurve.points) !== JSON.stringify(originalCurve.points)
  && flattenedCurve.satisfiesGeometryConstraints && flattenedCurve.analysis.intersections === 5,
"The wave height control must reshape the paired five-crossing curve and retain valid geometry");
assert(flattenedCurve.analysis.intersectionPoints.every(([x, y], index) => {
  const [originalX, originalY] = originalCurve.analysis.intersectionPoints[index];
  return Math.hypot(x - originalX, y - originalY) < 0.5;
}) && workbench.state.paths.polyline === longFiveCrossingPaths.polyline,
"Adjusting wave height must retain the crossing locations and the paired polyline");
const longFiveCrossingCases = Object.fromEntries(Object.entries(longFiveCrossingPaths)
  .map(([type, path]) => [type, metrics(path)]));
workbench.state.parameters.curve.waveHeight = waveHeight;

const twoCrossingTypes = ["curve", "polyline"];
for (const type of twoCrossingTypes) {
  Object.assign(workbench.state.parameters[type], { targetLength: 1200, crossingTarget: 2, density: 4 });
}
workbench.state.seed = 20261129;
workbench.regenerate(twoCrossingTypes);
const distinctTwoCrossingPaths = { curve: [], polyline: [] };
const twoCrossingCases = [];
const savedCrypto = context.crypto;
for (const seed of [20261130, 20261201, 13, 23, 71]) {
  context.crypto = { getRandomValues(values) { values[0] = seed; return values; } };
  elements.get("new-layout").listeners.click[0]();
  for (const type of twoCrossingTypes) {
    const path = workbench.state.paths[type];
    assert(path.satisfiesGeometryConstraints && path.analysis.intersections === 2
      && path.analysis.minimumDistance >= 12 && path.fits
      && path.analysis.contactCount === 0 && path.analysis.overlapCount === 0 && path.analysis.junctionCount === 0
      && path.analysis.crossingDiagnostics.every((crossing) => crossing.angleDegrees >= 65
        && crossing.approachDepartureTurnDegrees <= 30 && crossing.accessDistanceMm >= 18),
    `Changing to seed ${seed} must finalize a valid B3 two-crossing ${type}`);
    if (distinctTwoCrossingPaths[type].every((previous) => workbench.routeShapeDifference(previous, path) >= 24)) {
      distinctTwoCrossingPaths[type].push(path);
    }
    twoCrossingCases.push({ seed: path.seed, type, ...metrics(path) });
  }
}
context.crypto = savedCrypto;
for (const type of twoCrossingTypes) {
  assert(distinctTwoCrossingPaths[type].length >= 3,
    `Five changes must yield at least three measurably different two-crossing ${type} shapes`);
}
const lastTwoCrossingPaths = { ...workbench.state.paths };
workbench.state.paths = { curve: null, polyline: null };
workbench.regenerate(twoCrossingTypes);
for (const type of twoCrossingTypes) {
  assert(JSON.stringify(workbench.state.paths[type].points) === JSON.stringify(lastTwoCrossingPaths[type].points),
    `The selected two-crossing ${type} seed must replay the same geometry`);
}

const multiCrossingDensityCases = [];
for (const targetLength of [1200, 5000]) {
  const byDensity = new Map();
  for (const density of [3, 5]) {
    workbench.state.selected = { curve: true, polyline: true };
    for (const type of twoCrossingTypes) {
      Object.assign(workbench.state.parameters[type], { targetLength, crossingTarget: 2, density });
    }
    workbench.state.seed = 20261201;
    workbench.regenerate(twoCrossingTypes);
    byDensity.set(density, {});
    for (const type of twoCrossingTypes) {
      const path = workbench.state.paths[type];
      assert(path.satisfiesGeometryConstraints && path.analysis.intersections === 2
        && path.analysis.minimumDistance >= 12 && path.analysis.contactCount === 0
        && path.analysis.overlapCount === 0 && path.analysis.junctionCount === 0,
      `The B3 ${targetLength} mm ${type} must keep two valid crossings at density ${density}: ${path.issues.join("; ")}`);
      if (targetLength === 5000) {
        assert(Math.abs(path.actualLength - targetLength) <= targetLength * 0.08,
          `The B3 ${type} must reach 5,000 mm within 8% at density ${density}; measured ${path.actualLength} mm`);
        if (type === "curve") {
          const continuity = path.curveDiagnostics.continuity;
          assert(continuity.maximumJoinPositionGapMm <= 0.01
            && continuity.maximumTangentMismatchDegrees <= 0.5
            && continuity.maximumCurvatureJumpPerMm <= 0.001
            && continuity.degenerateJoinCount === 0,
          `The B3 5,000 mm curve must keep smooth joins at density ${density}: ${JSON.stringify(continuity)}`);
        }
      }
      byDensity.get(density)[type] = path.turnCount;
      multiCrossingDensityCases.push({ targetLength, density, type, ...metrics(path) });
    }
  }
  for (const type of twoCrossingTypes) {
    assert(byDensity.get(5)[type] > byDensity.get(3)[type],
      `Increasing density must add turns to the B3 ${targetLength} mm multi-crossing ${type}`);
  }
}

const longSingleCrossingCases = [];
const savedPaper = { ...workbench.state.paper };
for (const [orientation, width, height, seed] of [
  ["landscape", 500, 353, 20261130],
  ["portrait", 353, 500, 0xF057718C],
]) {
  Object.assign(workbench.state.paper, { orientation, width, height });
  workbench.state.seed = seed;
  for (const type of ["curve", "polyline"]) {
    Object.assign(workbench.state.parameters[type], { targetLength: 4543, crossingTarget: 1, density: 3 });
  }
  workbench.regenerate(["curve", "polyline"], [], true);
  const { conditions } = workbench.getJsonExport();
  for (const type of ["curve", "polyline"]) {
    const path = workbench.state.paths[type];
    assert(path.satisfiesGeometryConstraints && path.analysis.intersections === 1
      && path.analysis.minimumDistance >= 12 && path.coverage.count === 9
      && Math.abs(path.actualLength - 4543) <= 4543 * 0.025,
    `B3 ${orientation} ${type} must have one crossing and 12 mm clearance at the 4,543 mm setting`);
    assert(type === "curve"
      ? Math.abs(path.turnCount / path.actualLength * 100 - 3) <= 1
      : clearCornerShare(path) >= 0.8,
    `B3 ${orientation} ${type} must retain its intended smooth or angular character`);
    const preview = elements.get(`${type}-preview`).innerHTML;
    assert((preview.match(/class="crossing-marker"/g) ?? []).length === 1
      && conditions[type].selfIntersectionCount === 1 && conditions[type].crossingTargetMet,
    `B3 ${orientation} ${type} must expose one crossing in the preview and Unity JSON`);
    longSingleCrossingCases.push({ orientation, seed, type, ...metrics(path) });
  }
}
Object.assign(workbench.state.paper, savedPaper);
const longLayoutVariety = [];
const originalCrypto = context.crypto;
for (const [targetLength, crossingTarget, density] of [[3196, 0, 4], [4414, 0, 4], [2514, 1, 2]]) {
  workbench.state.seed = 11;
  for (const type of ["curve", "polyline"]) {
    Object.assign(workbench.state.parameters[type], { targetLength, crossingTarget, density });
  }
  workbench.regenerate(["curve", "polyline"]);
  const initialPaths = { ...workbench.state.paths };
  context.crypto = {
    getRandomValues(values) {
      values[0] = 13;
      return values;
    },
  };
  elements.get("new-layout").listeners.click[0]();
  for (const paths of [initialPaths, workbench.state.paths]) {
    for (const type of ["curve", "polyline"]) {
      const path = paths[type];
      assert(path.satisfiesGeometryConstraints && path.analysis.intersections === crossingTarget
        && path.analysis.minimumDistance >= 12 && path.coverage.count === 9
        && Math.abs(path.actualLength - targetLength) <= targetLength * 0.025,
      `Changing the B3 ${targetLength} mm ${type} with ${crossingTarget} crossings must preserve geometry`);
      if (type === "polyline") {
        assert(path.angularLongRoute && clearCornerShare(path) >= 0.8,
          `The B3 ${targetLength} mm polyline must use clear corners throughout the sheet`);
      }
      longLayoutVariety.push({ crossingTarget, type, clearCornerShare: type === "polyline" ? clearCornerShare(path) : null, ...metrics(path) });
    }
    assert(JSON.stringify(paths.curve.vertices) !== JSON.stringify(paths.polyline.vertices),
      "Long curves and polylines must use their respective layouts");
  }
  const turnPattern = (path) => {
    const turns = polylineTurns(path).filter((turn) => Math.abs(turn) >= 50 * Math.PI / 180);
    const signs = turns.map((turn) => turn > 0 ? "+" : "-");
    const reflected = signs.map((sign) => sign === "+" ? "-" : "+");
    return [signs.join(""), reflected.join(""), signs.reverse().join(""), reflected.reverse().join("")].sort()[0];
  };
  assert(turnPattern(initialPaths.polyline) !== turnPattern(workbench.state.paths.polyline),
    "Changing the long polyline must change its turn sequence beyond a rotation, reflection or reversal");
  if (targetLength === 3196) {
    const { width, height, margin } = workbench.state.paper;
    const majorTurnCells = (path) => {
      const cells = [];
      const atDistance = (distance) => workbench.subpathBetweenDistances(path, distance, distance)[0];
      for (let distance = 12; distance < path.actualLength - 12; distance += 9) {
        const [ax, ay] = atDistance(distance - 12);
        const [x, y] = atDistance(distance);
        const [bx, by] = atDistance(distance + 12);
        const angle = Math.atan2(by - y, bx - x) - Math.atan2(y - ay, x - ax);
        if (Math.abs((angle + 3 * Math.PI) % (2 * Math.PI) - Math.PI) < Math.PI / 4) continue;
        const column = Math.floor(3 * (x - margin) / (width - 2 * margin));
        const row = Math.floor(3 * (y - margin) / (height - 2 * margin));
        cells.push(row * 3 + column);
      }
      return cells;
    };
    const initialTurns = majorTurnCells(initialPaths.curve);
    const rerolledTurns = majorTurnCells(workbench.state.paths.curve);
    assert([initialTurns, rerolledTurns].every((cells) => new Set(cells).size >= 6 && cells.includes(4))
      && initialTurns.join(",") !== rerolledTurns.join(","),
    "B3 3,196 mm curves must turn in the interior and distribute bends differently after a reroll");
    const beforeWaveChange = workbench.state.paths.curve;
    const waveHeight = workbench.state.parameters.curve.waveHeight;
    workbench.updateSpecificParameter("curve", "waveHeight", 2);
    workbench.flushScheduledRegeneration();
    const afterWaveChange = workbench.state.paths.curve;
    assert(afterWaveChange.attempt === beforeWaveChange.attempt && afterWaveChange.satisfiesGeometryConstraints
      && afterWaveChange.effectiveWaveHeightMm < beforeWaveChange.effectiveWaveHeightMm,
    "The wave control must reshape a winding curve while keeping its route when it still fits");
    workbench.updateSpecificParameter("curve", "waveHeight", waveHeight);
    workbench.flushScheduledRegeneration();
  }
  const rerolled = JSON.stringify(Object.values(workbench.state.paths).map((path) => path.points));
  workbench.regenerate(["curve", "polyline"]);
  assert(JSON.stringify(Object.values(workbench.state.paths).map((path) => path.points)) === rerolled,
    "A rerolled long layout must be reproducible from its seed");
}
context.crypto = originalCrypto;
for (const type of ["curve", "polyline"]) workbench.state.parameters[type].density = 4;

workbench.state.selected = { curve: true, polyline: false };
workbench.state.paths.curve = generatedCrossingPath;
workbench.updateCrossingTarget("curve", 2);
workbench.cancelScheduledRegeneration();
workbench.state.showGrid = true;
workbench.render();
const generatedUnmetLabel = elements.get("curve-crossings").textContent;
const generatedUnmetClass = elements.get("curve-crossings").classList.contains("is-unmet");
assert(generatedUnmetLabel.startsWith("候選交叉 1 / 目標 2 · 分布 ") && generatedUnmetClass
  && !elements.get("curve-preview").innerHTML.includes('class="route-line curve"'),
"A route with the wrong count must show a diagnostic and no drawable guide, including when the grid is on");
assert(elements.get("export-json").disabled
  && selectorElements["[data-export-pdf]"][0].disabled
  && !selectorElements["[data-export-pdf]"][1].disabled,
"A wrong crossing count must disable its PDF and the paired Unity JSON while leaving the matching PDF available");
const downloadsBeforeWrongCount = downloadCaptures.length;
workbench.exportPdf("curve");
workbench.exportJson();
assert(downloadCaptures.length === downloadsBeforeWrongCount, "Export actions must reject the path with the wrong crossing count");
workbench.openPractice();
workbench.setPracticeType("curve");
assert(workbench.practice.type === "polyline" && elements.get("practice-dialog").open,
  "Practice must use the matching route and refuse the route with the wrong crossing count");
workbench.closePractice();
workbench.state.showGrid = false;
generatedCrossingCase.unmetLabel = generatedUnmetLabel;
generatedCrossingCase.markedUnmetAfterTargetChange = generatedUnmetClass;
workbench.state.minimumSpacing = 10000;
workbench.render();
const fallbackWarningCheck = workbench.state.paths.curve.issues.some((issue) => issue.includes("此設定下未找到符合條件的路徑"));
assert(fallbackWarningCheck, "An intentionally infeasible route must retain the constraint fallback warning");
workbench.state.minimumSpacing = 12;
workbench.state.selected = { curve: true, polyline: true };
workbench.state.parameters.curve.crossingTarget = 0;
workbench.state.parameters.polyline.crossingTarget = 0;
workbench.state.parameters.curve.targetLength = 1200;
workbench.state.parameters.polyline.targetLength = 1200;
workbench.regenerate(["curve", "polyline"]);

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
assert(exported.schemaVersion === "1.4", "JSON schema version must be 1.4");
assert(exported.conditions.curve.curveModel.curveSegments.length > 0, "Curve JSON must include reconstructable cubic segments");
assert(exported.conditions.curve.points[0].distanceMm === 0, "Curve sample distance must start at zero");
assert(exported.conditions.polyline.points.length === workbench.state.paths.polyline.points.length, "Polyline point list must remain compatible with the final geometry");
assert(exported.conditions.polyline.points.some((point) => point.order === 1), "Polyline JSON must preserve ordered vertices");
assert(exported.conditions.curve.dashPattern.lineCap === "butt" && exported.conditions.polyline.dashPattern.lineCap === "butt",
  "Both conditions must use flat dash ends");
assert(exported.conditions.curve.directionModel.sectorCount === 16
  && exported.conditions.polyline.directionModel.sectorCount === 16
  && exported.conditions.curve.dashPattern.lineJoin === "round"
  && exported.conditions.polyline.dashPattern.lineJoin === "miter",
"The export must retain 16 main directions, smooth curves and sharp polyline corners");
assert(exported.conditions.curve.dashPattern.visibleIntervals.length > 0 && exported.conditions.polyline.dashPattern.visibleIntervals.length > 0,
  "Unity JSON must include explicit dash intervals for both conditions");
assert(exported.conditions.curve.curveModel.diagnostics.maximumTangentMismatchDegrees <= 0.5,
  "Unity JSON must report smooth curve joins");
for (const type of ["curve", "polyline"]) {
  const condition = exported.conditions[type];
  assert(condition.targetCrossingCount === workbench.state.paths[type].parameters.crossingTarget
    && condition.crossingTargetMet === (condition.selfIntersectionCount === condition.targetCrossingCount
      && condition.nonCrossingContactCount === 0
      && condition.overlappingSegmentCount === 0
      && condition.sharedCrossingJunctionCount === 0)
    && condition.paperCoverage.cellLengthSharesPercent.length === 9,
  `Unity JSON must preserve crossing status and nine-cell coverage for ${type}`);
}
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

const standaloneHtml = fs.readFileSync(path.join(root, "描線路徑工作台.html"), "utf8");
const embeddedStyle = standaloneHtml.match(/<style>\s*([\s\S]*?)<\/style>/)?.[1]?.trim();
const embeddedApp = standaloneHtml.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1]?.trim();
assert(embeddedStyle === fs.readFileSync(path.join(root, "styles.css"), "utf8").trim()
  && embeddedApp === fs.readFileSync(path.join(root, "app.js"), "utf8").trim(),
"The single-file edition must contain the current web CSS and application JavaScript");

workbench.openPractice();
const practice = workbench.practice;
const practiceDialog = elements.get("practice-dialog");
assert(practiceDialog.open, "Opening practice must show the drawing dialog");
const practiceCanvas = elements.get("practice-canvas");
assert((practiceCanvas.innerHTML.match(/class="route-line curve"/g) ?? []).length
  === exported.conditions.curve.dashPattern.visibleIntervals.length,
"Practice must render the same finalized curve dash intervals as preview and Unity JSON");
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

const versionComparison = compareWithV100([700, 1200, 4885, 5000], results);

console.log(JSON.stringify({
  checks: [
    "B3 700 mm and 1,200 mm routes across three seeds",
    "B3 4,885 mm and 5,000 mm pressure cases retain requested length and spacing settings",
    "same-seed v1.0.0 comparison for both routes at B3 700, 1,200, 4,885 and 5,000 mm",
    "identical seed and settings reproduce identical finalized curve and polyline points",
    "0, 1 and 3 crossings, distinct close crossings, resampled events, touches, overlaps and shared junctions",
    "adjacent partial and complete retraces are overlaps, and ordinary connected segments remain valid",
    "requested crossings receive only a local line-spacing exception",
    "segment-interior intersections report zero clearance and preserve spacing violations outside crossing exceptions",
    "fixed-seed B3 4,885 mm and 5,000 mm curve and polyline routes meet final geometry and grid-share limits",
    "B3 700 mm single and paired routes retain one valid crossing and 12 mm clearance, including after polyline simplification",
    "B3 1,200 mm curves and polylines retain four valid crossings and 12 mm clearance in both single and paired generation across two seeds",
    "fixed-seed B3 1,200 mm curve and polyline routes validate five crossings and let each measured length be adopted without changing the route",
    "fixed-seed B3 2,400 mm routes validate five crossings and curve wave height changes retain the crossing locations",
    "five layout changes produce at least three distinct valid B3 two-crossing shapes for each path type",
    "B3 1,200 mm and 5,000 mm two-crossing routes add turns from density 3 to 5, with 5,000 mm routes meeting length and curve continuity tolerances",
    "multi-crossing bend sizes interleave small and large turns",
    "B3 4,543 mm routes in both orientations retain one crossing and 12 mm clearance",
    "changing the B3 4,414 mm zero-crossing and 2,514 mm single-crossing routes changes the polyline's turn pattern",
    "changing the B3 3,196 mm route redistributes the curve's major bends across the sheet, including the middle",
    "crossing count mismatches block preview, practice and downloads",
    "an intentionally infeasible route still displays the constraint fallback warning",
    "crossing target inputs update one or both selected paths and expose per-cell percentages",
    "coverage feedback reflects the areas still missing and is omitted when all nine are visited",
    "paper changes preserve existing millimeter coordinates and report fit issues",
    "single and paired path parameter editing",
    "paper orientation preserves route coordinates and exports the matching physical page size",
    "Unity JSON includes curve segments, ordered samples and legacy polyline points",
    "JSON and both PDF export actions trigger downloads with valid contents and filenames",
    "both PDFs use the same explicit dash geometry and coordinates as preview and Unity JSON",
    "standalone edition embeds the same CSS and JavaScript as the web edition",
    "practice tracing, preview, PDF and Unity JSON share the finalized paths",
    "practice rejects an incorrect start, records unsnapped ink, allows continuation, times out at 180 seconds and resets",
  ],
  resultCount: results.length,
  geometryChecks,
  crossingInputChecks,
  generatedCrossingCase,
  fourCrossingCases,
  fiveCrossingCases,
  longFiveCrossingCases,
  twoCrossingCases,
  multiCrossingDensityCases,
  mixedBendScaleCheck,
  distinctTwoCrossingCounts: Object.fromEntries(twoCrossingTypes.map((type) => [type, distinctTwoCrossingPaths[type].length])),
  fiveCrossingAdoptions,
  longSingleCrossingCases,
  longLayoutVariety,
  fallbackWarningCheck,
  seedReplayCheck,
  comparison: versionComparison.comparisons,
  baselineResults: versionComparison.baselineResults,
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
