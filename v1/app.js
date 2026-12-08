(() => {
  "use strict";

  const paperPresets = {
    A4: { width: 210, height: 297, label: "A4" },
    A3: { width: 297, height: 420, label: "A3" },
    A2: { width: 420, height: 594, label: "A2" },
    B4: { width: 250, height: 353, label: "B4 ISO" },
    "B3-ISO": { width: 353, height: 500, label: "B3 ISO" },
    "B3-JIS": { width: 364, height: 515, label: "B3 JIS" },
  };

  const parameterDefaults = {
    density: 4,
    amplitude: 20,
    amplitudeVariation: 45,
    spacingVariation: 50,
    targetLength: 1200,
    curveLength: 28,
    asymmetry: 20,
    turnAngle: 90,
    simplification: 25,
    crossingTarget: 0,
  };

  const CURVE_SAMPLE_TOLERANCE_MM = 0.15;

  const state = {
    paper: {
      format: "B3-ISO",
      width: 353,
      height: 500,
      orientation: "portrait",
      margin: 18,
    },
    minimumSpacing: 12,
    lineWidth: 1.2,
    dashLength: 4,
    dashGap: 3,
    selected: { curve: true, polyline: true },
    parameters: {
      curve: { ...parameterDefaults, waveHeight: 3.5 },
      polyline: { ...parameterDefaults },
    },
    paths: { curve: null, polyline: null },
    seed: makeSeed(),
    showGrid: false,
    layoutMessage: "",
  };

  let generationTimer = null;
  const pendingGenerationTypes = new Map();

  const rangeDefinitions = {
    density: { id: "density-range", output: "density-value", format: (value) => `${formatNumber(value, Number.isInteger(value) ? 0 : 1)} 次 / 100 mm` },
    amplitude: { id: "amplitude-range", output: "amplitude-value", format: (value) => `${formatNumber(value)} mm` },
    amplitudeVariation: { id: "amplitude-variation-range", output: "amplitude-variation-value", format: (value) => `${formatNumber(value)}%` },
    spacingVariation: { id: "spacing-range", output: "spacing-value", format: (value) => `${formatNumber(value)}%` },
    targetLength: { id: "length-range", output: "length-value", format: (value) => `${formatNumber(value)} mm` },
  };

  const elements = {
    format: document.querySelector("#paper-format"),
    customSize: document.querySelector("#custom-size"),
    paperWidth: document.querySelector("#paper-width"),
    paperHeight: document.querySelector("#paper-height"),
    paperDimensions: document.querySelector("#paper-dimensions"),
    margin: document.querySelector("#margin-range"),
    marginValue: document.querySelector("#margin-value"),
    selectCurve: document.querySelector("#select-curve"),
    selectPolyline: document.querySelector("#select-polyline"),
    selectionNote: document.querySelector("#selection-note"),
    specificSection: document.querySelector("#specific-controls"),
    specificTitle: document.querySelector("#specific-title"),
    specificDescription: document.querySelector("#specific-description"),
    curveSpecific: document.querySelector("#curve-specific"),
    polylineSpecific: document.querySelector("#polyline-specific"),
    crossingControls: {
      curve: document.querySelector("#curve-crossing-control"),
      polyline: document.querySelector("#polyline-crossing-control"),
    },
    specificHint: document.querySelector("#specific-hint"),
    curveLength: document.querySelector("#curve-length-range"),
    waveHeight: document.querySelector("#wave-height-range"),
    asymmetry: document.querySelector("#asymmetry-range"),
    angle: document.querySelector("#angle-range"),
    angleControl: document.querySelector("#angle-control"),
    lengthNumber: document.querySelector("#length-number"),
    simplification: document.querySelector("#simplification-range"),
    crossingInputs: {
      curve: document.querySelector("#curve-crossing-target"),
      polyline: document.querySelector("#polyline-crossing-target"),
    },
    layoutFeedback: document.querySelector("#layout-feedback"),
    actualLengthActions: {
      curve: document.querySelector("#curve-actual-length-action"),
      polyline: document.querySelector("#polyline-actual-length-action"),
    },
    useActualLength: {
      curve: document.querySelector("#curve-use-actual-length"),
      polyline: document.querySelector("#polyline-use-actual-length"),
    },
    showGrid: document.querySelector("#show-grid"),
    previewArea: document.querySelector("#preview-area"),
    minimumSpacing: document.querySelector("#minimum-spacing-range"),
    minimumSpacingValue: document.querySelector("#minimum-spacing-value"),
    lineWidth: document.querySelector("#line-width-range"),
    lineWidthValue: document.querySelector("#line-width-value"),
    dashLength: document.querySelector("#dash-length-range"),
    dashLengthValue: document.querySelector("#dash-length-value"),
    dashGap: document.querySelector("#dash-gap-range"),
    dashGapValue: document.querySelector("#dash-gap-value"),
    seedLabel: document.querySelector("#seed-label"),
    pageSizeChip: document.querySelector("#page-size-chip"),
    notice: document.querySelector("#notice"),
    reflow: document.querySelector("#reflow-button"),
    newLayout: document.querySelector("#new-layout"),
    exportJson: document.querySelector("#export-json"),
    pdfButtons: [...document.querySelectorAll("[data-export-pdf]")],
    preview: {
      curve: document.querySelector("#curve-preview"),
      polyline: document.querySelector("#polyline-preview"),
    },
    practice: {
      dialog: document.querySelector("#practice-dialog"),
      open: document.querySelector("#open-practice"),
      close: document.querySelector("#close-practice"),
      reset: document.querySelector("#reset-practice"),
      canvas: document.querySelector("#practice-canvas"),
      status: document.querySelector("#practice-status"),
      timer: document.querySelector("#practice-timer"),
      message: document.querySelector("#practice-message"),
      tabs: [...document.querySelectorAll("[data-practice-type]")],
    },
  };

  const practice = {
    type: "curve",
    startedAt: null,
    timerId: null,
    secondsLeft: 180,
    strokes: [],
    currentStroke: null,
    pointerId: null,
    complete: false,
  };

  function makeSeed() {
    if (globalThis.crypto?.getRandomValues) {
      return globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
    }
    return Math.floor(Math.random() * 0xffffffff);
  }

  function formatNumber(value, digits = 0) {
    return Number(value).toLocaleString("zh-TW", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  }

  function rangeProgress(input) {
    const minimum = Number(input.min);
    const maximum = Number(input.max);
    const value = Number(input.value);
    const percent = ((value - minimum) / (maximum - minimum)) * 100;
    input.style.setProperty("--range-progress", `${percent}%`);
  }

  function createRandom(seed) {
    let value = seed >>> 0;
    return () => {
      value += 0x6d2b79f5;
      let next = value;
      next = Math.imul(next ^ (next >>> 15), next | 1);
      next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
      return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
    };
  }

  function seedForAttempt(seed, attempt) {
    let mixed = (seed ^ Math.imul(attempt + 1, 0x9e3779b1)) >>> 0;
    mixed ^= mixed >>> 16;
    mixed = Math.imul(mixed, 0x7feb352d);
    mixed ^= mixed >>> 15;
    mixed = Math.imul(mixed, 0x846ca68b);
    return (mixed ^ (mixed >>> 16)) >>> 0;
  }

  function selectedTypes() {
    return Object.keys(state.selected).filter((type) => state.selected[type]);
  }

  function updateSeedLabel() {
    elements.seedLabel.textContent = `SEED ${state.seed.toString(16).toUpperCase().padStart(8, "0")}`;
  }

  function updateRangeDisplay() {
    const types = selectedTypes();

    for (const [key, definition] of Object.entries(rangeDefinitions)) {
      const input = document.getElementById(definition.id);
      const output = document.getElementById(definition.output);
      const values = types.map((type) => state.parameters[type][key]);
      const different = values.length === 2 && values[0] !== values[1];

      input.disabled = values.length === 0;
      output.classList.toggle("is-mixed", different);
      if (different) {
        output.textContent = "兩張不同";
        input.value = String(values[0]);
      } else if (values.length > 0) {
        input.value = String(values[0]);
        output.textContent = definition.format(values[0]);
      } else {
        output.textContent = "—";
      }
      rangeProgress(input);
    }

    document.querySelectorAll("[data-density], [data-length]").forEach((button) => {
      const key = button.hasAttribute("data-density") ? "density" : "targetLength";
      const value = Number(button.dataset.density ?? button.dataset.length);
      const active = types.length > 0 && types.every((type) => state.parameters[type][key] === value);
      button.disabled = types.length === 0;
      button.classList.toggle("is-current", active);
      button.setAttribute("aria-pressed", String(active));
    });

    const lengths = types.map((type) => state.parameters[type].targetLength);
    const mixedLength = lengths.length === 2 && lengths[0] !== lengths[1];
    elements.lengthNumber.value = lengths.length && !mixedLength ? String(lengths[0]) : "";
    elements.lengthNumber.placeholder = mixedLength ? "兩張不同" : "";
    elements.lengthNumber.disabled = types.length === 0;
    elements.reflow.disabled = types.length === 0;
    elements.newLayout.disabled = types.length === 0;

    const curveOnly = types.length === 1 && types[0] === "curve";
    const polylineOnly = types.length === 1 && types[0] === "polyline";
    const none = types.length === 0;
    const specificType = curveOnly ? "curve" : polylineOnly ? "polyline" : null;

    elements.curveSpecific.hidden = !state.selected.curve;
    elements.polylineSpecific.hidden = !state.selected.polyline;
    for (const type of ["curve", "polyline"]) {
      elements.crossingControls[type].hidden = !state.selected[type];
      elements.crossingInputs[type].disabled = !state.selected[type];
      elements.crossingInputs[type].value = String(state.parameters[type].crossingTarget ?? 0);
    }
    elements.angleControl.hidden = !polylineOnly;
    elements.specificHint.hidden = !none;
    elements.specificSection.dataset.state = none ? "disabled" : specificType ? "active" : "paired";
    elements.specificTitle.textContent = curveOnly ? "曲線設定" : polylineOnly ? "折線設定" : "路徑專屬參數";
    elements.specificDescription.textContent = curveOnly
      ? "曲線以連續三次樣條通過主要錨點"
      : polylineOnly
        ? "調整折角或合併小轉折"
        : none ? "" : "想只改折線的轉向角度時，請只勾折線。";
    elements.specificHint.textContent = "請先勾選要調整的圖。";

    const { curve, polyline } = state.parameters;
    const curveLengthOutput = document.querySelector("#curve-length-value");
    const waveHeightOutput = document.querySelector("#wave-height-value");
    const asymmetryOutput = document.querySelector("#asymmetry-value");
    const angleOutput = document.querySelector("#angle-value");
    elements.curveLength.disabled = !state.selected.curve;
    elements.waveHeight.disabled = !state.selected.curve;
    elements.asymmetry.disabled = !state.selected.curve;
    elements.angle.disabled = !polylineOnly;
    elements.simplification.disabled = !state.selected.polyline;
    elements.curveLength.value = String(curve.curveLength);
    elements.waveHeight.value = String(curve.waveHeight);
    elements.asymmetry.value = String(curve.asymmetry);
    elements.angle.value = String(polyline.turnAngle);
    elements.simplification.value = String(polyline.simplification);
    curveLengthOutput.textContent = `${curve.curveLength} mm`;
    waveHeightOutput.textContent = `${formatNumber(curve.waveHeight, 1)} mm`;
    asymmetryOutput.textContent = `${curve.asymmetry > 0 ? "+" : ""}${curve.asymmetry}%`;
    angleOutput.textContent = `${polyline.turnAngle}°`;
    document.querySelector("#simplification-value").textContent = `目標 ${polyline.simplification}%`;
    rangeProgress(elements.curveLength);
    rangeProgress(elements.waveHeight);
    rangeProgress(elements.asymmetry);
    rangeProgress(elements.angle);
    rangeProgress(elements.simplification);

    const mixedTargetLength = curve.targetLength !== polyline.targetLength;
    elements.selectionNote.textContent = none
      ? "先勾選要編輯的路徑"
      : types.length === 2
        ? mixedTargetLength
          ? "目前線長不同；調整共用設定時，兩張會一起更新。"
          : "調整共用設定時，兩張會一起更新。"
        : `目前編輯${curveOnly ? "曲線" : "折線"}，另一張圖保留原設定`;

    document.querySelectorAll("[data-path-card]").forEach((card) => {
      const type = card.dataset.pathCard;
      card.classList.toggle("is-selected", state.selected[type]);
      card.classList.toggle("is-unselected", !state.selected[type]);
    });
  }

  function updatePaperControls() {
    elements.customSize.hidden = state.paper.format !== "CUSTOM";
    elements.paperWidth.value = String(state.paper.width);
    elements.paperHeight.value = String(state.paper.height);
    elements.paperDimensions.textContent = `${formatNumber(state.paper.width)} × ${formatNumber(state.paper.height)} mm · ${paperLabel()}`;
    elements.marginValue.textContent = `${state.paper.margin} mm`;
    elements.margin.max = String(maximumMargin());
    elements.margin.value = String(state.paper.margin);
    rangeProgress(elements.margin);
    elements.pageSizeChip.textContent = `${paperShortLabel()} · ${formatNumber(state.paper.width)} × ${formatNumber(state.paper.height)} mm`;
    document.querySelectorAll("[data-orientation]").forEach((button) => {
      const active = button.dataset.orientation === state.paper.orientation;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  function paperLabel() {
    return paperPresets[state.paper.format]?.label ?? "自訂尺寸";
  }

  function paperShortLabel() {
    return paperPresets[state.paper.format]?.label.replace(" ISO", "").replace(" JIS", "") ?? "自訂";
  }

  function updateAdvancedControls() {
    elements.minimumSpacingValue.textContent = `${state.minimumSpacing} mm`;
    elements.lineWidthValue.textContent = `${Number(state.lineWidth).toFixed(1)} mm`;
    elements.dashLengthValue.textContent = `${formatNumber(state.dashLength, 1)} mm`;
    elements.dashGapValue.textContent = `${formatNumber(state.dashGap, 1)} mm`;
    elements.minimumSpacing.value = String(state.minimumSpacing);
    elements.lineWidth.value = String(state.lineWidth);
    elements.dashLength.value = String(state.dashLength);
    elements.dashGap.value = String(state.dashGap);
    rangeProgress(elements.minimumSpacing);
    rangeProgress(elements.lineWidth);
    rangeProgress(elements.dashLength);
    rangeProgress(elements.dashGap);
  }

  function pathBounds(points) {
    const xs = points.map((point) => point[0]);
    const ys = points.map((point) => point[1]);
    return {
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minY: Math.min(...ys),
      maxY: Math.max(...ys),
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
    };
  }

  function drawingArea() {
    const { width, height, margin } = state.paper;
    return { x: margin, y: margin, width: width - margin * 2, height: height - margin * 2 };
  }

  function measureCoverage(points) {
    const area = drawingArea();
    const lengths = Array(9).fill(0);
    const fineLengths = Array(36).fill(0);
    let insideLength = 0;
    let outsideLength = 0;
    for (let index = 1; index < points.length; index += 1) {
      const start = points[index - 1];
      const end = points[index];
      const measured = measureSegmentCells(start, end, area, 3);
      const fine = measureSegmentCells(start, end, area, 6);
      for (let cell = 0; cell < lengths.length; cell += 1) lengths[cell] += measured.lengths[cell];
      for (let cell = 0; cell < fineLengths.length; cell += 1) fineLengths[cell] += fine.lengths[cell];
      insideLength += measured.insideLength;
      outsideLength += measured.outsideLength;
    }
    const minimumMm = Math.min(18, Math.min(area.width / 3, area.height / 3) * 0.3);
    const visited = lengths.map((length) => length >= minimumMm);
    const cellShares = lengths.map((length) => insideLength > 0 ? length / insideLength : 0);
    const fineCellShares = fineLengths.map((length) => insideLength > 0 ? length / insideLength : 0);
    const targetShare = 1 / 9;
    const meanAbsoluteError = cellShares.reduce((sum, share) => sum + Math.abs(share - targetShare), 0) / 9;
    const fineTargetShare = 1 / 36;
    const fineMeanAbsoluteError = fineCellShares.reduce((sum, share) => sum + Math.abs(share - fineTargetShare), 0) / 36;
    return {
      lengths,
      fineLengths,
      minimumMm,
      visited,
      count: visited.filter(Boolean).length,
      insideLength,
      outsideLength,
      cellShares,
      fineCellShares,
      targetShare,
      meanAbsoluteError,
      fineMeanAbsoluteError,
      maximumCellShare: Math.max(...cellShares),
      maximumFineCellShare: Math.max(...fineCellShares),
    };
  }

  function measureSegmentCells(start, end, area, divisions) {
    const deltaX = end[0] - start[0];
    const deltaY = end[1] - start[1];
    const length = Math.hypot(deltaX, deltaY);
    if (length === 0) return { lengths: Array(divisions ** 2).fill(0), insideLength: 0, outsideLength: 0 };

    let enter = 0;
    let leave = 1;
    for (const [origin, delta, minimum, maximum] of [
      [start[0], deltaX, area.x, area.x + area.width],
      [start[1], deltaY, area.y, area.y + area.height],
    ]) {
      if (Math.abs(delta) < 1e-12) {
        if (origin < minimum || origin > maximum) {
          return { lengths: Array(divisions ** 2).fill(0), insideLength: 0, outsideLength: length };
        }
        continue;
      }
      const first = (minimum - origin) / delta;
      const second = (maximum - origin) / delta;
      enter = Math.max(enter, Math.min(first, second));
      leave = Math.min(leave, Math.max(first, second));
      if (enter >= leave) return { lengths: Array(divisions ** 2).fill(0), insideLength: 0, outsideLength: length };
    }

    const cuts = [enter, leave];
    for (let line = 1; line < divisions; line += 1) {
      const x = area.x + area.width * line / divisions;
      const y = area.y + area.height * line / divisions;
      const vertical = (x - start[0]) / deltaX;
      const horizontal = (y - start[1]) / deltaY;
      if (vertical > enter && vertical < leave) cuts.push(vertical);
      if (horizontal > enter && horizontal < leave) cuts.push(horizontal);
    }
    cuts.sort((first, second) => first - second);
    const cellLengths = Array(divisions ** 2).fill(0);
    for (let index = 1; index < cuts.length; index += 1) {
      const first = cuts[index - 1];
      const second = cuts[index];
      if (second - first <= 1e-12) continue;
      const middle = (first + second) / 2;
      const x = start[0] + deltaX * middle;
      const y = start[1] + deltaY * middle;
      const column = Math.min(divisions - 1, Math.max(0, Math.floor((x - area.x) / area.width * divisions)));
      const row = Math.min(divisions - 1, Math.max(0, Math.floor((y - area.y) / area.height * divisions)));
      cellLengths[row * divisions + column] += (second - first) * length;
    }
    const insideLength = Math.max(0, leave - enter) * length;
    return { lengths: cellLengths, insideLength, outsideLength: Math.max(0, length - insideLength) };
  }

  function distributeWithMinimum(total, weights, minimum) {
    const count = weights.length;
    if (count === 0) return [];
    const baseTotal = minimum * count;
    const extra = Math.max(0, total - baseTotal);
    const weightTotal = weights.reduce((sum, value) => sum + value, 0) || count;
    return weights.map((weight) => minimum + extra * (weight / weightTotal));
  }

  const DIRECTION_SECTORS = 16;
  const DEGREES_PER_SECTOR = 360 / DIRECTION_SECTORS;
  const coverageOrders = [
    [0, 1, 2, 5, 4, 3, 6, 7, 8],
    [0, 3, 6, 7, 4, 1, 2, 5, 8],
    [0, 1, 2, 5, 8, 7, 6, 3, 4],
    [0, 3, 6, 7, 8, 5, 2, 1, 4],
  ];

  function makeLayoutGuide(random, targetLength, crossingTarget) {
    const area = drawingArea();
    const inset = Math.min(18, Math.max(8, state.paper.margin * 0.7), area.width / 4, area.height / 4);
    const waypointCells = coverageOrders[Math.floor(random() * coverageOrders.length)];
    const waypoints = waypointCells.map((cell) => [
      ((cell % 3) + 0.3 + random() * 0.4) * area.width / 3 - inset,
      (Math.floor(cell / 3) + 0.3 + random() * 0.4) * area.height / 3 - inset,
    ]);
    return {
      waypoints,
      waypointCells,
      arrivalRadius: Math.min(38, Math.min(area.width, area.height) * 0.11),
      min: 3 - inset,
      maxX: area.width - inset - 3,
      maxY: area.height - inset - 3,
      pull: 2.8 + random() * 2.8,
      targetLength,
      crossingTarget,
      crossings: [],
      cellLengths: Array(9).fill(0),
      fineCellLengths: Array(36).fill(0),
      insideLength: 0,
      localArea: { x: 0, y: 0, width: area.width, height: area.height },
    };
  }

  function turnStepsBetween(firstSector, secondSector) {
    const difference = Math.abs(secondSector - firstSector);
    return Math.min(difference, DIRECTION_SECTORS - difference);
  }

  function chooseHeading(headings, targetSteps, angularSpread, random, spatialWeight = () => 1) {
    const currentSector = headings[headings.length - 1];
    const previousSector = headings[headings.length - 2];
    const available = Array.from({ length: DIRECTION_SECTORS }, (_, sector) => sector);
    const weights = available.map((sector) => {
      const difference = turnStepsBetween(currentSector, sector) - targetSteps;
      const angleWeight = Math.exp(-0.5 * (difference / angularSpread) ** 2);
      let weight = 0.035 + angleWeight * (0.5 + random() * 1.1);

      // Permit short straight runs, while making a third identical segment uncommon.
      if (sector === currentSector && previousSector === currentSector) weight *= 0.22;
      if (turnStepsBetween(currentSector, sector) === DIRECTION_SECTORS / 2) return 0;
      return weight * spatialWeight(sector);
    });
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    if (totalWeight <= 1e-12) return null;
    let marker = random() * totalWeight;
    for (let index = 0; index < available.length; index += 1) {
      marker -= weights[index];
      if (marker < 0) return available[index];
    }
    return available[available.length - 1];
  }

  function buildTurnHeadings(turnCount, segmentLengths, random, targetAngle, angleVariation, minimumSpacing, adjacentRouteDistance, guide, strictCrossingSpacing = false) {
    // Anchor the first move toward the interior; later moves can use all 16 sectors.
    const headings = [1 + Math.floor(random() * 3)];
    const targetSteps = Math.max(1, Math.min(8, Math.round(targetAngle / DEGREES_PER_SECTOR)));
    const angularSpread = 2.1 + angleVariation / 100 * 2.5;
    const vertices = [[0, 0]];
    const cumulativeDistances = [0];
    const firstAngle = headings[0] * DEGREES_PER_SECTOR * Math.PI / 180;
    vertices.push([Math.cos(firstAngle) * segmentLengths[0], Math.sin(firstAngle) * segmentLengths[0]]);
    cumulativeDistances.push(segmentLengths[0]);
    const firstCoverage = measureSegmentCells(vertices[0], vertices[1], guide.localArea, 3);
    firstCoverage.lengths.forEach((length, index) => { guide.cellLengths[index] += length; });
    const firstFineCoverage = measureSegmentCells(vertices[0], vertices[1], guide.localArea, 6);
    firstFineCoverage.lengths.forEach((length, index) => { guide.fineCellLengths[index] += length; });
    guide.insideLength += firstCoverage.insideLength;
    let waypointIndex = 0;
    let targetStartDistance = 0;
    let targetBudget = distance(vertices[0], guide.waypoints[0]) * 2 + 25;

    for (let segmentIndex = 1; segmentIndex < turnCount + 1; segmentIndex += 1) {
      const start = vertices[vertices.length - 1];
      const segmentLength = segmentLengths[segmentIndex];
      const geometryBySector = new Map();
      const candidateDetails = new Map();
      const traveled = cumulativeDistances[segmentIndex];
      let waypoint = guide.waypoints[waypointIndex];
      const remainingLength = guide.targetLength - traveled;
      while (waypoint && waypointIndex < guide.waypoints.length - 1
        && remainingLength > Math.max(segmentLength * 2, guide.targetLength * 0.25)) {
        const destinationCell = guide.waypointCells[waypointIndex];
        const cellBudget = guide.targetLength / 9;
        const currentCellLength = guide.cellLengths[destinationCell];
        if (currentCellLength <= Math.max(cellBudget * 1.25, (guide.insideLength / 9) * 1.4)) break;
        waypointIndex += 1;
        waypoint = guide.waypoints[waypointIndex];
        targetStartDistance = traveled;
        targetBudget = distance(start, waypoint) * 2.1 + 40;
      }
      if (waypoint && (distance(start, waypoint) <= guide.arrivalRadius || traveled - targetStartDistance > targetBudget)) {
        waypointIndex += 1;
        waypoint = guide.waypoints[waypointIndex];
        targetStartDistance = traveled;
        if (waypoint) targetBudget = distance(start, waypoint) * 2.1 + 40;
      }
      const localTargetSteps = Math.max(1, Math.min(8, targetSteps + Math.round((random() - 0.5) * 4)));
      const nextHeading = chooseHeading(headings, localTargetSteps, angularSpread, random, (sector) => {
        const angle = sector * DEGREES_PER_SECTOR * Math.PI / 180;
        const end = [start[0] + Math.cos(angle) * segmentLength, start[1] + Math.sin(angle) * segmentLength];
        const localCrossings = [];
        let overlapCount = 0;
        let clearance = Infinity;
        let violatesSpacing = false;

        for (let oldSegment = 0; oldSegment < segmentIndex - 1; oldSegment += 1) {
          const routeGap = cumulativeDistances[segmentIndex] - cumulativeDistances[oldSegment + 1];
          if (routeGap < adjacentRouteDistance) continue;
          const oldStart = vertices[oldSegment];
          const oldEnd = vertices[oldSegment + 1];
          if (Math.max(start[0], end[0]) + minimumSpacing < Math.min(oldStart[0], oldEnd[0])
            || Math.max(oldStart[0], oldEnd[0]) + minimumSpacing < Math.min(start[0], end[0])
            || Math.max(start[1], end[1]) + minimumSpacing < Math.min(oldStart[1], oldEnd[1])
            || Math.max(oldStart[1], oldEnd[1]) + minimumSpacing < Math.min(start[1], end[1])) continue;
          const relation = segmentRelation(start, end, oldStart, oldEnd);
          if (relation?.kind === "overlap") {
            overlapCount += 1;
            continue;
          }
          if (relation) {
            const oldSegmentLength = cumulativeDistances[oldSegment + 1] - cumulativeDistances[oldSegment];
            const event = {
              point: relation.point,
              routeDistances: [
                cumulativeDistances[oldSegment] + relation.secondAmount * oldSegmentLength,
                cumulativeDistances[segmentIndex] + relation.firstAmount * segmentLength,
              ],
            };
            const isNewEvent = guide.crossings.every((known) => distance(known.point, event.point) > 0.02
              || Math.abs(known.routeDistances[0] - event.routeDistances[0]) > 0.02
              || Math.abs(known.routeDistances[1] - event.routeDistances[1]) > 0.02)
              && localCrossings.every((known) => distance(known.point, event.point) > 0.02
                || Math.abs(known.routeDistances[0] - event.routeDistances[0]) > 0.02
                || Math.abs(known.routeDistances[1] - event.routeDistances[1]) > 0.02);
            if (isNewEvent) localCrossings.push(event);
            continue;
          }
          const nearest = closestSegments(start, end, oldStart, oldEnd);
          const oldSegmentLength = cumulativeDistances[oldSegment + 1] - cumulativeDistances[oldSegment];
          const nearestOldDistance = cumulativeDistances[oldSegment] + nearest.secondAmount * oldSegmentLength;
          const nearestNewDistance = cumulativeDistances[segmentIndex] + nearest.firstAmount * segmentLength;
          const crossingNeighborhood = Math.max(state.lineWidth * 2, state.minimumSpacing * 0.5);
          const isRequestedCrossingBranch = [...guide.crossings, ...localCrossings]
            .slice(0, Math.max(0, guide.crossingTarget))
            .some((event) => Math.abs(nearestOldDistance - event.routeDistances[0]) <= crossingNeighborhood
              && Math.abs(nearestNewDistance - event.routeDistances[1]) <= crossingNeighborhood);
          if (isRequestedCrossingBranch) continue;
          clearance = Math.min(clearance, nearest.distance);
          if (strictCrossingSpacing && nearest.distance < state.minimumSpacing * 1.25) {
            violatesSpacing = true;
          }
        }

        const projectedCrossings = guide.crossings.length + localCrossings.length;
        const crossingsNeeded = Math.max(0, guide.crossingTarget - guide.crossings.length);
        const remainingSegments = turnCount - segmentIndex;
        const crossingWeight = projectedCrossings > guide.crossingTarget
          ? strictCrossingSpacing ? 0 : 0.000001
          : localCrossings.length > 0
            ? 3.5
            : crossingsNeeded > remainingSegments
              ? 0.000001
              : 1;
        const spatialWeight = overlapCount > 0 || violatesSpacing
          ? 0
          : Number.isFinite(clearance)
            ? clearance < minimumSpacing
              ? 0.018 + 0.2 * (clearance / Math.max(1, minimumSpacing)) ** 3
              : 0.82 + 0.18 * Math.min(1, (clearance - minimumSpacing) / Math.max(1, minimumSpacing))
            : 1;
        geometryBySector.set(sector, end);
        const cellIncrement = measureSegmentCells(start, end, guide.localArea, 3);
        const projectedCells = guide.cellLengths.map((length, index) => length + cellIncrement.lengths[index]);
        const projectedInside = guide.insideLength + cellIncrement.insideLength;
        const projectedMean = projectedInside / 9;
        const projectedImbalance = projectedCells.reduce((sum, length) => sum + (length - projectedMean) ** 2, 0);
        const previousMean = guide.insideLength / 9;
        const previousImbalance = guide.cellLengths.reduce((sum, length) => sum + (length - previousMean) ** 2, 0);
        const fineCellIncrement = measureSegmentCells(start, end, guide.localArea, 6);
        const projectedFineCells = guide.fineCellLengths.map((length, index) => length + fineCellIncrement.lengths[index]);
        const projectedFineImbalance = projectedFineCells.reduce((sum, length) =>
          sum + (length - (projectedInside / 36)) ** 2, 0);
        const previousFineImbalance = guide.fineCellLengths.reduce((sum, length) =>
          sum + (length - (guide.insideLength / 36)) ** 2, 0);
        const coarseBalanceWeight = Math.exp(Math.max(-4, Math.min(2,
          (previousImbalance - projectedImbalance) / Math.max(1, segmentLength ** 2) * 2.5)));
        const fineBalanceWeight = Math.exp(Math.max(-3, Math.min(1.5,
          (previousFineImbalance - projectedFineImbalance) / Math.max(1, segmentLength ** 2) * 1.5)));
        const balanceWeight = coarseBalanceWeight * fineBalanceWeight;
        candidateDetails.set(sector, { crossings: localCrossings, cellIncrement, fineCellIncrement });
        const outside = end[0] < guide.min || end[1] < guide.min || end[0] > guide.maxX || end[1] > guide.maxY;
        const progress = waypoint ? (distance(start, waypoint) - distance(end, waypoint)) / segmentLength : 0;
        return spatialWeight * crossingWeight * balanceWeight
          * (outside ? 0.000001 : 1) * Math.exp(guide.pull * progress);
      });
      if (nextHeading === null) return null;
      headings.push(nextHeading);
      vertices.push(geometryBySector.get(nextHeading));
      cumulativeDistances.push(cumulativeDistances[segmentIndex] + segmentLength);
      const selected = candidateDetails.get(nextHeading);
      selected.cellIncrement.lengths.forEach((length, index) => { guide.cellLengths[index] += length; });
      selected.fineCellIncrement.lengths.forEach((length, index) => { guide.fineCellLengths[index] += length; });
      guide.insideLength += selected.cellIncrement.insideLength;
      guide.crossings.push(...selected.crossings);
    }

    return headings;
  }

  function makeSegmentLengths(parameters, random, turnCount, targetLength) {
    const segmentCount = turnCount + 1;
    const averageLength = targetLength / segmentCount;
    const minimumLength = Math.min(Math.max(6, state.minimumSpacing * 0.55), averageLength * 0.5);
    const amplitudeFactor = 0.25 + parameters.amplitudeVariation / 100 * 0.75;
    const maximumAmplitude = Math.max(0, (averageLength - minimumLength) / amplitudeFactor);
    const effectiveAmplitude = Math.min(parameters.amplitude, maximumAmplitude);
    const amplitudeSpread = effectiveAmplitude * amplitudeFactor;
    const spacingVariation = parameters.spacingVariation / 100;
    const lengths = [];
    const groupSize = 2 + Math.floor(random() * 4);
    let groupScale = 1;

    for (let index = 0; index < segmentCount; index += 1) {
      if (index % groupSize === 0) {
        groupScale = 1 + (random() - 0.5) * spacingVariation * 1.1;
      }
      const amplitudeOffset = (random() - 0.5) * 2 * amplitudeSpread;
      const localScale = 1 + (random() - 0.5) * spacingVariation * 0.55;
      lengths.push(Math.max(minimumLength, averageLength + amplitudeOffset) * groupScale * localScale);
    }

    const normalizedLengths = distributeWithMinimum(targetLength, lengths, minimumLength);
    return {
      lengths: normalizedLengths,
      minimumLength,
      effectiveAmplitude,
    };
  }

  function makeVertices(headings, lengths) {
    const vertices = [[0, 0]];
    for (let index = 0; index < lengths.length; index += 1) {
      const angle = headings[index] * Math.PI / (DIRECTION_SECTORS / 2);
      const previous = vertices[vertices.length - 1];
      vertices.push([
        previous[0] + Math.cos(angle) * lengths[index],
        previous[1] + Math.sin(angle) * lengths[index],
      ]);
    }
    return vertices;
  }

  function samplePolylineRun(vertices, startIndex, endIndex, progress, cumulativeDistances) {
    const lengths = [];
    let total = 0;
    for (let index = startIndex; index < endIndex; index += 1) {
      const length = distance(vertices[index], vertices[index + 1]);
      lengths.push(length);
      total += length;
    }
    let remaining = total * progress;
    for (let offset = 0; offset < lengths.length; offset += 1) {
      const length = lengths[offset];
      if (remaining <= length || offset === lengths.length - 1) {
        const local = length ? remaining / length : 0;
        const index = startIndex + offset;
        const start = vertices[index];
        const end = vertices[index + 1];
        const tangent = unitVector(start, end);
        return {
          point: [start[0] + (end[0] - start[0]) * local, start[1] + (end[1] - start[1]) * local],
          normal: [-tangent[1], tangent[0]],
          routeDistance: cumulativeDistances[index] + length * local,
        };
      }
      remaining -= length;
    }
    return { point: vertices[endIndex], normal: [0, 1] };
  }

  function makeCurveControlVertices(vertices, curveLength, waveHeight) {
    if (vertices.length < 3 || waveHeight <= 0) {
      return { controls: vertices.map((point, sourceIndex) => ({ point, sourceIndex })), effectiveWaveHeightMm: 0 };
    }

    const controls = [{ point: vertices[0], sourceIndex: 0 }];
    const cumulativeDistances = [0];
    for (let index = 1; index < vertices.length; index += 1) {
      cumulativeDistances.push(cumulativeDistances[index - 1] + distance(vertices[index - 1], vertices[index]));
    }
    let maximumEffectiveWaveHeight = 0;
    let runStart = 0;
    const lowTurnThreshold = 22.5 * Math.PI / 180;

    const appendRun = (endIndex) => {
      if (endIndex <= runStart) return;
      let runLength = 0;
      for (let index = runStart; index < endIndex; index += 1) runLength += distance(vertices[index], vertices[index + 1]);
      const hasMultipleEdges = endIndex - runStart >= 2;
      const longSingleEdge = endIndex - runStart === 1 && runLength >= curveLength * 2.2;
      const wavelength = Math.max(curveLength * 2, 32);
      const addWave = runLength >= wavelength && (hasMultipleEdges || longSingleEdge);

      if (addWave) {
        const safeAmplitude = Math.min(waveHeight, runLength * 0.12, state.minimumSpacing * 0.25);
        const cycles = Math.max(1, Math.round(runLength / wavelength));
        const divisions = cycles * 4;
        const side = runStart % 2 === 0 ? 1 : -1;
        for (let step = 1; step < divisions; step += 1) {
          const progress = step / divisions;
          const base = samplePolylineRun(vertices, runStart, endIndex, progress, cumulativeDistances);
          const wave = Math.sin(progress * cycles * Math.PI * 2);
          let localClearance = Infinity;
          for (let segmentIndex = 0; segmentIndex < vertices.length - 1; segmentIndex += 1) {
            const segmentStartDistance = cumulativeDistances[segmentIndex];
            const segmentEndDistance = cumulativeDistances[segmentIndex + 1];
            const routeGap = Math.max(segmentStartDistance - base.routeDistance, base.routeDistance - segmentEndDistance, 0);
            if (routeGap < routeSpacingExclusion("curve")) continue;
            const nearest = closestPointOnSegment(base.point, vertices[segmentIndex], vertices[segmentIndex + 1]);
            localClearance = Math.min(localClearance, distance(base.point, nearest));
          }
          const clearanceAllowance = Number.isFinite(localClearance)
            ? Math.max(0, localClearance - state.minimumSpacing)
            : safeAmplitude;
          const effectiveAmplitude = Math.min(safeAmplitude, clearanceAllowance);
          const offset = side * effectiveAmplitude * wave;
          controls.push({
            point: [base.point[0] + base.normal[0] * offset, base.point[1] + base.normal[1] * offset],
            sourceIndex: null,
          });
          maximumEffectiveWaveHeight = Math.max(maximumEffectiveWaveHeight, Math.abs(offset));
        }
      } else {
        for (let index = runStart + 1; index < endIndex; index += 1) {
          controls.push({ point: vertices[index], sourceIndex: index });
        }
      }
      controls.push({ point: vertices[endIndex], sourceIndex: endIndex });
      runStart = endIndex;
    };

    for (let index = 1; index < vertices.length - 1; index += 1) {
      const incoming = unitVector(vertices[index - 1], vertices[index]);
      const outgoing = unitVector(vertices[index], vertices[index + 1]);
      const turn = Math.abs(Math.atan2(
        incoming[0] * outgoing[1] - incoming[1] * outgoing[0],
        incoming[0] * outgoing[0] + incoming[1] * outgoing[1],
      ));
      if (turn > lowTurnThreshold) appendRun(index);
    }
    appendRun(vertices.length - 1);
    return { controls, effectiveWaveHeightMm: maximumEffectiveWaveHeight };
  }

  function makeCurveSegments(vertices, curveLength, asymmetry, waveHeight, spacingConflicts = []) {
    if (vertices.length < 2) return { segments: [], effectiveWaveHeightMm: 0 };
    const expanded = makeCurveControlVertices(vertices, curveLength, waveHeight);
    if (spacingConflicts.length && vertices.length > 2) {
      const controls = expanded.controls;
      // Add knots along chords near measured close passes to contain spline
      // overshoot while keeping the original anchors and C2 continuity.
      expanded.controls = controls.flatMap((control, index) => {
        const next = controls[index + 1];
        if (!next || distance(control.point, next.point) < state.minimumSpacing) return [control];
        const nearConflict = spacingConflicts.some((point) => distance(point,
          closestPointOnSegment(point, control.point, next.point)) < state.minimumSpacing);
        if (!nearConflict) return [control];
        const midpoint = control.point.map((value, axis) => (value + next.point[axis]) / 2);
        return [control, { point: midpoint, sourceIndex: null }];
      });
    }
    const splineVertices = expanded.controls.map(({ point }) => point);
    if (splineVertices.length < 2) return { segments: [], effectiveWaveHeightMm: expanded.effectiveWaveHeightMm };
    if (vertices.length < 3) {
      const start = splineVertices[0];
      const end = splineVertices.at(-1);
      const delta = [(end[0] - start[0]) / 3, (end[1] - start[1]) / 3];
      return { segments: [{
        type: "cubicBezier",
        order: 0,
        sourceStartIndex: expanded.controls[0].sourceIndex,
        sourceEndIndex: expanded.controls.at(-1).sourceIndex,
        controlPoints: [start, [start[0] + delta[0], start[1] + delta[1]], [end[0] - delta[0], end[1] - delta[1]], end],
      }], effectiveWaveHeightMm: expanded.effectiveWaveHeightMm };
    }

    const chordLengths = splineVertices.slice(1).map((point, index) => distance(splineVertices[index], point));
    const averageChord = chordLengths.reduce((total, length) => total + length, 0) / chordLengths.length || 1;
    const signedTurns = splineVertices.map((_, index) => {
      if (index === 0 || index === splineVertices.length - 1) return 0;
      const incoming = unitVector(splineVertices[index - 1], splineVertices[index]);
      const outgoing = unitVector(splineVertices[index], splineVertices[index + 1]);
      return Math.atan2(
        incoming[0] * outgoing[1] - incoming[1] * outgoing[0],
        incoming[0] * outgoing[0] + incoming[1] * outgoing[1],
      ) / Math.PI;
    });

    // Chord-length knot intervals keep short turns local. curveLength adjusts how
    // strongly uneven spans affect the spline; asymmetry biases left/right turns.
    const exponent = 0.5 + Math.max(6, Math.min(40, curveLength)) / 80;
    const bias = Math.max(-0.8, Math.min(0.8, asymmetry / 100));
    const intervals = chordLengths.map((length, index) => {
      const adjacentTurn = (signedTurns[index] + signedTurns[index + 1]) * 0.5;
      const turnBias = 1 + bias * adjacentTurn * 0.24;
      return Math.max(0.08, (length / averageChord) ** exponent * turnBias);
    });

    // Natural cubic interpolation gives a shared second derivative at each knot.
    // Its Bézier conversion makes each section explicit and portable to Unity.
    const segmentCount = splineVertices.length - 1;
    const secondDerivatives = splineVertices.map(() => [0, 0]);
    const internalCount = segmentCount - 1;
    if (internalCount > 0) {
      const solved = [0, 1].map((axis) => {
        const diagonal = [];
        const upper = [];
        const rhs = [];
        const lower = [];
        for (let row = 0; row < internalCount; row += 1) {
          const knot = row + 1;
          const before = intervals[knot - 1];
          const after = intervals[knot];
          const previousSlope = (splineVertices[knot][axis] - splineVertices[knot - 1][axis]) / before;
          const nextSlope = (splineVertices[knot + 1][axis] - splineVertices[knot][axis]) / after;
          lower.push(row === 0 ? 0 : before);
          diagonal.push(2 * (before + after));
          upper.push(row === internalCount - 1 ? 0 : after);
          rhs.push(6 * (nextSlope - previousSlope));
        }
        for (let row = 1; row < internalCount; row += 1) {
          const factor = lower[row] / diagonal[row - 1];
          diagonal[row] -= factor * upper[row - 1];
          rhs[row] -= factor * rhs[row - 1];
        }
        const result = Array(internalCount).fill(0);
        result[internalCount - 1] = rhs[internalCount - 1] / diagonal[internalCount - 1];
        for (let row = internalCount - 2; row >= 0; row -= 1) {
          result[row] = (rhs[row] - upper[row] * result[row + 1]) / diagonal[row];
        }
        return result;
      });
      for (let index = 0; index < internalCount; index += 1) {
        secondDerivatives[index + 1] = [solved[0][index], solved[1][index]];
      }
    }

    const segments = chordLengths.map((_, index) => {
      const start = splineVertices[index];
      const end = splineVertices[index + 1];
      const interval = intervals[index];
      const delta = [end[0] - start[0], end[1] - start[1]];
      const firstSecond = secondDerivatives[index];
      const nextSecond = secondDerivatives[index + 1];
      const firstControl = [0, 1].map((axis) => start[axis]
        + delta[axis] / 3
        - interval ** 2 * (2 * firstSecond[axis] + nextSecond[axis]) / 18);
      const secondControl = [0, 1].map((axis) => end[axis]
        - delta[axis] / 3
        - interval ** 2 * (firstSecond[axis] + 2 * nextSecond[axis]) / 18);
      return {
        type: "cubicBezier",
        order: index,
        knotInterval: interval,
        sourceStartIndex: expanded.controls[index].sourceIndex,
        sourceEndIndex: expanded.controls[index + 1].sourceIndex,
        controlPoints: [start, firstControl, secondControl, end],
      };
    });
    return { segments, effectiveWaveHeightMm: expanded.effectiveWaveHeightMm };
  }

  function splitBezier(controls) {
    const midpoint = (first, second) => [(first[0] + second[0]) / 2, (first[1] + second[1]) / 2];
    const first = midpoint(controls[0], controls[1]);
    const second = midpoint(controls[1], controls[2]);
    const third = midpoint(controls[2], controls[3]);
    const fourth = midpoint(first, second);
    const fifth = midpoint(second, third);
    const center = midpoint(fourth, fifth);
    return [[controls[0], first, fourth, center], [center, fifth, third, controls[3]]];
  }

  function flattenBezier(controls, tolerance = CURVE_SAMPLE_TOLERANCE_MM) {
    const points = [controls[0]];
    const visit = (span, depth) => {
      const start = span[0];
      const end = span[3];
      const flatness = Math.max(
        distance(span[1], closestPointOnSegment(span[1], start, end)),
        distance(span[2], closestPointOnSegment(span[2], start, end)),
      );
      if (flatness <= tolerance || depth >= 16) {
        if (distance(points.at(-1), end) > 1e-7) points.push(end);
        return;
      }
      const [left, right] = splitBezier(span);
      visit(left, depth + 1);
      visit(right, depth + 1);
    };
    visit(controls, 0);
    return points;
  }

  function makeCurveGeometry(vertices, curveLength, asymmetry, waveHeight, spacingConflicts) {
    const { segments, effectiveWaveHeightMm } = makeCurveSegments(vertices, curveLength, asymmetry, waveHeight, spacingConflicts);
    const points = [];
    for (const segment of segments) {
      const samples = flattenBezier(segment.controlPoints);
      if (points.length === 0) points.push(samples[0]);
      points.push(...samples.slice(1));
    }
    return { segments, points, effectiveWaveHeightMm };
  }

  function geometryLength(points) {
    let total = 0;
    for (let index = 1; index < points.length; index += 1) {
      total += distance(points[index - 1], points[index]);
    }
    return total;
  }

  function distance(first, second) {
    return Math.hypot(second[0] - first[0], second[1] - first[1]);
  }

  function resamplePolyline(points, cumulativeDistances, maximumStepMm = 0.75) {
    if (points.length < 2) return { points: [...points], distances: [...cumulativeDistances] };
    const totalLength = cumulativeDistances.at(-1);
    const sampledPoints = [points[0]];
    const sampledDistances = [0];
    let segmentIndex = 1;
    for (let atDistance = maximumStepMm; atDistance < totalLength; atDistance += maximumStepMm) {
      while (segmentIndex < cumulativeDistances.length - 1 && cumulativeDistances[segmentIndex] < atDistance) segmentIndex += 1;
      const startDistance = cumulativeDistances[segmentIndex - 1];
      const endDistance = cumulativeDistances[segmentIndex];
      const amount = endDistance > startDistance ? (atDistance - startDistance) / (endDistance - startDistance) : 0;
      const start = points[segmentIndex - 1];
      const end = points[segmentIndex];
      sampledPoints.push([
        start[0] + (end[0] - start[0]) * amount,
        start[1] + (end[1] - start[1]) * amount,
      ]);
      sampledDistances.push(atDistance);
    }
    if (totalLength - sampledDistances.at(-1) > 1e-7) {
      sampledPoints.push(points.at(-1));
      sampledDistances.push(totalLength);
    }
    return { points: sampledPoints, distances: sampledDistances };
  }

  function unitVector(from, to) {
    const length = distance(from, to) || 1;
    return [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
  }

  function headingDegrees(start, end) {
    return (Math.atan2(end[1] - start[1], end[0] - start[0]) * 180 / Math.PI + 360) % 360;
  }

  function turnDegrees(first, middle, last) {
    const change = Math.abs(headingDegrees(first, middle) - headingDegrees(middle, last));
    return Math.min(change, 360 - change);
  }

  function removeCollinearNodes(nodes) {
    for (let index = nodes.length - 2; index >= 1; index -= 1) {
      if (turnDegrees(nodes[index - 1].point, nodes[index].point, nodes[index + 1].point) < 0.05) {
        nodes.splice(index, 1);
      }
    }
  }

  function simplifyPolyline(path, parameters) {
    const source = path.vertices;
    const protectedAngle = path.angularLongRoute || path.angularCrossingRoute ? 50 : 134;
    const nodes = source.map((point, index) => ({
      point,
      keep: index === 0 || index === source.length - 1
        || turnDegrees(source[index - 1], point, source[index + 1]) >= protectedAngle,
    }));
    // Straight runs have one segment even when the route generator split them into steps.
    removeCollinearNodes(nodes);

    const sourceTurnCount = nodes.length - 2;
    const target = Math.round(sourceTurnCount * parameters.simplification / 100);
    const crossingTarget = parameters.crossingTarget ?? 0;
    const originalAnalysis = crossingTarget > 0
      ? analyzeGeometry(source, state.minimumSpacing, routeSpacingExclusion("polyline"), crossingTarget)
      : null;
    const deviationLimit = 6 + parameters.simplification * 0.22;
    const lossLimit = geometryLength(source) * Math.min(0.12, parameters.simplification * 0.004);
    let removed = 0;
    let lostLength = 0;
    let coverage = measureCoverage(nodes.map(({ point }) => point)).count;

    while (removed < target) {
      const points = nodes.map(({ point }) => point);
      const choices = [];
      for (let index = 1; index < nodes.length - 1; index += 1) {
        for (let count = 1; count <= Math.min(2, target - removed) && index + count < nodes.length; count += 1) {
          if (nodes[index + count - 1].keep) break;
          const section = points.slice(index - 1, index + count + 1);
          const start = section[0];
          const end = section[section.length - 1];
          const deviation = Math.max(...section.slice(1, -1)
            .map((point) => distance(point, closestPointOnSegment(point, start, end))));
          const chordLength = distance(start, end);
          const loss = geometryLength(section) - chordLength;
          if (deviation > deviationLimit || chordLength < 1 || lostLength + loss > lossLimit) continue;
          choices.push({ index, count, loss, cost: (deviation + loss * 0.4) / count });
        }
      }
      choices.sort((first, second) => first.cost - second.cost);
      const choice = choices.find(({ index, count }) => {
        const left = index - 1;
        const right = index + count;
        if ((left > 0 && nodes[left].keep && turnDegrees(points[left - 1], points[left], points[right]) < 60)
          || (right < points.length - 1 && nodes[right].keep && turnDegrees(points[left], points[right], points[right + 1]) < 60)) return false;
        if (!replacementFits(points, index, count)) return false;
        const updated = [...points.slice(0, index), ...points.slice(index + count)];
        if (originalAnalysis) {
          const analysis = analyzeGeometry(updated, state.minimumSpacing, routeSpacingExclusion("polyline"), crossingTarget);
          if (analysis.intersections !== originalAnalysis.intersections
            || analysis.contactCount > originalAnalysis.contactCount
            || analysis.overlapCount > originalAnalysis.overlapCount
            || analysis.junctionCount > originalAnalysis.junctionCount
            || crossingQualityViolationCount(analysis, crossingTarget)
              > crossingQualityViolationCount(originalAnalysis, crossingTarget)
            || originalAnalysis.intersectionPoints.some((point, index) =>
              distance(point, analysis.intersectionPoints[index]) > 0.02)) return false;
        }
        return measureCoverage(updated).count >= coverage;
      });
      if (!choice) break;
      nodes.splice(choice.index, choice.count);
      removed += choice.count;
      lostLength += choice.loss;
      coverage = measureCoverage(nodes.map(({ point }) => point)).count;
    }

    removeCollinearNodes(nodes);
    const points = nodes.map(({ point }) => point);
    const segmentHeadingDegrees = points.slice(1).map((point, index) => headingDegrees(points[index], point));
    const turns = points.slice(1, -1)
      .map((point, index) => turnDegrees(points[index], point, points[index + 2]))
      .filter((angle) => angle >= 0.05);
    const headings = segmentHeadingDegrees.map((angle) => Math.round(angle / DEGREES_PER_SECTOR) % DIRECTION_SECTORS);
    const directionSectors = [...new Set(headings)].sort((first, second) => first - second);
    return {
      ...path,
      parameters: { ...parameters },
      fixedLayout: true,
      points,
      headings,
      segmentHeadingDegrees,
      directionCount: directionSectors.length,
      directionSectors,
      turnCount: turns.length,
      sourceTurnCount,
    };
  }

  function replacementFits(points, index, count) {
    const start = points[index - 1];
    const end = points[index + count];
    const before = points[index - 2];
    const after = points[index + count + 1];
    if ((before && turnDegrees(before, start, end) >= 170)
      || (after && turnDegrees(start, end, after) >= 170)) return false;

    let routeGap = 0;
    for (let segment = index - 3; segment >= 0; segment -= 1) {
      routeGap += distance(points[segment + 1], points[segment + 2]);
      if (replacementConflicts(start, end, points[segment], points[segment + 1], routeGap)) return false;
    }
    routeGap = 0;
    for (let segment = index + count + 1; segment < points.length - 1; segment += 1) {
      routeGap += distance(points[segment - 1], points[segment]);
      if (replacementConflicts(start, end, points[segment], points[segment + 1], routeGap)) return false;
    }
    return true;
  }

  function replacementConflicts(start, end, otherStart, otherEnd, routeGap) {
    return Boolean(segmentIntersectionPoint(start, end, otherStart, otherEnd))
      || (routeGap >= routeSpacingExclusion("polyline")
        && closestSegments(start, end, otherStart, otherEnd).distance < state.minimumSpacing);
  }

  function makeWindingLongRoute(type, parameters, attempt) {
    const { targetLength, crossingTarget = 0 } = parameters;
    if (targetLength < 2400 || crossingTarget > 1 || attempt % 4 === 0) return null;
    const area = drawingArea();
    const curveLayout = type === "curve";
    const outsideLane = crossingTarget === 1 ? Math.max(23, state.minimumSpacing * 1.7) + (curveLayout ? 4 : 0) : 0;
    const fittingMargin = curveLayout ? 24 : 12;
    const width = area.width - fittingMargin - outsideLane;
    const height = area.height - fittingMargin;
    if (Math.min(width, height) < state.minimumSpacing * 4) return null;
    const random = createRandom(seedForAttempt(state.seed, attempt));
    const preferredHorizontal = (state.seed & 1) === 1;
    const pitch = width * height / (targetLength - (width + height) / 2);
    const wideSteps = (attempt % 4 === 1) === preferredHorizontal;
    const crossingRoom = crossingTarget && wideSteps ? 2 : crossingTarget;
    const columns = Math.max(4, Math.min(24, Math.round(width / pitch + (wideSteps ? -0.5 : 0.5)) + 1 - crossingRoom));
    const rows = Math.max(4, Math.min(24, Math.round(height / pitch + (wideSteps ? 0.5 : -0.5)) + 1 + crossingRoom));
    const grid = Array.from({ length: rows * columns }, (_, index) => [
      index % columns,
      Math.floor(index / columns),
    ]);
    let walk = grid.map(([column, row], index) => row % 2 === 0 ? index : row * columns + columns - 1 - column);
    // Reconnect an endpoint to an unused neighboring edge, reversing the
    // intervening run. Every cell stays in the walk and grid edges cannot cross.
    for (let step = 0; step < grid.length * 5; step += 1) {
      const reverse = crossingTarget === 1 || random() < 0.5;
      if (reverse) walk.reverse();
      const [column, row] = grid[walk[0]];
      const neighbors = [
        ...(column > 0 ? [walk[0] - 1] : []),
        ...(column < columns - 1 ? [walk[0] + 1] : []),
        ...(row > 0 ? [walk[0] - columns] : []),
        ...(row < rows - 1 ? [walk[0] + columns] : []),
      ].filter((neighbor) => neighbor !== walk[1]);
      const join = walk.indexOf(neighbors[Math.floor(random() * neighbors.length)]);
      if (join > 1) walk = [...walk.slice(0, join).reverse(), ...walk.slice(join)];
      if (crossingTarget === 1) walk.reverse();
    }
    const stepX = width / (columns - 1);
    const stepY = height / (rows - 1);
    const jitter = Math.min(stepX, stepY) * (0.08 + random() * 0.12);
    const mirrorX = random() < 0.5;
    const mirrorY = random() < 0.5;
    const corners = walk.filter((id, index) => {
      if (index === 0 || index === walk.length - 1) return true;
      return id - walk[index - 1] !== walk[index + 1] - id;
    });
    const vertices = corners.map((id) => {
      const [column, row] = grid[id];
      const x = column * stepX;
      const y = row * stepY;
      return [x + (random() * 2 - 1) * jitter, y + (random() * 2 - 1) * jitter];
    });
    let protectedEdge;
    if (crossingTarget === 1) {
      // Start across a boundary segment, then follow the outside of the grid
      // back to its fixed corner. The crossing is measured again after fitting.
      const start = vertices[0];
      const walkLength = geometryLength(vertices);
      const approaches = vertices.flatMap((point, index) => {
        if (index === 0 || corners[index] % columns !== 0 || corners[index - 1] % columns !== 0) return [];
        const before = vertices[index - 1];
        if (Math.abs(point[1] - before[1]) < 40) return [];
        const x = (point[0] + before[0]) / 2;
        const y = (point[1] + before[1]) / 2;
        if (y - start[1] < state.minimumSpacing * 2.5) return [];
        const lead = walkLength + y - start[1] + 2 * outsideLane + start[0] + x;
        const access = curveLayout ? 20 : 18.5;
        const reach = Math.max(20, access * lead / (targetLength - access));
        const inside = [x + reach, y];
        const outside = [-outsideLane, y];
        let clearance = Infinity;
        for (let edge = 1; edge < vertices.length; edge += 1) {
          if (edge !== index) {
            clearance = Math.min(clearance, closestSegments(inside, outside, vertices[edge - 1], vertices[edge]).distance);
          }
        }
        return [{ index, inside, outside, clearance: clearance * targetLength / (lead + reach) }];
      });
      if (approaches.length === 0) return null;
      approaches.sort((first, second) => second.clearance - first.clearance);
      const safeApproaches = approaches.filter(({ clearance }) => clearance >= state.minimumSpacing);
      const { index, inside, outside } = safeApproaches[Math.floor(random() * safeApproaches.length)] ?? approaches[0];
      vertices.unshift(inside, outside, [-outsideLane, start[1]]);
      protectedEdge = index + 2;
    }
    const scale = targetLength / geometryLength(vertices);
    const scaled = vertices.map(([x, y]) => [(mirrorX ? width - x : x) * scale, (mirrorY ? height - y : y) * scale]);
    const rounded = curveLayout ? roundWindingRoute(scaled, parameters, random, protectedEdge) : null;
    const { width: usedWidth, height: usedHeight } = pathBounds(rounded?.geometry.points ?? scaled);
    if (usedWidth > area.width - 3 || usedHeight > area.height - 3) return null;
    const headings = scaled.slice(1).map((point, index) =>
      Math.round(headingDegrees(scaled[index], point) / DEGREES_PER_SECTOR) % DIRECTION_SECTORS);
    return {
      vertices: rounded?.anchors ?? scaled,
      headings,
      turnCount: scaled.length - 2,
      directionCount: new Set(headings).size,
      directionSectors: [...new Set(headings)].sort((first, second) => first - second),
      angular: !curveLayout,
      ...(rounded && { curveGeometry: rounded.geometry, waveAmplitude: rounded.waveAmplitude }),
      varied: true,
    };
  }

  function roundWindingRoute(vertices, parameters, random, protectedEdge) {
    const anchors = [vertices[0]];
    const protectedEdges = protectedEdge === undefined ? [] : [0, protectedEdge];
    let waveAmplitude = 0;

    const appendRun = (end, edge) => {
      const start = anchors.at(-1);
      const length = distance(start, end);
      const [dx, dy] = unitVector(start, end);
      const keepStraight = protectedEdges.includes(edge);
      const cycles = Math.max(1, Math.round(length / Math.max(24, parameters.curveLength * 1.5)));
      const divisions = keepStraight ? 4 : length < 11 ? 1 : Math.max(3, cycles * 4);
      const amplitude = keepStraight ? 0 : Math.min(parameters.waveHeight, length * 0.08, state.minimumSpacing * 0.2)
        * (0.5 + random() * 0.5) * (random() < 0.5 ? -1 : 1);
      for (let step = 1; step < divisions; step += 1) {
        const progress = step / divisions;
        const wave = amplitude * Math.sin(Math.PI * progress * (cycles * 2 - 1));
        anchors.push([start[0] + dx * length * progress - dy * wave, start[1] + dy * length * progress + dx * wave]);
        waveAmplitude = Math.max(waveAmplitude, Math.abs(wave));
      }
      anchors.push(end);
    };

    for (let index = 1; index < vertices.length - 1; index += 1) {
      const before = vertices[index - 1];
      const corner = vertices[index];
      const after = vertices[index + 1];
      const trim = Math.min(distance(before, corner), distance(corner, after), parameters.curveLength)
        * (0.23 + random() * 0.22);
      const trimBefore = protectedEdges.includes(index - 1) ? Math.min(3, trim) : trim;
      const trimAfter = protectedEdges.includes(index) ? Math.min(3, trim) : trim;
      const approach = unitVector(corner, before);
      const departure = unitVector(corner, after);
      const start = corner.map((value, axis) => value + approach[axis] * trimBefore);
      const end = corner.map((value, axis) => value + departure[axis] * trimAfter);
      appendRun(start, index - 1);
      // A rounded turn passes inside the guide corner. The nearby knots
      // keep smoothing local instead of pulling in the neighboring lanes.
      anchors.push(corner.map((value, axis) => (start[axis] + 2 * value + end[axis]) / 4), end);
    }
    appendRun(vertices.at(-1), vertices.length - 2);

    const geometry = makeCurveGeometry(anchors, parameters.curveLength, parameters.asymmetry, 0);
    const scale = parameters.targetLength / geometryLength(geometry.points);
    const resize = ([x, y]) => [x * scale, y * scale];
    const segments = geometry.segments.map((segment) => ({ ...segment, controlPoints: segment.controlPoints.map(resize) }));
    const points = [segments[0].controlPoints[0]];
    for (const segment of segments) {
      points.push(...flattenBezier(segment.controlPoints).slice(1));
    }
    return {
      anchors: anchors.map(resize),
      geometry: { points, segments },
      waveAmplitude: waveAmplitude * scale,
    };
  }

  function makeBalancedLongRoute(type, parameters, attempt) {
    const { targetLength, crossingTarget = 0 } = parameters;
    if (targetLength > 5000 || crossingTarget > 1
      || targetLength < (crossingTarget === 1 ? 950 : 2400)) return null;
    const area = drawingArea();
    const variant = targetLength >= 2400 ? attempt % 8 : 0;
    const angularPolyline = type === "polyline" && targetLength >= 2400;
    const preferredHorizontal = (state.seed & 1) === 1;
    const sweepHorizontal = variant === 0 ? area.width >= area.height
      : variant <= 4 ? preferredHorizontal : !preferredHorizontal;
    const sweepLength = sweepHorizontal ? area.width : area.height;
    const crossLength = sweepHorizontal ? area.height : area.width;
    const edgeInset = Math.max(state.minimumSpacing, state.lineWidth * 2);
    const random = createRandom(seedForAttempt(state.seed, attempt));
    const waveSign = random() < 0.5 ? -1 : 1;
    const requestedWave = state.parameters.curve.waveHeight ?? 0;
    const baseAmplitude = Math.min(requestedWave, state.minimumSpacing * 0.25);
    const bendAmplitude = variant ? Math.min(crossingTarget === 1 ? 16 : 32, crossLength * (0.07 + random() * 0.04)) : 0;
    const bendPhase = variant ? random() * 2 * Math.PI : 0;
    const bendFrequency = variant && random() < 0.5 ? 0.65 : 1.15;
    const desiredUtilization = variant ? 0.69 + random() * 0.25 : 1;
    // Place a single loop before the parallel sweeps. The two branches stay
    // straight through the crossing and the route leaves below the loop.
    const loopScale = crossingTarget === 1 ? Math.max(1, state.minimumSpacing / 12) : 0;
    const loop = loopScale ? [
      [0, -48], [44, -48], [86, -48], [104, -64], [104, -90], [88, -106],
      [60, -106], [44, -90], [44, -48], [44, -22], [60, -4], [76, 0],
    ].map(([along, across]) => [along * loopScale, across * loopScale]) : [];
    const loopWidth = 104 * loopScale;
    const loopJoin = loop.at(-1)?.[0] ?? 0;
    const targetPolylineLength = targetLength * 0.994 - (geometryLength(loop) - loopJoin);
    let layout = null;

    for (let laneCount = variant ? 4 : 6; laneCount <= 24; laneCount += 1) {
      const firstLane = edgeInset + bendAmplitude + 106 * loopScale + (waveSign < 0 ? baseAmplitude : 0);
      const lastLane = crossLength - edgeInset - bendAmplitude - (waveSign > 0 ? baseAmplitude : 0);
      const laneSpacing = (lastLane - firstLane) / (laneCount - 1);
      const radius = laneSpacing / 2;
      const maximumSweep = sweepLength - laneSpacing;
      if (maximumSweep <= state.minimumSpacing * 2) continue;
      const turnLength = Math.PI * radius;
      const horizontalRun = (targetPolylineLength - (laneCount - 1) * turnLength) / laneCount;
      if (horizontalRun <= state.minimumSpacing * 2 || horizontalRun > maximumSweep) continue;
      if (loopScale && (horizontalRun < loopWidth + state.minimumSpacing
        || laneSpacing < state.minimumSpacing + baseAmplitude)) continue;
      if (variant && laneSpacing < state.minimumSpacing + baseAmplitude + 3) continue;
      const fit = Math.abs(horizontalRun / maximumSweep - desiredUtilization);
      if (!layout || fit < layout.fit) {
        layout = { laneCount, firstLane, laneSpacing, radius, maximumSweep, horizontalRun, fit };
      }
    }
    if (!layout) return null;

    const waveAmplitude = Math.min(baseAmplitude, layout.laneSpacing * 0.12);
    const wavelength = variant ? 200 / parameters.density : Math.max(state.parameters.curve.curveLength * 2, 32);
    const cycleAdjustment = Math.floor(random() * 3) - 1;
    const waveCycles = !angularPolyline && waveAmplitude > 0
      ? Math.max(2, Math.round(layout.horizontalRun / wavelength) + cycleAdjustment)
      : 0;
    // With the single-crossing layout, keep only the wave extrema and larger
    // turns so the shared layout still produces a sparse, angular polyline.
    const waveSamplesPerCycle = loopScale || variant ? 2 : 12;
    const turnSamples = angularPolyline ? 2 : loopScale || variant ? 4 : 16;
    const forwardFirst = random() >= 0.5;
    const mirrorAcross = variant && random() < 0.5;
    // Each connector shares an endpoint with two sweeps. Center their offsets
    // with those weights so staggering does not change the total sweep length.
    const endOffsets = variant ? Array.from({ length: layout.laneCount + 1 }, () => random()) : [];
    const meanOffset = endOffsets.reduce((sum, offset, index) => (
      sum + offset * (index === 0 || index === layout.laneCount ? 1 : 2)
    ), 0) / (2 * layout.laneCount);
    const bendSlack = Math.max(0, layout.laneSpacing - state.minimumSpacing - 2 * waveAmplitude - 4);
    const laneProfiles = Array.from({ length: layout.laneCount }, () => ({
      center: 0.24 + random() * 0.52,
      offset: variant ? (random() * 2 - 1) * Math.min(15, bendSlack * 0.3) : 0,
    }));
    const mapPoint = (along, across) => {
      // The loop and its approaches stay rigid. Ease the sweeps into the
      // shared bend so neighboring lanes retain clearance.
      const bendWeight = loopScale
        ? Math.max(0, Math.min(1, (across - layout.firstLane) / (layout.laneSpacing * 3))) : 1;
      const offset = bendAmplitude * bendWeight * Math.sin(bendPhase + 2 * Math.PI * bendFrequency * along / sweepLength);
      const shiftedAcross = mirrorAcross ? crossLength - across - offset : across + offset;
      return sweepHorizontal ? [along, shiftedAcross] : [shiftedAcross, along];
    };

    function traceSweeps(horizontalRun) {
      const trim = (layout.maximumSweep - horizontalRun) / 2;
      const leftTangent = layout.radius + trim;
      const rightTangent = leftTangent + horizontalRun;
      const stagger = variant ? Math.min(64, trim * 1.35, (horizontalRun - loopWidth) * 0.2) : 0;
      const sweepEndpoints = Array.from({ length: layout.laneCount + 1 }, (_, index) => {
        const onRight = (index % 2 === 0) === forwardFirst;
        const offset = (endOffsets[index] ?? meanOffset) - meanOffset;
        return onRight ? rightTangent + stagger * offset : leftTangent - stagger * offset;
      });
      const vertices = [];
      const append = (point) => {
        const previous = vertices.at(-1);
        if (!previous || distance(previous, point) > 1e-5) vertices.push(point);
      };

      const firstAlong = sweepEndpoints[0];
      if (loop.length > 0) {
        const sign = forwardFirst ? -1 : 1;
        append(mapPoint(firstAlong, layout.firstLane + loop[0][1]));
        for (let index = 1; index < loop.length; index += 1) {
          const [fromAlong, fromAcross] = loop[index - 1];
          const [toAlong, toAcross] = loop[index];
          const steps = Math.ceil(distance(loop[index - 1], loop[index]) / 12);
          for (let step = 1; step <= steps; step += 1) {
            const fraction = step / steps;
            append(mapPoint(firstAlong + sign * (fromAlong + fraction * (toAlong - fromAlong)),
              layout.firstLane + fromAcross + fraction * (toAcross - fromAcross)));
          }
        }
      }

      for (let lane = 0; lane < layout.laneCount; lane += 1) {
        const across = layout.firstLane + lane * layout.laneSpacing;
        const reverse = (lane % 2 === 1) !== forwardFirst;
        const startOffset = lane === 0 ? loopJoin : 0;
        const start = sweepEndpoints[lane] + (reverse ? -startOffset : startOffset);
        const end = sweepEndpoints[lane + 1];
        const run = Math.abs(end - start);
        const bow = variant && lane === 0 && loopScale ? Math.min(71 * loopScale, run * 0.28) : 0;
        const bowStart = Math.min(0.65, (loopWidth + state.minimumSpacing - loopJoin) / run);
        const samples = waveCycles > 0 ? waveCycles * waveSamplesPerCycle : Math.max(2, Math.ceil(run / 12));
        const { center, offset } = laneProfiles[lane];
        const steps = angularPolyline ? [0, center, 1] : Array.from({ length: samples + 1 }, (_, index) => index / samples);
        for (const progress of lane === 0 ? steps : steps.slice(1)) {
          const along = start + (end - start) * progress;
          const physicalProgress = reverse ? 1 - progress : progress;
          const wave = waveCycles > 0
            ? waveSign * waveAmplitude * (1 - Math.cos(2 * Math.PI * waveCycles * physicalProgress)) / 2
            : 0;
          // After clearing the crossing loop, use the strip beside it to
          // reach paper cells that a straight first sweep would leave empty.
          const bowProgress = Math.max(0, (progress - bowStart) / (1 - bowStart));
          const laneBend = offset * (progress < center ? progress / center : (1 - progress) / (1 - center));
          append(mapPoint(along, across + wave + laneBend - bow * Math.sin(Math.PI * bowProgress) ** 2));
        }

        if (lane === layout.laneCount - 1) continue;
        const centerAcross = across + layout.laneSpacing / 2;
        for (let index = 1; index <= turnSamples; index += 1) {
          const angle = -Math.PI / 2 + Math.PI * index / turnSamples;
          const sideAlong = end + (reverse ? -1 : 1) * layout.radius * Math.cos(angle);
          append(mapPoint(sideAlong, centerAcross + layout.radius * Math.sin(angle)));
        }
      }
      return vertices;
    }

    let horizontalRun = layout.horizontalRun;
    let vertices = traceSweeps(horizontalRun);
    // The bend lengthens the lanes. Adjust their span before fitting the spline.
    for (let iteration = 0; variant && iteration < 4; iteration += 1) {
      const difference = targetLength - geometryLength(vertices);
      if (Math.abs(difference) < 1) break;
      const minimumRun = Math.max(loopWidth + state.minimumSpacing, state.minimumSpacing * 2);
      const nextRun = Math.max(minimumRun, Math.min(layout.maximumSweep, horizontalRun + difference / layout.laneCount));
      if (Math.abs(nextRun - horizontalRun) < 0.01) break;
      horizontalRun = nextRun;
      vertices = traceSweeps(horizontalRun);
    }

    const segmentHeadings = vertices.slice(1).map((point, index) => headingDegrees(vertices[index], point));
    const headings = segmentHeadings.map((degrees) => ((Math.round(degrees / DEGREES_PER_SECTOR) % DIRECTION_SECTORS) + DIRECTION_SECTORS) % DIRECTION_SECTORS);
    const turns = vertices.slice(1, -1)
      .map((point, index) => turnDegrees(vertices[index], point, vertices[index + 2]))
      .filter((angle) => angle >= 0.05);
    return {
      vertices,
      headings,
      turnCount: turns.length,
      directionCount: new Set(headings).size,
      directionSectors: [...new Set(headings)].sort((first, second) => first - second),
      waveAmplitude,
      sweepHorizontal,
      varied: variant > 0,
    };
  }

  function balancedCrossingCellCounts(crossingTarget, random) {
    const baseCount = Math.floor(crossingTarget / 9);
    const extraCells = crossingTarget % 9;
    const selections = [];

    function chooseCells(firstCell, remaining, selected) {
      if (remaining === 0) {
        const counts = Array(9).fill(baseCount);
        selected.forEach((cell) => { counts[cell] += 1; });
        const rows = [0, 1, 2].map((row) => counts.slice(row * 3, row * 3 + 3).reduce((sum, count) => sum + count, 0));
        const columns = [0, 1, 2].map((column) => counts[column] + counts[column + 3] + counts[column + 6]);
        const spread = (values) => Math.max(...values) - Math.min(...values);
        const selectedRows = selected.map((cell) => Math.floor(cell / 3));
        const rowSpan = Math.max(...selectedRows) - Math.min(...selectedRows);
        const spanPenalty = crossingTarget === 2 && rowSpan > 1 ? 4 : 0;
        const cost = spread(rows) + spread(columns) + spanPenalty;
        selections.push({ counts, cost });
        return;
      }
      for (let cell = firstCell; cell <= 9 - remaining; cell += 1) {
        chooseCells(cell + 1, remaining - 1, [...selected, cell]);
      }
    }

    chooseCells(0, extraCells, []);
    const bestCost = Math.min(...selections.map(({ cost }) => cost));
    const bestSelections = selections.filter(({ cost }) => cost === bestCost);
    return bestSelections[Math.floor(random() * bestSelections.length)].counts;
  }

  function distributeCrossingsInGrid(crossingTarget, area, random) {
    const cellCounts = balancedCrossingCellCounts(crossingTarget, random);
    const cellWidth = area.width / 3;
    const cellHeight = area.height / 3;
    const placements = [];

    for (let row = 0; row < 3; row += 1) {
      const rowCells = [];
      for (let column = 0; column < 3; column += 1) {
        const cell = row * 3 + column;
        for (let occurrence = 0; occurrence < cellCounts[cell]; occurrence += 1) {
          rowCells.push({ cell, row, column });
        }
      }
      const count = rowCells.length;
      const lowFraction = count >= 5 ? 0.08 : 0.24;
      const highFraction = count >= 5 ? 0.92 : 0.76;
      const slotFraction = count > 1 ? (highFraction - lowFraction) / (count - 1) : 0;
      const jitterFraction = Math.min(0.045, slotFraction * 0.12);

      rowCells.forEach((entry, index) => {
        const fraction = count === 1
          ? lowFraction + (highFraction - lowFraction) * (0.32 + random() * 0.36)
          : lowFraction + slotFraction * index + (random() - 0.5) * 2 * jitterFraction;
        const horizontalInset = Math.min(52, cellWidth * 0.45);
        const x = area.x + entry.column * cellWidth
          + horizontalInset + random() * (cellWidth - horizontalInset * 2);
        const y = area.y + row * cellHeight + fraction * cellHeight;
        placements.push({ ...entry, point: [x, y] });
      });
    }

    return placements.sort((first, second) => first.point[1] - second.point[1]);
  }

  function crossingBandNormals(points, sign) {
    return points.map((point, index) => {
      const previous = points[Math.max(0, index - 1)];
      const next = points[Math.min(points.length - 1, index + 1)];
      const length = Math.hypot(next[0] - previous[0], next[1] - previous[1]);
      if (length < 1e-8) return [sign, 0];
      const tangentX = (next[0] - previous[0]) / length;
      const tangentY = (next[1] - previous[1]) / length;
      return [tangentY * sign, -tangentX * sign];
    });
  }

  function crossingOffsetLimit(points, normals, area, inset) {
    let limit = Infinity;
    points.forEach(([x, y], index) => {
      const [normalX, normalY] = normals[index];
      if (normalX > 1e-6) limit = Math.min(limit, (area.x + area.width - inset - x) / normalX);
      else if (normalX < -1e-6) limit = Math.min(limit, (x - area.x - inset) / -normalX);
      if (normalY > 1e-6) limit = Math.min(limit, (area.y + area.height - inset - y) / normalY);
      else if (normalY < -1e-6) limit = Math.min(limit, (y - area.y - inset) / -normalY);
    });
    return Math.max(0, limit);
  }

  function crossingConnectorCount(length, parameters, maximum = 12) {
    const density = Math.max(0.5, parameters.density ?? 4);
    const spacingVariation = Math.max(0, Math.min(100, parameters.spacingVariation ?? 50)) / 100;
    const requested = length * density * (0.45 + spacingVariation * 0.35)
      * (parameters.crossingRouteTurnScale ?? 1) / 100;
    const minimumBendSpacing = Math.max(state.minimumSpacing * 1.5, 100 / density);
    const spacingLimit = Math.max(1, Math.floor(length / minimumBendSpacing));
    return Math.max(1, Math.min(maximum, spacingLimit, Math.round(requested)));
  }

  function connectorAmplitude(parameters, type, limit) {
    const setting = parameters.amplitude ?? 20;
    return Math.max(0, Math.min(limit, setting));
  }

  function mixedBendScales(count, random, parameters) {
    const amplitudeVariation = Math.max(0, Math.min(100, parameters.amplitudeVariation ?? 45)) / 100;
    const spacingVariation = Math.max(0, Math.min(100, parameters.spacingVariation ?? 50)) / 100;
    const smallScale = 0.38 - amplitudeVariation * 0.2;
    const largeScale = 0.62 + amplitudeVariation * 0.22;
    const groupSpread = 0.12 + amplitudeVariation * 0.1;
    const maximumGroupSize = 1 + Math.round(spacingVariation * 3);
    const scales = [];
    let previousGroupScale = null;

    while (scales.length < count) {
      const groupSize = Math.min(count - scales.length, 1 + Math.floor(random() * maximumGroupSize));
      const requestedGroupScale = random() < 0.5 ? smallScale : largeScale;
      const groupScale = requestedGroupScale === previousGroupScale
        ? (requestedGroupScale === smallScale ? largeScale : smallScale)
        : requestedGroupScale;
      for (let index = 0; index < groupSize; index += 1) {
        const spread = (random() - 0.5) * groupSpread;
        scales.push(Math.max(0.12, Math.min(0.96, groupScale + spread)));
      }
      previousGroupScale = groupScale;
    }

    if (count > 1) {
      const hasSmall = scales.some((scale) => scale < 0.5);
      const hasLarge = scales.some((scale) => scale >= 0.5);
      if (!hasSmall) scales[scales.length - 1] = smallScale;
      if (!hasLarge) scales[scales.length - 1] = largeScale;
    }
    return scales;
  }

  function makeWanderedConnector(start, end, area, random, parameters, type, maximumOffset, maximumKnots = 3) {
    const length = distance(start, end);
    if (length < 34) return [start, end];
    const count = crossingConnectorCount(length, parameters, maximumKnots);
    const bendScales = mixedBendScales(count, random, parameters);
    const normal = [-(end[1] - start[1]) / length, (end[0] - start[0]) / length];
    const progressJitter = Math.min(0.16, 0.28 / (count + 1));
    const inset = Math.max(6, state.minimumSpacing * 0.75);
    const points = [start];
    const bendFlipChance = type === "curve" ? 0.42 : 0.68;
    let bendSign = random() < 0.5 ? -1 : 1;
    for (let index = 1; index <= count; index += 1) {
      const fraction = Math.max(0.08, Math.min(0.92,
        index / (count + 1) + (random() - 0.5) * progressJitter));
      if (random() < bendFlipChance) bendSign *= -1;
      const bend = bendSign * maximumOffset * bendScales[index - 1];
      const fineAmplitude = type === "curve"
        ? Math.min(parameters.waveHeight ?? 0, state.minimumSpacing * 0.25, maximumOffset * 0.15)
        : 0;
      const offset = Math.max(-maximumOffset, Math.min(maximumOffset,
        bend + (random() * 2 - 1) * fineAmplitude));
      const x = start[0] + (end[0] - start[0]) * fraction + normal[0] * offset;
      const y = start[1] + (end[1] - start[1]) * fraction + normal[1] * offset;
      points.push([
        Math.max(area.x + inset, Math.min(area.x + area.width - inset, x)),
        Math.max(area.y + inset, Math.min(area.y + area.height - inset, y)),
      ]);
    }
    points.push(end);
    return points;
  }

  function makeCrossingBand(first, second, area, random, parameters, type) {
    const verticalGap = second.point[1] - first.point[1];
    if (verticalGap < 32) return null;
    const crossingAccess = 18;
    const lead = [first.point[0], first.point[1] + crossingAccess];
    const tail = [second.point[0], second.point[1] - crossingAccess];
    if (tail[1] <= lead[1]) return null;

    const innerHeight = tail[1] - lead[1];
    if (type === "polyline") {
      const count = crossingConnectorCount(innerHeight, parameters, 10);
      const offsetLimit = connectorAmplitude(parameters, type,
        Math.min(58, area.width * 0.17, state.minimumSpacing * 2 + innerHeight * 0.2));
      const bendScales = mixedBendScales(count, random, parameters);
      const points = [first.point, lead];
      for (let index = 1; index <= count; index += 1) {
        const fraction = index / (count + 1) + (random() - 0.5) * 0.08;
        const amount = Math.max(0.08, Math.min(0.92, fraction));
        const centerX = lead[0] + (tail[0] - lead[0]) * amount;
        const offset = (random() < 0.5 ? -1 : 1) * offsetLimit * bendScales[index - 1];
        const x = centerX + offset;
        points.push([
          Math.max(area.x + 8, Math.min(area.x + area.width - 8, x)),
          lead[1] + innerHeight * amount,
        ]);
      }
      points.push(tail, second.point);
      return { points, effectiveWaveHeightMm: 0 };
    }

    const firstControl = [lead[0], lead[1] + innerHeight * (0.24 + random() * 0.2)];
    const secondControl = [tail[0], tail[1] - innerHeight * (0.24 + random() * 0.2)];
    const phase = random() * Math.PI * 2;
    const maximumSafeCycles = Math.max(1, Math.floor(innerHeight / Math.max(36, state.minimumSpacing * 3)));
    const cycleCount = Math.max(1, Math.min(6, maximumSafeCycles,
      Math.round(crossingConnectorCount(innerHeight, parameters, 12) / 2)));
    const base = [];
    for (let step = 0; step <= 32; step += 1) {
      const amount = step / 32;
      const inverse = 1 - amount;
      const x = inverse ** 3 * lead[0] + 3 * inverse ** 2 * amount * firstControl[0]
        + 3 * inverse * amount ** 2 * secondControl[0] + amount ** 3 * tail[0];
      const y = inverse ** 3 * lead[1] + 3 * inverse ** 2 * amount * firstControl[1]
        + 3 * inverse * amount ** 2 * secondControl[1] + amount ** 3 * tail[1];
      const wave = Math.sin(Math.PI * amount) ** 2 * Math.sin(2 * Math.PI * cycleCount * amount + phase);
      base.push([x, y, wave]);
    }
    const safeInset = Math.max(32, state.minimumSpacing + 32);
    const requestedWaveAmplitude = Math.min((parameters.waveHeight ?? 0) * 2.6,
      (parameters.amplitude ?? 20) * 0.45, area.width * 0.1, innerHeight * 0.12);
    const waveLimit = base.reduce((limit, [x, , wave]) => {
      if (Math.abs(wave) < 1e-6) return limit;
      const available = wave > 0
        ? area.x + area.width - safeInset - x
        : x - area.x - safeInset;
      return Math.min(limit, Math.max(0, available / Math.abs(wave)));
    }, Math.min(requestedWaveAmplitude, area.width * 0.1, innerHeight * 0.12));
    const amplitude = Math.max(0, waveLimit);
    return {
      points: [first.point, ...base.map(([x, y, wave]) => [x + amplitude * wave, y]), second.point],
      effectiveWaveHeightMm: amplitude,
    };
  }

  function makeDistributedCrossingRoute(targetLength, crossingTarget, attempt, type, parameters) {
    const area = drawingArea();
    const routeLengthEstimate = area.width * crossingTarget + area.height;
    const routeParameters = {
      ...parameters,
      crossingRouteTurnScale: Math.max(1, targetLength / routeLengthEstimate)
        * (type === "curve" ? (targetLength >= 2400 ? 0.18 : 0.76) : 1),
    };
    const layoutRandom = createRandom(seedForAttempt(state.seed, attempt));
    const shapeSeed = seedForAttempt(state.seed ^ (type === "curve" ? 0x9e3779b9 : 0x85ebca6b), attempt);
    const random = createRandom(shapeSeed);
    const placements = distributeCrossingsInGrid(crossingTarget, area, layoutRandom);
    if (placements.length < 2) return null;
    const crossingBands = [];
    for (let index = 0; index < placements.length - 1; index += 1) {
      const band = makeCrossingBand(placements[index], placements[index + 1], area, random, routeParameters, type);
      if (!band) return null;
      crossingBands.push(band);
    }

    const startInset = Math.min(18, Math.max(8, state.paper.margin * 0.7), area.width / 4, area.height / 4);
    const edgeInset = startInset + 12;
    const leftEdge = area.x + edgeInset;
    const rightEdge = area.x + area.width - edgeInset;
    const forward = [];
    const append = (points, point) => {
      if (points.length === 0 || distance(points.at(-1), point) > 1e-6) points.push(point);
    };
    const firstSide = random() < 0.5 ? 1 : -1;
    const turnRandom = createRandom(seedForAttempt(shapeSeed, 1));
    const sweepEnds = Array.from({ length: placements.length + 1 }, (_, index) => {
      const onLeft = (index % 2 === 0) === (firstSide > 0);
      const edge = onLeft ? leftEdge : rightEdge;
      // Keep full-width candidates available when the target needs longer sweeps.
      if (attempt % 3 === 0 || (targetLength >= 2400 && attempt < 16)) return edge;
      const adjacent = placements.slice(Math.max(0, index - 1), index + 1).map(({ point }) => point[0]);
      const clearance = Math.max(48, state.minimumSpacing * 3);
      const room = onLeft ? Math.min(...adjacent) - edge - clearance : edge - Math.max(...adjacent) - clearance;
      const inset = Math.max(0, Math.min(room, area.width * 0.32)) * turnRandom() ** 2;
      return onLeft ? edge + inset : edge - inset;
    });

    placements.forEach((placement, index) => {
      const fromX = sweepEnds[index];
      const toX = sweepEnds[index + 1];
      append(forward, [fromX, placement.point[1]]);
      const supportDistance = Math.min(36, placement.point[0] - leftEdge - 4, rightEdge - placement.point[0] - 4);
      const beforeCrossing = fromX < placement.point[0] ? -supportDistance : supportDistance;
      const before = [placement.point[0] + beforeCrossing, placement.point[1]];
      const after = [placement.point[0] - beforeCrossing, placement.point[1]];
      const nearestGap = Math.min(
        index > 0 ? placement.point[1] - placements[index - 1].point[1] : Infinity,
        index + 1 < placements.length ? placements[index + 1].point[1] - placement.point[1] : Infinity,
        area.height * 0.32,
      );
      const railAmplitude = connectorAmplitude(routeParameters, type,
        Math.min(type === "curve" ? 36 : 58,
          Math.max(0, nearestGap * (type === "curve" ? 0.2 : 0.4)), area.height * (type === "curve" ? 0.08 : 0.14)));
      const toBefore = makeWanderedConnector([fromX, placement.point[1]], before, area, random,
        routeParameters, type, railAmplitude, 12);
      toBefore.slice(1).forEach((point) => append(forward, point));
      append(forward, placement.point);
      const fromAfter = makeWanderedConnector(after, [toX, placement.point[1]], area, random,
        routeParameters, type, railAmplitude, 12);
      append(forward, after);
      fromAfter.slice(1).forEach((point) => append(forward, point));
      append(forward, [toX, placement.point[1]]);
      if (index < placements.length - 1) {
        const nextPoint = [toX, placements[index + 1].point[1]];
        const connectorLimit = Math.min(area.width * 0.27,
          (placements[index + 1].point[1] - placement.point[1]) * 0.42, 88);
        const connector = makeWanderedConnector([toX, placement.point[1]], nextPoint, area, random,
          routeParameters, type, connectorAmplitude(routeParameters, type, connectorLimit), 12);
        connector.slice(1).forEach((point) => append(forward, point));
      }
    });

    const firstPoint = placements[0].point;
    const lastPoint = placements.at(-1).point;
    const firstApproach = [firstPoint[0], firstPoint[1] - 18];
    const spineEnd = [Math.max(area.x + startInset, Math.min(area.x + area.width - startInset,
      firstPoint[0] + (random() - 0.5) * area.width * 0.3)), area.y + startInset];
    const topConnector = makeWanderedConnector(spineEnd, firstApproach, area, random, routeParameters, type,
      connectorAmplitude(routeParameters, type, Math.min(42, area.width * 0.14)), 12);
    const spine = [...topConnector, firstPoint];
    crossingBands.forEach((band) => band.points.slice(1).forEach((point) => append(spine, point)));
    const lastSweepEnd = forward.at(-1);
    const bottomDepth = Math.min(area.y + area.height - state.minimumSpacing - lastPoint[1], 24 + random() * 60);
    if (bottomDepth < 18) return null;
    const bottomBend = [lastSweepEnd[0] + (lastPoint[0] - lastSweepEnd[0]) * (0.28 + random() * 0.44),
      lastPoint[1] + bottomDepth];
    const lastApproach = [lastPoint[0], lastPoint[1] + 18];
    const bottomConnector = makeWanderedConnector(lastSweepEnd, bottomBend, area, random, routeParameters, type,
      connectorAmplitude(routeParameters, type, Math.min(10, bottomDepth * 0.16)), 1);
    const returnToCrossing = makeWanderedConnector(bottomBend, lastApproach, area, random, routeParameters, type,
      connectorAmplitude(routeParameters, type, Math.min(10, bottomDepth * 0.16)), 1);
    const vertices = [...forward, ...bottomConnector.slice(1), ...returnToCrossing.slice(1), lastPoint,
      ...spine.slice(0, -1).reverse()];
    const measuredLength = geometryLength(vertices);
    const plannedLengthExceedsTarget = measuredLength > targetLength + Math.max(30, targetLength * 0.08);

    const headings = vertices.slice(1).map((point, index) => {
      const degrees = headingDegrees(vertices[index], point);
      return ((Math.round(degrees / DEGREES_PER_SECTOR) % DIRECTION_SECTORS) + DIRECTION_SECTORS) % DIRECTION_SECTORS;
    });
    const turns = vertices.slice(1, -1)
      .map((point, index) => turnDegrees(vertices[index], point, vertices[index + 2]))
      .filter((angle) => angle >= 0.05);
    return {
      vertices,
      headings,
      turnCount: turns.length,
      directionCount: new Set(headings).size,
      directionSectors: [...new Set(headings)].sort((first, second) => first - second),
      plannedCrossingRoute: true,
      angularCrossingRoute: type === "polyline",
      effectiveWaveHeightMm: Math.max(0, ...crossingBands.map((band) => band.effectiveWaveHeightMm)),
      plannedCrossingCells: placements.map(({ cell }) => cell),
      plannedActualLength: measuredLength,
      ...(plannedLengthExceedsTarget && { plannedLengthExceedsTarget: true }),
    };
  }

  function makeLongDistributedCrossingRoute(targetLength, attempt, type, parameters) {
    const paperArea = drawingArea();
    const rotate = paperArea.width > paperArea.height;
    const area = rotate ? { ...paperArea, width: paperArea.height, height: paperArea.width } : paperArea;
    const cellWidth = area.width / 3;
    const cellHeight = area.height / 3;
    const xBounds = [area.x, area.x + cellWidth, area.x + cellWidth * 2, area.x + area.width];
    const yBounds = [area.y, area.y + cellHeight, area.y + cellHeight * 2, area.y + area.height];
    const random = createRandom(seedForAttempt(state.seed ^ (type === "curve" ? 0x9e3779b9 : 0x85ebca6b), attempt));
    const density = Math.max(0.5, parameters.density ?? 4);
    const wavelength = Math.max(200 / density, type === "curve" ? parameters.curveLength * 1.15 : 0);
    const waveAmplitude = type === "curve"
      ? Math.min(3, parameters.waveHeight, parameters.amplitude * 0.4)
      : Math.min(8, parameters.amplitude * 0.4);
    const curveLength = Math.min(parameters.curveLength, wavelength * 0.5);
    const topCenter = [area.x + cellWidth / 2, area.y + cellHeight / 2];
    const bottomCenter = [area.x + cellWidth * 2.5, area.y + cellHeight * 2.5];
    const motifScale = 0.8;
    const crossingMotif = (center, mirrorY) => {
      const localPoints = [
        [-40, -40], [0, 0], [40, 40], [60, 80], [-60, 80], [-40, 40], [0, 0], [40, -40],
      ];
      return localPoints.map(([x, y]) => [
        center[0] + x * motifScale,
        center[1] + y * motifScale * (mirrorY ? -1 : 1),
      ]);
    };
    const topMotif = crossingMotif(topCenter, false);
    const bottomMotif = crossingMotif(bottomCenter, true);
    const topStartX = xBounds[1] + 45;
    const topConnectorX = topCenter[0] + 68 * motifScale;
    const leftX = xBounds[0] + 12;
    const rightX = xBounds[3] - 12;
    const bottomRightX = xBounds[2] - 12;
    const topStartY = yBounds[0] + 12;
    const bandPadding = state.minimumSpacing + 5;
    const topEndY = yBounds[1] - bandPadding;
    const middleStartY = yBounds[1] + bandPadding;
    const middleEndY = yBounds[2] - bandPadding;
    const bottomStartY = yBounds[2] + bandPadding;
    const bottomEndY = bottomCenter[1] + 32 * motifScale;
    const minimumTrackSpacing = state.minimumSpacing + (type === "curve" ? 5 : 2);
    const topRowCounts = [2, 4, 6, 8, 10].filter((count) =>
      (topEndY - topStartY) / (count - 1) >= minimumTrackSpacing);
    const middleRowCounts = [2, 4, 6, 8, 10].filter((count) =>
      (middleEndY - middleStartY) / (count - 1) >= minimumTrackSpacing);
    const bottomRowCounts = [3, 5, 7, 9].filter((count) =>
      (bottomEndY - bottomStartY) / (count - 1) >= minimumTrackSpacing);
    const append = (points, point) => {
      if (points.length === 0 || distance(points.at(-1), point) > 1e-5) points.push(point);
    };
    // Use the same wave phase and bend sizes across bands so neighboring
    // passes do not bend toward one another. Fade the wave at each U-turn.
    const cycles = Math.max(1, Math.round((rightX - leftX) / wavelength));
    const bendScales = mixedBendScales(cycles, random, parameters);
    const makeWaveProfile = (startX, endX) => {
      const waveAt = (x) => {
        const progress = Math.max(0, Math.min(1, (x - leftX) / (rightX - leftX))) * cycles;
        if (progress >= cycles) return 0;
        const cycle = Math.floor(progress);
        const withinCycle = progress - cycle;
        const quarter = withinCycle * 4;
        const segment = Math.floor(quarter);
        const fraction = quarter - segment;
        const scale = 0.55 + bendScales[cycle] * 0.75;
        const offsets = [0, waveAmplitude * scale, 0, -waveAmplitude * scale, 0];
        const taper = Math.max(0, Math.min(1, (x - startX) / 20, (endX - x) / 20));
        return (offsets[segment] + (offsets[segment + 1] - offsets[segment]) * fraction) * taper;
      };
      const appendSweep = (points, sweepStartX, sweepEndX, baseY) => {
        const positions = [sweepStartX];
        for (let cycle = 0; cycle < cycles; cycle += 1) {
          for (const quarter of [1, 2, 3]) {
            const x = leftX + (cycle + quarter / 4) * (rightX - leftX) / cycles;
            // Avoid short spline spans that amplify control-point rounding on export.
            if (x > Math.min(sweepStartX, sweepEndX) + 5
              && x < Math.max(sweepStartX, sweepEndX) - 5) positions.push(x);
          }
        }
        positions.push(sweepEndX);
        positions.sort((first, second) => sweepStartX <= sweepEndX ? first - second : second - first);
        positions.forEach((x) => append(points, [x, baseY + waveAt(x)]));
      };
      return { waveAt, appendSweep };
    };
    const appendSemicircle = (points, centerX, firstY, secondY, side) => {
      const radius = (secondY - firstY) / 2;
      const centerY = (firstY + secondY) / 2;
      const steps = Math.max(4, Math.ceil(Math.PI * radius / 8));
      for (let step = 1; step <= steps; step += 1) {
        const progress = step / steps;
        const angle = side === "right"
          ? -Math.PI / 2 + Math.PI * progress
          : -Math.PI / 2 - Math.PI * progress;
        append(points, [centerX + radius * Math.cos(angle), centerY + radius * Math.sin(angle)]);
      }
    };
    const evenlySpacedRows = (start, end, count) => Array.from({ length: count }, (_, index) =>
      start + (end - start) * index / (count - 1));
    const routes = [];

    for (const topRowCount of topRowCounts) {
      for (const middleRowCount of middleRowCounts) {
        for (const bottomRowCount of bottomRowCounts) {
          const points = [...topMotif];
          const topSpacing = (topEndY - topStartY) / (topRowCount - 1);
          const middleSpacing = (middleEndY - middleStartY) / (middleRowCount - 1);
          const bottomSpacing = (bottomEndY - bottomStartY) / (bottomRowCount - 1);
          const topLeftX = topStartX + topSpacing / 2;
          const topRightX = rightX - topSpacing / 2;
          const middleLeftX = leftX + middleSpacing / 2;
          const middleRightX = rightX - middleSpacing / 2;
          const bottomLeftX = leftX + bottomSpacing / 2;
          const bottomTrackRightX = bottomRightX - bottomSpacing / 2;
          if (topRightX - topLeftX < minimumTrackSpacing
            || middleRightX - topLeftX < minimumTrackSpacing
            || bottomTrackRightX - bottomLeftX < minimumTrackSpacing) continue;
          const topWave = makeWaveProfile(topLeftX, topRightX);
          const middleWave = makeWaveProfile(topLeftX, middleRightX);
          const bottomWave = makeWaveProfile(bottomLeftX, bottomTrackRightX);
          append(points, [topConnectorX, topMotif.at(-1)[1]]);
          append(points, [topConnectorX, topStartY + topWave.waveAt(topConnectorX)]);
          append(points, [topLeftX, topStartY + topWave.waveAt(topLeftX)]);

          const topRows = evenlySpacedRows(topStartY, topEndY, topRowCount);
          topRows.forEach((y, index) => {
            topWave.appendSweep(points, index % 2 === 0 ? topLeftX : topRightX,
              index % 2 === 0 ? topRightX : topLeftX, y);
            if (index + 1 < topRows.length) {
              appendSemicircle(points, index % 2 === 0 ? topRightX : topLeftX,
                y, topRows[index + 1], index % 2 === 0 ? "right" : "left");
            }
          });

          append(points, [topLeftX, middleStartY + middleWave.waveAt(topLeftX)]);
          const middleRows = evenlySpacedRows(middleStartY, middleEndY, middleRowCount);
          middleRows.forEach((y, index) => {
            middleWave.appendSweep(points, index === 0 ? topLeftX : index % 2 === 0 ? middleLeftX : middleRightX,
              index % 2 === 0 ? middleRightX : middleLeftX, y);
            if (index + 1 < middleRows.length) {
              appendSemicircle(points, index % 2 === 0 ? middleRightX : middleLeftX,
                y, middleRows[index + 1], index % 2 === 0 ? "right" : "left");
            }
          });

          // Enter the lower band traveling forward, even when its U-turns
          // are tighter than the middle band's.
          const bottomEntryX = Math.max(bottomLeftX, points.at(-1)[0]);
          if (bottomTrackRightX - bottomEntryX < minimumTrackSpacing) continue;
          append(points, [bottomEntryX, bottomStartY + bottomWave.waveAt(bottomEntryX)]);
          const bottomRows = evenlySpacedRows(bottomStartY, bottomEndY, bottomRowCount);
          bottomRows.forEach((y, index) => {
            bottomWave.appendSweep(points, index === 0 ? bottomEntryX : index % 2 === 0 ? bottomLeftX : bottomTrackRightX,
              index % 2 === 0 ? bottomTrackRightX : bottomLeftX, y);
            if (index + 1 < bottomRows.length) {
              appendSemicircle(points, index % 2 === 0 ? bottomTrackRightX : bottomLeftX,
                y, bottomRows[index + 1], index % 2 === 0 ? "right" : "left");
            }
          });

          append(points, bottomMotif[0]);
          bottomMotif.slice(1).forEach((point) => append(points, point));
          const rawLength = geometryLength(points);
          const paperPoints = rotate ? points.map(([x, y]) =>
            [area.x + area.height - (y - area.y), area.y + x - area.x]) : points;
          routes.push({ points: paperPoints, rawLength });
        }
      }
    }

    if (routes.length === 0) return null;
    const expectedRawLength = targetLength * (type === "curve" ? 1.06 : 1.01);
    routes.sort((first, second) => Math.abs(first.rawLength - expectedRawLength)
      - Math.abs(second.rawLength - expectedRawLength));
    const finalists = routes.slice(0, type === "curve" ? 8 : 1);
    let best = null;
    for (const route of finalists) {
      const curveGeometry = type === "curve"
        ? makeCurveGeometry(route.points, curveLength, parameters.asymmetry, 0)
        : null;
      const measuredLength = curveGeometry ? geometryLength(curveGeometry.points) : route.rawLength;
      const candidate = { ...route, curveGeometry, measuredLength };
      if (!best || Math.abs(candidate.measuredLength - targetLength) < Math.abs(best.measuredLength - targetLength)) {
        best = candidate;
      }
    }

    const vertices = best.points;
    const headings = vertices.slice(1).map((point, index) => {
      const degrees = headingDegrees(vertices[index], point);
      return ((Math.round(degrees / DEGREES_PER_SECTOR) % DIRECTION_SECTORS) + DIRECTION_SECTORS) % DIRECTION_SECTORS;
    });
    const turns = vertices.slice(1, -1)
      .map((point, index) => turnDegrees(vertices[index], point, vertices[index + 2]))
      .filter((angle) => angle >= 0.05);
    return {
      vertices,
      headings,
      turnCount: turns.length,
      directionCount: new Set(headings).size,
      directionSectors: [...new Set(headings)].sort((first, second) => first - second),
      plannedCrossingRoute: true,
      angularCrossingRoute: type === "polyline",
      plannedCrossingCells: rotate ? [2, 6] : [0, 8],
      plannedActualLength: best.measuredLength,
      effectiveWaveHeightMm: waveAmplitude,
      curveLength,
      ...(best.curveGeometry && { curveGeometry: best.curveGeometry }),
      ...(Math.abs(best.measuredLength - targetLength) > Math.max(30, targetLength * 0.08)
        && { plannedLengthExceedsTarget: true }),
    };
  }

  function makePlannedCrossingRoute(targetLength, crossingTarget, attempt, type, parameters) {
    if (crossingTarget < 1) return null;
    if (crossingTarget === 2 && targetLength >= 2400) {
      const longRoute = makeLongDistributedCrossingRoute(targetLength, attempt, type, parameters);
      if (longRoute) return longRoute;
    }
    if (crossingTarget > 1) return makeDistributedCrossingRoute(targetLength, crossingTarget, attempt, type, parameters);

    const source = [
      [45, 100], [150, 100], [205, 100], [240, 135], [240, 210],
      [205, 245], [150, 245], [150, 100], [150, 50], [95, 50], [55, 55],
    ];
    const sourceBounds = pathBounds(source);
    const sourceLength = geometryLength(source);
    const area = drawingArea();
    const padding = Math.min(8, state.minimumSpacing * 0.5);
    const maxScale = Math.min(
      (area.width - padding * 2) / sourceBounds.width,
      (area.height - padding * 2) / sourceBounds.height,
    );
    const random = createRandom(seedForAttempt(state.seed, attempt));
    const scale = targetLength / sourceLength * (0.995 + random() * 0.01);
    if (scale < 0.9 || scale > Math.min(1.52, maxScale)) return null;
    const rotation = Math.floor(random() * 4);
    const reflectX = random() < 0.5 ? -1 : 1;
    const reflectY = random() < 0.5 ? -1 : 1;
    const centerX = (sourceBounds.minX + sourceBounds.maxX) / 2;
    const centerY = (sourceBounds.minY + sourceBounds.maxY) / 2;
    const local = source.map(([x, y]) => {
      const reflectedX = (x - centerX) * scale * reflectX;
      const reflectedY = (y - centerY) * scale * reflectY;
      if (rotation === 1) return [-reflectedY, reflectedX];
      if (rotation === 2) return [-reflectedX, -reflectedY];
      if (rotation === 3) return [reflectedY, -reflectedX];
      return [reflectedX, reflectedY];
    });
    const localBounds = pathBounds(local);
    const offsetRangeX = area.width - localBounds.width - padding * 2;
    const offsetRangeY = area.height - localBounds.height - padding * 2;
    if (offsetRangeX < 0 || offsetRangeY < 0) return null;
    const offsetX = area.x + padding + random() * offsetRangeX - localBounds.minX;
    const offsetY = area.y + padding + random() * offsetRangeY - localBounds.minY;
    const vertices = local.map(([x, y]) => [x + offsetX, y + offsetY]);
    const headings = vertices.slice(1).map((point, index) => {
      const degrees = headingDegrees(vertices[index], point);
      return ((Math.round(degrees / DEGREES_PER_SECTOR) % DIRECTION_SECTORS) + DIRECTION_SECTORS) % DIRECTION_SECTORS;
    });
    const turns = vertices.slice(1, -1)
      .map((point, index) => turnDegrees(vertices[index], point, vertices[index + 2]))
      .filter((angle) => angle >= 0.05);
    return {
      vertices,
      headings,
      turnCount: turns.length,
      directionCount: new Set(headings).size,
      directionSectors: [...new Set(headings)].sort((first, second) => first - second),
      plannedCrossingRoute: true,
    };
  }

  function makeEmergencyCandidate(type, parameters, attempt = 0) {
    const area = drawingArea();
    const start = [area.x + 8, area.y + 8];
    const length = Math.max(1, Math.min(parameters.targetLength, area.width - 16));
    const vertices = [start, [start[0] + length, start[1]]];
    const headings = [0];
    const curveGeometry = type === "curve"
      ? makeCurveGeometry(vertices, parameters.curveLength, parameters.asymmetry, 0)
      : null;
    return {
      type,
      seed: state.seed,
      attempt,
      targetTurnCount: Math.max(3, Math.round((parameters.targetLength * parameters.density) / 100)),
      turnCount: 0,
      headings,
      directionCount: 1,
      directionSectors: [0],
      targetLength: parameters.targetLength,
      requestedAmplitude: parameters.amplitude,
      effectiveAmplitude: 0,
      vertices,
      points: curveGeometry?.points ?? vertices,
      ...(curveGeometry && { curveSegments: curveGeometry.segments, effectiveWaveHeightMm: 0 }),
      parameters: { ...parameters },
    };
  }

  function createCandidate(type, parameters, attempt, strictCrossingSpacing = (parameters.crossingTarget ?? 0) > 0) {
    const random = createRandom(seedForAttempt(state.seed, attempt));
    const targetLength = parameters.targetLength;
    const targetTurnCount = Math.max(3, Math.round((targetLength * parameters.density) / 100));
    const targetAngle = type === "curve" ? 90 : parameters.turnAngle;
    const plannedCrossingRoute = makePlannedCrossingRoute(
      targetLength, parameters.crossingTarget ?? 0, attempt, type, parameters,
    );
    const balancedLongRoute = plannedCrossingRoute
      ? null
      : makeWindingLongRoute(type, parameters, attempt) ?? makeBalancedLongRoute(type, parameters, attempt);
    const reservedRoute = plannedCrossingRoute ?? balancedLongRoute;
    const allocation = reservedRoute
      ? { effectiveAmplitude: parameters.amplitude }
      : makeSegmentLengths(parameters, random, targetTurnCount, targetLength);
    const adjacentRouteDistance = Math.max(state.lineWidth * 2, 12);
    const steeringSpacing = state.minimumSpacing + 12;
    const guide = makeLayoutGuide(random, targetLength, parameters.crossingTarget ?? 0);
    const headings = reservedRoute?.headings
      ?? buildTurnHeadings(targetTurnCount, allocation.lengths, random, targetAngle, parameters.amplitudeVariation,
        steeringSpacing, adjacentRouteDistance, guide, strictCrossingSpacing);
    if (!headings) return null;
    const turnAngles = headings.slice(1)
      .map((heading, index) => turnStepsBetween(headings[index], heading) * DEGREES_PER_SECTOR)
      .filter((angle) => angle > 0);
    const turnCount = reservedRoute?.turnCount ?? turnAngles.length;
    const vertices = reservedRoute?.vertices ?? makeVertices(headings, allocation.lengths);
    const curveGeometry = type === "curve"
      ? balancedLongRoute?.curveGeometry ?? plannedCrossingRoute?.curveGeometry
        ?? makeCurveGeometry(vertices, plannedCrossingRoute?.curveLength ?? parameters.curveLength, parameters.asymmetry,
          reservedRoute ? 0 : parameters.waveHeight)
      : null;
    const points = curveGeometry?.points ?? vertices;

    return {
      type,
      seed: state.seed,
      attempt,
      targetTurnCount,
      turnCount,
      headings,
      directionCount: balancedLongRoute?.directionCount ?? new Set(headings).size,
      directionSectors: balancedLongRoute?.directionSectors ?? [...new Set(headings)].sort((first, second) => first - second),
      targetLength,
      requestedAmplitude: parameters.amplitude,
      effectiveAmplitude: allocation.effectiveAmplitude,
      vertices,
      points,
      ...(curveGeometry && {
        curveSegments: curveGeometry.segments,
        effectiveWaveHeightMm: balancedLongRoute?.waveAmplitude
          ?? plannedCrossingRoute?.effectiveWaveHeightMm
          ?? curveGeometry.effectiveWaveHeightMm,
      }),
      parameters: { ...parameters },
      ...(balancedLongRoute && {
        balancedLongRoute: true,
        sweepHorizontal: balancedLongRoute.sweepHorizontal,
        variedLongRoute: balancedLongRoute.varied,
        angularLongRoute: balancedLongRoute.angular === true,
        windingLongCurve: Boolean(balancedLongRoute.curveGeometry),
      }),
      ...(plannedCrossingRoute && {
        plannedCrossingRoute: true,
        angularCrossingRoute: plannedCrossingRoute.angularCrossingRoute === true,
        plannedCurveLength: plannedCrossingRoute.curveLength,
      }),
    };
  }

  function smoothExistingLayout(layout, parameters, spacingConflicts) {
    const curveGeometry = makeCurveGeometry(layout.vertices, layout.plannedCurveLength ?? parameters.curveLength, parameters.asymmetry,
      layout.balancedLongRoute || layout.plannedCrossingRoute ? 0 : parameters.waveHeight, spacingConflicts);
    return {
      ...layout,
      type: "curve",
      parameters: { ...parameters },
      fixedLayout: true,
      points: curveGeometry.points,
      curveSegments: curveGeometry.segments,
      effectiveWaveHeightMm: layout.windingLongCurve || (layout.type === "curve" && layout.plannedCrossingRoute)
        ? layout.effectiveWaveHeightMm : curveGeometry.effectiveWaveHeightMm,
      ...(layout.balancedLongRoute && { balancedLongRoute: true }),
    };
  }

  function onSegment(start, end, point) {
    return point[0] >= Math.min(start[0], end[0]) - 1e-7
      && point[0] <= Math.max(start[0], end[0]) + 1e-7
      && point[1] >= Math.min(start[1], end[1]) - 1e-7
      && point[1] <= Math.max(start[1], end[1]) + 1e-7;
  }

  function crossProduct(first, second) {
    return first[0] * second[1] - first[1] * second[0];
  }

  function segmentRelation(a, b, c, d) {
    const firstVector = [b[0] - a[0], b[1] - a[1]];
    const secondVector = [d[0] - c[0], d[1] - c[1]];
    const offset = [c[0] - a[0], c[1] - a[1]];
    const denominator = crossProduct(firstVector, secondVector);
    const tolerance = 1e-8;

    if (Math.abs(denominator) > tolerance) {
      const firstAmount = crossProduct(offset, secondVector) / denominator;
      const secondAmount = crossProduct(offset, firstVector) / denominator;
      if (firstAmount < -tolerance || firstAmount > 1 + tolerance
        || secondAmount < -tolerance || secondAmount > 1 + tolerance) return null;
      return {
        kind: "point",
        point: [a[0] + firstAmount * firstVector[0], a[1] + firstAmount * firstVector[1]],
        firstAmount: Math.max(0, Math.min(1, firstAmount)),
        secondAmount: Math.max(0, Math.min(1, secondAmount)),
      };
    }

    if (Math.abs(crossProduct(offset, firstVector)) > tolerance) return null;
    const dominantAxis = Math.abs(firstVector[0]) >= Math.abs(firstVector[1]) ? 0 : 1;
    const firstLengthSquared = firstVector[0] ** 2 + firstVector[1] ** 2;
    if (firstLengthSquared < tolerance) {
      if (distance(a, c) > tolerance) return null;
      return { kind: "touch", point: a, firstAmount: 0, secondAmount: 0 };
    }
    const firstAmountAtC = ((c[0] - a[0]) * firstVector[0] + (c[1] - a[1]) * firstVector[1]) / firstLengthSquared;
    const firstAmountAtD = ((d[0] - a[0]) * firstVector[0] + (d[1] - a[1]) * firstVector[1]) / firstLengthSquared;
    const overlapStart = Math.max(0, Math.min(firstAmountAtC, firstAmountAtD));
    const overlapEnd = Math.min(1, Math.max(firstAmountAtC, firstAmountAtD));
    if (overlapEnd < overlapStart - tolerance) return null;
    const pointAt = (amount) => [a[0] + firstVector[0] * amount, a[1] + firstVector[1] * amount];
    const start = pointAt(overlapStart);
    const end = pointAt(overlapEnd);
    const secondAxisLength = d[dominantAxis] - c[dominantAxis];
    const secondAmount = (start[dominantAxis] - c[dominantAxis]) / (secondAxisLength || 1);
    if (distance(start, end) <= tolerance) {
      return { kind: "touch", point: start, firstAmount: overlapStart, secondAmount };
    }
    const firstAmount = (overlapStart + overlapEnd) / 2;
    const point = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
    const relativeToSecond = [point[0] - c[0], point[1] - c[1]];
    const secondAmountAtMidpoint = Math.max(0, Math.min(1,
      (relativeToSecond[0] * secondVector[0] + relativeToSecond[1] * secondVector[1])
      / (secondVector[0] ** 2 + secondVector[1] ** 2)));
    return {
      kind: "overlap",
      point,
      start,
      end,
      firstAmount,
      secondAmount: secondAmountAtMidpoint,
    };
  }

  function segmentIntersectionPoint(a, b, c, d) {
    return segmentRelation(a, b, c, d)?.point ?? null;
  }

  function pointAtPolylineDistance(points, cumulativeDistances, routeDistance) {
    const clamped = Math.max(0, Math.min(cumulativeDistances.at(-1), routeDistance));
    let low = 0;
    let high = cumulativeDistances.length - 1;
    while (low + 1 < high) {
      const middle = Math.floor((low + high) / 2);
      if (cumulativeDistances[middle] < clamped) low = middle;
      else high = middle;
    }
    const segmentLength = cumulativeDistances[high] - cumulativeDistances[low];
    const progress = segmentLength > 0 ? (clamped - cumulativeDistances[low]) / segmentLength : 0;
    return [
      points[low][0] + (points[high][0] - points[low][0]) * progress,
      points[low][1] + (points[high][1] - points[low][1]) * progress,
    ];
  }

  function vectorAngleDegrees(first, second) {
    const firstLength = Math.hypot(first[0], first[1]);
    const secondLength = Math.hypot(second[0], second[1]);
    if (firstLength < 1e-9 || secondLength < 1e-9) return 180;
    const cosine = Math.max(-1, Math.min(1,
      (first[0] * second[0] + first[1] * second[1]) / (firstLength * secondLength)));
    return Math.acos(cosine) * 180 / Math.PI;
  }

  function measureCrossingDiagnostics(points, cumulativeDistances, crossings) {
    const routeLength = cumulativeDistances.at(-1) ?? 0;
    const sample = 6;
    const diagnostics = crossings.map((event) => {
      const visits = event.routeDistances;
      const accessDistance = Math.min(...visits.flatMap((visit) => [visit, routeLength - visit]));
      if (accessDistance < sample * 3) {
        return { angleDegrees: 0, approachDepartureTurnDegrees: 180, accessDistanceMm: accessDistance };
      }
      const branchVectors = visits.map((visit) => {
        const before = pointAtPolylineDistance(points, cumulativeDistances, visit - sample);
        const after = pointAtPolylineDistance(points, cumulativeDistances, visit + sample);
        return [after[0] - before[0], after[1] - before[1]];
      });
      const cosine = Math.abs(branchVectors[0][0] * branchVectors[1][0] + branchVectors[0][1] * branchVectors[1][1])
        / (Math.hypot(...branchVectors[0]) * Math.hypot(...branchVectors[1]) || 1);
      const angleDegrees = Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI;
      let approachDepartureTurnDegrees = 0;
      for (const visit of visits) {
        const positions = [visit - sample * 3, visit - sample * 2, visit - sample, visit,
          visit + sample, visit + sample * 2, visit + sample * 3];
        const localPoints = positions.map((atDistance) => pointAtPolylineDistance(points, cumulativeDistances, atDistance));
        for (let index = 1; index < localPoints.length - 1; index += 1) {
          const incoming = [localPoints[index][0] - localPoints[index - 1][0], localPoints[index][1] - localPoints[index - 1][1]];
          const outgoing = [localPoints[index + 1][0] - localPoints[index][0], localPoints[index + 1][1] - localPoints[index][1]];
          approachDepartureTurnDegrees = Math.max(approachDepartureTurnDegrees, vectorAngleDegrees(incoming, outgoing));
        }
      }
      return {
        angleDegrees: roundNumber(angleDegrees, 2),
        approachDepartureTurnDegrees: roundNumber(approachDepartureTurnDegrees, 2),
        accessDistanceMm: roundNumber(accessDistance, 2),
      };
    });
    return diagnostics;
  }

  function crossingQualityViolationCount(analysis, crossingTarget) {
    return analysis.crossingDiagnostics.slice(0, crossingTarget).filter((event) => event.angleDegrees < 65
      || event.approachDepartureTurnDegrees > 30
      || event.accessDistanceMm < 18).length;
  }

  function crossingTargetMet(analysis, crossingTarget) {
    return analysis.intersections === crossingTarget
      && crossingQualityViolationCount(analysis, crossingTarget) === 0
      && crossingDistributionViolations(analysis) === 0
      && analysis.contactCount === 0 && analysis.overlapCount === 0 && analysis.junctionCount === 0;
  }

  function crossingGridDistribution(intersectionPoints) {
    const area = drawingArea();
    const cellCounts = Array(9).fill(0);
    for (const [x, y] of intersectionPoints) {
      const column = Math.max(0, Math.min(2, Math.floor((x - area.x) / (area.width / 3))));
      const row = Math.max(0, Math.min(2, Math.floor((y - area.y) / (area.height / 3))));
      cellCounts[row * 3 + column] += 1;
    }
    const rowCounts = [0, 1, 2].map((row) => cellCounts.slice(row * 3, row * 3 + 3)
      .reduce((total, count) => total + count, 0));
    const columnCounts = [0, 1, 2].map((column) => cellCounts[column] + cellCounts[column + 3] + cellCounts[column + 6]);
    return {
      cellCounts,
      rowCounts,
      columnCounts,
      occupiedCellCount: cellCounts.filter((count) => count > 0).length,
    };
  }

  function crossingDistributionViolations(analysis) {
    const distribution = analysis.crossingGrid ?? crossingGridDistribution(analysis.intersectionPoints ?? []);
    const spread = (counts) => Math.max(...counts) - Math.min(...counts);
    return Math.max(0, spread(distribution.cellCounts) - 1)
      + Math.max(0, spread(distribution.rowCounts) - 1)
      + Math.max(0, spread(distribution.columnCounts) - 1);
  }

  function routePassesThrough(points, cumulativeDistances, routeDistance, otherRouteDistance) {
    const routeLength = cumulativeDistances.at(-1);
    const step = Math.min(0.75, routeDistance, routeLength - routeDistance, otherRouteDistance, routeLength - otherRouteDistance);
    if (step < 0.02) return false;
    const before = pointAtPolylineDistance(points, cumulativeDistances, routeDistance - step);
    const after = pointAtPolylineDistance(points, cumulativeDistances, routeDistance + step);
    const otherBefore = pointAtPolylineDistance(points, cumulativeDistances, otherRouteDistance - step);
    const otherAfter = pointAtPolylineDistance(points, cumulativeDistances, otherRouteDistance + step);
    const direction = [otherAfter[0] - otherBefore[0], otherAfter[1] - otherBefore[1]];
    const firstSide = crossProduct(direction, [before[0] - (otherBefore[0] + otherAfter[0]) / 2,
      before[1] - (otherBefore[1] + otherAfter[1]) / 2]);
    const secondSide = crossProduct(direction, [after[0] - (otherBefore[0] + otherAfter[0]) / 2,
      after[1] - (otherBefore[1] + otherAfter[1]) / 2]);
    return firstSide * secondSide < -1e-8;
  }

  function closestPointOnSegment(point, start, end) {
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const lengthSquared = dx * dx + dy * dy;
    const projection = lengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared));
    return [start[0] + projection * dx, start[1] + projection * dy];
  }

  function closestSegments(firstStart, firstEnd, secondStart, secondEnd) {
    const relation = segmentRelation(firstStart, firstEnd, secondStart, secondEnd);
    if (relation) {
      return {
        firstPoint: relation.point,
        secondPoint: relation.point,
        firstAmount: relation.firstAmount,
        secondAmount: relation.secondAmount,
        distance: 0,
        midpoint: relation.point,
      };
    }
    const project = (point, start, end) => {
      const dx = end[0] - start[0];
      const dy = end[1] - start[1];
      const lengthSquared = dx * dx + dy * dy;
      return lengthSquared === 0 ? 0 : Math.max(0, Math.min(1,
        ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared));
    };
    const options = [
      { firstPoint: firstStart, secondPoint: closestPointOnSegment(firstStart, secondStart, secondEnd), firstAmount: 0 },
      { firstPoint: firstEnd, secondPoint: closestPointOnSegment(firstEnd, secondStart, secondEnd), firstAmount: 1 },
      { firstPoint: closestPointOnSegment(secondStart, firstStart, firstEnd), secondPoint: secondStart, secondAmount: 0 },
      { firstPoint: closestPointOnSegment(secondEnd, firstStart, firstEnd), secondPoint: secondEnd, secondAmount: 1 },
    ];
    for (const option of options) {
      option.firstAmount ??= project(option.firstPoint, firstStart, firstEnd);
      option.secondAmount ??= project(option.secondPoint, secondStart, secondEnd);
      option.distance = distance(option.firstPoint, option.secondPoint);
      option.midpoint = [(option.firstPoint[0] + option.secondPoint[0]) / 2,
        (option.firstPoint[1] + option.secondPoint[1]) / 2];
    }
    let nearest = options[0];
    for (let index = 1; index < options.length; index += 1) {
      const candidateDistance = options[index].distance;
      if (candidateDistance < nearest.distance) {
        nearest = options[index];
      }
    }
    return nearest;
  }

  function analyzeGeometry(points, minimumSpacing, adjacentRouteDistance, crossingTarget = 0) {
    const candidateEvents = [];
    const overlapEvents = [];
    let minimumDistance = Infinity;
    const conflictPoints = [];
    const recordSpacing = ({ distance: clearance, midpoint }) => {
      minimumDistance = Math.min(minimumDistance, clearance);
      if (clearance < minimumSpacing - 1e-7 && conflictPoints.length < 10
        && conflictPoints.every((known) => distance(known, midpoint) > 8)) {
        conflictPoints.push(midpoint);
      }
    };
    const cumulativeDistances = [0];
    const segmentBounds = [];
    for (let index = 1; index < points.length; index += 1) {
      const [startX, startY] = points[index - 1];
      const [endX, endY] = points[index];
      cumulativeDistances.push(cumulativeDistances[index - 1] + Math.hypot(endX - startX, endY - startY));
      segmentBounds.push([Math.min(startX, endX), Math.max(startX, endX), Math.min(startY, endY), Math.max(startY, endY)]);
    }

    for (let index = 1; index < points.length - 1; index += 1) {
      const relation = segmentRelation(points[index - 1], points[index], points[index], points[index + 1]);
      if (relation?.kind !== "overlap") continue;
      const firstLength = cumulativeDistances[index] - cumulativeDistances[index - 1];
      const secondLength = cumulativeDistances[index + 1] - cumulativeDistances[index];
      overlapEvents.push({
        point: relation.point,
        routeDistances: [
          cumulativeDistances[index - 1] + firstLength * relation.firstAmount,
          cumulativeDistances[index] + secondLength * relation.secondAmount,
        ],
        pairs: new Set([`${index - 1}:${index}`]),
      });
      recordSpacing({ distance: 0, midpoint: relation.point });
    }

    for (let firstIndex = 0; firstIndex < points.length - 1; firstIndex += 1) {
      const firstStart = points[firstIndex];
      const firstEnd = points[firstIndex + 1];
      const [minX, maxX, minY, maxY] = segmentBounds[firstIndex];
      for (let secondIndex = firstIndex + 2; secondIndex < points.length - 1; secondIndex += 1) {
        const [otherMinX, otherMaxX, otherMinY, otherMaxY] = segmentBounds[secondIndex];
        const epsilon = 1e-7;
        if (otherMinX > maxX + epsilon || otherMaxX < minX - epsilon
          || otherMinY > maxY + epsilon || otherMaxY < minY - epsilon) continue;
        const secondStart = points[secondIndex];
        const secondEnd = points[secondIndex + 1];
        const relation = segmentRelation(firstStart, firstEnd, secondStart, secondEnd);
        if (!relation) continue;
        const firstSegmentLength = cumulativeDistances[firstIndex + 1] - cumulativeDistances[firstIndex];
        const secondSegmentLength = cumulativeDistances[secondIndex + 1] - cumulativeDistances[secondIndex];
        const event = {
          point: relation.point,
          routeDistances: [
            cumulativeDistances[firstIndex] + relation.firstAmount * firstSegmentLength,
            cumulativeDistances[secondIndex] + relation.secondAmount * secondSegmentLength,
          ],
          pairs: new Set([`${firstIndex}:${secondIndex}`]),
        };
        if (relation.kind === "overlap") {
          const existing = overlapEvents.find((known) => distance(known.point, event.point) <= 0.02
            && Math.abs(known.routeDistances[0] - event.routeDistances[0]) <= 0.02
            && Math.abs(known.routeDistances[1] - event.routeDistances[1]) <= 0.02);
          if (existing) existing.pairs.add(`${firstIndex}:${secondIndex}`);
          else overlapEvents.push(event);
          continue;
        }
        const existing = candidateEvents.find((known) => distance(known.point, event.point) <= 0.02
          && Math.abs(known.routeDistances[0] - event.routeDistances[0]) <= 0.02
          && Math.abs(known.routeDistances[1] - event.routeDistances[1]) <= 0.02);
        if (existing) existing.pairs.add(`${firstIndex}:${secondIndex}`);
        else candidateEvents.push(event);
      }
    }

    const crossings = [];
    const contacts = [];
    for (const event of candidateEvents) {
      const [firstDistance, secondDistance] = event.routeDistances;
      const crosses = routePassesThrough(points, cumulativeDistances, firstDistance, secondDistance)
        && routePassesThrough(points, cumulativeDistances, secondDistance, firstDistance);
      (crosses ? crossings : contacts).push(event);
    }
    crossings.sort((first, second) => first.routeDistances[0] - second.routeDistances[0]);
    const crossingDiagnostics = measureCrossingDiagnostics(points, cumulativeDistances, crossings);
    const crossingGrid = crossingGridDistribution(crossings.map((event) => event.point));
    const spacingExceptions = crossings.slice(0, crossingTarget).map((event, index) => {
      const { angleDegrees, approachDepartureTurnDegrees } = crossingDiagnostics[index];
      // At an oblique crossing, perpendicular clearance grows more slowly than arc length.
      const angle = Math.max(65, angleDegrees - approachDepartureTurnDegrees) * Math.PI / 180;
      const radius = Math.max(state.lineWidth * 2, minimumSpacing / Math.sin(angle));
      return { routeDistances: event.routeDistances, radius };
    });

    let junctionCount = 0;
    const junctionEvents = new Set();
    for (let firstIndex = 0; firstIndex < crossings.length; firstIndex += 1) {
      for (let secondIndex = firstIndex + 1; secondIndex < crossings.length; secondIndex += 1) {
        const first = crossings[firstIndex];
        const second = crossings[secondIndex];
        const sharesRouteVisit = first.routeDistances.some((firstDistance) =>
          second.routeDistances.some((secondDistance) => Math.abs(firstDistance - secondDistance) <= 0.02));
        if (sharesRouteVisit && distance(first.point, second.point) <= 0.02) {
          junctionEvents.add(firstIndex);
          junctionEvents.add(secondIndex);
        }
      }
    }
    if (junctionEvents.size > 0) junctionCount = 1;

    for (let firstIndex = 0; firstIndex < points.length - 1; firstIndex += 1) {
      const firstStart = points[firstIndex];
      const firstEnd = points[firstIndex + 1];
      const [minX, maxX, minY, maxY] = segmentBounds[firstIndex];
      for (let secondIndex = firstIndex + 2; secondIndex < points.length - 1; secondIndex += 1) {
        const interveningRouteDistance = cumulativeDistances[secondIndex] - cumulativeDistances[firstIndex + 1];
        if (interveningRouteDistance < adjacentRouteDistance) continue;
        const [otherMinX, otherMaxX, otherMinY, otherMaxY] = segmentBounds[secondIndex];
        const gapX = Math.max(0, otherMinX - maxX, minX - otherMaxX);
        const gapY = Math.max(0, otherMinY - maxY, minY - otherMaxY);
        if (gapX * gapX + gapY * gapY >= minimumDistance * minimumDistance) continue;
        const secondStart = points[secondIndex];
        const secondEnd = points[secondIndex + 1];
        const firstRouteStart = cumulativeDistances[firstIndex];
        const secondRouteStart = cumulativeDistances[secondIndex];
        const eligibleCrossings = spacingExceptions.filter(({ routeDistances: [firstVisit, secondVisit], radius }) => {
          return firstRouteStart <= firstVisit + radius
            && cumulativeDistances[firstIndex + 1] >= firstVisit - radius
            && secondRouteStart <= secondVisit + radius
            && cumulativeDistances[secondIndex + 1] >= secondVisit - radius;
        });
        if (eligibleCrossings.length === 0) {
          recordSpacing(closestSegments(firstStart, firstEnd, secondStart, secondEnd));
          continue;
        }
        const firstSegmentLength = cumulativeDistances[firstIndex + 1] - firstRouteStart;
        const secondSegmentLength = cumulativeDistances[secondIndex + 1] - secondRouteStart;
        const firstCuts = [0, 1];
        const secondCuts = [0, 1];
        eligibleCrossings.forEach(({ routeDistances: [firstVisit, secondVisit], radius }) => {
          for (const [cuts, routeStart, routeLength, visit] of [
            [firstCuts, firstRouteStart, firstSegmentLength, firstVisit],
            [secondCuts, secondRouteStart, secondSegmentLength, secondVisit],
          ]) {
            const start = Math.max(routeStart, visit - radius);
            const end = Math.min(routeStart + routeLength, visit + radius);
            if (end <= start) continue;
            cuts.push((start - routeStart) / routeLength, (end - routeStart) / routeLength);
          }
        });
        const uniqueCuts = (cuts) => [...new Set(cuts)].sort((first, second) => first - second);
        const firstIntervals = uniqueCuts(firstCuts);
        const secondIntervals = uniqueCuts(secondCuts);
        for (let firstPart = 1; firstPart < firstIntervals.length; firstPart += 1) {
          const firstFrom = firstIntervals[firstPart - 1];
          const firstTo = firstIntervals[firstPart];
          if (firstTo - firstFrom <= 1e-10) continue;
          const firstMiddle = firstRouteStart + (firstFrom + firstTo) * firstSegmentLength / 2;
          const firstPartStart = [
            firstStart[0] + (firstEnd[0] - firstStart[0]) * firstFrom,
            firstStart[1] + (firstEnd[1] - firstStart[1]) * firstFrom,
          ];
          const firstPartEnd = [
            firstStart[0] + (firstEnd[0] - firstStart[0]) * firstTo,
            firstStart[1] + (firstEnd[1] - firstStart[1]) * firstTo,
          ];
          for (let secondPart = 1; secondPart < secondIntervals.length; secondPart += 1) {
            const secondFrom = secondIntervals[secondPart - 1];
            const secondTo = secondIntervals[secondPart];
            if (secondTo - secondFrom <= 1e-10) continue;
            const secondMiddle = secondRouteStart + (secondFrom + secondTo) * secondSegmentLength / 2;
            const isExempt = eligibleCrossings.some((event) =>
              Math.abs(firstMiddle - event.routeDistances[0]) <= event.radius
              && Math.abs(secondMiddle - event.routeDistances[1]) <= event.radius);
            if (isExempt) continue;
            const secondPartStart = [
              secondStart[0] + (secondEnd[0] - secondStart[0]) * secondFrom,
              secondStart[1] + (secondEnd[1] - secondStart[1]) * secondFrom,
            ];
            const secondPartEnd = [
              secondStart[0] + (secondEnd[0] - secondStart[0]) * secondTo,
              secondStart[1] + (secondEnd[1] - secondStart[1]) * secondTo,
            ];
            recordSpacing(closestSegments(firstPartStart, firstPartEnd, secondPartStart, secondPartEnd));
          }
        }
      }
    }

    if (Math.abs(minimumDistance - minimumSpacing) < 1e-7) minimumDistance = minimumSpacing;
    const crossingPoints = crossings.map((event) => event.point);
    const crossingSegmentPairs = new Set(crossings.flatMap((event) => [...event.pairs]));
    return {
      intersections: crossings.length,
      crossingEvents: crossings.map((event) => ({ point: event.point, routeDistances: event.routeDistances })),
      crossingDiagnostics,
      crossingGrid,
      intersectionPoints: crossingPoints,
      crossingSegmentPairs,
      contactCount: contacts.length,
      contactPoints: contacts.map((event) => event.point),
      overlapCount: overlapEvents.length,
      overlapPoints: overlapEvents.map((event) => event.point),
      junctionCount,
      minimumDistance,
      conflictPoints,
    };
  }

  function paperOffset(bounds, start, centered) {
    const area = drawingArea();
    if (centered) {
      return {
        x: area.x + (area.width - bounds.width) / 2 - bounds.minX,
        y: area.y + (area.height - bounds.height) / 2 - bounds.minY,
      };
    }
    const startInset = Math.min(18, Math.max(8, state.paper.margin * 0.7), area.width / 4, area.height / 4);
    return {
      x: Math.max(area.x + startInset - start[0], area.x - bounds.minX),
      y: Math.max(area.y + startInset - start[1], area.y - bounds.minY),
    };
  }

  function translateToPaper(candidate, sharedOffset = null) {
    const bounds = pathBounds(candidate.points);
    const availableWidth = state.paper.width - state.paper.margin * 2;
    const availableHeight = state.paper.height - state.paper.margin * 2;
    const fits = bounds.width <= availableWidth && bounds.height <= availableHeight;
    const { x: offsetX, y: offsetY } = sharedOffset ?? paperOffset(bounds, candidate.points[0], candidate.variedLongRoute);
    const translate = ([x, y]) => [roundNumber(x + offsetX, 3), roundNumber(y + offsetY, 3)];
    const points = candidate.points.map(translate);
    const vertices = candidate.vertices.map(translate);
    const curveSegments = candidate.curveSegments?.map((segment) => ({
      ...segment,
      controlPoints: segment.controlPoints.map(([x, y]) => candidate.windingLongCurve
        ? [x + offsetX, y + offsetY]
        : translate([x, y])),
    }));
    const translatedBounds = pathBounds(points);
    const withinPage = translatedBounds.minX >= state.paper.margin
      && translatedBounds.maxX <= state.paper.width - state.paper.margin
      && translatedBounds.minY >= state.paper.margin
      && translatedBounds.maxY <= state.paper.height - state.paper.margin;
    const adjacentRouteDistance = routeSpacingExclusion(candidate.type);
    // The control vertices provide a fast candidate estimate; final geometry is measured after selection.
    // Score the same centerline that the user will preview and export. Spline
    // overshoot and inserted S bends can create close passes between guide points.
    const analysis = analyzeGeometry(points, state.minimumSpacing, adjacentRouteDistance, candidate.parameters.crossingTarget ?? 0);
    const sampleDistancesMm = [0];
    for (let index = 1; index < points.length; index += 1) {
      sampleDistancesMm.push(sampleDistancesMm[index - 1] + distance(points[index - 1], points[index]));
    }

    return {
      ...candidate,
      points,
      vertices,
      ...(curveSegments && { curveSegments }),
      bounds: translatedBounds,
      fits: fits && withinPage,
      analysis,
      coverage: measureCoverage(points),
      actualLength: geometryLength(points),
      ...(candidate.type === "curve" && {
        curveDiagnostics: {
          ...measureCurveShape(points, sampleDistancesMm),
          continuity: measureCurveContinuity(curveSegments ?? []),
        },
      }),
      issues: [],
    };
  }

  function scoreCandidate(candidate) {
    const parameters = candidate.parameters;
    const coverage = candidate.coverage ?? measureCoverage(candidate.points);
    const spacingOkay = !Number.isFinite(candidate.analysis.minimumDistance)
      || candidate.analysis.minimumDistance >= state.minimumSpacing;
    const crossingCount = candidate.analysis.intersections;
    const crossingTarget = parameters.crossingTarget ?? 0;
    const crossingDifference = Math.abs(crossingCount - crossingTarget);
    const crossingQualityOkay = crossingQualityViolationCount(candidate.analysis, crossingTarget) === 0;
    const crossingDistributionOkay = crossingDistributionViolations(candidate.analysis) === 0;
    const noOverlaps = (candidate.analysis.overlapCount ?? 0) === 0;
    const noContacts = (candidate.analysis.contactCount ?? 0) === 0;
    const noJunctions = (candidate.analysis.junctionCount ?? 0) === 0;
    const inBounds = candidate.fits && coverage.outsideLength <= 0.01;
    const constraintFailures = [
      crossingDifference > 0,
      !crossingQualityOkay,
      !crossingDistributionOkay,
      !noOverlaps,
      !noContacts,
      !noJunctions,
      !spacingOkay,
      !inBounds,
    ].filter(Boolean).length;
    const area = drawingArea();
    const spreadScore = Math.min(1, candidate.bounds.width / area.width) * 24
      + Math.min(1, candidate.bounds.height / area.height) * 24
      + coverage.count * 45
      + coverage.lengths.reduce((total, length) => total + Math.min(length / (coverage.minimumMm * 3), 1), 0) * 12;
    const completeCoverageBonus = coverage.count === 9 ? 80 : 0;
    const gridBalancePenalty = coverage.meanAbsoluteError * 2600
      + Math.max(0, coverage.maximumCellShare - coverage.targetShare) * 2800
      + coverage.fineMeanAbsoluteError * 700
      + Math.max(0, coverage.maximumFineCellShare - 1 / 36) * 550;
    const clearance = candidate.analysis.minimumDistance - state.minimumSpacing;
    const spacingScore = Number.isFinite(clearance)
      ? clearance >= 0
        ? 40 + Math.min(24, clearance) * 1.2
        : -1600 - Math.min(600, Math.abs(clearance) * 260)
      : 40;
    const density = candidate.actualLength > 0 ? candidate.turnCount / candidate.actualLength * 100 : 0;
    const signedTurns = candidate.headings.slice(1).map((heading, index) => {
      const difference = (heading - candidate.headings[index] + DIRECTION_SECTORS) % DIRECTION_SECTORS;
      return difference > DIRECTION_SECTORS / 2 ? difference - DIRECTION_SECTORS : difference;
    });
    const turnVariety = new Set(signedTurns).size;
    const anglePreference = candidate.angularLongRoute
      ? candidate.points.slice(1, -1).reduce((sum, point, index) =>
        sum + Math.abs(turnDegrees(candidate.points[index], point, candidate.points[index + 2]) - parameters.turnAngle), 0)
        / Math.max(1, candidate.points.length - 2)
      : 0;
    const lengthDifference = Math.abs(candidate.actualLength - parameters.targetLength);
    const lowCurvatureRun = candidate.type === "curve"
      ? candidate.curveDiagnostics?.maximumLowCurvatureRunMm ?? 0
      : 0;
    const lowCurvaturePenalty = Math.max(0, lowCurvatureRun - 9) * 120;
    const distributedCrossings = candidate.plannedCrossingRoute && crossingTarget > 1;
    const lengthPenaltyRate = distributedCrossings ? 1.25 : 0.3;
    const excessLengthPenalty = distributedCrossings
      ? Math.max(0, lengthDifference - Math.max(30, parameters.targetLength * 0.08)) * 6 : 0;
    const continuity = candidate.curveDiagnostics?.continuity;
    const curveShapePenalty = continuity
      ? Math.max(0, continuity.maximumJoinPositionGapMm - 0.01) * 5000
        + Math.max(0, continuity.maximumTangentMismatchDegrees - 0.5) * 100
        + Math.max(0, continuity.maximumCurvatureJumpPerMm - 0.001) * 1000
        + continuity.degenerateJoinCount * 1000
      : 0;
    return -constraintFailures * 100000
      - crossingDifference * 10000
      - crossingDistributionViolations(candidate.analysis) * 20000
      - (candidate.analysis.overlapCount ?? 0) * 1000
      - (candidate.analysis.contactCount ?? 0) * 500
      - (candidate.analysis.junctionCount ?? 0) * 1000
      - (Number.isFinite(clearance) ? Math.max(0, -clearance) * 100 : 0)
      - coverage.outsideLength * 200
      + (candidate.fits ? 900 : -450)
      + (spacingOkay ? 45 : 0)
      + candidate.directionCount * 4
      + turnVariety * 2
      + spreadScore
      + completeCoverageBonus
      + spacingScore
      - gridBalancePenalty
      - Math.abs(density - parameters.density) * (candidate.angularLongRoute ? 72 : 26)
      - anglePreference * 0.8
      - Math.max(0, lengthDifference - parameters.targetLength * 0.025) * lengthPenaltyRate
      - excessLengthPenalty
      - lowCurvaturePenalty
      - curveShapePenalty;
  }

  function routeSpacingExclusion(type) {
    return Math.max(state.lineWidth * 2, state.minimumSpacing * 1.25);
  }

  function measureFinalGeometry(path) {
    path.points = path.points.map(([x, y]) => [roundNumber(x, 3), roundNumber(y, 3)]);
    path.analysis = analyzeGeometry(path.points, state.minimumSpacing, routeSpacingExclusion(path.type), path.parameters.crossingTarget ?? 0);
    path.actualLength = geometryLength(path.points);
    path.sampleDistancesMm = [0];
    for (let index = 1; index < path.points.length; index += 1) {
      path.sampleDistancesMm.push(path.sampleDistancesMm[index - 1] + distance(path.points[index - 1], path.points[index]));
    }
    if (path.type === "curve") {
      const shape = measureCurveShape(path.points, path.sampleDistancesMm);
      path.turnCount = shape.turnCount;
      path.curveDiagnostics = {
        ...shape,
        continuity: measureCurveContinuity(path.curveSegments ?? []),
      };
    }
    path.bounds = pathBounds(path.points);
    const area = drawingArea();
    path.fits = path.bounds.minX >= area.x && path.bounds.maxX <= area.x + area.width
      && path.bounds.minY >= area.y && path.bounds.maxY <= area.y + area.height;
    path.coverage = measureCoverage(path.points);
    return path;
  }

  function measureCurveShape(points, cumulativeDistances) {
    // Uniform arc-length spacing makes the three-point curvature estimate stable
    // across adaptive Bézier samples with different segment lengths.
    const uniform = resamplePolyline(points, cumulativeDistances);
    points = uniform.points;
    cumulativeDistances = uniform.distances;
    const curvatureSamples = [];
    let flatRun = 0;
    let maximumLowCurvatureRun = 0;
    let previousDistance = 0;
    const lowCurvatureThreshold = 1 / 180;
    const countCurvatureThreshold = 1 / 500;
    let activeTurnSign = 0;
    let turnCount = 0;

    for (let index = 1; index < points.length - 1; index += 1) {
      const first = points[index - 1];
      const middle = points[index];
      const last = points[index + 1];
      const firstLength = distance(first, middle);
      const secondLength = distance(middle, last);
      const chordLength = distance(first, last);
      const cross = (middle[0] - first[0]) * (last[1] - first[1])
        - (middle[1] - first[1]) * (last[0] - first[0]);
      const signedCurvature = firstLength * secondLength * chordLength > 1e-9
        ? 2 * cross / (firstLength * secondLength * chordLength)
        : 0;
      const atDistance = cumulativeDistances[index];
      const sampleLength = Math.max(0, atDistance - previousDistance);
      previousDistance = atDistance;
      curvatureSamples.push({ distanceMm: atDistance, signedCurvaturePerMm: signedCurvature });

      if (Math.abs(signedCurvature) < lowCurvatureThreshold) {
        flatRun += sampleLength;
        maximumLowCurvatureRun = Math.max(maximumLowCurvatureRun, flatRun);
      } else {
        flatRun = 0;
      }
      if (Math.abs(signedCurvature) >= countCurvatureThreshold) {
        const sign = Math.sign(signedCurvature);
        if (activeTurnSign && sign !== activeTurnSign) turnCount += 1;
        activeTurnSign = sign;
      }
    }

    return {
      turnCount,
      lowCurvatureThresholdPerMm: lowCurvatureThreshold,
      maximumLowCurvatureRunMm: roundNumber(maximumLowCurvatureRun, 2),
      curvatureSamples,
    };
  }

  function bezierEndpointCurvature(controlPoints, atEnd) {
    const [p0, p1, p2, p3] = controlPoints;
    const derivative = atEnd
      ? [3 * (p3[0] - p2[0]), 3 * (p3[1] - p2[1])]
      : [3 * (p1[0] - p0[0]), 3 * (p1[1] - p0[1])];
    const secondDerivative = atEnd
      ? [6 * (p3[0] - 2 * p2[0] + p1[0]), 6 * (p3[1] - 2 * p2[1] + p1[1])]
      : [6 * (p2[0] - 2 * p1[0] + p0[0]), 6 * (p2[1] - 2 * p1[1] + p0[1])];
    const speed = Math.hypot(derivative[0], derivative[1]);
    if (speed < 1e-9) return { derivative, curvature: null };
    return {
      derivative,
      curvature: (derivative[0] * secondDerivative[1] - derivative[1] * secondDerivative[0]) / speed ** 3,
    };
  }

  function measureCurveContinuity(segments) {
    const result = {
      maximumJoinPositionGapMm: 0,
      maximumTangentMismatchDegrees: 0,
      maximumCurvatureJumpPerMm: 0,
      degenerateJoinCount: 0,
    };
    for (let index = 0; index < segments.length - 1; index += 1) {
      const firstControls = segments[index].controlPoints;
      const secondControls = segments[index + 1].controlPoints;
      const first = bezierEndpointCurvature(firstControls, true);
      const second = bezierEndpointCurvature(secondControls, false);
      result.maximumJoinPositionGapMm = Math.max(result.maximumJoinPositionGapMm, distance(firstControls[3], secondControls[0]));
      const firstSpeed = Math.hypot(...first.derivative);
      const secondSpeed = Math.hypot(...second.derivative);
      if (firstSpeed < 1e-9 || secondSpeed < 1e-9 || first.curvature === null || second.curvature === null) {
        result.degenerateJoinCount += 1;
        continue;
      }
      const cosine = Math.max(-1, Math.min(1,
        (first.derivative[0] * second.derivative[0] + first.derivative[1] * second.derivative[1]) / (firstSpeed * secondSpeed)));
      result.maximumTangentMismatchDegrees = Math.max(result.maximumTangentMismatchDegrees, Math.acos(cosine) * 180 / Math.PI);
      result.maximumCurvatureJumpPerMm = Math.max(result.maximumCurvatureJumpPerMm, Math.abs(first.curvature - second.curvature));
    }
    return {
      maximumJoinPositionGapMm: roundNumber(result.maximumJoinPositionGapMm, 6),
      maximumTangentMismatchDegrees: roundNumber(result.maximumTangentMismatchDegrees, 6),
      maximumCurvatureJumpPerMm: roundNumber(result.maximumCurvatureJumpPerMm, 7),
      degenerateJoinCount: result.degenerateJoinCount,
    };
  }

  function candidateConstraintMetrics(candidate) {
    const coverage = candidate.coverage ?? measureCoverage(candidate.points);
    const analysis = candidate.analysis;
    const crossingDifference = Math.abs((analysis?.intersections ?? 0) - (candidate.parameters.crossingTarget ?? 0));
    const crossingQualityViolations = crossingQualityViolationCount(analysis, candidate.parameters.crossingTarget ?? 0);
    const overlapCount = analysis?.overlapCount ?? 0;
    const contactCount = analysis?.contactCount ?? 0;
    const junctionCount = analysis?.junctionCount ?? 0;
    const spacingDeficit = Number.isFinite(analysis?.minimumDistance)
      ? Math.max(0, state.minimumSpacing - analysis.minimumDistance)
      : 0;
    const outsideLength = coverage.outsideLength ?? 0;
    return {
      crossingTargetMissed: Number(crossingDifference > 0),
      eventViolations: crossingDifference + crossingQualityViolations
        + crossingDistributionViolations(analysis) + overlapCount + contactCount + junctionCount,
      spacingSeverity: spacingDeficit / Math.max(1, state.minimumSpacing),
      boundarySeverity: Number(!candidate.fits) + outsideLength / Math.max(1, Math.min(state.paper.width, state.paper.height)),
    };
  }

  function longRoutePreference(path) {
    if (!path.variedLongRoute || path.coverage.count !== 9
      || Math.abs(path.actualLength - path.targetLength) > path.targetLength * 0.025) return 0;
    if (path.angularLongRoute || path.windingLongCurve) return 3;
    const turnCount = path.curveDiagnostics?.turnCount ?? path.turnCount;
    const densityTolerance = Math.max(1, path.parameters.density * 0.25);
    if (Math.abs(turnCount / path.actualLength * 100 - path.parameters.density) > densityTolerance) return 0;
    const peakShareLimit = path.coverage.targetShare * (path.parameters.crossingTarget === 1 ? 1.8 : 1.4);
    if (path.coverage.maximumCellShare > peakShareLimit) return 0;
    return path.sweepHorizontal === ((state.seed & 1) === 1) ? 2 : 1;
  }

  function compareRankedCandidates(first, second) {
    const pathsFor = (candidate) => candidate.curve && candidate.polyline
      ? [candidate.curve, candidate.polyline]
      : [candidate];
    const rank = (candidate) => pathsFor(candidate).reduce((total, path) => {
      const metrics = candidateConstraintMetrics(path);
      return {
        crossingTargetMissed: total.crossingTargetMissed + metrics.crossingTargetMissed,
        eventViolations: total.eventViolations + metrics.eventViolations,
        spacingSeverity: total.spacingSeverity + metrics.spacingSeverity,
        boundarySeverity: total.boundarySeverity + metrics.boundarySeverity,
      };
    }, { crossingTargetMissed: 0, eventViolations: 0, spacingSeverity: 0, boundarySeverity: 0 });
    const firstRank = rank(first.candidate);
    const secondRank = rank(second.candidate);
    if (firstRank.crossingTargetMissed !== secondRank.crossingTargetMissed) {
      return firstRank.crossingTargetMissed - secondRank.crossingTargetMissed;
    }
    if (firstRank.eventViolations !== secondRank.eventViolations) return firstRank.eventViolations - secondRank.eventViolations;
    if (Math.abs(firstRank.spacingSeverity - secondRank.spacingSeverity) > 1e-9) {
      return firstRank.spacingSeverity - secondRank.spacingSeverity;
    }
    if (Math.abs(firstRank.boundarySeverity - secondRank.boundarySeverity) > 1e-9) {
      return firstRank.boundarySeverity - secondRank.boundarySeverity;
    }
    if (firstRank.eventViolations === 0 && firstRank.spacingSeverity === 0 && firstRank.boundarySeverity === 0) {
      const firstPreference = pathsFor(first.candidate).reduce((sum, path) => sum + longRoutePreference(path), 0);
      const secondPreference = pathsFor(second.candidate).reduce((sum, path) => sum + longRoutePreference(path), 0);
      if (firstPreference !== secondPreference) return secondPreference - firstPreference;
    }
    return second.score - first.score;
  }

  function retainTopCandidates(shortlist, candidate, score, capacity = 8) {
    shortlist.push({ candidate, score });
    shortlist.sort(compareRankedCandidates);
    if (shortlist.length > capacity) shortlist.pop();
  }

  function layoutAttempts(types, fullSearch) {
    const previousAttempts = fullSearch ? [] : types
      .map((type) => state.paths[type])
      .filter((path) => path?.seed === state.seed)
      .map((path) => path.attempt);
    // A wider pool is needed because a curve can bow into the gap between two
    // otherwise safe guide segments. Reserve twice as many attempts for reflow.
    const longestTarget = Math.max(0, ...types.map((type) => state.parameters[type].targetLength));
    const requestedCrossings = Math.max(0, ...types.map((type) => state.parameters[type].crossingTarget ?? 0));
    const count = longestTarget >= 2400
      ? requestedCrossings > 0 ? fullSearch ? 96 : 48 : fullSearch ? 96 : 48
      : requestedCrossings > 0 ? fullSearch ? 512 : 336 : fullSearch ? 336 : longestTarget >= 1200 ? 252 : 168;
    return [...new Set([...previousAttempts, ...Array.from({ length: count }, (_, index) => index)])];
  }

  function layoutContinuity(type, attempt, fullSearch) {
    const previous = state.paths[type];
    return !fullSearch && previous?.seed === state.seed && previous.attempt === attempt ? 44 : 0;
  }

  function candidateAttempts(types, fullSearch) {
    const attempts = layoutAttempts(types, fullSearch);
    const longestTarget = Math.max(0, ...types.map((type) => state.parameters[type].targetLength));
    if (longestTarget >= 2400) {
      const multiCrossing = types.some((type) => (state.parameters[type].crossingTarget ?? 0) > 1);
      return attempts.slice(0, multiCrossing ? (fullSearch ? 40 : 24) : (fullSearch ? 24 : 16));
    }
    return attempts;
  }

  function finishCandidate(candidate) {
    if (candidate.type === "polyline") return measureFinalGeometry(simplifyPolyline(candidate, candidate.parameters));
    const curve = measureFinalGeometry(candidate);
    if (curve.analysis.minimumDistance >= state.minimumSpacing || curve.analysis.conflictPoints.length === 0) return curve;

    const refined = measureFinalGeometry(smoothExistingLayout(curve, curve.parameters, curve.analysis.conflictPoints));
    const originalRank = { candidate: curve, score: scoreCandidate(curve) };
    const refinedRank = { candidate: refined, score: scoreCandidate(refined) };
    return refined.analysis.minimumDistance > curve.analysis.minimumDistance
      && compareRankedCandidates(refinedRank, originalRank) < 0 ? refined : curve;
  }

  function buildPath(type, fullSearch) {
    const shortlist = [];
    const capacity = (state.parameters[type].crossingTarget ?? 0) > 0 ? 24 : 12;

    for (const attempt of candidateAttempts([type], fullSearch)) {
      const rawCandidate = createCandidate(type, state.parameters[type], attempt);
      if (!rawCandidate) continue;
      const candidate = translateToPaper(rawCandidate);
      retainTopCandidates(shortlist, candidate, scoreCandidate(candidate) + layoutContinuity(type, attempt, fullSearch), capacity);
    }

    if (shortlist.length === 0 && (state.parameters[type].crossingTarget ?? 0) > 0) {
      for (const attempt of layoutAttempts([type], fullSearch)) {
        const rawCandidate = createCandidate(type, state.parameters[type], attempt, false);
        if (!rawCandidate) continue;
        const candidate = translateToPaper(rawCandidate);
        retainTopCandidates(shortlist, candidate, scoreCandidate(candidate), capacity);
      }
    }

    let best = null;
    for (const { candidate: base } of shortlist) {
      const candidate = finishCandidate(base);
      const score = scoreCandidate(candidate) + layoutContinuity(type, candidate.attempt, fullSearch);
      const ranked = { candidate, score };
      if (!best || compareRankedCandidates(ranked, best) < 0) {
        best = ranked;
      }
    }
    return best?.candidate ?? finishCandidate(translateToPaper(makeEmergencyCandidate(type, state.parameters[type])));
  }

  function buildPairedPaths(fullSearch) {
    const shortlist = [];
    const { curve, polyline } = state.parameters;
    if ([curve, polyline].some((parameters) =>
      parameters.targetLength >= 2400 && (parameters.crossingTarget ?? 0) <= 1)) {
      return { curve: buildPath("curve", fullSearch), polyline: buildPath("polyline", fullSearch) };
    }
    const capacity = Math.max(curve.crossingTarget ?? 0, polyline.crossingTarget ?? 0) > 0 ? 24 : 12;
    const shareLayout = (curve.crossingTarget ?? 0) <= 1
      && (curve.crossingTarget ?? 0) === (polyline.crossingTarget ?? 0)
      && Object.keys(rangeDefinitions).every((key) => curve[key] === polyline[key]);

    for (const attempt of candidateAttempts(["curve", "polyline"], fullSearch)) {
      const polylineCandidate = createCandidate("polyline", polyline, attempt);
      if (!polylineCandidate) continue;
      const curveCandidate = shareLayout
        ? smoothExistingLayout(polylineCandidate, curve)
        : createCandidate("curve", curve, attempt);
      if (!curveCandidate) continue;
      let sharedOffset = null;
      if (shareLayout) {
        const combinedBounds = pathBounds([...curveCandidate.points, ...polylineCandidate.points]);
        sharedOffset = paperOffset(combinedBounds, curveCandidate.points[0], curveCandidate.variedLongRoute);
      }
      const pair = {
        curve: translateToPaper(curveCandidate, sharedOffset),
        polyline: translateToPaper(polylineCandidate, sharedOffset),
      };
      const score = scoreCandidate(pair.curve) + scoreCandidate(pair.polyline)
        + layoutContinuity("curve", attempt, fullSearch) + layoutContinuity("polyline", attempt, fullSearch);
      retainTopCandidates(shortlist, pair, score, capacity);
    }

    let bestPair = null;
    for (const { candidate: base } of shortlist) {
      const candidate = { curve: finishCandidate(base.curve), polyline: finishCandidate(base.polyline) };
      const score = scoreCandidate(candidate.curve) + scoreCandidate(candidate.polyline)
        + layoutContinuity("curve", candidate.curve.attempt, fullSearch)
        + layoutContinuity("polyline", candidate.polyline.attempt, fullSearch)
        + Math.min(candidate.curve.coverage.count, candidate.polyline.coverage.count) * 30;
      const ranked = { candidate, score };
      if (!bestPair || compareRankedCandidates(ranked, bestPair) < 0) {
        bestPair = ranked;
      }
    }
    return bestPair?.candidate ?? {
      curve: buildPath("curve", fullSearch),
      polyline: buildPath("polyline", fullSearch),
    };
  }

  function refreshPathIssues(path) {
    const bounds = pathBounds(path.points);
    const margin = state.paper.margin;
    path.bounds = bounds;
    path.coverage = measureCoverage(path.points);
    path.fits = bounds.minX >= margin
      && bounds.maxX <= state.paper.width - margin
      && bounds.minY >= margin
      && bounds.maxY <= state.paper.height - margin;
    path.issues = [];
    const crossingTarget = state.parameters[path.type].crossingTarget ?? 0;
    const constraintIssues = [];
    if (path.analysis.intersections !== crossingTarget) {
      constraintIssues.push(`交叉點 ${path.analysis.intersections}／目標 ${crossingTarget}`);
    }
    if (crossingQualityViolationCount(path.analysis, crossingTarget) > 0) {
      const worstAngle = Math.min(...path.analysis.crossingDiagnostics.slice(0, crossingTarget)
        .map((event) => event.angleDegrees));
      const worstTurn = Math.max(...path.analysis.crossingDiagnostics.slice(0, crossingTarget)
        .map((event) => event.approachDepartureTurnDegrees));
      constraintIssues.push(`指定交叉的穿越角度或接入／離開線段未達要求（角度 ${formatNumber(worstAngle, 1)}°，局部轉向 ${formatNumber(worstTurn, 1)}°）`);
    }
    if (crossingDistributionViolations(path.analysis) > 0) {
      constraintIssues.push("交叉點在九宮格中的分布不平均");
    }
    if (path.analysis.overlapCount > 0) constraintIssues.push(`有 ${path.analysis.overlapCount} 處線段重疊`);
    if (path.analysis.contactCount > 0) constraintIssues.push(`有 ${path.analysis.contactCount} 處線段碰觸但沒有穿越`);
    if (path.analysis.junctionCount > 0) constraintIssues.push("有多條線段共用同一交叉位置");
    if (path.analysis.minimumDistance < state.minimumSpacing) {
      constraintIssues.push(`最小線距 ${formatNumber(path.analysis.minimumDistance, 1)} mm，低於設定的 ${state.minimumSpacing} mm`);
    }
    if (!path.fits || path.coverage.outsideLength > 0.01) {
      constraintIssues.push(`有 ${formatNumber(path.coverage.outsideLength, 1)} mm 路徑超出可畫範圍`);
    }
    path.satisfiesGeometryConstraints = constraintIssues.length === 0;
    if (!path.satisfiesGeometryConstraints) {
      path.issues.push(`此設定下未找到符合條件的路徑：${constraintIssues.join("；")}`);
    }
    if (path.type === "curve" && path.curveDiagnostics?.maximumLowCurvatureRunMm > 12) {
      path.issues.push(`曲線有一段約 ${formatNumber(path.curveDiagnostics.maximumLowCurvatureRunMm, 1)} mm 持續近似直線；可換一組路徑再檢查`);
    }
    const continuity = path.curveDiagnostics?.continuity;
    if (path.type === "curve" && continuity
      && (continuity.maximumJoinPositionGapMm > 0.01
        || continuity.maximumTangentMismatchDegrees > 0.5
        || continuity.maximumCurvatureJumpPerMm > 0.001
        || continuity.degenerateJoinCount > 0)) {
      path.issues.push("曲線接點的切線或曲率未達平順門檻，請換一組路徑再檢查");
    }
    if (Math.abs(path.actualLength - path.targetLength) > Math.max(30, path.targetLength * 0.08)) {
      path.issues.push(`目標線長是 ${formatNumber(path.targetLength)} mm，實際是 ${formatNumber(path.actualLength)} mm。請以實測線長安排試描`);
    }
    if (path.effectiveAmplitude + 0.05 < path.requestedAmplitude) {
      path.issues.push("短線段太多，長短差距已自動縮小。可降低轉折密度試試");
    }
  }

  function regenerate(types = selectedTypes(), preservedTypes = [], fullSearch = false) {
    cancelScheduledRegeneration();
    if (preservedTypes.length === 0 && types.includes("curve") && types.includes("polyline")) {
      Object.assign(state.paths, buildPairedPaths(fullSearch));
    } else {
      types.forEach((type) => {
        const path = state.paths[type];
        const parameters = state.parameters[type];
        if (!path || !preservedTypes.includes(type)) {
          state.paths[type] = buildPath(type, fullSearch);
          return;
        }
        if (path.windingLongCurve || (type === "curve" && path.plannedCrossingRoute)) {
          const reshaped = createCandidate(type, parameters, path.attempt);
          if (reshaped?.windingLongCurve || reshaped?.plannedCrossingRoute) {
            const offset = (parameters.crossingTarget ?? 0) > 1 ? {
              x: path.vertices[0][0] - reshaped.vertices[0][0],
              y: path.vertices[0][1] - reshaped.vertices[0][1],
            } : null;
            const candidate = finishCandidate(translateToPaper(reshaped, offset));
            const constraints = candidateConstraintMetrics(candidate);
            if (constraints.eventViolations === 0 && constraints.spacingSeverity === 0
              && constraints.boundarySeverity === 0 && candidate.coverage.count >= path.coverage.count) {
              state.paths[type] = candidate;
              return;
            }
          }
          state.paths[type] = buildPath(type, fullSearch);
          return;
        }
        state.paths[type] = finishCandidate(type === "curve"
          ? smoothExistingLayout(path, parameters)
          : { ...path, parameters: { ...parameters } });
      });
    }
    render();
  }

  function cancelScheduledRegeneration() {
    if (generationTimer !== null) window.clearTimeout(generationTimer);
    generationTimer = null;
    pendingGenerationTypes.clear();
  }

  function scheduleRegeneration(types, preserveLayout = false) {
    types.forEach((type) => {
      const preserve = preserveLayout && pendingGenerationTypes.get(type) !== false;
      pendingGenerationTypes.set(type, preserve);
    });
    if (generationTimer !== null) window.clearTimeout(generationTimer);
    generationTimer = window.setTimeout(flushScheduledRegeneration, 120);
  }

  function flushScheduledRegeneration() {
    const pendingTypes = [...pendingGenerationTypes.keys()];
    const preservedTypes = pendingTypes.filter((type) => pendingGenerationTypes.get(type));
    if (pendingTypes.length > 0) regenerate(pendingTypes, preservedTypes);
  }

  function roundNumber(value, digits = 2) {
    const scale = 10 ** digits;
    return Math.round(value * scale) / scale;
  }

  function directionArrowPoints(path) {
    if (!path || path.points.length < 2) return [];
    const start = path.points[0];
    const next = path.points[1];
    const direction = unitVector(start, next);
    const perpendicular = [-direction[1], direction[0]];
    const firstSegmentLength = distance(start, next);
    const centerDistance = Math.min(8, firstSegmentLength * 0.62);
    const arrowLength = Math.min(3, firstSegmentLength * 0.26);
    const halfWidth = arrowLength * 0.56;
    const center = [start[0] + direction[0] * centerDistance, start[1] + direction[1] * centerDistance];
    const tip = [center[0] + direction[0] * arrowLength * 0.6, center[1] + direction[1] * arrowLength * 0.6];
    const base = [center[0] - direction[0] * arrowLength * 0.4, center[1] - direction[1] * arrowLength * 0.4];
    return [
      tip,
      [base[0] + perpendicular[0] * halfWidth, base[1] + perpendicular[1] * halfWidth],
      [base[0] - perpendicular[0] * halfWidth, base[1] - perpendicular[1] * halfWidth],
    ];
  }

  function dashPhase(path) {
    if (path.type !== "polyline") return 0;
    const period = state.dashLength + state.dashGap;
    let traveled = 0;
    const corners = path.points.slice(1, -1).map((point, index) => {
      traveled += distance(path.points[index], point);
      return { traveled, angle: turnDegrees(path.points[index], point, path.points[index + 2]) };
    });
    let best = { phase: 0, score: -Infinity };
    for (let phase = 0; phase < period; phase += 0.25) {
      const score = corners.reduce((total, corner) => {
        const offset = (corner.traveled + phase) % period;
        return total + (offset >= 0.5 && offset <= state.dashLength - 0.5 ? corner.angle : 0);
      }, 0);
      if (score > best.score) best = { phase, score };
    }
    return best.phase;
  }

  function makeDashIntervals(length, phase) {
    const intervals = [];
    const period = state.dashLength + state.dashGap;
    for (let start = -phase; start < length; start += period) {
      if (start + state.dashLength <= 0) continue;
      intervals.push({
        startDistanceMm: roundNumber(Math.max(0, start), 3),
        endDistanceMm: roundNumber(Math.min(length, start + state.dashLength), 3),
      });
    }
    return intervals;
  }

  function pointAtRouteDistance(path, atDistance) {
    const target = Math.max(0, Math.min(path.actualLength, atDistance));
    const distances = path.sampleDistancesMm;
    if (target <= 0) return [...path.points[0]];
    if (target >= path.actualLength) return [...path.points.at(-1)];
    let low = 1;
    let high = distances.length - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (distances[middle] < target) low = middle + 1;
      else high = middle;
    }
    const startDistance = distances[low - 1];
    const endDistance = distances[low];
    const amount = endDistance > startDistance ? (target - startDistance) / (endDistance - startDistance) : 0;
    const start = path.points[low - 1];
    const end = path.points[low];
    return [start[0] + (end[0] - start[0]) * amount, start[1] + (end[1] - start[1]) * amount];
  }

  function subpathBetweenDistances(path, startDistance, endDistance) {
    const points = [pointAtRouteDistance(path, startDistance)];
    for (let index = 1; index < path.points.length - 1; index += 1) {
      const atDistance = path.sampleDistancesMm[index];
      if (atDistance > startDistance + 1e-7 && atDistance < endDistance - 1e-7) points.push(path.points[index]);
    }
    points.push(pointAtRouteDistance(path, endDistance));
    return points;
  }

  function dashedRouteSvg(path, extraClass = "") {
    const classes = `route-line ${path.type}${extraClass ? ` ${extraClass}` : ""}`;
    return makeDashIntervals(path.actualLength, path.dashPhase).map((interval) => {
      const data = svgPathData(subpathBetweenDistances(path, interval.startDistanceMm, interval.endDistanceMm));
      return `<path class="${classes}" d="${data}" fill="none" ${routeStroke(path)} />`;
    }).join("");
  }

  function svgPathData(points) {
    return points.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x} ${y}`).join(" ");
  }

  function routeStroke(path) {
    const sharp = path.type === "polyline";
    return `stroke-width="${state.lineWidth}" stroke-linecap="butt" stroke-linejoin="${sharp ? "miter" : "round"}" stroke-miterlimit="8"`;
  }

  function coverageGrid(path, area) {
    if (!state.showGrid) return "";
    const width = area.width / 3;
    const height = area.height / 3;
    return path.coverage.visited.map((visited, index) => {
      const x = area.x + (index % 3) * width;
      const y = area.y + Math.floor(index / 3) * height;
      const share = (path.coverage.cellShares[index] * 100).toFixed(1);
      return `<g class="coverage-cell-group"><rect class="coverage-cell${visited ? " is-visited" : ""}" x="${x}" y="${y}" width="${width}" height="${height}" /><text class="coverage-label" x="${x + width / 2}" y="${y + height / 2}">${share}%</text></g>`;
    }).join("");
  }

  function hasRequestedCrossingCount(type) {
    const path = state.paths[type];
    return path?.analysis.intersections === (state.parameters[type].crossingTarget ?? 0);
  }

  function renderPathSvg(type) {
    const path = hasRequestedCrossingCount(type) ? state.paths[type] : null;
    const svg = elements.preview[type];
    const width = state.paper.width;
    const height = state.paper.height;
    const gutter = 10;
    const start = path?.points[0] ?? [state.paper.margin, height / 2];
    const end = path?.points[path.points.length - 1] ?? start;
    const issues = path?.analysis.conflictPoints ?? [];
    const intersections = path?.analysis.intersectionPoints ?? [];
    const contacts = path?.analysis.contactPoints ?? [];
    const overlaps = path?.analysis.overlapPoints ?? [];
    const area = drawingArea();
    const arrowPoints = directionArrowPoints(path).map((point) => `${roundNumber(point[0], 2)},${roundNumber(point[1], 2)}`).join(" ");

    const viewBox = `${-gutter} ${-gutter} ${width + gutter * 2} ${height + gutter * 2}`;
    svg.setAttribute("viewBox", viewBox);
    document.querySelector(`#${type}-compact-preview`).setAttribute("viewBox", viewBox);
    svg.style.setProperty("--paper-aspect", `${width} / ${height}`);
    const name = type === "curve" ? "曲線" : "折線";
    svg.setAttribute("aria-label", path
      ? `${name}，${formatNumber(path.actualLength)} 毫米，使用 ${path.directionCount} 種方位，有 ${intersections.length} 個交叉點，從起點依序描繪`
      : `${name}尚未找到符合交點數的路徑`);
    svg.innerHTML = `
      <defs>
        <clipPath id="page-clip-${type}"><rect x="0" y="0" width="${width}" height="${height}" /></clipPath>
        <clipPath id="outside-safe-${type}"><path clip-rule="evenodd" d="M${-gutter} ${-gutter} H${width + gutter} V${height + gutter} H${-gutter} Z M${area.x} ${area.y} h${area.width} v${area.height} h${-area.width} Z" /></clipPath>
      </defs>
      <rect class="page-surface" x="0" y="0" width="${width}" height="${height}" />
      <rect class="safe-area" x="${state.paper.margin}" y="${state.paper.margin}" width="${Math.max(0, width - state.paper.margin * 2)}" height="${Math.max(0, height - state.paper.margin * 2)}" />
      <g aria-hidden="true">${path ? coverageGrid(path, area) : ""}</g>
      ${path ? `<g clip-path="url(#page-clip-${type})">
        ${dashedRouteSvg(path)}
        ${issues.map((point) => `<circle class="spacing-warning" cx="${roundNumber(point[0], 2)}" cy="${roundNumber(point[1], 2)}" r="${Math.max(2, state.lineWidth * 1.8)}" />`).join("")}
        ${contacts.map((point) => `<circle class="geometry-contact-marker" cx="${roundNumber(point[0], 2)}" cy="${roundNumber(point[1], 2)}" r="${Math.max(2, state.lineWidth * 1.8)}" />`).join("")}
        ${overlaps.map((point) => `<circle class="geometry-overlap-marker" cx="${roundNumber(point[0], 2)}" cy="${roundNumber(point[1], 2)}" r="${Math.max(2, state.lineWidth * 1.8)}" />`).join("")}
        ${intersections.map((point) => `<circle class="crossing-marker" cx="${roundNumber(point[0], 2)}" cy="${roundNumber(point[1], 2)}" r="${Math.max(1.7, state.lineWidth * 1.35)}" />`).join("")}
        <polygon class="direction-arrow" points="${arrowPoints}" />
        <circle class="start-ring" cx="${roundNumber(start[0], 2)}" cy="${roundNumber(start[1], 2)}" r="3.1" />
        <circle class="start-dot" cx="${roundNumber(start[0], 2)}" cy="${roundNumber(start[1], 2)}" r="1.25" />
        <text class="start-label" x="${roundNumber(start[0] + 5, 2)}" y="${roundNumber(start[1] - 4, 2)}">START</text>
        <circle class="end-marker" cx="${roundNumber(end[0], 2)}" cy="${roundNumber(end[1], 2)}" r="1.45" />
      </g>` : ""}
      ${path && !path.fits ? `<g clip-path="url(#outside-safe-${type})">${dashedRouteSvg(path, "overflow-route")}</g>` : ""}
    `;
  }

  function updatePathCard(type) {
    const path = state.paths[type];
    const status = document.querySelector(`#${type}-status`);
    const length = document.querySelector(`#${type}-metric-length`);
    const turns = document.querySelector(`#${type}-metric-turns`);
    const coverage = document.querySelector(`#${type}-metric-coverage`);
    const spacing = document.querySelector(`#${type}-metric-spacing`);
    const directions = document.querySelector(`#${type}-directions`);
    const crossings = document.querySelector(`#${type}-crossings`);
    const actualLengthAction = elements.actualLengthActions[type];
    const useActualLength = elements.useActualLength[type];
    const matchesCount = hasRequestedCrossingCount(type);
    const hasWarnings = !matchesCount || path.issues.length > 0;

    status.textContent = !matchesCount ? "尚未找到符合交點數的路徑" : hasWarnings ? "需檢查" : "可描繪";
    status.classList.toggle("is-warning", hasWarnings);
    length.textContent = matchesCount ? `${formatNumber(path.actualLength)} mm` : "—";
    const adoptedLength = Math.round(path.actualLength);
    const lengthTolerance = Math.max(30, path.targetLength * 0.08);
    const canAdoptActualLength = matchesCount && path.satisfiesGeometryConstraints
      && crossingTargetMet(path.analysis, path.parameters.crossingTarget ?? 0)
      && Math.abs(path.actualLength - path.targetLength) > lengthTolerance
      && adoptedLength >= 300 && adoptedLength <= 5000;
    actualLengthAction.hidden = !canAdoptActualLength;
    useActualLength.textContent = `採用實測線長 ${formatNumber(adoptedLength)} mm`;
    useActualLength.setAttribute("aria-label", `保留目前${type === "curve" ? "曲線" : "折線"}並採用實測線長 ${adoptedLength} mm`);
    useActualLength.title = `保留目前已通過幾何條件的路徑，將 ${adoptedLength} mm 設為目標線長`;
    turns.textContent = matchesCount ? `${formatNumber(path.turnCount)} 次` : "—";
    coverage.textContent = matchesCount ? `${path.coverage.count} / 9 區` : "—";
    spacing.textContent = matchesCount && Number.isFinite(path.analysis.minimumDistance)
      ? `${formatNumber(path.analysis.minimumDistance, 1)} mm`
      : "—";
    directions.textContent = matchesCount ? `每 100 mm ${formatNumber((path.turnCount / path.actualLength) * 100, 1)} 轉` : "";
    if (type === "curve") {
      const flatness = document.querySelector("#curve-flatness");
      const run = path.curveDiagnostics?.maximumLowCurvatureRunMm ?? 0;
      flatness.textContent = matchesCount ? `近直段最長 ${formatNumber(run, 1)} mm` : "";
      flatness.classList.toggle("is-flat-warning", run > 12);
    } else {
      document.querySelector("#polyline-simplified").textContent = matchesCount
        ? `已少 ${path.sourceTurnCount - path.turnCount} 個折角` : "";
    }
    const crossingTarget = state.parameters[type].crossingTarget ?? 0;
    crossings.textContent = `${matchesCount ? "" : "候選"}交叉 ${path.analysis.intersections} / 目標 ${crossingTarget} · 分布 ${path.analysis.crossingGrid.occupiedCellCount} 格`;
    crossings.classList.toggle("has-crossings", path.analysis.intersections > 0);
    const unmet = !crossingTargetMet(path.analysis, crossingTarget);
    crossings.classList.toggle("is-unmet", unmet);
    const compactStatus = document.querySelector(`#${type}-compact-status`);
    compactStatus.textContent = matchesCount ? `${formatNumber(path.actualLength)} mm · ${crossings.textContent}` : status.textContent;
    compactStatus.classList.toggle("is-unmet", unmet);
  }

  function renderNotice() {
    const messages = [
      ...state.paths.curve.issues.map((issue) => `曲線：${issue}`),
      ...state.paths.polyline.issues.map((issue) => `折線：${issue}`),
    ];
    if (messages.length === 0) {
      elements.notice.hidden = true;
      elements.notice.replaceChildren();
      return;
    }
    elements.notice.hidden = false;
    elements.notice.innerHTML = `<strong>路徑檢查結果</strong><ul>${messages.map((message) => `<li>${escapeHtml(message)}</li>`).join("")}</ul>`;
  }

  function escapeHtml(value) {
    return value.replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[character]);
  }

  function render() {
    updateSeedLabel();
    updatePaperControls();
    updateAdvancedControls();
    updateRangeDisplay();
    for (const type of ["curve", "polyline"]) {
      refreshPathIssues(state.paths[type]);
      state.paths[type].dashPhase = dashPhase(state.paths[type]);
      renderPathSvg(type);
      updatePathCard(type);
    }
    for (const button of elements.pdfButtons) {
      button.disabled = !hasRequestedCrossingCount(button.dataset.exportPdf);
    }
    elements.exportJson.disabled = !["curve", "polyline"].every(hasRequestedCrossingCount);
    elements.practice.open.disabled = !["curve", "polyline"].some(hasRequestedCrossingCount);
    renderNotice();
    const types = selectedTypes();
    const coverage = types.filter(hasRequestedCrossingCount).map((type) => state.paths[type].coverage.count);
    const minimumCoverage = coverage.length ? Math.min(...coverage) : 9;
    const hint = minimumCoverage < 9
      ? `有 ${9 - minimumCoverage} 區還沒走足；可加長路徑或選「較疏」後重新鋪滿。`
      : "";
    elements.layoutFeedback.textContent = [
      state.layoutMessage || "鋪滿會讓路徑走過更多區域。換一組會用相同設定試另一種走法。",
      hint,
    ].filter(Boolean).join(" ");
  }

  function updateCommonParameter(key, value) {
    const types = selectedTypes();
    if (types.length === 0) return;
    state.layoutMessage = "";
    types.forEach((type) => {
      state.parameters[type][key] = value;
    });
    updateRangeDisplay();
    scheduleRegeneration(types);
  }

  function updateSpecificParameter(type, key, value) {
    if (!state.selected[type]) return;
    state.parameters[type][key] = value;
    state.layoutMessage = "";
    updateRangeDisplay();
    scheduleRegeneration([type], type === "curve" || key === "simplification");
  }

  function updateCrossingTarget(type, value) {
    const types = selectedTypes();
    if (!state.selected[type] || types.length === 0) return;
    const target = Math.max(0, Math.floor(Number(value) || 0));
    for (const selectedType of types) state.parameters[selectedType].crossingTarget = target;
    state.layoutMessage = "";
    render();
    scheduleRegeneration(types);
  }

  function adoptActualLength(type) {
    flushScheduledRegeneration();
    const path = state.paths[type];
    if (!hasRequestedCrossingCount(type) || !path.satisfiesGeometryConstraints
      || !crossingTargetMet(path.analysis, path.parameters.crossingTarget ?? 0)) return;
    const targetLength = Math.round(path.actualLength);
    if (targetLength < 300 || targetLength > 5000) return;
    state.parameters[type].targetLength = targetLength;
    path.parameters = { ...path.parameters, targetLength };
    path.targetLength = targetLength;
    state.layoutMessage = `已採用${type === "curve" ? "曲線" : "折線"}實測線長 ${formatNumber(targetLength)} mm，保留目前已驗證的路徑。`;
    render();
  }

  function maximumMargin() {
    return Math.min(50, Math.floor((Math.min(state.paper.width, state.paper.height) - 30) / 2));
  }

  function paperChanged() {
    state.paper.margin = Math.min(state.paper.margin, maximumMargin());
    state.layoutMessage = "已換紙，路徑尺寸保留。按「自動鋪滿紙面」可依現在的紙張重排。";
    render();
  }

  function orientDimensions(width, height, orientation) {
    if (orientation === "landscape" && height > width) return [height, width];
    if (orientation === "portrait" && width > height) return [height, width];
    return [width, height];
  }

  function handlePaperFormatChange() {
    flushScheduledRegeneration();
    const format = elements.format.value;
    state.paper.format = format;
    const preset = paperPresets[format];
    if (preset) {
      [state.paper.width, state.paper.height] = orientDimensions(preset.width, preset.height, state.paper.orientation);
    }
    paperChanged();
  }

  function handleCustomDimensionChange() {
    const width = Math.max(100, Math.min(1000, Number(elements.paperWidth.value) || 100));
    const height = Math.max(100, Math.min(1000, Number(elements.paperHeight.value) || 100));
    flushScheduledRegeneration();
    state.paper.format = "CUSTOM";
    state.paper.width = width;
    state.paper.height = height;
    state.paper.orientation = width >= height ? "landscape" : "portrait";
    elements.format.value = "CUSTOM";
    paperChanged();
  }

  function handleOrientationChange(orientation) {
    if (state.paper.orientation === orientation) return;
    flushScheduledRegeneration();
    state.paper.orientation = orientation;
    [state.paper.width, state.paper.height] = [state.paper.height, state.paper.width];
    if (paperPresets[state.paper.format]) {
      const preset = paperPresets[state.paper.format];
      [state.paper.width, state.paper.height] = orientDimensions(preset.width, preset.height, orientation);
    }
    paperChanged();
  }

  function reflowPaths() {
    const types = selectedTypes();
    if (types.length === 0) return;
    flushScheduledRegeneration();
    state.layoutMessage = "已依目前紙張重排勾選的路徑。";
    regenerate(types, [], true);
  }

  function routeShapeDifference(first, second) {
    const sample = (path) => {
      const visits = path.analysis.crossingEvents.flatMap(({ routeDistances }) => routeDistances);
      return Array.from({ length: 25 }, (_, index) => {
        const at = path.actualLength * index / 24;
        return visits.some((visit) => Math.abs(visit - at) < 24)
          ? null : pointAtPolylineDistance(path.points, path.sampleDistancesMm, at);
      });
    };
    const firstSamples = sample(first);
    const secondSamples = sample(second);
    const center = (points) => {
      const meanX = points.reduce((sum, point) => sum + point[0], 0) / points.length;
      const meanY = points.reduce((sum, point) => sum + point[1], 0) / points.length;
      return points.map(([x, y]) => [x - meanX, y - meanY]);
    };
    return Math.min(...[secondSamples, secondSamples.slice().reverse()].map((samples) => {
      const pairs = firstSamples.map((point, index) => [point, samples[index]])
        .filter(([firstPoint, secondPoint]) => firstPoint && secondPoint);
      if (pairs.length < 4) return 0;
      const left = center(pairs.map(([point]) => point));
      const right = center(pairs.map(([, point]) => point));
      // Align the centered samples under the best rotation, with or without reflection.
      return Math.min(...[1, -1].map((sign) => {
        let squaredLength = 0;
        let dot = 0;
        let cross = 0;
        left.forEach(([x, y], index) => {
          const [u, v] = right[index];
          squaredLength += x * x + y * y + u * u + v * v;
          dot += x * u + y * v * sign;
          cross += x * v * sign - y * u;
        });
        return Math.sqrt(Math.max(0, squaredLength - 2 * Math.hypot(dot, cross)) / pairs.length);
      }));
    }));
  }

  function newLayout() {
    const types = selectedTypes();
    if (types.length === 0) return;
    flushScheduledRegeneration();
    const previousLongRoute = types.map((type) => state.paths[type])
      .find((path) => typeof path?.sweepHorizontal === "boolean");
    const seed = makeSeed();
    // Keep the preferred direction in the reproducible seed. The search
    // also tries the other direction when paper or geometry rules require it.
    state.seed = previousLongRoute?.targetLength >= 2400
      ? ((seed & ~1) | Number(!previousLongRoute.sweepHorizontal)) >>> 0
      : seed;
    const previousPaths = { ...state.paths };
    state.layoutMessage = "已套用新走法。目標線長和其他設定已保留。";
    regenerate(types);

    const multiCrossingTypes = types.filter((type) => previousPaths[type]?.satisfiesGeometryConstraints
      && (state.parameters[type].crossingTarget ?? 0) > 1);
    if (!multiCrossingTypes.length) return;
    const currentDistance = Math.min(...multiCrossingTypes.map((type) =>
      routeShapeDifference(previousPaths[type], state.paths[type])));
    if (currentDistance >= 24 && types.every((type) => state.paths[type].satisfiesGeometryConstraints)) return;

    const firstSeed = state.seed;
    state.seed = seedForAttempt(firstSeed, 1);
    const alternative = types.length === 2 ? buildPairedPaths(false) : { [types[0]]: buildPath(types[0], false) };
    const comparable = types.every((type) => {
      const path = alternative[type];
      const { eventViolations, spacingSeverity, boundarySeverity } = candidateConstraintMetrics(path);
      if (eventViolations || spacingSeverity || boundarySeverity) return false;
      const current = state.paths[type];
      return !current.satisfiesGeometryConstraints || (path.coverage.count >= current.coverage.count - 1
        && Math.abs(path.actualLength - path.targetLength) <= Math.abs(current.actualLength - current.targetLength)
          + Math.max(30, path.targetLength * 0.05));
    });
    if (comparable && (!types.every((type) => state.paths[type].satisfiesGeometryConstraints)
      || Math.min(...multiCrossingTypes.map((type) => routeShapeDifference(previousPaths[type], alternative[type]))) > currentDistance)) {
      Object.assign(state.paths, alternative);
      render();
    } else {
      state.seed = firstSeed;
    }
  }

  function getJsonExport() {
    const makeCondition = (type) => {
      const path = state.paths[type];
      return {
        kind: type === "curve" ? "smooth-curve" : "straight-polyline",
        seed: path.seed,
        generationAttempt: path.attempt,
        parameters: { ...path.parameters },
        directionModel: {
          sectorCount: DIRECTION_SECTORS,
          degreesPerSector: DEGREES_PER_SECTOR,
          zeroDegrees: "right",
          positiveRotation: "clockwise in top-left-origin paper coordinates",
          usedSectorCount: path.directionCount,
          usedSectors16: path.directionSectors,
          segmentHeadingSequence16: [...path.headings],
          ...(path.segmentHeadingDegrees && {
            segmentHeadingDegrees: path.segmentHeadingDegrees.map((angle) => roundNumber(angle, 3)),
            sectorSequenceIsApproximate: true,
          }),
        },
        targetTurnCount: path.targetTurnCount,
        turnCount: path.turnCount,
        ...(type === "polyline" && { turnCountBeforeSimplification: path.sourceTurnCount }),
        actualLengthMm: roundNumber(path.actualLength, 2),
        actualTurnDensityPer100Mm: roundNumber((path.turnCount / path.actualLength) * 100, 3),
        minimumCenterlineSpacingMm: Number.isFinite(path.analysis.minimumDistance)
          ? roundNumber(path.analysis.minimumDistance, 2)
          : null,
        selfIntersectionCount: path.analysis.intersections,
        targetCrossingCount: path.parameters.crossingTarget ?? 0,
        crossingTargetMet: crossingTargetMet(path.analysis, path.parameters.crossingTarget ?? 0),
        crossingGridDistribution: {
          cellCounts: [...path.analysis.crossingGrid.cellCounts],
          rowCounts: [...path.analysis.crossingGrid.rowCounts],
          columnCounts: [...path.analysis.crossingGrid.columnCounts],
          occupiedCellCount: path.analysis.crossingGrid.occupiedCellCount,
        },
        nonCrossingContactCount: path.analysis.contactCount,
        overlappingSegmentCount: path.analysis.overlapCount,
        sharedCrossingJunctionCount: path.analysis.junctionCount,
        selfIntersectionPointsMm: path.analysis.intersectionPoints.map((point) => ({
          x: roundNumber(point[0], 2),
          y: roundNumber(point[1], 2),
        })),
        effectiveAmplitudeMm: roundNumber(path.effectiveAmplitude, 2),
        paperCoverage: {
          rows: 3,
          columns: 3,
          visitedCellCount: path.coverage.count,
          minimumLengthPerCellMm: roundNumber(path.coverage.minimumMm, 3),
          cellLengthsMm: path.coverage.lengths.map((length) => roundNumber(length, 3)),
          inBoundsLengthMm: roundNumber(path.coverage.insideLength, 3),
          outOfBoundsLengthMm: roundNumber(path.coverage.outsideLength, 3),
          targetCellLengthSharePercent: roundNumber(path.coverage.targetShare * 100, 3),
          cellLengthSharesPercent: path.coverage.cellShares.map((share) => roundNumber(share * 100, 3)),
          meanAbsoluteShareErrorPercent: roundNumber(path.coverage.meanAbsoluteError * 100, 3),
          maximumCellSharePercent: roundNumber(path.coverage.maximumCellShare * 100, 3),
          fineGridRows: 6,
          fineGridColumns: 6,
          fineCellLengthSharesPercent: path.coverage.fineCellShares.map((share) => roundNumber(share * 100, 3)),
          fineGridMeanAbsoluteShareErrorPercent: roundNumber(path.coverage.fineMeanAbsoluteError * 100, 3),
        },
        startPointMm: { x: path.points[0][0], y: path.points[0][1] },
        directionArrowPointsMm: directionArrowPoints(path).map((point) => ({ x: roundNumber(point[0], 3), y: roundNumber(point[1], 3) })),
        dashPattern: {
          unit: "mm along centerline",
          dashLengthMm: state.dashLength,
          gapLengthMm: state.dashGap,
          phaseMm: path.dashPhase,
          phaseConvention: "a dash is visible when mod(distanceMm + phaseMm, periodMm) is less than dashLengthMm",
          lineCap: "butt",
          lineJoin: type === "curve" ? "round" : "miter",
          miterLimit: 8,
          visibleIntervals: makeDashIntervals(path.actualLength, path.dashPhase),
        },
        ...(type === "curve" && {
          curveModel: {
            family: "natural-cubic-spline-converted-to-bezier",
            continuity: "C2 at interior anchors; natural zero-curvature boundary conditions",
            sampleDeviationToleranceMm: CURVE_SAMPLE_TOLERANCE_MM,
            requestedWaveHeightMm: path.parameters.waveHeight,
            effectiveWaveHeightMm: roundNumber(path.effectiveWaveHeightMm ?? 0, 2),
            arcLengthMethod: "cumulative sampled centerline chord length in drawing order",
            curveSegments: path.curveSegments.map((segment) => ({
              type: segment.type,
              order: segment.order,
              knotInterval: roundNumber(segment.knotInterval ?? 0, 8),
              sourceStartIndex: segment.sourceStartIndex,
              sourceEndIndex: segment.sourceEndIndex,
              controlPointsMm: segment.controlPoints.map((point) => ({
                x: roundNumber(point[0], path.windingLongCurve ? 6 : 4),
                y: roundNumber(point[1], path.windingLongCurve ? 6 : 4),
              })),
            })),
            diagnostics: {
              turnCountFromSignedCurvatureChanges: path.curveDiagnostics.turnCount,
              lowCurvatureThresholdPerMm: path.curveDiagnostics.lowCurvatureThresholdPerMm,
              maximumLowCurvatureRunMm: path.curveDiagnostics.maximumLowCurvatureRunMm,
              maximumJoinPositionGapMm: path.curveDiagnostics.continuity.maximumJoinPositionGapMm,
              maximumTangentMismatchDegrees: path.curveDiagnostics.continuity.maximumTangentMismatchDegrees,
              maximumCurvatureJumpPerMm: path.curveDiagnostics.continuity.maximumCurvatureJumpPerMm,
              degenerateJoinCount: path.curveDiagnostics.continuity.degenerateJoinCount,
            },
          },
        }),
        points: path.points.map((point, order) => ({
          order,
          x: roundNumber(point[0], 3),
          y: roundNumber(point[1], 3),
          distanceMm: roundNumber(path.sampleDistancesMm[order], 3),
        })),
      };
    };

    return {
      schemaVersion: "1.4",
      application: "描線路徑工作台",
      exportedAt: new Date().toISOString(),
      coordinateSystem: {
        unit: "mm",
        origin: "top-left of paper",
        xAxis: "right",
        yAxis: "down",
        pointOrder: "drawing order from start to end",
        unityConversion: "meters = millimeters / 1000",
      },
      paper: {
        format: paperLabel(),
        widthMm: state.paper.width,
        heightMm: state.paper.height,
        orientation: state.paper.orientation,
        marginMm: state.paper.margin,
        lineWidthMm: state.lineWidth,
        lineColorHex: "#727771",
        minimumSpacingMm: state.minimumSpacing,
        dashPatternMm: {
          dashLength: state.dashLength,
          gapLength: state.dashGap,
          phase: 0,
          phaseIsPerCondition: true,
          intervalsStoredPerCondition: true,
        },
      },
      conditions: {
        curve: makeCondition("curve"),
        polyline: makeCondition("polyline"),
      },
    };
  }

  function downloadFile(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.style.display = "none";
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportJson() {
    flushScheduledRegeneration();
    if (!["curve", "polyline"].every(hasRequestedCrossingCount)) return;
    const json = JSON.stringify(getJsonExport(), null, 2);
    downloadFile(new Blob([json], { type: "application/json;charset=utf-8" }), "tracing-paths-unity.json");
  }

  function pdfCirclePath(x, y, radius) {
    const handle = radius * 0.55228475;
    return `${x + radius} ${y} m ${x + radius} ${y + handle} ${x + handle} ${y + radius} ${x} ${y + radius} c ${x - handle} ${y + radius} ${x - radius} ${y + handle} ${x - radius} ${y} c ${x - radius} ${y - handle} ${x - handle} ${y - radius} ${x} ${y - radius} c ${x + handle} ${y - radius} ${x + radius} ${y - handle} ${x + radius} ${y} c h`;
  }

  function buildPdf(type) {
    const path = state.paths[type];
    const scale = 72 / 25.4;
    const pageWidth = state.paper.width * scale;
    const pageHeight = state.paper.height * scale;
    const points = path.points;
    const start = points[0];
    const pathCommands = makeDashIntervals(path.actualLength, path.dashPhase).map((interval) => {
      const dashPoints = subpathBetweenDistances(path, interval.startDistanceMm, interval.endDistanceMm);
      return dashPoints.map((point, index) => `${roundNumber(point[0], 3)} ${roundNumber(point[1], 3)} ${index === 0 ? "m" : "l"}`).join("\n");
    }).join("\n");
    const arrowCommands = directionArrowPoints(path).map((point, index) => `${roundNumber(point[0], 3)} ${roundNumber(point[1], 3)} ${index === 0 ? "m" : "l"}`).join("\n") + "\nh";
    const textX = (start[0] + 5) * scale;
    const textY = (state.paper.height - start[1] + 3) * scale;
    const outerCircle = pdfCirclePath(start[0], start[1], 3.1);
    const innerCircle = pdfCirclePath(start[0], start[1], 1.25);
    const content = [
      "q",
      `${scale} 0 0 -${scale} 0 ${pageHeight} cm`,
      "0.45 G",
      `${state.lineWidth} w`,
      "0 J",
      type === "curve" ? "1 j" : "0 j",
      "8 M",
      pathCommands,
      "S",
      "1 1 1 rg",
      outerCircle,
      "f",
      "0.34 0.45 0.37 RG",
      "0.9 w",
      outerCircle,
      "S",
      "0.34 0.45 0.37 rg",
      innerCircle,
      "f",
      arrowCommands,
      "f",
      "Q",
      "0.16 0.17 0.16 rg",
      "BT",
      "/F1 8 Tf",
      `${textX} ${textY} Td`,
      "(START) Tj",
      "ET",
    ].join("\n");

    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>`,
      `<< /Length ${new TextEncoder().encode(content).length} >>\nstream\n${content}\nendstream`,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ];

    let documentText = "%PDF-1.4\n";
    const offsets = [0];
    objects.forEach((object, index) => {
      offsets.push(new TextEncoder().encode(documentText).length);
      documentText += `${index + 1} 0 obj\n${object}\nendobj\n`;
    });
    const xrefOffset = new TextEncoder().encode(documentText).length;
    documentText += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let index = 1; index < offsets.length; index += 1) {
      documentText += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
    }
    documentText += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
    return new Blob([documentText], { type: "application/pdf" });
  }

  function exportPdf(type) {
    flushScheduledRegeneration();
    if (!hasRequestedCrossingCount(type)) return;
    const name = type === "curve" ? "curve-path" : "polyline-path";
    downloadFile(buildPdf(type), `${name}-${state.paper.width}x${state.paper.height}mm.pdf`);
  }

  function formatTimer(seconds) {
    const minutes = Math.floor(seconds / 60).toString().padStart(2, "0");
    const remainder = (seconds % 60).toString().padStart(2, "0");
    return `${minutes}:${remainder}`;
  }

  function renderPracticeCanvas() {
    const path = state.paths[practice.type];
    const width = state.paper.width;
    const height = state.paper.height;
    const gutter = 10;
    const start = path.points[0];
    const end = path.points[path.points.length - 1];
    const arrowPoints = directionArrowPoints(path).map((point) => `${roundNumber(point[0], 2)},${roundNumber(point[1], 2)}`).join(" ");
    const svg = elements.practice.canvas;

    svg.setAttribute("viewBox", `${-gutter} ${-gutter} ${width + gutter * 2} ${height + gutter * 2}`);
    svg.style.setProperty("--paper-aspect", `${width} / ${height}`);
    svg.setAttribute("aria-label", `${practice.type === "curve" ? "曲線" : "折線"}虛線練習紙。靠近綠色起點落筆，開始三分鐘描繪。`);
    svg.innerHTML = `
      <defs><clipPath id="practice-page-clip"><rect x="0" y="0" width="${width}" height="${height}" /></clipPath></defs>
      <rect class="page-surface" x="0" y="0" width="${width}" height="${height}" />
      <g clip-path="url(#practice-page-clip)">
        ${dashedRouteSvg(path)}
        <polygon class="direction-arrow" points="${arrowPoints}" />
        <circle class="start-ring" cx="${roundNumber(start[0], 2)}" cy="${roundNumber(start[1], 2)}" r="3.1" />
        <circle class="start-dot" cx="${roundNumber(start[0], 2)}" cy="${roundNumber(start[1], 2)}" r="1.25" />
        <text class="start-label" x="${roundNumber(start[0] + 5, 2)}" y="${roundNumber(start[1] - 4, 2)}">START</text>
        <circle class="end-marker" cx="${roundNumber(end[0], 2)}" cy="${roundNumber(end[1], 2)}" r="1.45" />
        <g id="practice-ink-layer" class="practice-ink-layer"></g>
      </g>
    `;
    practice.strokes = [];
    practice.currentStroke = null;
    practice.currentElement = null;
    practice.currentDot = null;
    fitPracticeCanvas();
  }

  function fitPracticeCanvas() {
    const svg = elements.practice.canvas;
    const aspect = state.paper.width / state.paper.height;
    const compact = window.innerWidth <= 520;
    const maxWidth = window.innerWidth * (compact ? 0.84 : 0.65);
    const maxHeight = window.innerHeight * (compact ? 0.52 : 0.7);
    svg.style.width = `${Math.min(maxWidth, maxHeight * aspect)}px`;
    svg.style.height = "auto";
  }

  function updatePracticeStatus(message, mode) {
    elements.practice.status.textContent = message;
    elements.practice.status.dataset.mode = mode;
  }

  function stopPracticeClock() {
    if (practice.timerId !== null) window.clearInterval(practice.timerId);
    practice.timerId = null;
  }

  function resetPractice() {
    stopPracticeClock();
    practice.startedAt = null;
    practice.secondsLeft = 180;
    practice.complete = false;
    practice.pointerId = null;
    practice.currentStroke = null;
    practice.currentElement = null;
    practice.currentDot = null;
    elements.practice.timer.textContent = formatTimer(practice.secondsLeft);
    updatePracticeStatus("等待從綠色起點開始", "ready");
    renderPracticeCanvas();
  }

  function updatePracticeClock() {
    if (practice.startedAt === null || practice.complete) return;
    practice.secondsLeft = Math.max(0, 180 - Math.floor((Date.now() - practice.startedAt) / 1000));
    elements.practice.timer.textContent = formatTimer(practice.secondsLeft);
    if (practice.secondsLeft === 0) {
      practice.complete = true;
      practice.currentStroke = null;
      practice.currentElement = null;
      practice.currentDot = null;
      practice.pointerId = null;
      stopPracticeClock();
      updatePracticeStatus("時間到，描繪已停止", "complete");
    }
  }

  function startPracticeClock() {
    if (practice.startedAt !== null) return;
    practice.startedAt = Date.now();
    updatePracticeStatus("描繪中 · 180 秒倒數已開始", "running");
    updatePracticeClock();
    practice.timerId = window.setInterval(updatePracticeClock, 250);
  }

  function setPracticeType(type) {
    if (practice.type === type || !hasRequestedCrossingCount(type)) return;
    practice.type = type;
    elements.practice.tabs.forEach((button) => {
      const active = button.dataset.practiceType === type;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    resetPractice();
  }

  function openPractice() {
    flushScheduledRegeneration();
    const types = selectedTypes().filter(hasRequestedCrossingCount);
    const type = types[0] ?? ["curve", "polyline"].find(hasRequestedCrossingCount);
    if (!type) return;
    practice.type = type;
    elements.practice.tabs.forEach((button) => {
      const active = button.dataset.practiceType === practice.type;
      button.disabled = !hasRequestedCrossingCount(button.dataset.practiceType);
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    resetPractice();
    elements.practice.dialog.showModal();
  }

  function closePractice() {
    stopPracticeClock();
    practice.pointerId = null;
    practice.currentStroke = null;
    elements.practice.dialog.close();
  }

  function practicePosition(event) {
    const svg = elements.practice.canvas;
    const matrix = svg.getScreenCTM();
    if (!matrix) return null;
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const transformed = point.matrixTransform(matrix.inverse());
    return [transformed.x, transformed.y];
  }

  function isInsidePracticePaper(point) {
    return point[0] >= 0 && point[0] <= state.paper.width && point[1] >= 0 && point[1] <= state.paper.height;
  }

  function handlePracticePointerDown(event) {
    if (practice.complete || elements.practice.dialog.open === false || practice.pointerId !== null) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const point = practicePosition(event);
    if (!point || !isInsidePracticePaper(point)) return;
    const path = state.paths[practice.type];

    if (practice.startedAt === null) {
      if (distance(point, path.points[0]) > 10) {
        updatePracticeStatus("請從綠色起點附近落筆", "hint");
        return;
      }
      startPracticeClock();
    }

    event.preventDefault();
    practice.pointerId = event.pointerId;
    practice.currentStroke = [point];
    const layer = elements.practice.canvas.querySelector("#practice-ink-layer");
    const ink = document.createElementNS("http://www.w3.org/2000/svg", "path");
    ink.setAttribute("class", "practice-ink");
    ink.setAttribute("d", `M${roundNumber(point[0], 2)} ${roundNumber(point[1], 2)} L${roundNumber(point[0], 2)} ${roundNumber(point[1], 2)}`);
    layer.append(ink);
    practice.currentElement = ink;
    const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    dot.setAttribute("class", "practice-ink-dot");
    dot.setAttribute("cx", roundNumber(point[0], 2));
    dot.setAttribute("cy", roundNumber(point[1], 2));
    dot.setAttribute("r", "0.8");
    layer.append(dot);
    practice.currentDot = dot;
    practice.strokes.push(practice.currentStroke);
    elements.practice.canvas.setPointerCapture(event.pointerId);
  }

  function handlePracticePointerMove(event) {
    if (practice.pointerId !== event.pointerId || !practice.currentStroke || practice.complete) return;
    event.preventDefault();
    const rawPoint = practicePosition(event);
    if (!rawPoint) return;
    const point = [
      Math.max(0, Math.min(state.paper.width, rawPoint[0])),
      Math.max(0, Math.min(state.paper.height, rawPoint[1])),
    ];
    const previous = practice.currentStroke[practice.currentStroke.length - 1];
    if (distance(point, previous) < 0.35) return;
    practice.currentStroke.push(point);
    if (practice.currentDot) {
      practice.currentDot.remove();
      practice.currentDot = null;
    }
    const pathData = practice.currentStroke.map((entry, index) => `${index === 0 ? "M" : "L"}${roundNumber(entry[0], 2)} ${roundNumber(entry[1], 2)}`).join(" ");
    practice.currentElement.setAttribute("d", pathData);
  }

  function endPracticeStroke(event) {
    if (practice.pointerId !== event.pointerId) return;
    practice.pointerId = null;
    practice.currentStroke = null;
    practice.currentElement = null;
    practice.currentDot = null;
  }

  function bindEvents() {
    elements.previewArea.addEventListener("wheel", (event) => {
      if (window.innerWidth <= 760 || event.deltaY === 0) return;
      const scrollLimit = elements.previewArea.scrollHeight - elements.previewArea.clientHeight;
      const speed = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? elements.previewArea.clientHeight : 1;
      const nextScrollTop = Math.max(0, Math.min(scrollLimit, elements.previewArea.scrollTop + event.deltaY * speed));
      if (nextScrollTop === elements.previewArea.scrollTop) return;
      elements.previewArea.scrollTop = nextScrollTop;
      event.preventDefault();
    }, { passive: false });
    elements.format.addEventListener("change", handlePaperFormatChange);
    elements.paperWidth.addEventListener("change", handleCustomDimensionChange);
    elements.paperHeight.addEventListener("change", handleCustomDimensionChange);
    elements.margin.addEventListener("input", () => {
      flushScheduledRegeneration();
      state.paper.margin = Number(elements.margin.value);
      state.layoutMessage = "已調整紙邊留白。需要重新排路徑時，按「自動鋪滿紙面」。";
      render();
    });

    document.querySelectorAll("[data-orientation]").forEach((button) => {
      button.addEventListener("click", () => handleOrientationChange(button.dataset.orientation));
    });

    elements.selectCurve.addEventListener("change", () => {
      state.selected.curve = elements.selectCurve.checked;
      render();
    });
    elements.selectPolyline.addEventListener("change", () => {
      state.selected.polyline = elements.selectPolyline.checked;
      render();
    });

    for (const [key, definition] of Object.entries(rangeDefinitions)) {
      const input = document.getElementById(definition.id);
      input.addEventListener("input", () => {
        rangeProgress(input);
        updateCommonParameter(key, Number(input.value));
      });
    }

    document.querySelectorAll("[data-density], [data-length]").forEach((button) => {
      const key = button.hasAttribute("data-density") ? "density" : "targetLength";
      button.addEventListener("click", () => updateCommonParameter(key, Number(button.dataset.density ?? button.dataset.length)));
    });
    elements.lengthNumber.addEventListener("change", () => {
      const input = elements.lengthNumber;
      if (Number.isFinite(input.valueAsNumber)) {
        const length = Math.max(Number(input.min), Math.min(Number(input.max), Math.round(input.valueAsNumber)));
        updateCommonParameter("targetLength", length);
      }
    });
    elements.showGrid.addEventListener("change", () => {
      state.showGrid = elements.showGrid.checked;
      renderPathSvg("curve");
      renderPathSvg("polyline");
    });

    elements.curveLength.addEventListener("input", () => updateSpecificParameter("curve", "curveLength", Number(elements.curveLength.value)));
    elements.waveHeight.addEventListener("input", () => updateSpecificParameter("curve", "waveHeight", Number(elements.waveHeight.value)));
    elements.asymmetry.addEventListener("input", () => updateSpecificParameter("curve", "asymmetry", Number(elements.asymmetry.value)));
    elements.angle.addEventListener("input", () => updateSpecificParameter("polyline", "turnAngle", Number(elements.angle.value)));
    elements.simplification.addEventListener("input", () => updateSpecificParameter("polyline", "simplification", Number(elements.simplification.value)));
    for (const type of ["curve", "polyline"]) {
      elements.crossingInputs[type].addEventListener("change", () =>
        updateCrossingTarget(type, elements.crossingInputs[type].value));
    }

    elements.minimumSpacing.addEventListener("input", () => {
      state.minimumSpacing = Number(elements.minimumSpacing.value);
      updateAdvancedControls();
      scheduleRegeneration(["curve", "polyline"]);
    });
    elements.lineWidth.addEventListener("input", () => {
      state.lineWidth = Number(elements.lineWidth.value);
      render();
    });
    elements.dashLength.addEventListener("input", () => {
      state.dashLength = Number(elements.dashLength.value);
      updateAdvancedControls();
      render();
    });
    elements.dashGap.addEventListener("input", () => {
      state.dashGap = Number(elements.dashGap.value);
      updateAdvancedControls();
      render();
    });

    elements.newLayout.addEventListener("click", newLayout);
    elements.reflow.addEventListener("click", reflowPaths);
    for (const type of ["curve", "polyline"]) {
      elements.useActualLength[type].addEventListener("click", () => adoptActualLength(type));
    }
    elements.exportJson.addEventListener("click", exportJson);
    elements.practice.open.addEventListener("click", openPractice);
    elements.practice.close.addEventListener("click", closePractice);
    elements.practice.reset.addEventListener("click", resetPractice);
    elements.practice.tabs.forEach((button) => {
      button.addEventListener("click", () => setPracticeType(button.dataset.practiceType));
    });
    elements.practice.canvas.addEventListener("pointerdown", handlePracticePointerDown);
    elements.practice.canvas.addEventListener("pointermove", handlePracticePointerMove);
    elements.practice.canvas.addEventListener("pointerup", endPracticeStroke);
    elements.practice.canvas.addEventListener("pointercancel", endPracticeStroke);
    elements.practice.canvas.addEventListener("lostpointercapture", endPracticeStroke);
    elements.practice.dialog.addEventListener("close", stopPracticeClock);
    window.addEventListener("resize", () => {
      if (elements.practice.dialog.open) fitPracticeCanvas();
    });
    elements.pdfButtons.forEach((button) => {
      button.addEventListener("click", () => exportPdf(button.dataset.exportPdf));
    });
  }

  bindEvents();
  updatePaperControls();
  updateAdvancedControls();
  regenerate(["curve", "polyline"]);
})();
