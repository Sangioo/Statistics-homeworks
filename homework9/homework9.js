// Homework 9: Poisson-process simulation and parabolic least squares.
// Dependency-free; the same file runs in the browser and can be required in Node.
(function () {
  "use strict";

  function fmt(value, digits) {
    if (!Number.isFinite(value)) return "—";
    if (value === 0) value = 0;
    const places = digits === undefined ? 4 : digits;
    if (value !== 0 && Math.abs(value) < 1e-4) return value.toExponential(2);
    return value.toLocaleString("en-US", {
      maximumFractionDigits: places,
      minimumFractionDigits: 0,
    });
  }

  function fmtSigned(value, symbol, digits) {
    if (!Number.isFinite(value)) return " — " + symbol;
    return (value < 0 ? " − " : " + ") + fmt(Math.abs(value), digits === undefined ? 4 : digits) + symbol;
  }

  function escapeXml(value) {
    const text = String(value);
    let escaped = "";
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === "<") escaped += "&lt;";
      else if (c === ">") escaped += "&gt;";
      else if (c === "&") escaped += "&amp;";
      else if (c === '"') escaped += "&quot;";
      else escaped += c;
    }
    return escaped;
  }

  function svgLine(x1, y1, x2, y2, extra) {
    return '<line x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1) +
      '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) + '" ' + (extra || "") + "/>";
  }

  function svgText(x, y, text, extra) {
    return '<text x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" ' +
      (extra || "") + ">" + escapeXml(text) + "</text>";
  }

  function mulberry32(seed) {
    let state = seed >>> 0;
    return function () {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function meanVar(values) {
    const n = values.length;
    if (!n) return { n: 0, mean: NaN, variance: NaN };
    let sum = 0;
    for (let i = 0; i < n; i++) sum += values[i];
    const mean = sum / n;
    let ss = 0;
    for (let i = 0; i < n; i++) ss += (values[i] - mean) * (values[i] - mean);
    return { n: n, mean: mean, variance: n > 1 ? ss / (n - 1) : NaN };
  }

  // ---------------------------------------------------------------------------
  // Exercise 1: simulation, theoretical densities, histogram rendering
  // ---------------------------------------------------------------------------

  function poissonProb(k, mu) {
    let p = Math.exp(-mu);
    for (let i = 0; i < k; i++) p = (p * mu) / (i + 1);
    return p;
  }

  function erlangDensity(lambda, shape) {
    const logFact = shape === 1 ? 0 : shape === 2 ? 0 : Math.log(2);
    return function (t) {
      if (t <= 0) return shape === 1 ? lambda : 0;
      return Math.exp(shape * Math.log(lambda) + (shape - 1) * Math.log(t) - lambda * t - logFact);
    };
  }

  // Each replication is followed until t > horizon, but at least three arrivals
  // are kept, so T1, T2, T3 are observed without censoring.
  function simulatePoisson(lambda, seed, replications) {
    const rng = mulberry32(seed);
    const horizon = 4 / lambda;
    const gaps = [], first = [[], [], []], counts = [];
    for (let r = 0; r < replications; r++) {
      const arrivals = [];
      let t = 0;
      while (arrivals.length < 3 || t <= horizon) {
        t += -Math.log(1 - rng()) / lambda;
        arrivals.push(t);
      }
      let previous = 0;
      for (let i = 0; i < arrivals.length; i++) {
        gaps.push(arrivals[i] - previous);
        previous = arrivals[i];
      }
      for (let i = 0; i < 3; i++) first[i].push(arrivals[i]);
      let k = 0;
      while (k < arrivals.length && arrivals[k] <= horizon) k++;
      counts.push(k);
    }
    return { lambda: lambda, horizon: horizon, replications: replications,
      gaps: gaps, first: first, counts: counts };
  }

  // One histogram with a theoretical density curve drawn on top.
  function histogramPanel(parts, cfg) {
    const bins = 28;
    const width = cfg.w;
    const binWidth = cfg.xMax / bins;
    const counts = new Array(bins).fill(0);
    for (let i = 0; i < cfg.data.length; i++) {
      const v = cfg.data[i];
      if (v >= 0 && v < cfg.xMax) {
        const index = Math.min(bins - 1, Math.floor(v / binWidth));
        counts[index]++;
      }
    }
    const samples = [];
    let peak = 0;
    for (let i = 0; i <= 160; i++) {
      const v = (cfg.xMax * i) / 160;
      const d = cfg.density(v);
      samples.push(d);
      if (d > peak) peak = d;
    }
    for (let i = 0; i < bins; i++) peak = Math.max(peak, counts[i] / (cfg.data.length * binWidth));
    const scale = peak * 1.12 || 1;

    const top = cfg.y + 15;
    const height = cfg.h - 33;
    const base = top + height;
    const sx = function (v) { return cfg.x + (v / cfg.xMax) * width; };
    const sy = function (v) { return base - (v / scale) * height; };

    parts.push(svgText(cfg.x + 2, cfg.y + 11, cfg.label, 'fill="' + cfg.color + '" font-weight="600"'));
    parts.push(svgLine(cfg.x, base, cfg.x + width, base, 'stroke="#9aaac0"'));
    for (let i = 0; i < bins; i++) {
      if (!counts[i]) continue;
      const dens = counts[i] / (cfg.data.length * binWidth);
      const bx = sx(i * binWidth) + 1;
      const by = sy(dens);
      parts.push('<rect x="' + bx.toFixed(1) + '" y="' + by.toFixed(1) +
        '" width="' + (binWidth * width - 2).toFixed(1) + '" height="' + (base - by).toFixed(1) +
        '" fill="#adb9c8" fill-opacity="0.75"/>');
    }
    let points = "";
    for (let i = 0; i < samples.length; i++) {
      points += sx((cfg.xMax * i) / 160).toFixed(1) + "," + sy(samples[i]).toFixed(1) + " ";
    }
    parts.push('<polyline points="' + points.trim() + '" fill="none" stroke="' + cfg.color +
      '" stroke-width="2.4"/>');
    for (let i = 0; i <= 2; i++) {
      const v = (cfg.xMax * i) / 2;
      parts.push(svgText(sx(v), base + 14, fmt(v, 1), 'text-anchor="middle"'));
    }
  }

  function renderPoisson(sim) {
    const lambda = sim.lambda;
    const gapStats = meanVar(sim.gaps);
    const arrivalStats = sim.first.map(meanVar);
    const summary = document.getElementById("poissonSummary");
    if (summary) {
      summary.innerHTML = "<strong>R = " + sim.replications.toLocaleString("en-US") +
        "</strong> replications, λ = " + fmt(lambda, 3) + ", observation window " +
        fmt(sim.horizon, 3) + " (= 4/λ), " + gapStats.n.toLocaleString("en-US") +
        " gaps. Empirical E[<em>X</em>] = " + fmt(gapStats.mean, 5) + " vs 1/λ = " +
        fmt(1 / lambda, 5) + "; Var[<em>X</em>] = " + fmt(gapStats.variance, 5) +
        " vs " + fmt(1 / (lambda * lambda), 5) + ". Higher arrival times spread out at scale √<em>n</em>/λ.";
    }

    const rows = [
      ["Gap <em>X</em> — Exp(λ)", gapStats, 1 / lambda, 1 / (lambda * lambda)],
      ["<em>T</em><sub>1</sub> — Erlang(1, λ)", arrivalStats[0], 1 / lambda, 1 / (lambda * lambda)],
      ["<em>T</em><sub>2</sub> — Erlang(2, λ)", arrivalStats[1], 2 / lambda, 2 / (lambda * lambda)],
      ["<em>T</em><sub>3</sub> — Erlang(3, λ)", arrivalStats[2], 3 / lambda, 3 / (lambda * lambda)],
    ];
    const body = document.getElementById("momentRows");
    if (body) {
      body.innerHTML = rows.map(function (row) {
        const s = row[1];
        return "<tr><th scope=\"row\">" + row[0] + "</th><td>" + fmt(s.mean, 5) + "</td><td>" +
          fmt(row[2], 5) + "</td><td>" + fmt(s.variance, 5) + "</td><td>" + fmt(row[3], 5) + "</td></tr>";
      }).join("");
    }

    const gapPlot = document.getElementById("gapPlot");
    if (gapPlot) {
      const parts = [];
      histogramPanel(parts, { x: 64, y: 18, w: 668, h: 256, data: sim.gaps,
        xMax: 6 / lambda, density: erlangDensity(lambda, 1), color: "#235da6",
        label: "Exp(λ): f(x) = λe^(−λx)" });
      gapPlot.innerHTML = parts.join("");
    }

    const arrivalPlot = document.getElementById("arrivalPlot");
    if (arrivalPlot) {
      const parts = [];
      const palette = ["#235da6", "#e29a21", "#2f8f5b"];
      for (let n = 1; n <= 3; n++) {
        histogramPanel(parts, { x: 64, y: 8 + (n - 1) * 116, w: 668, h: 108,
          data: sim.first[n - 1], xMax: 9 / lambda, density: erlangDensity(lambda, n),
          color: palette[n - 1], label: "T" + n + ": Erlang(" + n + ", λ)" });
      }
      arrivalPlot.innerHTML = parts.join("");
    }

    const countStats = meanVar(sim.counts);
    const caption = document.getElementById("countCaption");
    if (caption) {
      caption.textContent = "N(4/λ) across " + sim.counts.length.toLocaleString("en-US") +
        " windows: empirical mean " + fmt(countStats.mean, 4) + " and variance " +
        fmt(countStats.variance, 4) + "; theory gives 4 and 4.";
    }
    const countBody = document.getElementById("countRows");
    if (countBody) {
      let html = "";
      for (let k = 0; k <= 9; k++) {
        let seen = 0;
        for (let i = 0; i < sim.counts.length; i++) if (sim.counts[i] === k) seen++;
        html += "<tr><th scope=\"row\">" + k + "</th><td>" +
          fmt(seen / sim.counts.length, 5) + "</td><td>" + fmt(poissonProb(k, 4), 5) + "</td></tr>";
      }
      countBody.innerHTML = html;
    }
    const note = document.getElementById("countNote");
    if (note) {
      note.textContent = "Independent, stationary increments make disjoint window counts iid Poisson(4). " +
        "Frequencies fluctuate around the theoretical probabilities, and their mean and variance both approach 4.";
    }
  }

  function runPoisson() {
    const status = document.getElementById("poissonStatus");
    if (!status) return;
    const lambda = Number(document.getElementById("lambda").value);
    const seed = Math.floor(Number(document.getElementById("poissonSeed").value));
    const reps = Math.floor(Number(document.getElementById("replications").value));
    if (!(lambda >= 0.25 && lambda <= 4) || !(seed >= 1) || !(reps >= 100 && reps <= 20000)) {
      status.textContent = "Use 0.25 ≤ λ ≤ 4, a positive integer seed and 100–20000 replications.";
      return;
    }
    const sim = simulatePoisson(lambda, seed, reps);
    renderPoisson(sim);
    const results = document.getElementById("poissonResults");
    if (results) results.hidden = false;
    status.textContent = "Simulated " + reps.toLocaleString("en-US") + " replications at λ = " +
      fmt(lambda, 2) + " with seed " + seed + "; " + sim.gaps.length.toLocaleString("en-US") + " gaps collected.";
  }

  // ---------------------------------------------------------------------------
  // Exercise 2: data, least-squares solver and regression statistics
  // ---------------------------------------------------------------------------

  function parseData(text) {
    const lines = String(text).split(/\r?\n/);
    const points = [];
    let seenData = false;
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i].trim();
      if (!raw || raw.charAt(0) === "#") continue;
      const separator = /[,;]/.test(raw) ? /[,;\s]+/ : /\s+/;
      const parts = raw.replace(/[()\[\]]/g, " ").split(separator).filter(Boolean);
      if (parts.length !== 2) return { error: "Line " + (i + 1) + ": expected two numbers separated by a comma, semicolon, tab or space." };
      const x = Number(parts[0]);
      const y = Number(parts[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        const header = !seenData && parts.every(function (part) { return !Number.isFinite(Number(part)); });
        if (header) continue;
        return { error: "Line " + (i + 1) + ": both entries must be finite numbers." };
      }
      points.push([x, y]);
      seenData = true;
      if (points.length > 20000) return { error: "Use at most 20,000 pairs." };
    }
    if (points.length < 4) return { error: "At least four (x, y) pairs are required." };
    return { points: points };
  }

  function presetText(name, seed) {
    const lines = [];
    const rng = mulberry32(seed);
    if (name === "parabola") {
      lines.push("# y = x^2 - 4: symmetric x, so r = 0 but R^2 = 1");
      for (let i = -10; i <= 10; i++) {
        const x = i / 2;
        lines.push(fmt(x, 1) + ", " + fmt(x * x - 4, 2));
      }
    } else if (name === "noisy") {
      lines.push("# y = 0.6x^2 - 2x + 1 + noise, seed " + seed);
      for (let i = 0; i < 44; i++) {
        const x = -5 + 10 * rng();
        const noise = 2 * (rng() + rng() + rng() - 1.5);
        lines.push(x.toFixed(4) + ", " + (0.6 * x * x - 2 * x + 1 + noise).toFixed(4));
      }
    } else if (name === "noise") {
      lines.push("# Independent x and y, seed " + seed);
      for (let i = 0; i < 60; i++) {
        lines.push((-3 + 6 * rng()).toFixed(4) + ", " + (-2 + 4 * rng()).toFixed(4));
      }
    } else if (name === "perfect") {
      lines.push("x, y");
      for (let x = 1; x <= 12; x++) lines.push(x + ", " + (0.5 + 2 * x));
    } else {
      const pairs = [
        [1, 2.1], [2, 3.0], [3, 3.4], [4, 5.2], [5, 5.1], [6, 6.8],
        [7, 7.2], [8, 8.9], [9, 9.4], [10, 10.8], [11, 11.1], [12, 13.0],
      ];
      lines.push("x, y");
      pairs.forEach(function (pair) { lines.push(pair[0] + ", " + pair[1]); });
    }
    return lines.join("\n");
  }

  // 3x3 Gaussian elimination with partial pivoting; null if the columns are dependent.
  function solve3(matrix, rhs) {
    const scale = Math.max(1, matrix.reduce(function (m, row) {
      return Math.max(m, Math.max.apply(null, row.map(Math.abs)));
    }, 0));
    const rows = matrix.map(function (row, i) { return row.slice().concat(rhs[i]); });
    for (let k = 0; k < 3; k++) {
      let pivot = k;
      for (let i = k + 1; i < 3; i++) {
        if (Math.abs(rows[i][k]) > Math.abs(rows[pivot][k])) pivot = i;
      }
      if (Math.abs(rows[pivot][k]) < 1e-12 * scale) return null;
      const tmp = rows[k]; rows[k] = rows[pivot]; rows[pivot] = tmp;
      for (let i = k + 1; i < 3; i++) {
        const factor = rows[i][k] / rows[k][k];
        for (let j = k; j < 4; j++) rows[i][j] -= factor * rows[k][j];
      }
    }
    const solution = [0, 0, 0];
    for (let i = 2; i >= 0; i--) {
      let value = rows[i][3];
      for (let j = i + 1; j < 3; j++) value -= rows[i][j] * solution[j];
      solution[i] = value / rows[i][i];
    }
    return solution;
  }

  function fitRegression(points) {
    const n = points.length;
    if (n < 4) return { error: "At least four pairs are required." };
    const xs = points.map(function (p) { return p[0]; });
    const ys = points.map(function (p) { return p[1]; });
    const meanX = xs.reduce(function (a, b) { return a + b; }, 0) / n;
    const meanY = ys.reduce(function (a, b) { return a + b; }, 0) / n;
    const z = xs.map(function (x) { return x - meanX; });
    const maxZ = Math.max.apply(null, z.map(Math.abs));

    let Sxx = 0, Sxy = 0, Syy = 0;
    for (let i = 0; i < n; i++) {
      Sxx += z[i] * z[i];
      Sxy += z[i] * (ys[i] - meanY);
      Syy += (ys[i] - meanY) * (ys[i] - meanY);
    }
    if (Sxx <= 1e-14 * n * maxZ * maxZ) return { error: "All x-values are effectively identical; no slope is identifiable." };
    if (Syy <= 1e-14 * n) return { error: "All y-values are effectively identical; R² is undefined." };

    let m2 = 0, m3 = 0, m4 = 0, t0 = 0, t1 = 0, t2 = 0;
    for (let i = 0; i < n; i++) {
      const zi = z[i], zi2 = zi * zi;
      m2 += zi2; m3 += zi2 * zi; m4 += zi2 * zi2;
      t0 += ys[i]; t1 += zi * ys[i]; t2 += zi2 * ys[i];
    }
    const solution = solve3([[n, 0, m2], [0, m2, m3], [m2, m3, m4]], [t0, t1, t2]);
    if (!solution) return { error: "At least three distinct x-values are required to identify a parabola." };
    const A = solution[0], B = solution[1], C = solution[2];
    const a = A - B * meanX + C * meanX * meanX;
    const b = B - 2 * C * meanX;
    const c = C;
    const bLine = Sxy / Sxx;

    const fitted = [];
    let sseQ = 0, sseL = 0;
    for (let i = 0; i < n; i++) {
      const yq = A + B * z[i] + C * z[i] * z[i];
      fitted.push(yq);
      sseQ += (ys[i] - yq) * (ys[i] - yq);
      const yl = meanY + bLine * z[i];
      sseL += (ys[i] - yl) * (ys[i] - yl);
    }
    let fitMean = 0;
    for (let i = 0; i < n; i++) fitMean += fitted[i];
    fitMean /= n;
    let covFit = 0, varFit = 0;
    for (let i = 0; i < n; i++) {
      covFit += (ys[i] - meanY) * (fitted[i] - fitMean);
      varFit += (fitted[i] - fitMean) * (fitted[i] - fitMean);
    }
    const corrFit = varFit > 0 ? Math.max(-1, Math.min(1, covFit / Math.sqrt(Syy * varFit))) : 0;
    const r = Math.max(-1, Math.min(1, Sxy / Math.sqrt(Sxx * Syy)));
    return {
      n: n, points: points, xs: xs, ys: ys, meanX: meanX, meanY: meanY,
      Sxx: Sxx, Sxy: Sxy, Syy: Syy, a: a, b: b, c: c, A: A, B: B, C: C,
      bLine: bLine, aLine: meanY - bLine * meanX, fitted: fitted,
      sseQ: sseQ, sseL: sseL, R2q: 1 - sseQ / Syy, R2l: 1 - sseL / Syy,
      adjQ: n > 3 ? 1 - (sseQ / (n - 3)) / (Syy / (n - 1)) : NaN,
      adjL: n > 2 ? 1 - (sseL / (n - 2)) / (Syy / (n - 1)) : NaN,
      r: r, r2: r * r, corrFit2: corrFit * corrFit,
    };
  }

  // ---------------------------------------------------------------------------
  // Regression rendering
  // ---------------------------------------------------------------------------

  function equation(a, b, c) {
    let text = fmt(a, 3) + fmtSigned(b, "x", 4);
    if (c !== undefined) text += fmtSigned(c, "x²", 4);
    return text;
  }

  function renderRegression(stats) {
    const summary = document.getElementById("quadSummary");
    if (summary) {
      summary.innerHTML = "<strong>n = " + stats.n + "</strong> pairs; x̄ = " + fmt(stats.meanX, 4) +
        ", ȳ = " + fmt(stats.meanY, 4) + "; Pearson <em>r</em> = " + fmt(stats.r, 6) +
        ", <em>r</em>² = " + fmt(stats.r2, 6) + ". Parabolic coefficient ĉ = " + fmt(stats.c, 6) +
        "; <em>R</em>² = " + fmt(stats.R2q, 6) + " versus " + fmt(stats.R2l, 6) + " for the line.";
    }

    const body = document.getElementById("compareRows");
    if (body) {
      const rows = [
        ["Fitted equation", equation(stats.aLine, stats.bLine), equation(stats.a, stats.b, stats.c)],
        ["SSE", fmt(stats.sseL, 6), fmt(stats.sseQ, 6)],
        ["<em>R</em>² = 1 − SSE/SST", fmt(stats.R2l, 6), fmt(stats.R2q, 6)],
        ["Adjusted <em>R</em>²", fmt(stats.adjL, 6), fmt(stats.adjQ, 6)],
        ["<em>r</em>²(x, y)", fmt(stats.r2, 6), fmt(stats.r2, 6) + " (different meaning)"],
        ["corr(<em>y</em>, <em>ŷ</em>)²", fmt(stats.R2l, 6), fmt(stats.corrFit2, 6)],
        ["Passes through (x̄, ȳ)", "Yes", Math.abs(stats.C) < 1e-7 ? "Yes — ĉ ≈ 0" : "No"],
      ];
      body.innerHTML = rows.map(function (row) {
        return "<tr><th scope=\"row\">" + row[0] + "</th><td>" + row[1] + "</td><td>" + row[2] + "</td></tr>";
      }).join("");
    }

    const note = document.getElementById("regNote");
    if (note) {
      const delta = stats.R2q - stats.r2;
      if (Math.abs(stats.c) < 1e-7 || delta < 1e-9) {
        note.textContent = "ĉ ≈ 0: the fitted parabola collapses to a line, so R² coincides with r² (up to rounding).";
      } else if (delta > 0.05 && stats.adjQ >= stats.adjL) {
        note.textContent = "Curvature explains " + fmt(delta, 4) + " more of the variance: R² = " +
          fmt(stats.R2q, 4) + " while r² = " + fmt(stats.r2, 4) +
          ". The Pearson correlation is blind to this U-shaped signal. Adjusted R² = " + fmt(stats.adjQ, 4) + ".";
      } else {
        note.textContent = "R² ≥ r² always holds; here the extra term changes R² by " + fmt(delta, 6) +
          ". Adjusted R² = " + fmt(stats.adjQ, 4) + " versus " + fmt(stats.adjL, 4) +
          " for the line: the curvature adds too little (or is too noisy) to justify a parameter.";
      }
    }

    const svg = document.getElementById("regPlot");
    if (!svg) return;
    const width = 760, height = 420;
    const margin = { left: 64, right: 26, top: 28, bottom: 54 };
    const pw = width - margin.left - margin.right;
    const ph = height - margin.top - margin.bottom;
    let xMin = Math.min.apply(null, stats.xs), xMax = Math.max.apply(null, stats.xs);
    let yMin = Math.min.apply(null, stats.ys), yMax = Math.max.apply(null, stats.ys);
    if (!(xMax > xMin)) { xMin -= 1; xMax += 1; }
    if (!(yMax > yMin)) { yMin -= 1; yMax += 1; }
    const xPad = (xMax - xMin) * 0.08, yPad = (yMax - yMin) * 0.08;
    xMin -= xPad; xMax += xPad;
    const curve = [];
    for (let i = 0; i <= 160; i++) {
      const x = xMin + ((xMax - xMin) * i) / 160;
      curve.push([x, stats.a + stats.b * x + stats.c * x * x, stats.aLine + stats.bLine * x]);
      yMin = Math.min(yMin, curve[curve.length - 1][1], curve[curve.length - 1][2]);
      yMax = Math.max(yMax, curve[curve.length - 1][1], curve[curve.length - 1][2]);
    }
    const yPad2 = (yMax - yMin) * 0.08;
    yMin -= yPad2; yMax += yPad2;
    const sx = function (v) { return margin.left + ((v - xMin) / (xMax - xMin)) * pw; };
    const sy = function (v) { return margin.top + (1 - (v - yMin) / (yMax - yMin)) * ph; };

    let parts = ['<defs><clipPath id="hw9Clip"><rect x="' + margin.left + '" y="' + margin.top +
      '" width="' + pw + '" height="' + ph + '"/></clipPath></defs>'];
    for (let i = 0; i <= 5; i++) {
      const xv = xMin + ((xMax - xMin) * i) / 5;
      const yv = yMin + ((yMax - yMin) * i) / 5;
      parts.push(svgLine(sx(xv), margin.top, sx(xv), margin.top + ph, 'stroke="#edf2f8"'));
      parts.push(svgText(sx(xv), height - 20, fmt(xv, 2), 'text-anchor="middle"'));
      parts.push(svgLine(margin.left, sy(yv), margin.left + pw, sy(yv), 'stroke="#edf2f8"'));
      parts.push(svgText(margin.left - 8, sy(yv) + 4, fmt(yv, 2), 'text-anchor="end"'));
    }
    let quadPoints = "";
    for (let i = 0; i < curve.length; i++) {
      quadPoints += sx(curve[i][0]).toFixed(1) + "," + sy(curve[i][1]).toFixed(1) + " ";
    }
    parts.push('<polyline points="' + quadPoints.trim() + '" fill="none" stroke="#235da6" stroke-width="2.8" clip-path="url(#hw9Clip)"/>');
    parts.push(svgLine(sx(xMin), sy(curve[0][2]), sx(xMax), sy(curve[curve.length - 1][2]),
      'stroke="#e29a21" stroke-width="2.4" stroke-dasharray="8 5" clip-path="url(#hw9Clip)"'));
    stats.points.forEach(function (p) {
      parts.push('<circle cx="' + sx(p[0]).toFixed(1) + '" cy="' + sy(p[1]).toFixed(1) +
        '" r="3.4" fill="#adb9c8" stroke="#1b3557" stroke-opacity="0.45" stroke-width="0.6"/>');
    });
    parts.push('<circle cx="' + sx(stats.meanX).toFixed(1) + '" cy="' + sy(stats.meanY).toFixed(1) +
      '" r="6" fill="#ffffff" stroke="#53647a" stroke-width="2"/>');
    parts.push(svgText(margin.left + pw - 4, height - 3, "x", 'text-anchor="end"'));
    const midY = (margin.top + ph / 2).toFixed(1);
    parts.push('<text x="16" y="' + midY + '" text-anchor="middle" transform="rotate(-90 16 ' +
      midY + ')" fill="#53647a">y</text>');
    parts.push('<rect x="' + margin.left + '" y="' + margin.top + '" width="' + pw +
      '" height="' + ph + '" fill="none" stroke="#d9e2ed"/>');
    svg.innerHTML = parts.join("");
  }

  function runRegression() {
    const error = document.getElementById("quadError");
    const status = document.getElementById("quadStatus");
    const results = document.getElementById("quadResults");
    const input = document.getElementById("dataInput");
    if (!error || !status || !results || !input) return;
    const parsed = parseData(input.value);
    if (parsed.error) {
      error.textContent = parsed.error;
      status.textContent = "";
      results.hidden = true;
      return;
    }
    const stats = fitRegression(parsed.points);
    if (stats.error) {
      error.textContent = stats.error;
      status.textContent = "";
      results.hidden = true;
      return;
    }
    error.textContent = "";
    renderRegression(stats);
    results.hidden = false;
    status.textContent = "Fitted " + stats.n + " pairs: R² = " + fmt(stats.R2q, 5) +
      ", r² = " + fmt(stats.r2, 5) + ", ĉ = " + fmt(stats.c, 5) + ".";
  }

  function init() {
    if (document.getElementById("poissonForm")) {
      document.getElementById("poissonForm").addEventListener("submit", function (event) {
        event.preventDefault();
        runPoisson();
      });
      runPoisson();
    }
    const form = document.getElementById("quadForm");
    if (!form) return;
    const input = document.getElementById("dataInput");
    const select = document.getElementById("dataset");
    const seed = document.getElementById("regSeed");
    function loadPreset(name) {
      if (name === "custom") return;
      input.value = presetText(name, Number(seed.value));
      runRegression();
    }
    select.addEventListener("change", function () { loadPreset(select.value); });
    seed.addEventListener("change", function () {
      if (select.value === "noisy" || select.value === "noise") loadPreset(select.value);
    });
    input.addEventListener("input", function () { select.value = "custom"; });
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      runRegression();
    });
    select.value = "linear";
    loadPreset("linear");
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { simulatePoisson: simulatePoisson, meanVar: meanVar, poissonProb: poissonProb,
      erlangDensity: erlangDensity, parseData: parseData, presetText: presetText,
      solve3: solve3, fitRegression: fitRegression, mulberry32: mulberry32, fmt: fmt };
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
    } else {
      init();
    }
  }
})();
