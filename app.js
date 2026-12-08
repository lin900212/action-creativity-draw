"use strict";

(() => {
  const DEG = Math.PI / 180;
  const MIN_CROSSING_ANGLE = 35;

  const PAPERS = {
    A4: { w: 210, h: 297, label: "A4" },
    B4: { w: 250, h: 353, label: "B4 ISO" },
    A3: { w: 297, h: 420, label: "A3" },
    "B3-ISO": { w: 353, h: 500, label: "B3 ISO" },
    "B3-JIS": { w: 364, h: 515, label: "B3 JIS" },
    A2: { w: 420, h: 594, label: "A2" },
  };

  // Four visual density presets:
  // recAL = comfortable fast full-fill Area/Length (mm²/mm)
  // maxAL = dense upper bound Area/Length (uses SDF+weaving engine when needed)
  const DENSITY_PRESETS = {
    12: { S: 12, label: "舒朗", margin: 18, pitch: 4, recAL: 34.5, maxAL: 26.8 },
    10: { S: 10, label: "標準密", margin: 12, pitch: 3, recAL: 27.5, maxAL: 22.5 },
    8: { S: 8, label: "高密", margin: 12, pitch: 3, recAL: 21.5, maxAL: 17.8 },
    6: { S: 6, label: "極密", margin: 10, pitch: 3, recAL: 16.0, maxAL: 13.8 },
  };

  function roundNumber(value, digits = 3) {
    if (!Number.isFinite(value)) return 0;
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
  }

  function roundStep(value, step) {
    return Math.round(value / step) * step;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function rngFrom(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashSeed(...parts) {
    let h = 2166136261 >>> 0;
    for (const part of parts) {
      const text = String(part);
      for (let i = 0; i < text.length; i += 1) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
      }
      h ^= 0x9e;
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function makeRandomSeed() {
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return buf[0].toString(16).toUpperCase().padStart(8, "0");
    }
    return Math.floor(Math.random() * 0xffffffff).toString(16).toUpperCase().padStart(8, "0");
  }

  const between = (rng, a, b) => a + (b - a) * rng();
  const pick = (rng, list) => list[Math.floor(rng() * list.length)];
  const dist2d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  function getPaperDimensions(format, orientation, customW, customH) {
    let w = customW;
    let h = customH;
    let label = "自訂";
    if (format !== "CUSTOM" && PAPERS[format]) {
      w = PAPERS[format].w;
      h = PAPERS[format].h;
      label = PAPERS[format].label;
    }
    if (orientation === "landscape" && h > w) {
      const tmp = w; w = h; h = tmp;
    } else if (orientation === "portrait" && w > h) {
      const tmp = w; w = h; h = tmp;
    }
    return { width: w, height: h, label };
  }

  function getDrawingArea(paper) {
    return {
      x: paper.margin,
      y: paper.margin,
      w: Math.max(40, paper.width - paper.margin * 2),
      h: Math.max(40, paper.height - paper.margin * 2),
      margin: paper.margin,
      width: paper.width,
      height: paper.height,
    };
  }

  function computeRecommendedLengths(area, S) {
    const preset = DENSITY_PRESETS[S] || DENSITY_PRESETS[10];
    const A = area.w * area.h;
    const rawRec = A / preset.recAL;
    const rawMax = A / preset.maxAL;
    const step = rawRec >= 3000 ? 100 : 50;
    const recommended = clamp(roundStep(rawRec, step), 300, 15000);
    const max = clamp(Math.max(recommended, roundStep(rawMax, step)), 300, 15000);
    const short = clamp(roundStep(recommended * 0.55, 50), 300, recommended);
    return { short, recommended, max, areaMm2: A };
  }

  // ---------------------------------------------------------------------------
  // Geometry Helpers
  // ---------------------------------------------------------------------------
  function segmentIntersection(ax, ay, bx, by, cx, cy, dx, dy) {
    const rx = bx - ax, ry = by - ay, sx = dx - cx, sy = dy - cy;
    const denom = rx * sy - ry * sx;
    if (Math.abs(denom) < 1e-12) return null;
    const qx = cx - ax, qy = cy - ay;
    const t = (qx * sy - qy * sx) / denom;
    const u = (qx * ry - qy * rx) / denom;
    if (t < 0 || t > 1 || u < 0 || u > 1) return null;
    return { x: ax + t * rx, y: ay + t * ry, t, u };
  }

  function segmentDistance(a, b, c, d) {
    if (segmentIntersection(a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1])) return 0;
    const ptSeg = (p, s, e) => {
      const vx = e[0] - s[0], vy = e[1] - s[1];
      const t = clamp(((p[0] - s[0]) * vx + (p[1] - s[1]) * vy) / (vx * vx + vy * vy || 1), 0, 1);
      return Math.hypot(p[0] - s[0] - t * vx, p[1] - s[1] - t * vy);
    };
    return Math.min(ptSeg(a, c, d), ptSeg(b, c, d), ptSeg(c, a, b), ptSeg(d, a, b));
  }

  function polylineMinimumSpacing(points, stopBelow = 0) {
    let minimum = Infinity;
    for (let i = 0; i < points.length - 1; i += 1) {
      for (let j = i + 2; j < points.length - 1; j += 1) {
        const d = segmentDistance(points[i], points[i + 1], points[j], points[j + 1]);
        if (d < minimum) minimum = d;
        if (minimum < stopBelow) return minimum;
      }
    }
    return minimum;
  }

  function measureCurveSpacing(points, distances, crossings, S, EXCL) {
    const cell = Math.max(4, Math.floor(S / 2));
    const grid = new Map();
    for (let i = 0; i < points.length; i += 1) {
      const key = Math.floor(points[i][0] / cell) * 10007 + Math.floor(points[i][1] / cell);
      let list = grid.get(key);
      if (!list) { list = []; grid.set(key, list); }
      list.push(i);
    }
    const radCells = Math.ceil((S + 2) / cell) + 1;
    let minimum = Infinity;
    for (let i = 0; i < points.length; i += 1) {
      const [x, y] = points[i];
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
      for (let dx = -radCells; dx <= radCells; dx += 1) {
        for (let dy = -radCells; dy <= radCells; dy += 1) {
          const list = grid.get((cx + dx) * 10007 + (cy + dy));
          if (!list) continue;
          for (let k = 0; k < list.length; k += 1) {
            const j = list[k];
            if (distances[i] - distances[j] <= EXCL) continue;
            const d = Math.hypot(points[j][0] - x, points[j][1] - y);
            if (d >= minimum) continue;
            let isExempt = false;
            for (let ci = 0; ci < crossings.length; ci += 1) {
              const c = crossings[ci];
              const radius = S / Math.sin(Math.max(MIN_CROSSING_ANGLE, c.angle) * DEG) + 2;
              const reach = radius * 2;
              if (Math.hypot(x - c.x, y - c.y) <= radius && Math.hypot(points[j][0] - c.x, points[j][1] - c.y) <= radius
                && ((Math.abs(distances[i] - c.sNew) <= reach && Math.abs(distances[j] - c.sOld) <= reach)
                  || (Math.abs(distances[i] - c.sOld) <= reach && Math.abs(distances[j] - c.sNew) <= reach))) {
                isExempt = true;
                break;
              }
            }
            if (!isExempt) minimum = d;
          }
        }
      }
    }
    return minimum;
  }

  function computePaperCoverage(points, area) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const lengths = new Array(9).fill(0);
    const fineLengths = new Array(36).fill(0);
    let insideLength = 0;
    let outsideLength = 0;

    for (let i = 0; i < points.length; i += 1) {
      const [x, y] = points[i];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }

    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1], b = points[i];
      const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (segLen <= 1e-9) continue;
      const subs = Math.max(1, Math.ceil(segLen / 3));
      const subLen = segLen / subs;
      for (let s = 0; s < subs; s += 1) {
        const t = (s + 0.5) / subs;
        const mx = a[0] + (b[0] - a[0]) * t;
        const my = a[1] + (b[1] - a[1]) * t;
        if (mx < area.x - 0.1 || mx > area.x + area.w + 0.1 || my < area.y - 0.1 || my > area.y + area.h + 0.1) {
          outsideLength += subLen;
        } else {
          insideLength += subLen;
          const cx = clamp(Math.floor(((mx - area.x) / area.w) * 3), 0, 2);
          const cy = clamp(Math.floor(((my - area.y) / area.h) * 3), 0, 2);
          lengths[cy * 3 + cx] += subLen;
          const fx = clamp(Math.floor(((mx - area.x) / area.w) * 6), 0, 5);
          const fy = clamp(Math.floor(((my - area.y) / area.h) * 6), 0, 5);
          fineLengths[fy * 6 + fx] += subLen;
        }
      }
    }

    const total = insideLength || 1;
    const cellShares = lengths.map((v) => v / total);
    const fineCellShares = fineLengths.map((v) => v / total);
    const visitedCells = lengths.filter((v) => v > 0.1).length;
    const targetShare = 1 / 9;
    const meanAbsErr = cellShares.reduce((acc, v) => acc + Math.abs(v - targetShare), 0) / 9;
    const fineMeanAbsErr = fineCellShares.reduce((acc, v) => acc + Math.abs(v - 1 / 36), 0) / 36;

    return {
      widthPct: Math.min(100, Math.round(((x1 - x0) / area.w) * 100)),
      heightPct: Math.min(100, Math.round(((y1 - y0) / area.h) * 100)),
      count: visitedCells,
      minimumMm: Math.min(...lengths),
      lengths,
      insideLength,
      outsideLength,
      targetShare,
      cellShares,
      meanAbsoluteError: meanAbsErr,
      maximumCellShare: Math.max(...cellShares),
      fineCellShares,
      fineMeanAbsoluteError: fineMeanAbsErr,
    };
  }

  function makeDashIntervals(totalLength, phaseMm, dashLength, gapLength) {
    const period = dashLength + gapLength;
    if (period <= 0 || dashLength <= 0) return [{ startDistanceMm: 0, endDistanceMm: roundNumber(totalLength, 3) }];
    const intervals = [];
    let cursor = -((phaseMm % period) + period) % period;
    while (cursor < totalLength) {
      const start = Math.max(0, cursor);
      const end = Math.min(totalLength, cursor + dashLength);
      if (end - start > 0.05) {
        intervals.push({ startDistanceMm: roundNumber(start, 3), endDistanceMm: roundNumber(end, 3) });
      }
      cursor += period;
    }
    return intervals;
  }

  function pointAtDistance(points, distances, target) {
    const n = points.length;
    if (target <= 0) return points[0];
    if (target >= distances[n - 1]) return points[n - 1];
    let lo = 0, hi = n - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (distances[mid] <= target) lo = mid; else hi = mid;
    }
    const span = distances[hi] - distances[lo] || 1;
    const t = clamp((target - distances[lo]) / span, 0, 1);
    return [
      points[lo][0] + (points[hi][0] - points[lo][0]) * t,
      points[lo][1] + (points[hi][1] - points[lo][1]) * t,
    ];
  }

  function subpathBetweenDistances(points, distances, startMm, endMm) {
    const out = [pointAtDistance(points, distances, startMm)];
    let lo = 0, hi = distances.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (distances[mid] <= startMm) lo = mid + 1; else hi = mid;
    }
    for (let i = lo; i < distances.length && distances[i] < endMm; i += 1) {
      out.push(points[i]);
    }
    out.push(pointAtDistance(points, distances, endMm));
    return out;
  }

  function directionArrowPoints(points, distances) {
    const total = distances[distances.length - 1];
    const d1 = Math.min(total * 0.4, 7.5);
    const d2 = Math.min(total * 0.7, 13.5);
    const p1 = pointAtDistance(points, distances, d1);
    const p2 = pointAtDistance(points, distances, d2);
    const dx = p2[0] - p1[0], dy = p2[1] - p1[1];
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const nx = -uy, ny = ux;
    const tip = [p2[0] + ux * 1.4, p2[1] + uy * 1.4];
    const left = [p2[0] - ux * 3.8 + nx * 2.1, p2[1] - uy * 3.8 + ny * 2.1];
    const right = [p2[0] - ux * 3.8 - nx * 2.1, p2[1] - uy * 3.8 - ny * 2.1];
    return [tip, left, right];
  }

  // ---------------------------------------------------------------------------
  // Curve Generator A: Fast Single-Pass Curvature Integrator
  // ---------------------------------------------------------------------------
  function trySinglePassCurve(config, rng) {
    const {
      area: paperArea,
      length: L,
      S,
      EXCL,
      ACCESS,
      minCrossings,
      maxCrossings,
      targetCrossings,
      loopShare = 0.36,
      recAL,
    } = config;

    const scale = S / 12;
    const C = targetCrossings;
    const Cmax = maxCrossings;
    const Cmin = minCrossings;

    // For short routes on big paper, fold inside a proportional region so it stays lively
    const paperA = paperArea.w * paperArea.h;
    const desiredA = L * recAL * 1.35;
    let area;
    if (desiredA < paperA * 0.72) {
      const aspect = between(rng, 0.72, 1.38);
      const rw = Math.min(paperArea.w, Math.max(S * 7, Math.sqrt(desiredA * aspect)));
      const rh = Math.min(paperArea.h, Math.max(S * 7, desiredA / rw));
      area = {
        x: paperArea.x + rng() * (paperArea.w - rw),
        y: paperArea.y + rng() * (paperArea.h - rh),
        w: rw,
        h: rh,
      };
    } else {
      area = { x: paperArea.x, y: paperArea.y, w: paperArea.w, h: paperArea.h };
    }

    const inset = Math.max(1.2, 1.8 * scale);
    const minX = area.x + inset, maxX = area.x + area.w - inset;
    const minY = area.y + inset, maxY = area.y + area.h - inset;

    const xs = [], ys = [], ss = [], ks = [], ths = [];
    const grid = new Map();
    const cellKey = (x, y) => Math.floor(x / S) * 10007 + Math.floor(y / S);
    const crossings = [];
    let theta = between(rng, -28, 28) * DEG;
    let kappa = (rng() < 0.5 ? -1 : 1) / between(rng, 125 * scale, 170 * scale);
    let violations = [];
    let pendingViolation = 0;
    let primitiveStart = 0;
    let failedCheck = false;

    function insert(x, y, s, k, th) {
      const index = xs.length;
      xs.push(x); ys.push(y); ss.push(s); ks.push(k); ths.push(th);
      const key = cellKey(x, y);
      let cell = grid.get(key);
      if (!cell) { cell = []; grid.set(key, cell); }
      cell.push(index);
      return index;
    }
    function rollback(st) {
      for (let idx = xs.length - 1; idx >= st.n; idx -= 1) {
        const cell = grid.get(cellKey(xs[idx], ys[idx]));
        cell.pop();
        xs.pop(); ys.pop(); ss.pop(); ks.pop(); ths.pop();
      }
      crossings.length = st.crossings;
      theta = st.theta;
      kappa = st.kappa;
    }
    const snapshot = () => ({ n: xs.length, crossings: crossings.length, theta, kappa });
    function forNeighbors(x, y, rad, fn) {
      const cx = Math.floor(x / S), cy = Math.floor(y / S);
      for (let dx = -rad; dx <= rad; dx += 1) {
        for (let dy = -rad; dy <= rad; dy += 1) {
          const cell = grid.get((cx + dx) * 10007 + (cy + dy));
          if (cell) for (let i = 0; i < cell.length; i += 1) fn(cell[i]);
        }
      }
    }

    function exempt(a, b) {
      for (let i = 0; i < crossings.length; i += 1) {
        const crossing = crossings[i];
        const radius = S / Math.sin(Math.max(MIN_CROSSING_ANGLE, crossing.angle) * DEG) + 2;
        if (Math.hypot(xs[a] - crossing.x, ys[a] - crossing.y) > radius) continue;
        if (Math.hypot(xs[b] - crossing.x, ys[b] - crossing.y) > radius) continue;
        const reach = radius * 2;
        if ((Math.abs(ss[a] - crossing.sNew) <= reach && Math.abs(ss[b] - crossing.sOld) <= reach)
          || (Math.abs(ss[a] - crossing.sOld) <= reach && Math.abs(ss[b] - crossing.sNew) <= reach)) {
          return true;
        }
      }
      return false;
    }

    function checkPoint(index) {
      const ax = xs[index - 1], ay = ys[index - 1], bx = xs[index], by = ys[index];
      forNeighbors(bx, by, 1, (m) => {
        if (m <= index - 3 && m + 1 < index - 1) {
          const cx = xs[m], cy = ys[m], dx = xs[m + 1], dy = ys[m + 1];
          const hit = segmentIntersection(ax, ay, bx, by, cx, cy, dx, dy);
          if (hit) {
            const v1x = bx - ax, v1y = by - ay, v2x = dx - cx, v2y = dy - cy;
            const cosine = Math.abs(v1x * v2x + v1y * v2y) / (Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y) || 1);
            const angle = Math.acos(Math.min(1, cosine)) / DEG;
            const sOld = ss[m] + hit.u * (ss[m + 1] - ss[m]);
            const sNew = ss[index - 1] + hit.t * (ss[index] - ss[index - 1]);
            if (angle < MIN_CROSSING_ANGLE || sOld < ACCESS || crossings.length >= Cmax) failedCheck = true;
            crossings.push({ x: hit.x, y: hit.y, angle, sOld, sNew, kind: m >= primitiveStart ? "loop" : "remote" });
          }
        }
        if (ss[index] - ss[m] > EXCL) {
          const d = Math.hypot(xs[m] - bx, ys[m] - by);
          if (d < S) violations.push([index, m]);
        }
      });
      if (violations.length > 6000) failedCheck = true;
      while (pendingViolation < violations.length) {
        const [a, b] = violations[pendingViolation];
        if (ss[index] - ss[a] < 45 * scale + 5) break;
        if (!exempt(a, b)) { failedCheck = true; break; }
        pendingViolation += 1;
      }
    }

    function simulate(pieces) {
      violations = [];
      pendingViolation = 0;
      failedCheck = false;
      primitiveStart = Math.max(0, xs.length - 1);
      const crossingBase = crossings.length;
      let reachedEnd = false;
      outer:
      for (let pi = 0; pi < pieces.length; pi += 1) {
        const piece = pieces[pi];
        const steps = Math.max(1, Math.round(piece.len));
        const h = piece.len / steps;
        const k0 = kappa;
        for (let step = 0; step < steps; step += 1) {
          const kMid = k0 + (piece.k1 - k0) * (step + 0.5) / steps;
          let hh = h;
          const s0 = ss[ss.length - 1];
          if (s0 + hh >= L) { hh = L - s0; reachedEnd = true; }
          const headingMid = theta + kMid * hh / 2;
          theta += kMid * hh;
          const x = xs[xs.length - 1] + hh * Math.cos(headingMid);
          const y = ys[ys.length - 1] + hh * Math.sin(headingMid);
          if (x < minX || x > maxX || y < minY || y > maxY) return { ok: false };
          const index = insert(x, y, s0 + hh, kMid, theta);
          checkPoint(index);
          if (failedCheck) return { ok: false };
          if (reachedEnd) { kappa = kMid; break outer; }
        }
        kappa = piece.k1;
      }
      const added = crossings.slice(crossingBase);
      if (crossings.length > Cmax) return { ok: false };
      for (let i = 0; i < added.length; i += 1) {
        const cr = added[i];
        if (cr.angle < MIN_CROSSING_ANGLE || cr.sOld < ACCESS) return { ok: false };
        for (let j = 0; j < crossings.length; j += 1) {
          const other = crossings[j];
          if (other !== cr && Math.hypot(other.x - cr.x, other.y - cr.y) < S) return { ok: false };
        }
      }
      for (let i = 0; i < violations.length; i += 1) {
        if (!exempt(violations[i][0], violations[i][1])) return { ok: false };
      }
      if (reachedEnd) {
        if (crossings.length < Cmin || crossings.length > Cmax) return { ok: false };
        if (crossings.some((cr) => L - cr.sNew < ACCESS)) return { ok: false };
      }
      return { ok: true, reachedEnd, added: added.length };
    }

    function build(type, sign) {
      const pieces = [];
      let k = kappa;
      const ramp = (len, k1) => { pieces.push({ len, k1 }); k = k1; };
      const hold = (len) => { if (len > 0.5) pieces.push({ len, k1: k }); };
      const soft = () => (rng() < 0.5 ? -1 : 1) / between(rng, 105 * scale, 170 * scale);
      const arc = (sgn, radius, turnDeg, rampIn, rampOut, kEnd) => {
        const target = sgn / radius;
        const turnIn = (k + target) / 2 * rampIn;
        const turnOut = (target + kEnd) / 2 * rampOut;
        const plateau = (sgn * turnDeg * DEG - turnIn - turnOut) / target;
        ramp(rampIn, target);
        hold(Math.max(0, plateau));
        ramp(rampOut, kEnd);
      };
      if (type === "sweep") {
        arc(sign, between(rng, 32 * scale, 148 * scale), between(rng, 48, 185), between(rng, 11 * scale, 23 * scale), between(rng, 11 * scale, 23 * scale), soft());
      } else if (type === "loop") {
        arc(sign, between(rng, 7.6 * scale, 11 * scale), between(rng, 300, 348), between(rng, 20 * scale, 35 * scale), between(rng, 20 * scale, 35 * scale), soft());
      } else if (type === "hairpin") {
        arc(sign, between(rng, 13 * scale, 24 * scale), between(rng, 148, 215), between(rng, 10 * scale, 17 * scale), between(rng, 10 * scale, 17 * scale), soft());
      } else if (type === "sturn") {
        arc(sign, between(rng, 24 * scale, 56 * scale), between(rng, 88, 155), between(rng, 10 * scale, 17 * scale), between(rng, 11 * scale, 19 * scale), -sign / between(rng, 105 * scale, 170 * scale));
        arc(-sign, between(rng, 24 * scale, 56 * scale), between(rng, 88, 155), between(rng, 10 * scale, 17 * scale), between(rng, 10 * scale, 17 * scale), soft());
      } else if (type === "return") {
        const n = xs.length, px = xs[n - 1], py = ys[n - 1], sNow = ss[n - 1];
        let plan = null;
        for (let tries = 0; tries < 40 && !plan; tries += 1) {
          const m = Math.floor(rng() * n);
          if (sNow - ss[m] < 85 * scale || ss[m] < ACCESS + 8) continue;
          const d = Math.hypot(xs[m] - px, ys[m] - py);
          if (d < 30 * scale || d > 210 * scale) continue;
          const bearing = Math.atan2(ys[m] - py, xs[m] - px);
          const alpha = Math.atan2(Math.sin(bearing - theta), Math.cos(bearing - theta));
          if (Math.abs(alpha) < 8 * DEG || Math.abs(alpha) > 100 * DEG) continue;
          const radius = d / (2 * Math.sin(Math.abs(alpha)));
          if (radius < 18 * scale) continue;
          const arrival = theta + 2 * alpha;
          let crossingAngle = Math.abs(Math.atan2(Math.sin(arrival - ths[m]), Math.cos(arrival - ths[m])));
          if (crossingAngle > Math.PI / 2) crossingAngle = Math.PI - crossingAngle;
          if (crossingAngle < 48 * DEG) continue;
          plan = { alpha, radius };
        }
        if (!plan) return build("sweep", sign);
        const kArc = Math.sign(plan.alpha) / Math.min(plan.radius, 400);
        const arcLength = plan.radius * 2 * Math.abs(plan.alpha);
        const rampLength = Math.min(12 * scale, arcLength * 0.4);
        ramp(rampLength, kArc);
        hold(arcLength - rampLength);
        ramp(between(rng, 9 * scale, 15 * scale), (rng() < 0.5 ? -1 : 1) / between(rng, 140 * scale, 210 * scale));
        hold(between(rng, 18 * scale, 40 * scale));
      } else {
        ramp(between(rng, 8 * scale, 14 * scale), sign / between(rng, 130 * scale, 210 * scale));
        hold(between(rng, 18 * scale, 60 * scale));
      }
      return pieces;
    }

    insert(area.x + between(rng, 6, Math.min(16, area.w * 0.12)), area.y + area.h * between(rng, 0.12, 0.44), 0, kappa, theta);
    const lead = simulate([{ len: Math.min(L * 0.12, between(rng, 24 * scale, 36 * scale)), k1: kappa }]);
    if (!lead.ok) return { ok: false, progress: 0 };

    const loopsWanted = Math.round(C * loopShare);
    const remoteWanted = Math.max(0, C - loopsWanted);
    const stack = [];
    let failures = 0;
    let lastSign = Math.sign(kappa) || 1;
    const coarseCols = 4, coarseRows = 6;
    const coarseIndex = (x, y) => clamp(Math.floor((y - area.y) / (area.h / coarseRows)), 0, coarseRows - 1) * coarseCols
      + clamp(Math.floor((x - area.x) / (area.w / coarseCols)), 0, coarseCols - 1);

    while (ss[ss.length - 1] < L - 1e-6) {
      const s = ss[ss.length - 1];
      const remaining = L - s;
      const deficit = Math.max(0, Cmin - crossings.length);
      let loops = 0;
      for (let i = 0; i < crossings.length; i += 1) if (crossings[i].kind === "loop") loops += 1;
      const remotes = crossings.length - loops;
      const loopsExpected = loopsWanted * Math.min(1, s / (L * 0.8));
      const remotesExpected = remoteWanted * Math.min(1, s / (L * 0.8));
      const weights = { sweep: 0.4, hairpin: 0.14, sturn: 0.14, glide: 0.08, loop: 0, return: 0 };
      if (crossings.length < Cmax && L > 450) {
        weights.loop = loops < loopsExpected ? 0.28 : loops < loopsWanted ? 0.08 : 0.03;
        weights.return = s > 125 * scale && remotes < remoteWanted ? (remotes < remotesExpected ? 0.72 : 0.3) : 0.08;
        if (deficit > 0 && s > L * 0.5 && remaining < deficit * 85 * scale + 70) {
          weights.loop = 2.0;
          weights.return *= 0.4;
        }
      }
      const totalWeight = weights.sweep + weights.hairpin + weights.sturn + weights.glide + weights.loop + weights.return;
      const base = snapshot();
      const visits = new Array(coarseCols * coarseRows).fill(0);
      for (let i = 0; i < xs.length; i += 2) visits[coarseIndex(xs[i], ys[i])] += 1;
      const maxVisits = Math.max(1, ...visits);
      const px = xs[xs.length - 1], py = ys[ys.length - 1];
      const edgeNow = Math.min(px - minX, maxX - px, py - minY, maxY - py);
      const toCenterX = area.x + area.w / 2 - px, toCenterY = area.y + area.h / 2 - py;
      const centerSign = Math.cos(theta) * toCenterY - Math.sin(theta) * toCenterX >= 0 ? 1 : -1;
      const centerBias = edgeNow < 75 * scale ? 0.85 - edgeNow / (190 * scale) : 0;

      let best = null;
      for (let candidate = 0; candidate < 16; candidate += 1) {
        let roll = rng() * totalWeight;
        let type = "sweep";
        for (const name of ["sweep", "hairpin", "sturn", "glide", "loop", "return"]) {
          roll -= weights[name];
          if (roll <= 0) { type = name; break; }
        }
        const sign = rng() < centerBias ? centerSign : rng() < 0.55 ? lastSign : -lastSign;
        const pieces = build(type, sign);
        const result = simulate(pieces);
        if (result.ok) {
          const sEnd = ss[ss.length - 1];
          const progress = Math.min(1, sEnd / (L * 0.82));
          let loopsNow = 0;
          for (let i = 0; i < crossings.length; i += 1) if (crossings[i].kind === "loop") loopsNow += 1;
          const remotesNow = crossings.length - loopsNow;
          let score = -Math.abs(crossings.length - C * progress) * 1.4 + rng() * 2.5;
          score += Math.min(remotesNow - remotes, Math.max(0, remoteWanted - remotes)) * 2.8;
          const ex = xs[xs.length - 1], ey = ys[ys.length - 1];
          const edge = Math.min(ex - minX, maxX - ex, ey - minY, maxY - ey);
          let crowd = 0;
          forNeighbors(ex, ey, 3, (m) => { if (sEnd - ss[m] > 40 * scale && Math.hypot(xs[m] - ex, ys[m] - ey) < 3 * S) crowd += 1; });
          score += Math.min(edge, 48 * scale) / (11 * scale) - crowd * 0.045;
          score += (1 - visits[coarseIndex(ex, ey)] / maxVisits) * 3.4;
          if (type === "loop" && crossings.length < Cmax && loopsNow <= Math.ceil(loopsExpected)) score += 0.9;
          if (!best || score > best.score) best = { score, pieces, sign };
        }
        rollback(base);
      }
      if (!best) {
        failures += 1;
        if (failures > 34 || stack.length === 0) return { ok: false, progress: s / L };
        const depth = remaining < 240 ? 2 + (failures % 3) : failures % 4 === 0 ? 2 : 1;
        let st = null;
        for (let d = 0; d < depth && stack.length > 1; d += 1) st = stack.pop();
        if (st) rollback(st);
        continue;
      }
      stack.push(base);
      const committed = simulate(best.pieces);
      if (!committed.ok) return { ok: false, progress: s / L };
      lastSign = best.sign;
    }

    return {
      ok: crossings.length >= Cmin && crossings.length <= Cmax,
      progress: 1,
      engine: "single-pass",
      points: xs.map((x, i) => [x, ys[i]]),
      distances: ss,
      curvatures: ks,
      headings: ths,
      crossings,
    };
  }

  // ---------------------------------------------------------------------------
  // Curve Generator B: Distance-Field Steering + Multi-pass Weaving (High Density)
  // Generalized to any minimum spacing S (12, 10, 8, 6 mm).
  // ---------------------------------------------------------------------------
  function tryWeavingCurve(config, rng) {
    const {
      area,
      length: L,
      S,
      EXCL,
      ACCESS,
      minCrossings,
      maxCrossings,
      loopShare = 0.28,
    } = config;

    const scale = S / 12;
    const inset = Math.max(1.2, 1.6 * scale);
    const minX = area.x + inset, maxX = area.x + area.w - inset;
    const minY = area.y + inset, maxY = area.y + area.h - inset;

    const dfStep = Math.max(4, Math.round(6 * scale));
    const dfCols = Math.max(4, Math.floor(area.w / dfStep));
    const dfRows = Math.max(4, Math.floor(area.h / dfStep));
    const dfDx = area.w / dfCols;
    const dfDy = area.h / dfRows;
    const dfCount = dfCols * dfRows;
    const dfCx = new Float32Array(dfCount);
    const dfCy = new Float32Array(dfCount);
    const dfWall = new Float32Array(dfCount);
    const maxDF = 60 * scale;

    for (let r = 0; r < dfRows; r += 1) {
      const cy = area.y + (r + 0.5) * dfDy;
      for (let c = 0; c < dfCols; c += 1) {
        const idx = r * dfCols + c;
        const cx = area.x + (c + 0.5) * dfDx;
        dfCx[idx] = cx;
        dfCy[idx] = cy;
        const edge = Math.min(cx - minX, maxX - cx, cy - minY, maxY - cy);
        dfWall[idx] = Math.min(maxDF, edge + 14 * scale);
      }
    }

    const dfDist = new Float32Array(dfWall);

    function updateDF(fromIndex, reset) {
      if (reset) dfDist.set(dfWall);
      const n = xs.length;
      const rad = 62 * scale;
      const radC = Math.ceil(rad / dfDx);
      const radR = Math.ceil(rad / dfDy);
      for (let i = fromIndex; i < n; i += 2) {
        const px = xs[i], py = ys[i];
        const cc = Math.floor((px - area.x) / dfDx);
        const rr = Math.floor((py - area.y) / dfDy);
        const r0 = Math.max(0, rr - radR), r1 = Math.min(dfRows - 1, rr + radR);
        const c0 = Math.max(0, cc - radC), c1 = Math.min(dfCols - 1, cc + radC);
        for (let r = r0; r <= r1; r += 1) {
          const dy = dfCy[r * dfCols] - py;
          const dy2 = dy * dy;
          const rowOff = r * dfCols;
          for (let c = c0; c <= c1; c += 1) {
            const idx = rowOff + c;
            const dx = dfCx[idx] - px;
            const d2 = dx * dx + dy2;
            const cur = dfDist[idx];
            if (d2 < cur * cur) dfDist[idx] = Math.sqrt(d2);
          }
        }
      }
    }

    function sampleDF(x, y) {
      if (x < minX || x > maxX || y < minY || y > maxY) return 0;
      const c = clamp(Math.floor((x - area.x) / dfDx), 0, dfCols - 1);
      const r = clamp(Math.floor((y - area.y) / dfDy), 0, dfRows - 1);
      return dfDist[r * dfCols + c];
    }

    function getTopPockets(px, py, minDist, maxRange) {
      const list = [];
      for (let idx = 0; idx < dfCount; idx += 1) {
        const val = dfDist[idx];
        if (val < minDist) continue;
        const dist = Math.hypot(dfCx[idx] - px, dfCy[idx] - py);
        if (dist < 24 * scale || dist > maxRange) continue;
        const w = (val * val) / (28 * scale + dist * 0.45);
        list.push({ x: dfCx[idx], y: dfCy[idx], val, dist, w });
      }
      list.sort((a, b) => b.w - a.w);
      return list.slice(0, 24);
    }

    const xs = [], ys = [], ss = [], ks = [], ths = [];
    const grid = new Map();
    const cellKey = (x, y) => Math.floor(x / S) * 10007 + Math.floor(y / S);
    const crossings = [];
    let theta = between(rng, -32, 32) * DEG;
    let kappa = (rng() < 0.5 ? -1 : 1) / between(rng, 100 * scale, 160 * scale);
    let violations = [];
    let pendingViolation = 0;
    let primitiveStart = 0;
    let failedCheck = false;

    function insert(x, y, s, k, th) {
      const index = xs.length;
      xs.push(x); ys.push(y); ss.push(s); ks.push(k); ths.push(th);
      const key = cellKey(x, y);
      let cell = grid.get(key);
      if (!cell) { cell = []; grid.set(key, cell); }
      cell.push(index);
      return index;
    }
    function rollback(st) {
      for (let idx = xs.length - 1; idx >= st.n; idx -= 1) {
        const cell = grid.get(cellKey(xs[idx], ys[idx]));
        cell.pop();
        xs.pop(); ys.pop(); ss.pop(); ks.pop(); ths.pop();
      }
      crossings.length = st.crossings;
      theta = st.theta;
      kappa = st.kappa;
    }
    const snapshot = () => ({ n: xs.length, crossings: crossings.length, theta, kappa });
    function forNeighbors(x, y, rad, fn) {
      const cx = Math.floor(x / S), cy = Math.floor(y / S);
      for (let dx = -rad; dx <= rad; dx += 1) {
        for (let dy = -rad; dy <= rad; dy += 1) {
          const cell = grid.get((cx + dx) * 10007 + (cy + dy));
          if (cell) for (let i = 0; i < cell.length; i += 1) fn(cell[i]);
        }
      }
    }

    function exempt(a, b) {
      for (let i = 0; i < crossings.length; i += 1) {
        const crossing = crossings[i];
        const radius = S / Math.sin(Math.max(MIN_CROSSING_ANGLE, crossing.angle) * DEG) + 2;
        if (Math.hypot(xs[a] - crossing.x, ys[a] - crossing.y) > radius) continue;
        if (Math.hypot(xs[b] - crossing.x, ys[b] - crossing.y) > radius) continue;
        const reach = radius * 2;
        if ((Math.abs(ss[a] - crossing.sNew) <= reach && Math.abs(ss[b] - crossing.sOld) <= reach)
          || (Math.abs(ss[a] - crossing.sOld) <= reach && Math.abs(ss[b] - crossing.sNew) <= reach)) {
          return true;
        }
      }
      return false;
    }

    function checkPoint(index) {
      const ax = xs[index - 1], ay = ys[index - 1], bx = xs[index], by = ys[index];
      forNeighbors(bx, by, 1, (m) => {
        if (m <= index - 3 && m + 1 < index - 1) {
          const cx = xs[m], cy = ys[m], dx = xs[m + 1], dy = ys[m + 1];
          const hit = segmentIntersection(ax, ay, bx, by, cx, cy, dx, dy);
          if (hit) {
            const v1x = bx - ax, v1y = by - ay, v2x = dx - cx, v2y = dy - cy;
            const cosine = Math.abs(v1x * v2x + v1y * v2y) / (Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y) || 1);
            const angle = Math.acos(Math.min(1, cosine)) / DEG;
            const sOld = ss[m] + hit.u * (ss[m + 1] - ss[m]);
            const sNew = ss[index - 1] + hit.t * (ss[index] - ss[index - 1]);
            if (angle < MIN_CROSSING_ANGLE || sOld < ACCESS || crossings.length >= maxCrossings) failedCheck = true;
            crossings.push({ x: hit.x, y: hit.y, angle, sOld, sNew, kind: m >= primitiveStart ? "loop" : "remote" });
          }
        }
        if (ss[index] - ss[m] > EXCL) {
          const d = Math.hypot(xs[m] - bx, ys[m] - by);
          if (d < S) violations.push([index, m]);
        }
      });
      if (violations.length > 6000) failedCheck = true;
      while (pendingViolation < violations.length) {
        const [a, b] = violations[pendingViolation];
        if (ss[index] - ss[a] < 45 * scale + 5) break;
        if (!exempt(a, b)) { failedCheck = true; break; }
        pendingViolation += 1;
      }
    }

    function simulate(pieces) {
      violations = [];
      pendingViolation = 0;
      failedCheck = false;
      primitiveStart = Math.max(0, xs.length - 1);
      const crossingBase = crossings.length;
      let reachedEnd = false;
      outer:
      for (let pi = 0; pi < pieces.length; pi += 1) {
        const piece = pieces[pi];
        const steps = Math.max(1, Math.round(piece.len));
        const h = piece.len / steps;
        const k0 = kappa;
        for (let step = 0; step < steps; step += 1) {
          const kMid = k0 + (piece.k1 - k0) * (step + 0.5) / steps;
          let hh = h;
          const s0 = ss[ss.length - 1];
          if (s0 + hh >= L) { hh = L - s0; reachedEnd = true; }
          const headingMid = theta + kMid * hh / 2;
          theta += kMid * hh;
          const x = xs[xs.length - 1] + hh * Math.cos(headingMid);
          const y = ys[ys.length - 1] + hh * Math.sin(headingMid);
          if (x < minX || x > maxX || y < minY || y > maxY) return { ok: false };
          const index = insert(x, y, s0 + hh, kMid, theta);
          checkPoint(index);
          if (failedCheck) return { ok: false };
          if (reachedEnd) { kappa = kMid; break outer; }
        }
        kappa = piece.k1;
      }
      const added = crossings.slice(crossingBase);
      if (crossings.length > maxCrossings) return { ok: false };
      for (let i = 0; i < added.length; i += 1) {
        const cr = added[i];
        if (cr.angle < MIN_CROSSING_ANGLE || cr.sOld < ACCESS) return { ok: false };
        for (let j = 0; j < crossings.length; j += 1) {
          const other = crossings[j];
          if (other !== cr && Math.hypot(other.x - cr.x, other.y - cr.y) < S) return { ok: false };
        }
      }
      for (let i = 0; i < violations.length; i += 1) {
        if (!exempt(violations[i][0], violations[i][1])) return { ok: false };
      }
      if (reachedEnd) {
        if (crossings.length < minCrossings || crossings.length > maxCrossings) return { ok: false };
        if (crossings.some((cr) => L - cr.sNew < ACCESS)) return { ok: false };
      }
      return { ok: true, reachedEnd, added };
    }

    function buildWeaveTo(tx, ty, overshoot) {
      const px = xs[xs.length - 1], py = ys[ys.length - 1];
      const d = Math.hypot(tx - px, ty - py);
      if (d < 18 * scale) return null;
      const bearing = Math.atan2(ty - py, tx - px);
      const alpha = Math.atan2(Math.sin(bearing - theta), Math.cos(bearing - theta));
      if (Math.abs(alpha) > 125 * DEG) return null;
      const pieces = [];
      if (Math.abs(alpha) < 5 * DEG) {
        const kG = (rng() < 0.5 ? -1 : 1) / between(rng, 180 * scale, 340 * scale);
        pieces.push({ len: 10 * scale, k1: kG });
        pieces.push({ len: Math.max(10 * scale, d + overshoot - 10 * scale), k1: kG });
        return pieces;
      }
      const radius = d / (2 * Math.sin(Math.abs(alpha)));
      if (radius < 11.5 * scale) return null;
      const kArc = Math.sign(alpha) / Math.min(radius, 350);
      const arcLen = radius * 2 * Math.abs(alpha);
      const rampIn = Math.min(14 * scale, arcLen * 0.35);
      pieces.push({ len: rampIn, k1: kArc });
      if (arcLen - rampIn > 0.5) pieces.push({ len: arcLen - rampIn, k1: kArc });
      if (overshoot > 4 * scale) {
        const kOut = (rng() < 0.5 ? -1 : 1) / between(rng, 110 * scale, 220 * scale);
        const rOut = Math.min(12 * scale, overshoot);
        pieces.push({ len: rOut, k1: kOut });
        if (overshoot - rOut > 1) pieces.push({ len: overshoot - rOut, k1: kOut });
      }
      return pieces;
    }

    function buildPrimitive(type, sign, phase) {
      const pieces = [];
      let k = kappa;
      const ramp = (len, k1) => { pieces.push({ len, k1 }); k = k1; };
      const hold = (len) => { if (len > 0.5) pieces.push({ len, k1: k }); };
      const soft = () => (rng() < 0.5 ? -1 : 1) / between(rng, 100 * scale, 175 * scale);
      const arc = (sgn, radius, turnDeg, rampIn, rampOut, kEnd) => {
        const target = sgn / radius;
        const turnIn = (k + target) / 2 * rampIn;
        const turnOut = (target + kEnd) / 2 * rampOut;
        const plateau = (sgn * turnDeg * DEG - turnIn - turnOut) / target;
        ramp(rampIn, target);
        hold(Math.max(0, plateau));
        ramp(rampOut, kEnd);
      };
      if (type === "sweep") {
        const rMin = (phase === 1 ? 42 : phase === 2 ? 26 : 18) * scale;
        const rMax = (phase === 1 ? 150 : phase === 2 ? 95 : 58) * scale;
        arc(sign, between(rng, rMin, rMax), between(rng, 45, phase === 1 ? 185 : 145), between(rng, 10 * scale, 20 * scale), between(rng, 10 * scale, 20 * scale), soft());
      } else if (type === "loop") {
        arc(sign, between(rng, 7.8 * scale, 10.8 * scale), between(rng, 300, 345), between(rng, 19 * scale, 29 * scale), between(rng, 19 * scale, 29 * scale), soft());
      } else if (type === "hairpin") {
        arc(sign, between(rng, 12.5 * scale, 22 * scale), between(rng, 135, 210), between(rng, 8 * scale, 15 * scale), between(rng, 8 * scale, 15 * scale), soft());
      } else if (type === "sturn") {
        const r1 = (phase === 1 ? between(rng, 26, 62) : between(rng, 17, 40)) * scale;
        const r2 = (phase === 1 ? between(rng, 26, 62) : between(rng, 17, 40)) * scale;
        arc(sign, r1, between(rng, 75, 145), between(rng, 8 * scale, 15 * scale), between(rng, 10 * scale, 16 * scale), -sign / between(rng, 100 * scale, 165 * scale));
        arc(-sign, r2, between(rng, 75, 145), between(rng, 8 * scale, 15 * scale), between(rng, 8 * scale, 15 * scale), soft());
      } else if (type === "crossJump") {
        const n = xs.length, px = xs[n - 1], py = ys[n - 1], sNow = ss[n - 1];
        let bestPlan = null;
        for (let tries = 0; tries < 44; tries += 1) {
          const m = Math.floor(rng() * n);
          if (sNow - ss[m] < 80 * scale || ss[m] < ACCESS + 8) continue;
          const d = Math.hypot(xs[m] - px, ys[m] - py);
          if (d < 26 * scale || d > 170 * scale) continue;
          const bearing = Math.atan2(ys[m] - py, xs[m] - px);
          const alpha = Math.atan2(Math.sin(bearing - theta), Math.cos(bearing - theta));
          if (Math.abs(alpha) < 6 * DEG || Math.abs(alpha) > 105 * DEG) continue;
          const radius = d / (2 * Math.sin(Math.abs(alpha)));
          if (radius < 15 * scale) continue;
          const arrival = theta + 2 * alpha;
          let crossingAngle = Math.abs(Math.atan2(Math.sin(arrival - ths[m]), Math.cos(arrival - ths[m])));
          if (crossingAngle > Math.PI / 2) crossingAngle = Math.PI - crossingAngle;
          if (crossingAngle < 50 * DEG) continue;
          const landDF = sampleDF(xs[m] + 22 * scale * Math.cos(arrival), ys[m] + 22 * scale * Math.sin(arrival));
          if (landDF < 11 * scale) continue;
          if (!bestPlan || landDF > bestPlan.landDF) bestPlan = { alpha, radius, landDF };
        }
        if (!bestPlan) return buildPrimitive("sweep", sign, phase);
        const kArc = Math.sign(bestPlan.alpha) / Math.min(bestPlan.radius, 380);
        const arcLen = bestPlan.radius * 2 * Math.abs(bestPlan.alpha);
        const rampLen = Math.min(11 * scale, arcLen * 0.4);
        ramp(rampLen, kArc);
        hold(arcLen - rampLen);
        ramp(between(rng, 9 * scale, 14 * scale), soft());
        hold(between(rng, 16 * scale, 34 * scale));
      } else {
        arc(sign, between(rng, 13 * scale, 34 * scale), between(rng, 40, 110), between(rng, 7 * scale, 13 * scale), between(rng, 7 * scale, 13 * scale), soft());
      }
      return pieces;
    }

    insert(area.x + between(rng, 6, 20), area.y + area.h * between(rng, 0.1, 0.45), 0, kappa, theta);
    const lead = simulate([{ len: between(rng, 22 * scale, 34 * scale), k1: kappa }]);
    if (!lead.ok) return { ok: false, progress: 0 };
    updateDF(0, false);

    const stack = [];
    let failures = 0;
    let lastSign = Math.sign(kappa) || 1;
    let maxProgress = 0;

    while (ss[ss.length - 1] < L - 1e-6) {
      const s = ss[ss.length - 1];
      const frac = s / L;
      if (frac > maxProgress) maxProgress = frac;
      const remaining = L - s;
      const phase = frac < 0.36 ? 1 : frac < 0.78 ? 2 : 3;

      const px = xs[xs.length - 1], py = ys[ys.length - 1];
      const pockets = getTopPockets(px, py, (phase === 1 ? 21 : phase === 2 ? 14.5 : 12) * scale, (phase === 1 ? 235 : phase === 2 ? 168 : 112) * scale);

      let loops = 0;
      for (let i = 0; i < crossings.length; i += 1) if (crossings[i].kind === "loop") loops += 1;
      const expectedLoops = Math.max(2, Math.round((L / (95 * scale)) * loopShare)) * Math.min(1, frac / 0.78);
      const loopDeficit = expectedLoops - loops;
      const aheadLoopDF = sampleDF(px + 20 * scale * Math.cos(theta), py + 20 * scale * Math.sin(theta));
      const wantLoop = crossings.length < maxCrossings && loopDeficit > -0.5 && aheadLoopDF >= 11 * scale && remaining > 90 * scale;

      const edgeNow = Math.min(px - minX, maxX - px, py - minY, maxY - py);
      const toCenterX = area.x + area.w / 2 - px, toCenterY = area.y + area.h / 2 - py;
      const centerSign = Math.cos(theta) * toCenterY - Math.sin(theta) * toCenterX >= 0 ? 1 : -1;
      const centerBias = edgeNow < 65 * scale ? 0.85 - edgeNow / (180 * scale) : 0;

      const base = snapshot();
      let best = null;
      const numCandidates = phase === 1 ? 24 : phase === 2 ? 28 : 32;

      for (let ci = 0; ci < numCandidates; ci += 1) {
        let pieces = null;
        const sign = rng() < centerBias ? centerSign : rng() < 0.52 ? lastSign : -lastSign;
        if (ci < Math.min(11, pockets.length)) {
          const pk = pockets[ci < 5 ? ci : Math.floor(rng() * pockets.length)];
          pieces = buildWeaveTo(pk.x + between(rng, -4 * scale, 4 * scale), pk.y + between(rng, -4 * scale, 4 * scale), between(rng, 4 * scale, (phase === 3 ? 15 : 26) * scale));
        } else if (ci < 16 && s > 105 * scale && phase >= 2) {
          pieces = buildPrimitive("crossJump", sign, phase);
        } else if (wantLoop && ci >= 16 && ci < 22) {
          pieces = buildPrimitive("loop", ci % 2 === 0 ? sign : -sign, phase);
        } else {
          const types = phase === 1
            ? ["sweep", "sweep", "sturn", "hairpin", "loop"]
            : phase === 2
              ? ["sweep", "sturn", "hairpin", "crossJump", "nimble"]
              : ["nimble", "nimble", "hairpin", "sweep", "crossJump"];
          pieces = buildPrimitive(types[Math.floor(rng() * types.length)], sign, phase);
        }
        if (!pieces || pieces.length === 0) continue;

        const result = simulate(pieces);
        if (result.ok) {
          const n0 = base.n, n1 = xs.length;
          let dfSum = 0, dfSamples = 0;
          for (let i = n0; i < n1; i += 4) { dfSum += sampleDF(xs[i], ys[i]); dfSamples += 1; }
          const avgDF = (dfSum / Math.max(1, dfSamples)) / scale;

          const ex = xs[n1 - 1], ey = ys[n1 - 1];
          const endDF = sampleDF(ex, ey) / scale;
          const ahead1 = sampleDF(ex + 16 * scale * Math.cos(theta), ey + 16 * scale * Math.sin(theta)) / scale;
          const ahead2 = sampleDF(ex + 30 * scale * Math.cos(theta), ey + 30 * scale * Math.sin(theta)) / scale;
          const edgeEnd = Math.min(ex - minX, maxX - ex, ey - minY, maxY - ey) / scale;

          let score = avgDF * 0.42 + Math.min(endDF, 36) * 0.25 + Math.min(ahead1, 36) * 0.35 + Math.min(ahead2, 36) * 0.2;
          if (ahead1 < 11 && remaining > 40 * scale) score -= 18;
          if (edgeEnd < 10 && remaining > 40 * scale) {
            const wx = ex + 14 * scale * Math.cos(theta), wy = ey + 14 * scale * Math.sin(theta);
            if (wx < minX || wx > maxX || wy < minY || wy > maxY) score -= 20;
          }
          for (let i = 0; i < result.added.length; i += 1) {
            const cr = result.added[i];
            const angleBonus = Math.min(cr.angle, 85) / 85;
            if (cr.kind === "remote") score += (phase >= 2 ? 4.2 : 1.5) * angleBonus;
            else if (cr.kind === "loop" && wantLoop) score += (loopDeficit > 1 ? 14 : 8) * angleBonus;
          }
          if (phase === 3) score += Math.min(n1 - n0, 80) * 0.06;
          if (result.reachedEnd) score += 100;
          score += rng() * 3.2;

          if (!best || score > best.score) best = { score, pieces, sign };
        }
        rollback(base);
      }

      if (!best) {
        failures += 1;
        if (failures > 60 || stack.length === 0) return { ok: false, progress: maxProgress };
        const depth = failures % 6 === 0 ? Math.min(stack.length - 1, 5) : remaining < 260 ? 2 + (failures % 3) : 1 + (failures % 2);
        let st = null;
        for (let d = 0; d < depth && stack.length > 1; d += 1) st = stack.pop();
        if (st) { rollback(st); updateDF(0, true); }
        continue;
      }

      stack.push(base);
      const prevN = xs.length;
      const committed = simulate(best.pieces);
      if (!committed.ok) return { ok: false, progress: maxProgress };
      updateDF(prevN, false);
      lastSign = best.sign;
    }

    return {
      ok: crossings.length >= minCrossings && crossings.length <= maxCrossings,
      progress: 1,
      engine: "sdf-weaving",
      points: xs.map((x, i) => [x, ys[i]]),
      distances: ss,
      curvatures: ks,
      headings: ths,
      crossings,
    };
  }

  // Hybrid curve generator: fast single-pass first, seamless SDF+Weaving for ultra-dense lengths
  function generateCurve(config, seed) {
    const started = Date.now();
    const { area, length: L, S } = config;
    const preset = DENSITY_PRESETS[S] || DENSITY_PRESETS[10];
    const EXCL = Math.max(8, Math.round(S * 1.25));
    const ACCESS = Math.max(10, Math.round(S * 1.45));
    const AL = (area.w * area.h) / L;
    const scale = S / 12;

    const minCrossings = L < 600 ? 0 : Math.max(1, Math.round(L / (165 * Math.sqrt(scale))));
    const maxCrossings = Math.max(6, Math.round(L / (32 * scale)));
    const targetCrossings = L < 600 ? Math.round(L / 220) : Math.round(L / (85 * Math.sqrt(scale)));

    const runCfg = {
      area,
      length: L,
      S,
      EXCL,
      ACCESS,
      minCrossings,
      maxCrossings,
      targetCrossings,
      loopShare: 0.35,
      recAL: preset.recAL,
    };

    const fullFillExpected = AL <= preset.recAL * 1.65;
    const highPressure = AL < preset.recAL * 0.94;
    let best = null;

    function evaluateCandidate(res, attempt) {
      res.attempt = attempt;
      if (!res.ok) {
        if (!best || (!best.ok && (res.progress || 0) > (best.progress || 0))) best = res;
        return false;
      }
      const minSpacing = measureCurveSpacing(res.points, res.distances, res.crossings, S, EXCL);
      const coverage = computePaperCoverage(res.points, area);
      res.minSpacing = minSpacing;
      res.coverage = coverage;
      if (minSpacing < S - 0.02) return false;
      const minAngle = res.crossings.length ? Math.min(...res.crossings.map((c) => c.angle)) : 90;
      res.minAngle = minAngle;
      const score = coverage.count * 32 + Math.min(coverage.widthPct, coverage.heightPct) * 1.5 + (coverage.widthPct + coverage.heightPct) * 0.25;
      res.score = score;
      if (!best || !best.ok || score > best.score) best = res;
      if (!fullFillExpected) return true;
      return coverage.count === 9 && coverage.widthPct >= 86 && coverage.heightPct >= 86;
    }

    // Phase 1: Try fast single-pass first (unless already in extreme pressure zone)
    const spAttempts = highPressure ? 4 : 18;
    const spBudget = highPressure ? 1600 : 4200;
    for (let attempt = 0; attempt < spAttempts; attempt += 1) {
      if (attempt > 0 && Date.now() - started > spBudget) break;
      const rng = rngFrom(hashSeed(seed, "curve-sp", attempt));
      const res = trySinglePassCurve(runCfg, rng);
      if (evaluateCandidate(res, attempt)) break;
    }

    // Phase 2: If single-pass didn't find a full valid route, invoke SDF + Multi-pass Weaving!
    if (!best || !best.ok) {
      const weaveStart = Date.now();
      for (let attempt = 0; attempt < 14; attempt += 1) {
        if (attempt > 0 && Date.now() - weaveStart > 5500) break;
        const rng = rngFrom(hashSeed(seed, "curve-weave", attempt));
        const res = tryWeavingCurve(runCfg, rng);
        if (evaluateCandidate(res, spAttempts + attempt)) break;
      }
    }

    const ms = Date.now() - started;
    if (!best || !best.ok) {
      return {
        ok: false,
        kind: "smooth-curve",
        seed,
        ms,
        progress: best ? best.progress || 0 : 0,
      };
    }

    const actualLength = best.distances[best.distances.length - 1];
    const loops = best.crossings.filter((c) => c.kind === "loop").length;
    const remotes = best.crossings.length - loops;
    const sectors = new Set(best.headings.map((th) => {
      const norm = ((th % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      return Math.floor((norm + Math.PI / 16) / (Math.PI / 8)) % 16;
    }));

    return {
      ok: true,
      kind: "smooth-curve",
      seed,
      attempt: best.attempt,
      engine: best.engine,
      ms,
      points: best.points,
      distances: best.distances,
      headings: best.headings,
      crossings: best.crossings,
      loopCount: loops,
      remoteCount: remotes,
      minAngle: best.minAngle,
      minSpacing: best.minSpacing,
      actualLength,
      targetLength: L,
      coverage: best.coverage,
      directionSectors: [...sectors].sort((a, b) => a - b),
      dashPhase: 0,
      parameters: { targetLengthMm: L, minimumSpacingMm: S, marginMm: area.margin, engine: best.engine },
    };
  }

  // ---------------------------------------------------------------------------
  // Polyline Generator: Exact-Length Orthogonal Crenellated Rows (u / 2u only)
  // ---------------------------------------------------------------------------
  function generatePolyline(config, seed) {
    const started = Date.now();
    const { area, length: L, S, pitch = 3 } = config;
    const inset = 1.5;
    const maxW = area.w - inset * 2;
    const maxH = area.h - inset * 2;
    let best = null;

    const allowHighPeak = pitch === 4;
    const rowTopSpan = allowHighPeak ? 2 : 1;
    const maxRows = Math.max(1, Math.floor((maxH / S - rowTopSpan - 1) / pitch) + 1);

    // Estimate rough row count so short lengths also succeed cleanly
    const approxFullUnits = (maxW / S) * maxRows * 1.4;
    const targetUnitsMin = Math.floor(L / Math.max(S * 4.5, maxW * 0.25));
    const isShort = L < approxFullUnits * S * 0.18;
    const minRows = isShort ? 1 : Math.max(2, Math.floor(maxRows * 0.35));

    for (let attempt = 0; attempt < 1800; attempt += 1) {
      const rng = rngFrom(hashSeed(seed, "exact-poly", pitch, attempt));
      const rows = minRows + Math.floor(rng() * (Math.max(1, maxRows - minRows + 1)));
      const totalHu = (rows - 1) * pitch + rowTopSpan + 1;
      const maxUByH = maxH / totalHu;
      if (maxUByH < S) continue;

      let targetWu;
      if (rows === 1) {
        targetWu = Math.max(3, Math.min(Math.floor(maxW / S) - 2, Math.round(between(rng, 5, Math.max(8, L / (S * 2.2))))));
      } else {
        targetWu = Math.round(totalHu * (maxW / maxH) * between(rng, 0.82, 1.06)) - 2;
      }
      if (targetWu < 3) continue;

      const pts = [];
      let x = 0, y = rowTopSpan, level = 0, dir = 1, units = 0, ok = true;
      const push = (nx, ny) => {
        const dx = Math.abs(nx - x), dy = Math.abs(ny - y);
        if ((dx > 0 && dy > 0) || (dx === 0 && dy === 0)) { ok = false; return; }
        const seg = dx + dy;
        if (seg !== 1 && seg !== 2) { ok = false; return; }
        units += seg;
        x = nx; y = ny;
        pts.push([x, y]);
      };

      const xa = 1;
      const xb = xa + targetWu;
      pts.push([0, y]);
      push(xa, y);

      const denseP = between(rng, 0.28, 0.94);

      for (let r = 0; r < rows && ok; r += 1) {
        const baseY = rowTopSpan + r * pitch;
        const inRow = (nx) => (dir > 0 ? nx <= xb : nx >= xa);
        let guard = 0;
        while (ok && guard++ < 500) {
          if (!inRow(x + dir)) break;
          let nextLevel = level;
          if (level !== 0 && rng() < 0.72) {
            nextLevel = 0;
          } else {
            const allLevels = allowHighPeak ? [-2, -1, 0, 1] : [-1, 0, 1];
            const choices = allLevels.filter((l) => l !== level && Math.abs(l - level) <= 2);
            const weights = choices.map((l) => (l === -2 ? 0.3 : l === 0 ? 0.6 : 1));
            let roll = rng() * weights.reduce((a, b) => a + b, 0);
            nextLevel = choices[choices.length - 1];
            for (let i = 0; i < choices.length; i += 1) { roll -= weights[i]; if (roll <= 0) { nextLevel = choices[i]; break; } }
          }
          push(x, baseY + nextLevel);
          level = nextLevel;
          const step = inRow(x + dir * 2) && rng() > denseP ? 2 : 1;
          push(x + dir * step, y);
        }
        if (!ok) break;
        if (r < rows - 1) {
          const validNext = [-1, 0, 0].filter((nl) => pitch + nl - level >= 2);
          const nextLevel = validNext.length ? pick(rng, validNext) : 0;
          let drop = pitch + nextLevel - level;
          const chunks = [];
          while (drop > 0) {
            const c = drop >= 2 && (drop === 2 || rng() < 0.75) ? 2 : 1;
            chunks.push(c);
            drop -= c;
          }
          const rowEndX = x;
          let side = dir;
          for (let ci = 0; ci < chunks.length; ci += 1) {
            push(x, y + chunks[ci]);
            if (ci < chunks.length - 1) { push(x + side, y); side = -side; }
          }
          level = nextLevel;
          dir = -dir;
          const enterStep = x !== rowEndX ? 2 : (rng() < denseP ? 1 : 2);
          push(x + dir * enterStep, y);
        }
      }

      if (!ok || units <= 0 || units < Math.min(4, targetUnitsMin)) continue;
      const u = L / units;
      if (u < S - 1e-6) continue;

      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < pts.length; i += 1) {
        const [px, py] = pts[i];
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
      const bw = (maxX - minX) * u;
      const bh = (maxY - minY) * u;
      if (bw > maxW + 1e-4 || bh > maxH + 1e-4) continue;

      const ox = area.x + (area.w - bw) / 2 - minX * u;
      const oy = area.y + (area.h - bh) / 2 - minY * u;
      const worldPts = pts.map(([px, py]) => [ox + px * u, oy + py * u]);

      const minSp = polylineMinimumSpacing(worldPts, S - 1e-4);
      if (minSp < S - 1e-4) continue;

      const coverage = computePaperCoverage(worldPts, area);
      const score = coverage.count * 26 + Math.min(coverage.widthPct, coverage.heightPct) * 1.45 + (coverage.widthPct + coverage.heightPct) * 0.3 - Math.abs(coverage.widthPct - coverage.heightPct) * 0.35;
      if (!best || score > best.score) {
        best = {
          ok: true,
          score,
          points: worldPts,
          u,
          rows,
          units,
          pitch,
          minSpacing: minSp,
          coverage,
          attempt,
        };
        if (coverage.count === 9 && coverage.widthPct >= 94 && coverage.heightPct >= 94 && attempt > 140) break;
      }
    }

    const ms = Date.now() - started;
    if (!best) {
      return { ok: false, kind: "straight-polyline", seed, ms };
    }

    const distances = [0];
    const headings = [];
    for (let i = 1; i < best.points.length; i += 1) {
      const dx = best.points[i][0] - best.points[i - 1][0];
      const dy = best.points[i][1] - best.points[i - 1][1];
      distances.push(distances[i - 1] + Math.hypot(dx, dy));
      let deg = (Math.atan2(dy, dx) / DEG + 360) % 360;
      headings.push(roundNumber(deg, 1));
    }

    return {
      ok: true,
      kind: "straight-polyline",
      seed,
      attempt: best.attempt,
      ms,
      points: best.points,
      distances,
      segmentHeadingDegrees: headings,
      crossings: [],
      u: best.u,
      pitch: best.pitch,
      rows: best.rows,
      minSpacing: best.minSpacing,
      actualLength: distances[distances.length - 1],
      targetLength: L,
      coverage: best.coverage,
      dashPhase: 0,
      parameters: { targetLengthMm: L, minimumSpacingMm: S, marginMm: area.margin, pitchUnits: best.pitch, unitMm: roundNumber(best.u, 3) },
    };
  }

  // ---------------------------------------------------------------------------
  // Exports: Unity JSON (schemaVersion 1.4 compatible) & 1:1 mm PDF
  // ---------------------------------------------------------------------------
  function buildUnityJson(state) {
    const { paper, paths } = state;
    const makeCondition = (type) => {
      const p = paths[type];
      const intervals = state.showDashed
        ? makeDashIntervals(p.actualLength, p.dashPhase || 0, state.dashLength, state.dashGap)
        : [{ startDistanceMm: 0, endDistanceMm: roundNumber(p.actualLength, 3) }];
      const arrow = directionArrowPoints(p.points, p.distances);
      const cov = p.coverage;

      return {
        kind: p.kind,
        seed: p.seed,
        generationAttempt: p.attempt,
        parameters: { ...p.parameters },
        directionModel: type === "curve"
          ? {
              sectorCount: 16,
              degreesPerSector: 22.5,
              zeroDegrees: "right",
              positiveRotation: "clockwise in top-left-origin paper coordinates",
              usedSectorCount: p.directionSectors.length,
              usedSectors16: p.directionSectors,
            }
          : {
              sectorCount: 4,
              degreesPerSector: 90,
              zeroDegrees: "right",
              positiveRotation: "clockwise in top-left-origin paper coordinates",
              segmentHeadingDegrees: p.segmentHeadingDegrees,
              unitLengthMm: roundNumber(p.u, 3),
              rowPitchUnits: p.pitch,
            },
        actualLengthMm: roundNumber(p.actualLength, 2),
        minimumCenterlineSpacingMm: roundNumber(p.minSpacing, 2),
        selfIntersectionCount: p.crossings.length,
        minimumCrossingAngleDegrees: p.crossings.length ? roundNumber(p.minAngle, 2) : null,
        nonCrossingContactCount: 0,
        overlappingSegmentCount: 0,
        sharedCrossingJunctionCount: 0,
        selfIntersectionPointsMm: p.crossings.map((c) => ({
          x: roundNumber(c.x, 2),
          y: roundNumber(c.y, 2),
          kind: c.kind,
          angleDegrees: roundNumber(c.angle, 1),
        })),
        paperCoverage: {
          rows: 3,
          columns: 3,
          visitedCellCount: cov.count,
          widthPercent: cov.widthPct,
          heightPercent: cov.heightPct,
          minimumLengthPerCellMm: roundNumber(cov.minimumMm, 3),
          cellLengthsMm: cov.lengths.map((v) => roundNumber(v, 3)),
          inBoundsLengthMm: roundNumber(cov.insideLength, 3),
          outOfBoundsLengthMm: roundNumber(cov.outsideLength, 3),
          targetCellLengthSharePercent: roundNumber(cov.targetShare * 100, 3),
          cellLengthSharesPercent: cov.cellShares.map((v) => roundNumber(v * 100, 3)),
          meanAbsoluteShareErrorPercent: roundNumber(cov.meanAbsoluteError * 100, 3),
          maximumCellSharePercent: roundNumber(cov.maximumCellShare * 100, 3),
          fineGridRows: 6,
          fineGridColumns: 6,
          fineCellLengthSharesPercent: cov.fineCellShares.map((v) => roundNumber(v * 100, 3)),
          fineGridMeanAbsoluteShareErrorPercent: roundNumber(cov.fineMeanAbsoluteError * 100, 3),
        },
        startPointMm: { x: roundNumber(p.points[0][0], 3), y: roundNumber(p.points[0][1], 3) },
        endPointMm: { x: roundNumber(p.points[p.points.length - 1][0], 3), y: roundNumber(p.points[p.points.length - 1][1], 3) },
        directionArrowPointsMm: arrow.map((pt) => ({ x: roundNumber(pt[0], 3), y: roundNumber(pt[1], 3) })),
        dashPattern: {
          unit: "mm along centerline",
          dashed: state.showDashed,
          dashLengthMm: state.dashLength,
          gapLengthMm: state.dashGap,
          phaseMm: p.dashPhase || 0,
          phaseConvention: "a dash is visible when mod(distanceMm + phaseMm, periodMm) is less than dashLengthMm",
          lineCap: state.showDashed ? "butt" : (type === "curve" ? "round" : "butt"),
          lineJoin: type === "curve" ? "round" : "miter",
          miterLimit: 8,
          visibleIntervals: intervals,
        },
        points: p.points.map((pt, order) => ({
          order,
          x: roundNumber(pt[0], 3),
          y: roundNumber(pt[1], 3),
          distanceMm: roundNumber(p.distances[order], 3),
        })),
      };
    };

    return {
      schemaVersion: "1.4",
      generatorVersion: "2.0",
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
        format: paper.label,
        widthMm: paper.width,
        heightMm: paper.height,
        orientation: paper.orientation,
        marginMm: paper.margin,
        lineWidthMm: state.lineWidth,
        lineColorHex: "#727771",
        minimumSpacingMm: state.densityS,
        dashed: state.showDashed,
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

  function pdfCirclePath(x, y, radius) {
    const h = radius * 0.55228475;
    return `${x + radius} ${y} m ${x + radius} ${y + h} ${x + h} ${y + radius} ${x} ${y + radius} c ${x - h} ${y + radius} ${x - radius} ${y + h} ${x - radius} ${y} c ${x - radius} ${y - h} ${x - h} ${y - radius} ${x} ${y - radius} c ${x + h} ${y - radius} ${x + radius} ${y - h} ${x + radius} ${y} c h`;
  }

  function buildPdfBytes(state, type) {
    const path = state.paths[type];
    const scale = 72 / 25.4;
    const pageWidth = roundNumber(state.paper.width * scale, 4);
    const pageHeight = roundNumber(state.paper.height * scale, 4);
    const start = path.points[0];
    const end = path.points[path.points.length - 1];

    let pathCommands;
    if (state.showDashed) {
      const intervals = makeDashIntervals(path.actualLength, path.dashPhase || 0, state.dashLength, state.dashGap);
      pathCommands = intervals.map((iv) => {
        const segPts = subpathBetweenDistances(path.points, path.distances, iv.startDistanceMm, iv.endDistanceMm);
        return segPts.map((pt, i) => `${roundNumber(pt[0], 3)} ${roundNumber(pt[1], 3)} ${i === 0 ? "m" : "l"}`).join("\n");
      }).join("\n");
    } else {
      pathCommands = path.points.map((pt, i) => `${roundNumber(pt[0], 3)} ${roundNumber(pt[1], 3)} ${i === 0 ? "m" : "l"}`).join("\n");
    }

    const arrowCommands = directionArrowPoints(path.points, path.distances)
      .map((pt, i) => `${roundNumber(pt[0], 3)} ${roundNumber(pt[1], 3)} ${i === 0 ? "m" : "l"}`).join("\n") + "\nh";
    const textX = roundNumber((start[0] + 5) * scale, 3);
    const textY = roundNumber((state.paper.height - start[1] + 3) * scale, 3);
    const outerCircle = pdfCirclePath(start[0], start[1], 3.1);
    const innerCircle = pdfCirclePath(start[0], start[1], 1.25);
    const endCircle = pdfCirclePath(end[0], end[1], 2.2);

    const content = [
      "q",
      `${scale} 0 0 -${scale} 0 ${pageHeight} cm`,
      "0.45 G",
      `${state.lineWidth} w`,
      state.showDashed ? "0 J" : (type === "curve" ? "1 J" : "0 J"),
      type === "curve" ? "1 j" : "0 j",
      "8 M",
      pathCommands,
      "S",
      "1 1 1 rg",
      endCircle,
      "f",
      "0.25 0.27 0.25 RG",
      "0.8 w",
      endCircle,
      "S",
      "1 1 1 rg",
      outerCircle,
      "f",
      "0.27 0.40 0.32 RG",
      "0.9 w",
      outerCircle,
      "S",
      "0.27 0.40 0.32 rg",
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

    const enc = new TextEncoder();
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>`,
      `<< /Length ${enc.encode(content).length} >>\nstream\n${content}\nendstream`,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ];

    let doc = "%PDF-1.4\n";
    const offsets = [0];
    objects.forEach((obj, idx) => {
      offsets.push(enc.encode(doc).length);
      doc += `${idx + 1} 0 obj\n${obj}\nendobj\n`;
    });
    const xrefOffset = enc.encode(doc).length;
    doc += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i < offsets.length; i += 1) {
      doc += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
    }
    doc += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
    return doc;
  }

  // Export core API for Node automated validation
  const API = {
    PAPERS,
    DENSITY_PRESETS,
    getPaperDimensions,
    getDrawingArea,
    computeRecommendedLengths,
    generateCurve,
    generatePolyline,
    buildUnityJson,
    buildPdfBytes,
    polylineMinimumSpacing,
    measureCurveSpacing,
  };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = API;
    return;
  }
  window.TRACING_V2 = API;

  // ---------------------------------------------------------------------------
  // Browser Application State & UI
  // ---------------------------------------------------------------------------
  const fmtInt = new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 0 });
  const fmt1 = new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 1 });

  const state = {
    paper: {
      format: "B3-ISO",
      orientation: "portrait",
      customW: 353,
      customH: 500,
      width: 353,
      height: 500,
      label: "B3 ISO",
      margin: 12,
    },
    densityS: 10,
    pitch: 3,
    targetLength: 5600,
    activeLengthTier: "recommended",
    lineWidth: 1.2,
    dashLength: 4,
    dashGap: 3,
    showCrossings: true,
    showGrid: false,
    showDashed: true,
    seeds: {
      curve: "20261208",
      polyline: "20261208",
    },
    paths: {
      curve: null,
      polyline: null,
    },
  };

  const practice = {
    type: "curve",
    startedAt: null,
    secondsLeft: 180,
    timerId: null,
    complete: false,
    pointerId: null,
    strokes: [],
    currentStroke: null,
    currentElement: null,
    currentDot: null,
  };

  const $ = (id) => document.getElementById(id);
  const el = {
    seedChip: $("seed-chip"),
    paperFormat: $("paper-format"),
    customSize: $("custom-size"),
    paperWidth: $("paper-width"),
    paperHeight: $("paper-height"),
    orientationBtns: [...document.querySelectorAll("[data-orientation]")],
    densityBtns: [...document.querySelectorAll("[data-density]")],
    densityHint: $("density-hint"),
    lengthNumber: $("length-number"),
    lengthRange: $("length-range"),
    lengthTierBtns: [...document.querySelectorAll("[data-length-tier]")],
    chipShort: $("chip-short"),
    chipRec: $("chip-recommended"),
    chipMax: $("chip-max"),
    rerollAll: $("reroll-all"),
    showCrossings: $("show-crossings"),
    showGrid: $("show-grid"),
    showDashed: $("show-dashed"),
    pageSummary: $("page-summary"),
    toggleAdvanced: $("toggle-advanced"),
    advancedDrawer: $("advanced-drawer"),
    marginRange: $("margin-range"),
    marginValue: $("margin-value"),
    pitchBtns: [...document.querySelectorAll("[data-pitch]")],
    lineWidthRange: $("line-width-range"),
    lineWidthValue: $("line-width-value"),
    dashLengthRange: $("dash-length-range"),
    dashLengthValue: $("dash-length-value"),
    dashGapRange: $("dash-gap-range"),
    dashGapValue: $("dash-gap-value"),
    seedInput: $("seed-input"),
    applySeed: $("apply-seed"),
    guardrail: $("guardrail-banner"),
    guardrailText: $("guardrail-text"),
    guardrailFixLen: $("guardrail-fix-len"),
    guardrailFixDensity: $("guardrail-fix-density"),
    exportJson: $("export-json"),
    openPractice: $("open-practice"),
    cards: {
      curve: document.querySelector('[data-card="curve"]'),
      polyline: document.querySelector('[data-card="polyline"]'),
    },
    svgs: { curve: $("curve-svg"), polyline: $("polyline-svg") },
    statusPills: { curve: $("curve-status"), polyline: $("polyline-status") },
    rerollOne: { curve: $("reroll-curve"), polyline: $("reroll-polyline") },
    pdfBtns: [...document.querySelectorAll("[data-export-pdf]")],
    metrics: {
      curveLen: $("curve-m-len"),
      curveCov: $("curve-m-cov"),
      curveCross: $("curve-m-cross"),
      curveSpace: $("curve-m-space"),
      curveSeed: $("curve-seed-meta"),
      polyLen: $("poly-m-len"),
      polyCov: $("poly-m-cov"),
      polyUnit: $("poly-m-unit"),
      polySpace: $("poly-m-space"),
      polySeed: $("poly-seed-meta"),
    },
    practice: {
      dialog: $("practice-dialog"),
      close: $("close-practice"),
      reset: $("reset-practice"),
      canvas: $("practice-canvas"),
      timer: $("practice-timer"),
      status: $("practice-status"),
      tabs: [...document.querySelectorAll("[data-practice-type]")],
    },
  };

  function syncPaperDimensions() {
    const dim = getPaperDimensions(state.paper.format, state.paper.orientation, state.paper.customW, state.paper.customH);
    state.paper.width = dim.width;
    state.paper.height = dim.height;
    state.paper.label = dim.label;
  }

  function syncControlsUI() {
    const area = getDrawingArea(state.paper);
    const rec = computeRecommendedLengths(area, state.densityS);

    el.customSize.hidden = state.paper.format !== "CUSTOM";
    el.orientationBtns.forEach((b) => {
      const active = b.dataset.orientation === state.paper.orientation;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    el.densityBtns.forEach((b) => {
      const active = Number(b.dataset.density) === state.densityS;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    el.pitchBtns.forEach((b) => {
      const active = Number(b.dataset.pitch) === state.pitch;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active));
    });

    el.densityHint.textContent = `S ≥ ${state.densityS} mm · 留白 ${state.paper.margin} mm`;
    el.pageSummary.textContent = `${state.paper.label} · ${state.paper.width}×${state.paper.height} mm · 1:1 輸出`;
    el.marginRange.value = String(state.paper.margin);
    el.marginValue.textContent = `${state.paper.margin} mm`;
    el.lineWidthValue.textContent = `${state.lineWidth.toFixed(1)} mm`;
    el.dashLengthValue.textContent = `${state.dashLength.toFixed(1)} mm`;
    el.dashGapValue.textContent = `${state.dashGap.toFixed(1)} mm`;

    el.lengthNumber.value = String(state.targetLength);
    el.lengthRange.value = String(state.targetLength);
    el.chipShort.textContent = fmtInt.format(rec.short);
    el.chipRec.textContent = fmtInt.format(rec.recommended);
    el.chipMax.textContent = fmtInt.format(rec.max);

    el.lengthTierBtns.forEach((b) => {
      const tier = b.dataset.lengthTier;
      const tierVal = tier === "short" ? rec.short : tier === "recommended" ? rec.recommended : rec.max;
      b.classList.toggle("is-active", Math.abs(state.targetLength - tierVal) < 1);
    });

    const seedDisplay = state.seeds.curve === state.seeds.polyline
      ? `SEED ${state.seeds.curve}`
      : `SEED ${state.seeds.curve} / ${state.seeds.polyline}`;
    el.seedChip.textContent = seedDisplay;

    // Guardrail check
    if (state.targetLength > rec.max) {
      const nextDen = [10, 8, 6].find((s) => s < state.densityS && computeRecommendedLengths(area, s).max >= state.targetLength);
      el.guardrailText.textContent = `目前設定 ${fmtInt.format(state.targetLength)} mm 超過「${state.paper.label} × S=${state.densityS} mm」的安全上限（約 ${fmtInt.format(rec.max)} mm），生成可能失敗或耗時較久。`;
      el.guardrailFixLen.dataset.targetLen = String(rec.max);
      el.guardrailFixLen.textContent = `套用上限 ${fmtInt.format(rec.max)} mm`;
      if (nextDen) {
        el.guardrailFixDensity.hidden = false;
        el.guardrailFixDensity.dataset.nextS = String(nextDen);
        el.guardrailFixDensity.textContent = `改用 S = ${nextDen} mm`;
      } else {
        el.guardrailFixDensity.hidden = true;
      }
      el.guardrail.hidden = false;
    } else {
      el.guardrail.hidden = true;
    }
  }

  function svgPathFor(path, isCurve) {
    const strokeClass = `route-path ${isCurve ? "curve-stroke" : "poly-stroke"}${!state.showDashed && isCurve ? " solid-curve" : ""}`;
    if (state.showDashed) {
      const intervals = makeDashIntervals(path.actualLength, path.dashPhase || 0, state.dashLength, state.dashGap);
      const d = intervals.map((iv) => {
        const pts = subpathBetweenDistances(path.points, path.distances, iv.startDistanceMm, iv.endDistanceMm);
        return pts.map((pt, i) => `${i === 0 ? "M" : "L"}${roundNumber(pt[0], 2)} ${roundNumber(pt[1], 2)}`).join("");
      }).join("");
      return `<path class="${strokeClass}" stroke-width="${state.lineWidth}" d="${d}"/>`;
    }
    const step = isCurve && path.points.length > 5000 ? 2 : 1;
    let d = "";
    const last = path.points.length - 1;
    for (let i = 0; i <= last; i += step) {
      d += `${i === 0 ? "M" : "L"}${roundNumber(path.points[i][0], 2)} ${roundNumber(path.points[i][1], 2)}`;
    }
    if (last % step !== 0) d += `L${roundNumber(path.points[last][0], 2)} ${roundNumber(path.points[last][1], 2)}`;
    return `<path class="${strokeClass}" stroke-width="${state.lineWidth}" d="${d}"/>`;
  }

  function renderCard(type) {
    const svg = el.svgs[type];
    const pill = el.statusPills[type];
    const path = state.paths[type];
    const { width, height, margin } = state.paper;
    const area = getDrawingArea(state.paper);

    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);

    if (!path || !path.ok) {
      pill.textContent = "無法在目前限制內生成";
      pill.className = "status-pill is-warn";
      svg.innerHTML = `<rect class="page-sheet" x="0" y="0" width="${width}" height="${height}"/>
        <rect class="margin-box" x="${margin}" y="${margin}" width="${area.w}" height="${area.h}"/>`;
      if (type === "curve") {
        el.metrics.curveLen.textContent = "—";
        el.metrics.curveCov.textContent = "—";
        el.metrics.curveCross.textContent = "請調低線長或改用更密線距";
        el.metrics.curveSpace.textContent = "—";
      } else {
        el.metrics.polyLen.textContent = "—";
        el.metrics.polyCov.textContent = "—";
        el.metrics.polyUnit.textContent = "請調低線長或改用更密線距";
        el.metrics.polySpace.textContent = "—";
      }
      return;
    }

    pill.textContent = "通過驗證";
    pill.className = "status-pill";

    const isCurve = type === "curve";
    const start = path.points[0];
    const end = path.points[path.points.length - 1];
    const arrow = directionArrowPoints(path.points, path.distances)
      .map((pt) => `${roundNumber(pt[0], 2)},${roundNumber(pt[1], 2)}`).join(" ");

    let gridMarkup = "";
    if (state.showGrid) {
      const x3 = area.w / 3, y3 = area.h / 3;
      const lines = [1, 2].map((i) =>
        `<path class="nine-grid" d="M${roundNumber(area.x + x3 * i, 2)} ${area.y} V${area.y + area.h} M${area.x} ${roundNumber(area.y + y3 * i, 2)} H${area.x + area.w}"/>`
      ).join("");
      const labels = path.coverage.cellShares.map((share, idx) => {
        const col = idx % 3, row = Math.floor(idx / 3);
        const lx = area.x + col * x3 + 4;
        const ly = area.y + row * y3 + 11;
        return `<text class="grid-label" x="${roundNumber(lx, 1)}" y="${roundNumber(ly, 1)}">${(share * 100).toFixed(1)}%</text>`;
      }).join("");
      gridMarkup = lines + labels;
    }

    let crossingMarkup = "";
    if (isCurve && state.showCrossings && path.crossings.length) {
      const r = clamp(width / 135, 1.8, 3.0);
      const sq = r * 1.45;
      crossingMarkup = path.crossings.map((c) => c.kind === "loop"
        ? `<circle class="cross-loop" cx="${roundNumber(c.x, 2)}" cy="${roundNumber(c.y, 2)}" r="${r.toFixed(2)}"/>`
        : `<rect class="cross-remote" x="${roundNumber(c.x - sq / 2, 2)}" y="${roundNumber(c.y - sq / 2, 2)}" width="${sq.toFixed(2)}" height="${sq.toFixed(2)}" transform="rotate(45 ${roundNumber(c.x, 2)} ${roundNumber(c.y, 2)})"/>`
      ).join("");
    }

    const rStart = clamp(width / 115, 2.3, 3.3);
    svg.innerHTML = `
      <rect class="page-sheet" x="0" y="0" width="${width}" height="${height}"/>
      <rect class="margin-box" x="${margin}" y="${margin}" width="${area.w}" height="${area.h}"/>
      ${gridMarkup}
      ${svgPathFor(path, isCurve)}
      ${crossingMarkup}
      <polygon class="direction-arrow" points="${arrow}"/>
      <circle class="start-ring" cx="${roundNumber(start[0], 2)}" cy="${roundNumber(start[1], 2)}" r="${rStart.toFixed(2)}"/>
      <circle class="start-dot" cx="${roundNumber(start[0], 2)}" cy="${roundNumber(start[1], 2)}" r="${(rStart * 0.42).toFixed(2)}"/>
      <text class="start-label" x="${roundNumber(start[0] + rStart + 2.2, 2)}" y="${roundNumber(start[1] - 2.5, 2)}">START</text>
      <circle class="end-ring" cx="${roundNumber(end[0], 2)}" cy="${roundNumber(end[1], 2)}" r="${(rStart * 0.78).toFixed(2)}"/>
    `;

    if (isCurve) {
      el.metrics.curveLen.textContent = `${fmtInt.format(Math.round(path.actualLength))} mm`;
      el.metrics.curveCov.textContent = `${path.coverage.widthPct}%×${path.coverage.heightPct}% · ${path.coverage.count}/9`;
      el.metrics.curveCross.textContent = `${path.crossings.length}（${path.loopCount}圈/${path.remoteCount}遠）`;
      el.metrics.curveSpace.textContent = `${fmt1.format(path.minSpacing)} mm · ≥${Math.round(path.minAngle)}°`;
      el.metrics.curveSeed.textContent = `seed ${path.seed} · ${path.ms} ms`;
    } else {
      el.metrics.polyLen.textContent = `${fmtInt.format(Math.round(path.actualLength))} mm`;
      el.metrics.polyCov.textContent = `${path.coverage.widthPct}%×${path.coverage.heightPct}% · ${path.coverage.count}/9`;
      el.metrics.polyUnit.textContent = `${fmt1.format(path.u)} / ${fmt1.format(path.u * 2)} mm`;
      el.metrics.polySpace.textContent = `${fmt1.format(path.minSpacing)} mm · 0 交點`;
      el.metrics.polySeed.textContent = `seed ${path.seed} · 列距 ${path.pitch}u · ${path.ms} ms`;
    }
  }

  function updateExportAvailability() {
    const curveOk = Boolean(state.paths.curve && state.paths.curve.ok);
    const polyOk = Boolean(state.paths.polyline && state.paths.polyline.ok);
    el.exportJson.disabled = !(curveOk && polyOk);
    el.openPractice.disabled = !(curveOk || polyOk);
    el.pdfBtns.forEach((btn) => {
      const t = btn.dataset.exportPdf;
      btn.disabled = !(state.paths[t] && state.paths[t].ok);
    });
  }

  let genToken = 0;
  let debounceTimer = null;

  function regenerate(types = ["curve", "polyline"], immediate = false) {
    window.clearTimeout(debounceTimer);
    const token = ++genToken;

    const run = () => {
      if (token !== genToken) return;
      types.forEach((t) => {
        el.cards[t].classList.add("is-busy");
        el.statusPills[t].textContent = "運算中…";
        el.statusPills[t].className = "status-pill is-busy";
      });
      syncControlsUI();

      // Yield a paint frame so busy indicator appears immediately before heavy generation
      window.setTimeout(() => {
        if (token !== genToken) return;
        const area = getDrawingArea(state.paper);
        if (types.includes("curve")) {
          state.paths.curve = generateCurve({ area, length: state.targetLength, S: state.densityS }, state.seeds.curve);
        }
        if (types.includes("polyline")) {
          state.paths.polyline = generatePolyline({ area, length: state.targetLength, S: state.densityS, pitch: state.pitch }, state.seeds.polyline);
        }
        types.forEach((t) => {
          el.cards[t].classList.remove("is-busy");
          renderCard(t);
        });
        updateExportAvailability();
      }, 16);
    };

    if (immediate) run();
    else debounceTimer = window.setTimeout(run, 130);
  }

  // Downloads
  function downloadBlob(blob, filename) {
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
    if (!state.paths.curve?.ok || !state.paths.polyline?.ok) return;
    const json = JSON.stringify(buildUnityJson(state), null, 2);
    downloadBlob(new Blob([json], { type: "application/json;charset=utf-8" }), `tracing-v2-${state.paper.width}x${state.paper.height}mm-${state.targetLength}mm.json`);
  }

  function exportPdf(type) {
    if (!state.paths[type]?.ok) return;
    const pdfText = buildPdfBytes(state, type);
    const tag = type === "curve" ? "curve" : "polyline";
    downloadBlob(new Blob([pdfText], { type: "application/pdf" }), `tracing-v2-${tag}-${state.paper.width}x${state.paper.height}mm-${state.targetLength}mm.pdf`);
  }

  // ---------------------------------------------------------------------------
  // Three-Minute Red-Pen Practice Dialog
  // ---------------------------------------------------------------------------
  function formatTimer(seconds) {
    const m = Math.floor(seconds / 60).toString().padStart(2, "0");
    const s = (seconds % 60).toString().padStart(2, "0");
    return `${m}:${s}`;
  }

  function fitPracticeCanvas() {
    const svg = el.practice.canvas;
    const aspect = state.paper.width / state.paper.height;
    const compact = window.innerWidth <= 900;
    const maxW = window.innerWidth * (compact ? 0.86 : 0.62);
    const maxH = window.innerHeight * (compact ? 0.48 : 0.74);
    svg.style.width = `${Math.min(maxW, maxH * aspect)}px`;
    svg.style.height = "auto";
  }

  function renderPracticeCanvas() {
    const path = state.paths[practice.type];
    if (!path || !path.ok) return;
    const { width, height } = state.paper;
    const gutter = 8;
    const start = path.points[0];
    const end = path.points[path.points.length - 1];
    const arrow = directionArrowPoints(path.points, path.distances)
      .map((pt) => `${roundNumber(pt[0], 2)},${roundNumber(pt[1], 2)}`).join(" ");
    const svg = el.practice.canvas;
    svg.setAttribute("viewBox", `${-gutter} ${-gutter} ${width + gutter * 2} ${height + gutter * 2}`);
    svg.innerHTML = `
      <defs><clipPath id="practice-clip"><rect x="0" y="0" width="${width}" height="${height}"/></clipPath></defs>
      <rect class="page-surface" x="0" y="0" width="${width}" height="${height}"/>
      <g clip-path="url(#practice-clip)">
        ${svgPathFor(path, practice.type === "curve")}
        <polygon class="direction-arrow" points="${arrow}"/>
        <circle class="start-ring" cx="${roundNumber(start[0], 2)}" cy="${roundNumber(start[1], 2)}" r="3.1"/>
        <circle class="start-dot" cx="${roundNumber(start[0], 2)}" cy="${roundNumber(start[1], 2)}" r="1.25"/>
        <text class="start-label" x="${roundNumber(start[0] + 5, 2)}" y="${roundNumber(start[1] - 4, 2)}">START</text>
        <circle class="end-marker" cx="${roundNumber(end[0], 2)}" cy="${roundNumber(end[1], 2)}" r="1.5"/>
        <g id="practice-ink-layer"></g>
      </g>
    `;
    practice.strokes = [];
    practice.currentStroke = null;
    practice.currentElement = null;
    practice.currentDot = null;
    fitPracticeCanvas();
  }

  function updatePracticeStatus(msg, mode) {
    el.practice.status.textContent = msg;
    el.practice.status.dataset.mode = mode;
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
    el.practice.timer.textContent = formatTimer(180);
    updatePracticeStatus("等待從綠色起點開始", "ready");
    renderPracticeCanvas();
  }

  function updatePracticeClock() {
    if (practice.startedAt === null || practice.complete) return;
    practice.secondsLeft = Math.max(0, 180 - Math.floor((Date.now() - practice.startedAt) / 1000));
    el.practice.timer.textContent = formatTimer(practice.secondsLeft);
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

  function openPractice() {
    const startType = state.paths.curve?.ok ? "curve" : state.paths.polyline?.ok ? "polyline" : null;
    if (!startType) return;
    practice.type = startType;
    el.practice.tabs.forEach((b) => {
      const t = b.dataset.practiceType;
      const active = t === practice.type;
      b.disabled = !state.paths[t]?.ok;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    resetPractice();
    el.practice.dialog.showModal();
  }

  function practicePosition(event) {
    const svg = el.practice.canvas;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = event.clientX;
    pt.y = event.clientY;
    const mapped = pt.matrixTransform(ctm.inverse());
    return [mapped.x, mapped.y];
  }

  function handlePracticeDown(event) {
    if (practice.complete || !el.practice.dialog.open || practice.pointerId !== null) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const pt = practicePosition(event);
    if (!pt || pt[0] < 0 || pt[0] > state.paper.width || pt[1] < 0 || pt[1] > state.paper.height) return;
    const path = state.paths[practice.type];
    if (practice.startedAt === null) {
      if (dist2d(pt, path.points[0]) > 14) {
        updatePracticeStatus("請從綠色起點附近落筆", "hint");
        return;
      }
      practice.startedAt = Date.now();
      updatePracticeStatus("描繪中 · 180 秒倒數已開始", "running");
      updatePracticeClock();
      practice.timerId = window.setInterval(updatePracticeClock, 250);
    }
    event.preventDefault();
    practice.pointerId = event.pointerId;
    practice.currentStroke = [pt];
    const layer = el.practice.canvas.querySelector("#practice-ink-layer");
    const ink = document.createElementNS("http://www.w3.org/2000/svg", "path");
    ink.setAttribute("class", "practice-ink");
    ink.setAttribute("d", `M${roundNumber(pt[0], 2)} ${roundNumber(pt[1], 2)} L${roundNumber(pt[0], 2)} ${roundNumber(pt[1], 2)}`);
    layer.append(ink);
    practice.currentElement = ink;
    const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    dot.setAttribute("class", "practice-ink-dot");
    dot.setAttribute("cx", roundNumber(pt[0], 2));
    dot.setAttribute("cy", roundNumber(pt[1], 2));
    dot.setAttribute("r", "0.85");
    layer.append(dot);
    practice.currentDot = dot;
    practice.strokes.push(practice.currentStroke);
    el.practice.canvas.setPointerCapture(event.pointerId);
  }

  function handlePracticeMove(event) {
    if (practice.pointerId !== event.pointerId || !practice.currentStroke || practice.complete) return;
    event.preventDefault();
    const raw = practicePosition(event);
    if (!raw) return;
    const pt = [clamp(raw[0], 0, state.paper.width), clamp(raw[1], 0, state.paper.height)];
    if (dist2d(pt, practice.currentStroke[practice.currentStroke.length - 1]) < 0.35) return;
    practice.currentStroke.push(pt);
    if (practice.currentDot) { practice.currentDot.remove(); practice.currentDot = null; }
    const d = practice.currentStroke.map((p, i) => `${i === 0 ? "M" : "L"}${roundNumber(p[0], 2)} ${roundNumber(p[1], 2)}`).join(" ");
    practice.currentElement.setAttribute("d", d);
  }

  function handlePracticeUp(event) {
    if (practice.pointerId !== event.pointerId) return;
    practice.pointerId = null;
    practice.currentStroke = null;
    practice.currentElement = null;
    practice.currentDot = null;
  }

  // ---------------------------------------------------------------------------
  // Event Wiring
  // ---------------------------------------------------------------------------
  function applyRecommendedForCurrentPaper() {
    const rec = computeRecommendedLengths(getDrawingArea(state.paper), state.densityS);
    state.targetLength = rec.recommended;
    state.activeLengthTier = "recommended";
  }

  el.paperFormat.addEventListener("change", () => {
    state.paper.format = el.paperFormat.value;
    syncPaperDimensions();
    applyRecommendedForCurrentPaper();
    regenerate(["curve", "polyline"], true);
  });

  const handleCustomDim = () => {
    state.paper.customW = clamp(Math.round(Number(el.paperWidth.value) || 353), 120, 1000);
    state.paper.customH = clamp(Math.round(Number(el.paperHeight.value) || 500), 120, 1000);
    el.paperWidth.value = String(state.paper.customW);
    el.paperHeight.value = String(state.paper.customH);
    syncPaperDimensions();
    applyRecommendedForCurrentPaper();
    regenerate(["curve", "polyline"], true);
  };
  el.paperWidth.addEventListener("change", handleCustomDim);
  el.paperHeight.addEventListener("change", handleCustomDim);

  el.orientationBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state.paper.orientation === btn.dataset.orientation) return;
      state.paper.orientation = btn.dataset.orientation;
      syncPaperDimensions();
      regenerate(["curve", "polyline"], true);
    });
  });

  el.densityBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextS = Number(btn.dataset.density);
      const preset = DENSITY_PRESETS[nextS];
      if (!preset) return;
      state.densityS = nextS;
      state.paper.margin = preset.margin;
      state.pitch = preset.pitch;
      applyRecommendedForCurrentPaper();
      regenerate(["curve", "polyline"], true);
    });
  });

  el.lengthRange.addEventListener("input", () => {
    state.targetLength = Number(el.lengthRange.value);
    state.activeLengthTier = "custom";
    syncControlsUI();
    regenerate(["curve", "polyline"], false);
  });

  el.lengthNumber.addEventListener("change", () => {
    const val = clamp(Math.round(Number(el.lengthNumber.value) || state.targetLength), 300, 15000);
    state.targetLength = val;
    state.activeLengthTier = "custom";
    regenerate(["curve", "polyline"], true);
  });

  el.lengthTierBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const rec = computeRecommendedLengths(getDrawingArea(state.paper), state.densityS);
      const tier = btn.dataset.lengthTier;
      state.targetLength = tier === "short" ? rec.short : tier === "recommended" ? rec.recommended : rec.max;
      state.activeLengthTier = tier;
      regenerate(["curve", "polyline"], true);
    });
  });

  el.rerollAll.addEventListener("click", () => {
    const nextSeed = makeRandomSeed();
    state.seeds.curve = nextSeed;
    state.seeds.polyline = nextSeed;
    regenerate(["curve", "polyline"], true);
  });

  el.rerollOne.curve.addEventListener("click", () => {
    state.seeds.curve = makeRandomSeed();
    regenerate(["curve"], true);
  });

  el.rerollOne.polyline.addEventListener("click", () => {
    state.seeds.polyline = makeRandomSeed();
    regenerate(["polyline"], true);
  });

  el.showCrossings.addEventListener("change", () => {
    state.showCrossings = el.showCrossings.checked;
    renderCard("curve");
  });

  el.showGrid.addEventListener("change", () => {
    state.showGrid = el.showGrid.checked;
    renderCard("curve");
    renderCard("polyline");
  });

  el.showDashed.addEventListener("change", () => {
    state.showDashed = el.showDashed.checked;
    renderCard("curve");
    renderCard("polyline");
  });

  el.toggleAdvanced.addEventListener("click", () => {
    const open = el.advancedDrawer.hidden;
    el.advancedDrawer.hidden = !open;
    el.toggleAdvanced.setAttribute("aria-expanded", String(open));
  });

  el.marginRange.addEventListener("input", () => {
    state.paper.margin = Number(el.marginRange.value);
    syncControlsUI();
    regenerate(["curve", "polyline"], false);
  });

  el.pitchBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      state.pitch = Number(btn.dataset.pitch);
      regenerate(["polyline"], true);
    });
  });

  el.lineWidthRange.addEventListener("input", () => {
    state.lineWidth = Number(el.lineWidthRange.value);
    syncControlsUI();
    renderCard("curve");
    renderCard("polyline");
  });

  el.dashLengthRange.addEventListener("input", () => {
    state.dashLength = Number(el.dashLengthRange.value);
    syncControlsUI();
    renderCard("curve");
    renderCard("polyline");
  });

  el.dashGapRange.addEventListener("input", () => {
    state.dashGap = Number(el.dashGapRange.value);
    syncControlsUI();
    renderCard("curve");
    renderCard("polyline");
  });

  el.applySeed.addEventListener("click", () => {
    const text = el.seedInput.value.trim();
    if (!text) return;
    state.seeds.curve = text;
    state.seeds.polyline = text;
    regenerate(["curve", "polyline"], true);
  });

  el.guardrailFixLen.addEventListener("click", () => {
    state.targetLength = Number(el.guardrailFixLen.dataset.targetLen) || state.targetLength;
    regenerate(["curve", "polyline"], true);
  });

  el.guardrailFixDensity.addEventListener("click", () => {
    const nextS = Number(el.guardrailFixDensity.dataset.nextS);
    if (!DENSITY_PRESETS[nextS]) return;
    state.densityS = nextS;
    state.paper.margin = DENSITY_PRESETS[nextS].margin;
    state.pitch = DENSITY_PRESETS[nextS].pitch;
    regenerate(["curve", "polyline"], true);
  });

  el.exportJson.addEventListener("click", exportJson);
  el.pdfBtns.forEach((btn) => btn.addEventListener("click", () => exportPdf(btn.dataset.exportPdf)));

  el.openPractice.addEventListener("click", openPractice);
  el.practice.close.addEventListener("click", () => { stopPracticeClock(); el.practice.dialog.close(); });
  el.practice.reset.addEventListener("click", resetPractice);
  el.practice.dialog.addEventListener("close", stopPracticeClock);
  el.practice.tabs.forEach((b) => {
    b.addEventListener("click", () => {
      const t = b.dataset.practiceType;
      if (practice.type === t || !state.paths[t]?.ok) return;
      practice.type = t;
      el.practice.tabs.forEach((x) => {
        const active = x.dataset.practiceType === t;
        x.classList.toggle("is-active", active);
        x.setAttribute("aria-pressed", String(active));
      });
      resetPractice();
    });
  });
  el.practice.canvas.addEventListener("pointerdown", handlePracticeDown);
  el.practice.canvas.addEventListener("pointermove", handlePracticeMove);
  el.practice.canvas.addEventListener("pointerup", handlePracticeUp);
  el.practice.canvas.addEventListener("pointercancel", handlePracticeUp);
  el.practice.canvas.addEventListener("lostpointercapture", handlePracticeUp);
  window.addEventListener("resize", () => { if (el.practice.dialog.open) fitPracticeCanvas(); });

  // Boot
  syncPaperDimensions();
  applyRecommendedForCurrentPaper();
  regenerate(["curve", "polyline"], true);
})();
