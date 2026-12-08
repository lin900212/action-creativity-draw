"use strict";

const assert = require("assert");
const V2 = require("../app.js");

function verifyPair(label, paperCfg, S, L, pitch, seed) {
  const area = V2.getDrawingArea(paperCfg);
  const curve = V2.generateCurve({ area, length: L, S }, seed);
  const poly = V2.generatePolyline({ area, length: L, S, pitch }, seed);

  assert.strictEqual(curve.ok, true, `${label}: curve generation failed (progress=${curve.progress})`);
  assert.strictEqual(poly.ok, true, `${label}: polyline generation failed`);

  // Exact length equality
  assert(Math.abs(curve.actualLength - L) < 0.8, `${label}: curve length ${curve.actualLength} != ${L}`);
  assert(Math.abs(poly.actualLength - L) < 0.05, `${label}: poly length ${poly.actualLength} != ${L}`);

  // Minimum spacing >= S
  assert(curve.minSpacing >= S - 0.02, `${label}: curve spacing ${curve.minSpacing} < ${S}`);
  assert(poly.minSpacing >= S - 0.02, `${label}: poly spacing ${poly.minSpacing} < ${S}`);

  // Curve crossings >= 35°
  for (const c of curve.crossings) {
    assert(c.angle >= 35 - 0.01, `${label}: crossing angle ${c.angle} < 35`);
  }

  // Polyline strictly orthogonal, 90° turns, only u or 2u segments, 0 crossings
  assert.strictEqual(poly.crossings.length, 0, `${label}: polyline has crossings`);
  for (let i = 1; i < poly.points.length; i += 1) {
    const dx = poly.points[i][0] - poly.points[i - 1][0];
    const dy = poly.points[i][1] - poly.points[i - 1][1];
    assert(Math.abs(dx) < 1e-5 || Math.abs(dy) < 1e-5, `${label}: non-orthogonal segment`);
    const seg = Math.hypot(dx, dy);
    assert(Math.abs(seg - poly.u) < 1e-2 || Math.abs(seg - 2 * poly.u) < 1e-2, `${label}: segment ${seg} not u/2u (${poly.u})`);
    if (i > 1) {
      const pdx = poly.points[i - 1][0] - poly.points[i - 2][0];
      const pdy = poly.points[i - 1][1] - poly.points[i - 2][1];
      assert(Math.abs(dx * pdx + dy * pdy) < 1e-4, `${label}: non-90deg corner`);
    }
  }

  // Bounds check
  for (const [x, y] of [...curve.points, ...poly.points]) {
    assert(
      x >= area.x - 0.1 && x <= area.x + area.w + 0.1 && y >= area.y - 0.1 && y <= area.y + area.h + 0.1,
      `${label}: point (${x},${y}) out of margin bounds`
    );
  }

  console.log(
    `PASS ${label.padEnd(28)} L=${String(L).padStart(5)} | curve: ${curve.engine.padEnd(11)} x=${String(curve.crossings.length).padStart(3)}(${curve.loopCount}L/${curve.remoteCount}R) sp=${curve.minSpacing.toFixed(1)} cov=${curve.coverage.widthPct}/${curve.coverage.heightPct}/${curve.coverage.count} (${curve.ms}ms) | poly: u=${poly.u.toFixed(1)} sp=${poly.minSpacing.toFixed(1)} cov=${poly.coverage.widthPct}/${poly.coverage.heightPct}/${poly.coverage.count}`
  );
  return { curve, poly };
}

console.log("=== 1. Matrix: 6 Papers × 4 Visual Densities (Recommended Length) ===");
const papers = ["A4", "B4", "A3", "B3-ISO", "B3-JIS", "A2"];
const densities = [12, 10, 8, 6];
let sampleState = null;

for (const paperKey of papers) {
  for (const S of densities) {
    const preset = V2.DENSITY_PRESETS[S];
    const dim = V2.getPaperDimensions(paperKey, "portrait", 0, 0);
    const paperCfg = { format: paperKey, orientation: "portrait", width: dim.width, height: dim.height, label: dim.label, margin: preset.margin };
    const rec = V2.computeRecommendedLengths(V2.getDrawingArea(paperCfg), S);
    const pair = verifyPair(`${paperKey} S=${S} rec`, paperCfg, S, rec.recommended, preset.pitch, `val-${paperKey}-${S}`);
    if (paperKey === "B3-ISO" && S === 10) {
      sampleState = {
        paper: paperCfg,
        densityS: S,
        pitch: preset.pitch,
        targetLength: rec.recommended,
        lineWidth: 1.2,
        dashLength: 4,
        dashGap: 3,
        showDashed: true,
        paths: { curve: pair.curve, polyline: pair.poly },
      };
    }
  }
}

console.log("\n=== 2. Edge Cases: Max Density, Short Route, Landscape, Custom Paper ===");
{
  // Max density (SDF + Weaving stress test)
  for (const [pk, S] of [["A4", 12], ["B3-ISO", 12], ["B3-ISO", 10], ["A4", 8]]) {
    const preset = V2.DENSITY_PRESETS[S];
    const dim = V2.getPaperDimensions(pk, "portrait", 0, 0);
    const paperCfg = { format: pk, orientation: "portrait", width: dim.width, height: dim.height, label: dim.label, margin: preset.margin };
    const rec = V2.computeRecommendedLengths(V2.getDrawingArea(paperCfg), S);
    verifyPair(`${pk} S=${S} MAX`, paperCfg, S, rec.max, preset.pitch, `val-max-${pk}-${S}`);
  }

  // Short route on big paper
  const dimA2 = V2.getPaperDimensions("A2", "portrait", 0, 0);
  verifyPair("A2 S=10 short-400", { format: "A2", orientation: "portrait", width: dimA2.width, height: dimA2.height, label: "A2", margin: 12 }, 10, 400, 3, "val-short");

  // Landscape B3-ISO
  const dimLand = V2.getPaperDimensions("B3-ISO", "landscape", 0, 0);
  const landCfg = { format: "B3-ISO", orientation: "landscape", width: dimLand.width, height: dimLand.height, label: "B3 ISO", margin: 12 };
  const recLand = V2.computeRecommendedLengths(V2.getDrawingArea(landCfg), 10);
  verifyPair("B3-ISO landscape S=10", landCfg, 10, recLand.recommended, 3, "val-land");

  // Custom paper
  const custCfg = { format: "CUSTOM", orientation: "portrait", width: 280, height: 380, label: "自訂", margin: 12 };
  const recCust = V2.computeRecommendedLengths(V2.getDrawingArea(custCfg), 10);
  verifyPair("Custom 280x380 S=10", custCfg, 10, recCust.recommended, 3, "val-cust");
}

console.log("\n=== 3. Unity JSON (schema 1.4) & 1:1 mm PDF Verification ===");
const json = V2.buildUnityJson(sampleState);
assert.strictEqual(json.schemaVersion, "1.4");
assert.strictEqual(json.paper.widthMm, 353);
assert.strictEqual(json.paper.heightMm, 500);
assert.strictEqual(json.paper.minimumSpacingMm, 10);
for (const key of ["curve", "polyline"]) {
  const cond = json.conditions[key];
  assert(cond.points.length >= 20, `${key}: too few points`);
  for (let i = 1; i < cond.points.length; i += 1) {
    assert(cond.points[i].order === i, `${key}: non-sequential order`);
    assert(cond.points[i].distanceMm >= cond.points[i - 1].distanceMm, `${key}: non-monotonic distanceMm`);
  }
  assert(cond.dashPattern.visibleIntervals.length > 50, `${key}: missing dash intervals`);
  const shareSum = cond.paperCoverage.cellLengthSharesPercent.reduce((a, b) => a + b, 0);
  assert(Math.abs(shareSum - 100) < 0.2, `${key}: 3x3 share sum ${shareSum}`);
  assert.strictEqual(cond.paperCoverage.fineCellLengthSharesPercent.length, 36);
}
console.log(`PASS Unity JSON schema 1.4 (${json.conditions.curve.points.length} curve pts, ${json.conditions.polyline.points.length} poly pts)`);

for (const key of ["curve", "polyline"]) {
  const pdf = V2.buildPdfBytes(sampleState, key);
  assert(pdf.startsWith("%PDF-1.4\n"), `${key}: missing PDF header`);
  assert(pdf.endsWith("%%EOF"), `${key}: missing PDF EOF`);
  const expectedW = (353 * 72 / 25.4).toFixed(2);
  assert(pdf.includes(`/MediaBox [0 0 ${expectedW.slice(0, 6)}`), `${key}: MediaBox mismatch`);
  console.log(`PASS PDF 1:1 mm (${key}, ${pdf.length} bytes)`);
}

console.log("\nALL V2 VALIDATION CHECKS PASSED!");
