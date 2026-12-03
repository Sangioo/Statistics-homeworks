// Homework 8: correlation, least-squares regression and the geometric-mean identity.
// Dependency-free; the same file runs in the browser and can be required in Node.
(function () {
  "use strict";

  const MAX_POINTS = 20000;
  const CHECK_TOLERANCE = 1e-9;

  function clamp(value, low, high) {
    return Math.min(high, Math.max(low, value));
  }

  function fmt(value, digits) {
    if (!Number.isFinite(value)) return "—";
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
      else if (c === "'") escaped += "&apos;";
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

  // ---------------------------------------------------------------------------
  // Presets and input parsing
  // ---------------------------------------------------------------------------

  function presetText(name, seed) {
    const lines = [];
    if (name === "perfect") {
      lines.push("x, y");
      for (let x = 1; x <= 10; x++) lines.push(x + ", " + (0.5 + 2 * x));
    } else if (name === "negative") {
      const noise = [0.4, -0.7, 0.5, -0.3, 0.8, -0.6, 0.2, -0.5, 0.7, -0.4, 0.3, -0.2];
      lines.push("x, y");
      for (let i = 0; i < noise.length; i++) {
        const x = i + 1;
        lines.push(x + ", " + (20 - 1.6 * x + noise[i]).toFixed(3));
      }
    } else if (name === "dependent") {
      lines.push("# Y = X^2 is deterministic, yet r = 0");
      lines.push("x, y");
      for (let repeat = 0; repeat < 3; repeat++) {
        lines.push("-1, 1");
        lines.push("0, 0");
        lines.push("1, 1");
      }
    } else if (name === "independent") {
      const safeSeed = Number.isFinite(seed) ? Math.floor(seed) : 4174;
      const rng = mulberry32(safeSeed);
      lines.push("# Two independent uniform variables, seed " + safeSeed);
      lines.push("x, y");
      for (let i = 0; i < 160; i++) {
        const x = -3 + 6 * rng();
        const y = -2 + 4 * rng();
        lines.push(x.toFixed(6) + ", " + y.toFixed(6));
      }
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

  function parseData(text) {
    const lines = String(text).split(/\r?\n/);
    const points = [];
    let seenData = false;

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i].trim();
      if (!raw || raw.charAt(0) === "#") continue;
      const separator = /[,;]/.test(raw) ? /[,;\s]+/ : /\s+/;
      const parts = raw.replace(/[()\[\]]/g, " ").split(separator).filter(Boolean);
      if (parts.length !== 2) {
        return {
          error: "Line " + (i + 1) + ": expected two numbers separated by a comma, semicolon, tab or space.",
        };
      }
      const x = Number(parts[0]);
      const y = Number(parts[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        const header = !seenData && parts.every(function (part) {
          return !Number.isFinite(Number(part));
        });
        if (header) continue;
        return { error: "Line " + (i + 1) + ": both entries must be finite numbers." };
      }
      points.push([x, y]);
      seenData = true;
      if (points.length > MAX_POINTS) {
        return { error: "Use at most " + MAX_POINTS.toLocaleString("en-US") + " pairs." };
      }
    }
    if (points.length < 2) return { error: "At least two (x, y) pairs are required." };
    return { points: points };
  }

  // ---------------------------------------------------------------------------
  // Statistics: two-pass centered sums, both regressions, identity check
  // ---------------------------------------------------------------------------

  function computeStatistics(points) {
    const n = points.length;
    if (n < 2) return { error: "At least two (x, y) pairs are required." };

    let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0, sumY2 = 0;
    for (let i = 0; i < n; i++) {
      const x = points[i][0];
      const y = points[i][1];
      sumX += x;
      sumY += y;
      sumXY += x * y;
      sumX2 += x * x;
      sumY2 += y * y;
    }
    const meanX = sumX / n;
    const meanY = sumY / n;

    let Sxx = 0, Syy = 0, Sxy = 0, maxDx = 0, maxDy = 0;
    for (let i = 0; i < n; i++) {
      const dx = points[i][0] - meanX;
      const dy = points[i][1] - meanY;
      Sxx += dx * dx;
      Syy += dy * dy;
      Sxy += dx * dy;
      maxDx = Math.max(maxDx, Math.abs(dx));
      maxDy = Math.max(maxDy, Math.abs(dy));
    }

    // Centered, two-pass sums avoid cancellation when the data have a large offset.
    const scaleX = maxDx > 0 ? maxDx * maxDx : 1;
    const scaleY = maxDy > 0 ? maxDy * maxDy : 1;
    if (!(Sxx > 1e-14 * n * scaleX)) {
      return { error: "All x-values are effectively identical (Sxx = 0), so the slope of y on x is undefined." };
    }
    if (!(Syy > 1e-14 * n * scaleY)) {
      return { error: "All y-values are effectively identical (Syy = 0), so the slope of x on y is undefined." };
    }

    const sX = Math.sqrt(Sxx / (n - 1));
    const sY = Math.sqrt(Syy / (n - 1));
    const cov = Sxy / (n - 1);
    const r = clamp(Sxy / Math.sqrt(Sxx * Syy), -1, 1);

    const b = Sxy / Sxx;             // regression of y on x: y = a + b x
    const a = meanY - b * meanX;
    const d = Sxy / Syy;             // regression of x on y: x = c + d y
    const c = meanX - d * meanY;

    const product = b * d;           // equals r^2
    const geometric = Math.sqrt(Math.max(0, product));
    const signedGeometric = (b < 0 ? -1 : 1) * geometric;
    const difference = Math.abs(Math.abs(r) - geometric);
    const verified = difference <= CHECK_TOLERANCE * Math.max(1, Math.abs(r));

    const rawDenominator = sumX2 - (sumX * sumX) / n;
    const rawSlope = rawDenominator !== 0
      ? (sumXY - (sumX * sumY) / n) / rawDenominator
      : NaN;

    return {
      n, points, sumX, sumY, sumXY, sumX2, sumY2,
      meanX, meanY, Sxx, Syy, Sxy, sX, sY, cov, r, r2: r * r,
      a, b, c, d, product, geometric, signedGeometric, difference, verified, rawSlope,
    };
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------

  function renderSummary(stats) {
    const el = document.getElementById("dataSummary");
    if (!el) return;
    el.innerHTML = "<strong>n = " + stats.n + "</strong> pairs; x̄ = " + fmt(stats.meanX, 4) +
      ", ȳ = " + fmt(stats.meanY, 4) + "; s<sub>x</sub> = " + fmt(stats.sX, 4) +
      ", s<sub>y</sub> = " + fmt(stats.sY, 4) + ", s<sub>xy</sub> = " + fmt(stats.cov, 4) +
      ". <strong>r = " + fmt(stats.r, 6) + "</strong>, R² = " + fmt(stats.r2, 6) +
      ". Regression of y on x: ŷ = " + fmt(stats.a, 4) + fmtSigned(stats.b, " x", 6) +
      ". Regression of x on y: x̂ = " + fmt(stats.c, 4) + fmtSigned(stats.d, " y", 6) + ".";
  }

  function renderCheck(stats) {
    const el = document.getElementById("checkBlock");
    if (!el) return;
    let signNote;
    if (stats.r > 0) {
      signNote = "Both slopes are positive, so r is exactly the geometric mean.";
    } else if (stats.r < 0) {
      signNote = "Both slopes are negative: √(b̂d̂) = |r| = " + fmt(stats.geometric, 8) +
        ", and restoring the common sign gives r = −√(b̂d̂) = " + fmt(stats.signedGeometric, 8) + ".";
    } else {
      signNote = "Both slopes are zero, so r = √(b̂d̂) = 0.";
    }
    const diffText = stats.difference === 0 ? "0" : stats.difference.toExponential(2);
    el.innerHTML = "<strong>Identity check.</strong> b̂ · d̂ = (" + fmt(stats.b, 6) + ")(" +
      fmt(stats.d, 6) + ") = " + fmt(stats.product, 10) + "; √(b̂ d̂) = " +
      fmt(stats.geometric, 10) + " while |r| = " + fmt(Math.abs(stats.r), 10) +
      ". Difference = " + diffText + ". " + signNote + " <strong>" +
      (stats.verified ? "Verified to within 1 × 10⁻⁹." : "Check failed — inspect the numerical conditioning.") +
      "</strong>";
    el.classList.toggle("error", !stats.verified);
  }

  function renderWorkTable(stats) {
    const tbody = document.getElementById("workRows");
    if (!tbody) return;
    let html = "";
    const shown = Math.min(12, stats.n);
    for (let i = 0; i < shown; i++) {
      const x = stats.points[i][0];
      const y = stats.points[i][1];
      const dx = x - stats.meanX;
      const dy = y - stats.meanY;
      html += "<tr><th scope=\"row\">" + (i + 1) + "</th><td>" + fmt(x, 4) + "</td><td>" +
        fmt(y, 4) + "</td><td>" + fmt(dx, 4) + "</td><td>" + fmt(dy, 4) + "</td><td>" +
        fmt(dx * dy, 4) + "</td><td>" + fmt(dx * dx, 4) + "</td><td>" +
        fmt(dy * dy, 4) + "</td></tr>";
    }
    html += "<tr><th scope=\"row\">Σ (all " + stats.n + ")</th><td></td><td></td><td></td><td></td><td>" +
      "<strong>" + fmt(stats.Sxy, 4) + "</strong></td><td><strong>" + fmt(stats.Sxx, 4) +
      "</strong></td><td><strong>" + fmt(stats.Syy, 4) + "</strong></td></tr>";
    tbody.innerHTML = html;

    const note = document.getElementById("sumNote");
    if (note) {
      let text = "Raw sums: ∑x = " + fmt(stats.sumX, 4) + ", ∑y = " + fmt(stats.sumY, 4) +
        ", ∑xy = " + fmt(stats.sumXY, 4) + ", ∑x² = " + fmt(stats.sumX2, 4) +
        ", ∑y² = " + fmt(stats.sumY2, 4) + ". Hence b̂ = Sxy/Sxx = " + fmt(stats.b, 8) +
        ". The centered two-pass sums shown above are numerically safer for data with a large offset";
      if (Number.isFinite(stats.rawSlope)) {
        text += "; the raw-sum formula gives " + fmt(stats.rawSlope, 8) + ".";
      } else {
        text += ".";
      }
      note.textContent = text;
    }
  }

  function renderScatter(stats, points) {
    const svg = document.getElementById("scatterPlot");
    if (!svg) return;

    const width = 760;
    const height = 420;
    const margin = { left: 64, right: 26, top: 28, bottom: 54 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;

    const xs = points.map(function (p) { return p[0]; });
    const ys = points.map(function (p) { return p[1]; });
    let xMin = Math.min.apply(null, xs);
    let xMax = Math.max.apply(null, xs);
    let yMin = Math.min.apply(null, ys);
    let yMax = Math.max.apply(null, ys);
    if (!(xMax > xMin)) { xMin -= 1; xMax += 1; }
    if (!(yMax > yMin)) { yMin -= 1; yMax += 1; }
    const xPad = (xMax - xMin) * 0.09;
    const yPad = (yMax - yMin) * 0.09;
    xMin -= xPad; xMax += xPad; yMin -= yPad; yMax += yPad;

    function xScale(v) { return margin.left + ((v - xMin) / (xMax - xMin)) * plotWidth; }
    function yScale(v) { return margin.top + (1 - (v - yMin) / (yMax - yMin)) * plotHeight; }

    const parts = ['<defs><clipPath id="hw8PlotClip"><rect x="' + margin.left +
      '" y="' + margin.top + '" width="' + plotWidth + '" height="' + plotHeight +
      '"/></clipPath></defs>'];

    for (let i = 0; i <= 5; i++) {
      const xv = xMin + ((xMax - xMin) * i) / 5;
      const yv = yMin + ((yMax - yMin) * i) / 5;
      const px = xScale(xv);
      const py = yScale(yv);
      parts.push(svgLine(px, margin.top, px, margin.top + plotHeight, 'stroke="#edf2f8"'));
      parts.push(svgText(px, height - 20, fmt(xv, 2), 'text-anchor="middle"'));
      parts.push(svgLine(margin.left, py, margin.left + plotWidth, py, 'stroke="#edf2f8"'));
      parts.push(svgText(margin.left - 8, py + 4, fmt(yv, 2), 'text-anchor="end"'));
    }

    // y on x: ŷ = a + b x, drawn across the plot and clipped to the axes box.
    parts.push(svgLine(
      xScale(xMin), yScale(stats.a + stats.b * xMin),
      xScale(xMax), yScale(stats.a + stats.b * xMax),
      'stroke="#235da6" stroke-width="2.8" clip-path="url(#hw8PlotClip)"',
    ));

    // x on y: x = c + d y. For d != 0 it is y = (x - c)/d; for d = 0 it is vertical.
    if (Math.abs(stats.d) < 1e-12) {
      const px = xScale(stats.c);
      parts.push(svgLine(px, margin.top, px, margin.top + plotHeight,
        'stroke="#e29a21" stroke-width="2.8" stroke-dasharray="8 5" clip-path="url(#hw8PlotClip)"'));
    } else {
      parts.push(svgLine(
        xScale(xMin), yScale((xMin - stats.c) / stats.d),
        xScale(xMax), yScale((xMax - stats.c) / stats.d),
        'stroke="#e29a21" stroke-width="2.8" stroke-dasharray="8 5" clip-path="url(#hw8PlotClip)"',
      ));
    }

    points.forEach(function (p) {
      parts.push('<circle cx="' + xScale(p[0]).toFixed(1) + '" cy="' + yScale(p[1]).toFixed(1) +
        '" r="3.4" fill="#235da6" fill-opacity="0.7" stroke="#1b3557" stroke-opacity="0.35" stroke-width="0.6"/>');
    });

    const cx = xScale(stats.meanX).toFixed(1);
    const cy = yScale(stats.meanY).toFixed(1);
    parts.push('<circle cx="' + cx + '" cy="' + cy +
      '" r="6" fill="#ffffff" stroke="#53647a" stroke-width="2"/>');

    parts.push(svgText(margin.left + plotWidth - 4, height - 3, "x", 'text-anchor="end"'));
    const midY = (margin.top + plotHeight / 2).toFixed(1);
    parts.push('<text x="16" y="' + midY + '" text-anchor="middle" transform="rotate(-90 16 ' +
      midY + ')" fill="#53647a">y</text>');
    parts.push('<rect x="' + margin.left + '" y="' + margin.top + '" width="' + plotWidth +
      '" height="' + plotHeight + '" fill="none" stroke="#d9e2ed"/>');
    svg.innerHTML = parts.join("");

    const note = document.getElementById("plotNote");
    if (!note) return;
    if (Math.abs(stats.r) > 1 - 1e-10) {
      note.textContent = "Here |r| ≈ 1: the two lines coincide and every point lies on that line (up to rounding).";
    } else if (Math.abs(stats.r) < 1e-10) {
      note.textContent = "Here r ≈ 0: the y-on-x line is horizontal through ȳ and the x-on-y line is vertical through x̄. There is no linear signal, although a nonlinear relation may still exist.";
    } else {
      note.textContent = "Both lines pass through the centroid (x̄, ȳ) and have slopes of the same sign; their product is r² = " + fmt(stats.r2, 6) + ".";
    }
  }

  function run() {
    const error = document.getElementById("dataError");
    const status = document.getElementById("dataStatus");
    const results = document.getElementById("dataResults");
    const input = document.getElementById("dataInput");
    if (!error || !status || !results || !input) return;

    const parsed = parseData(input.value);
    if (parsed.error) {
      error.textContent = parsed.error;
      status.textContent = "";
      results.hidden = true;
      return;
    }
    const stats = computeStatistics(parsed.points);
    if (stats.error) {
      error.textContent = stats.error;
      status.textContent = "";
      results.hidden = true;
      return;
    }

    error.textContent = "";
    renderSummary(stats);
    renderCheck(stats);
    renderWorkTable(stats);
    renderScatter(stats, stats.points);
    results.hidden = false;
    status.textContent = "Computed " + stats.n + " pairs: r = " + fmt(stats.r, 5) +
      ", slopes " + fmt(stats.b, 5) + " (y on x) and " + fmt(stats.d, 5) + " (x on y).";
  }

  function init() {
    const form = document.getElementById("dataForm");
    if (!form) return;
    const input = document.getElementById("dataInput");
    const select = document.getElementById("dataset");
    const seed = document.getElementById("seed");

    function loadPreset(name) {
      if (name === "custom") return;
      input.value = presetText(name, Number(seed.value));
      run();
    }

    select.addEventListener("change", function () { loadPreset(select.value); });
    seed.addEventListener("change", function () {
      if (select.value === "independent") loadPreset("independent");
    });
    input.addEventListener("input", function () { select.value = "custom"; });
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      run();
    });

    select.value = "positive";
    loadPreset("positive");
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { parseData: parseData, computeStatistics: computeStatistics, presetText: presetText, mulberry32: mulberry32, fmt: fmt };
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
    } else {
      init();
    }
  }
})();
