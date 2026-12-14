// Homework 10: GBM vs OU trajectories, multinomial-to-Poisson limit,
// and exact Poisson checks of Markov's and Chebyshev's inequalities.
// Dependency-free; runs in the browser and can be required in Node.
(function () {
  "use strict";

  function fmt(value, digits) {
    if (!Number.isFinite(value)) return "—";
    const places = digits === undefined ? 4 : digits;
    if (value !== 0 && Math.abs(value) < 1e-4) return value.toExponential(2);
    return value.toLocaleString("en-US", {
      maximumFractionDigits: places,
      minimumFractionDigits: 0,
    });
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

  // Box-Muller standard normal from a uniform generator.
  function randn(rng) {
    let u = 0;
    while (u === 0) u = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
  }

  // ---------------------------------------------------------------------------
  // Section 1: GBM and OU simulation (exact steps, shared noise)
  // ---------------------------------------------------------------------------

  function gbmTheory(params, t) {
    const mean = params.S0 * Math.exp(params.gbmMu * t);
    const variance = params.S0 * params.S0 * Math.exp(2 * params.gbmMu * t) *
      (Math.exp(params.gbmSigma * params.gbmSigma * t) - 1);
    return { mean: mean, sd: Math.sqrt(Math.max(0, variance)) };
  }

  function ouTheory(params, t) {
    const decay = Math.exp(-params.ouTheta * t);
    const mean = params.ouMean + (params.S0 - params.ouMean) * decay;
    const variance = (params.ouSigma * params.ouSigma) / (2 * params.ouTheta) *
      (1 - Math.exp(-2 * params.ouTheta * t));
    return { mean: mean, sd: Math.sqrt(Math.max(0, variance)) };
  }

  function ouStationarySd(params) {
    return params.ouSigma / Math.sqrt(2 * params.ouTheta);
  }

  // Simulates an ensemble of {ensemble} paired (GBM, OU) paths that share
  // their underlying normals; keeps the first {paths} paths in full.
  function simulateProcesses(params) {
    const steps = params.steps || 200;
    const dt = params.T / steps;
    const rng = mulberry32(params.seed);
    const gbmFactor = Math.exp((params.gbmMu - (params.gbmSigma * params.gbmSigma) / 2) * dt);
    const gbmVol = params.gbmSigma * Math.sqrt(dt);
    const ouDecay = Math.exp(-params.ouTheta * dt);
    const ouVol = params.ouSigma *
      Math.sqrt((1 - Math.exp(-2 * params.ouTheta * dt)) / (2 * params.ouTheta));

    const times = [];
    for (let i = 0; i <= steps; i++) times.push(i * dt);
    const sumG = new Array(steps + 1).fill(0), sumO = new Array(steps + 1).fill(0);
    const sqG = new Array(steps + 1).fill(0), sqO = new Array(steps + 1).fill(0);
    const gbmPaths = [], ouPaths = [];

    for (let r = 0; r < params.ensemble; r++) {
      let g = params.S0, o = params.S0;
      const keep = r < params.paths;
      const gPath = keep ? [g] : null, oPath = keep ? [o] : null;
      sumG[0] += g; sqG[0] += g * g; sumO[0] += o; sqO[0] += o * o;
      for (let i = 1; i <= steps; i++) {
        const z = randn(rng);
        g = g * gbmFactor * Math.exp(gbmVol * z);
        o = params.ouMean + (o - params.ouMean) * ouDecay + ouVol * z;
        sumG[i] += g; sqG[i] += g * g; sumO[i] += o; sqO[i] += o * o;
        if (keep) { gPath.push(g); oPath.push(o); }
      }
      if (keep) { gbmPaths.push(gPath); ouPaths.push(oPath); }
    }

    function moments(sum, sq) {
      const mean = sum.map(function (v) { return v / params.ensemble; });
      const sd = mean.map(function (m, i) {
        return Math.sqrt(Math.max(0, sq[i] / params.ensemble - m * m));
      });
      return { mean: mean, sd: sd };
    }
    const gm = moments(sumG, sqG), om = moments(sumO, sqO);
    return {
      times: times, dt: dt, steps: steps,
      gbmPaths: gbmPaths, ouPaths: ouPaths,
      empMeanG: gm.mean, empSdG: gm.sd, empMeanO: om.mean, empSdO: om.sd,
    };
  }

  const GBM_COLORS = ["#174e94", "#235da6", "#4a90d9", "#7fb2e5", "#2f6fb2", "#5b8fd6",
    "#174e94", "#235da6", "#4a90d9", "#7fb2e5", "#2f6fb2", "#5b8fd6"];
  const OU_COLORS = ["#c17c10", "#e29a21", "#a86a08", "#d99a2b", "#b57e14", "#eab54d"];

  // Grid, axes and coordinate maps for a 760-wide plot; lines are appended after.
  function plotFrame(width, height, xMin, xMax, yMin, yMax, xTicks, yTicks) {
    const margin = { left: 62, right: 18, top: 14, bottom: 44 };
    const pw = width - margin.left - margin.right;
    const ph = height - margin.top - margin.bottom;
    const sx = function (v) { return margin.left + ((v - xMin) / (xMax - xMin)) * pw; };
    const sy = function (v) { return margin.top + (1 - (v - yMin) / (yMax - yMin)) * ph; };
    const parts = [];
    for (let i = 0; i < yTicks; i++) {
      const yv = yMin + ((yMax - yMin) * i) / (yTicks - 1);
      parts.push(svgLine(margin.left, sy(yv), margin.left + pw, sy(yv), 'stroke="#edf2f8"'));
      parts.push(svgText(margin.left - 8, sy(yv) + 4, fmt(yv, 1), 'text-anchor="end"'));
    }
    for (let i = 0; i < xTicks; i++) {
      const xv = xMin + ((xMax - xMin) * i) / (xTicks - 1);
      parts.push(svgLine(sx(xv), margin.top, sx(xv), margin.top + ph, 'stroke="#edf2f8"'));
      parts.push(svgText(sx(xv), height - 22, fmt(xv, 1), 'text-anchor="middle"'));
    }
    parts.push(svgText(margin.left + pw, height - 4, "t", 'text-anchor="end"'));
    return { parts: parts, sx: sx, sy: sy, margin: margin, pw: pw, ph: ph };
  }

  function paddedRange(values, extra) {
    let lo = Infinity, hi = -Infinity;
    values.forEach(function (v) { if (v < lo) lo = v; if (v > hi) hi = v; });
    (extra || []).forEach(function (v) { if (v < lo) lo = v; if (v > hi) hi = v; });
    if (!(hi > lo)) { hi = lo + 1; }
    const pad = (hi - lo) * 0.08;
    return [lo - pad, hi + pad];
  }

  function pathPoints(path, sim, sx, sy) {
    return path.map(function (v, i) {
      return sx(sim.times[i]).toFixed(1) + "," + sy(v).toFixed(1);
    }).join(" ");
  }

  function renderProcesses(sim, params) {
    const T = params.T, midIdx = Math.floor(sim.steps / 2), endIdx = sim.steps;

    const summary = document.getElementById("processSummary");
    if (summary) {
      const gEnd = gbmTheory(params, T), oEnd = ouTheory(params, T);
      summary.innerHTML = "<strong>" + params.paths + " paths shown</strong> from a " +
        params.ensemble.toLocaleString("en-US") + "-path ensemble (seed " + params.seed +
        ", T = " + fmt(T, 1) + ", S₀ = X₀ = " + fmt(params.S0, 0) + "). At T: GBM empirical mean " +
        fmt(sim.empMeanG[endIdx], 2) + " vs theory " + fmt(gEnd.mean, 2) + ", SD " +
        fmt(sim.empSdG[endIdx], 2) + " vs " + fmt(gEnd.sd, 2) + "; OU mean " +
        fmt(sim.empMeanO[endIdx], 2) + " vs " + fmt(oEnd.mean, 2) + ", SD " +
        fmt(sim.empSdO[endIdx], 2) + " vs " + fmt(oEnd.sd, 2) + " (stationary SD " +
        fmt(ouStationarySd(params), 2) + ").";
    }

    const traj = document.getElementById("trajectoryPlot");
    if (traj) {
      const all = [];
      sim.gbmPaths.forEach(function (p) { p.forEach(function (v) { all.push(v); }); });
      sim.ouPaths.forEach(function (p) { p.forEach(function (v) { all.push(v); }); });
      const yr = paddedRange(all);
      const fr = plotFrame(760, 360, 0, T, yr[0], yr[1], 6, 5);
      const parts = fr.parts.slice();
      sim.gbmPaths.forEach(function (p, i) {
        parts.push('<polyline points="' + pathPoints(p, sim, fr.sx, fr.sy) +
          '" fill="none" stroke="' + GBM_COLORS[i % GBM_COLORS.length] +
          '" stroke-width="1.7" stroke-opacity="0.9"/>');
      });
      sim.ouPaths.forEach(function (p, i) {
        parts.push('<polyline points="' + pathPoints(p, sim, fr.sx, fr.sy) +
          '" fill="none" stroke="' + OU_COLORS[i % OU_COLORS.length] +
          '" stroke-width="1.7" stroke-opacity="0.9"/>');
      });
      parts.push('<rect x="' + fr.margin.left + '" y="' + fr.margin.top + '" width="' + fr.pw +
        '" height="' + fr.ph + '" fill="none" stroke="#d9e2ed"/>');
      traj.innerHTML = parts.join("");
    }

    const spread = document.getElementById("spreadPlot");
    if (spread) {
      const statSd = ouStationarySd(params);
      const all = [];
      for (let i = 0; i <= sim.steps; i++) {
        all.push(sim.empMeanG[i] - sim.empSdG[i], sim.empMeanG[i] + sim.empSdG[i],
          sim.empMeanO[i] - sim.empSdO[i], sim.empMeanO[i] + sim.empSdO[i]);
      }
      const yr = paddedRange(all, [params.ouMean - statSd, params.ouMean + statSd]);
      const fr = plotFrame(760, 360, 0, T, yr[0], yr[1], 6, 5);
      const parts = fr.parts.slice();
      function band(mean, sd, fill) {
        let pts = "";
        for (let i = 0; i <= sim.steps; i++) {
          pts += fr.sx(sim.times[i]).toFixed(1) + "," + fr.sy(mean[i] + sd[i]).toFixed(1) + " ";
        }
        for (let i = sim.steps; i >= 0; i--) {
          pts += fr.sx(sim.times[i]).toFixed(1) + "," + fr.sy(mean[i] - sd[i]).toFixed(1) + " ";
        }
        return '<polygon points="' + pts.trim() + '" fill="' + fill + '" fill-opacity="0.16" stroke="none"/>';
      }
      function meanLine(mean, color) {
        return mean.map(function (v, i) {
          return fr.sx(sim.times[i]).toFixed(1) + "," + fr.sy(v).toFixed(1);
        }).join(" ");
      }
      parts.push(band(sim.empMeanG, sim.empSdG, "#235da6"));
      parts.push(band(sim.empMeanO, sim.empSdO, "#e29a21"));
      // OU stationary band as dashed reference lines.
      [params.ouMean - statSd, params.ouMean, params.ouMean + statSd].forEach(function (v) {
        if (v > yr[0] && v < yr[1]) {
          parts.push(svgLine(fr.sx(0), fr.sy(v), fr.sx(T), fr.sy(v),
            'stroke="#53647a" stroke-width="1.2" stroke-dasharray="3 5"'));
        }
      });
      parts.push('<polyline points="' + meanLine(sim.empMeanG) + '" fill="none" stroke="#235da6" stroke-width="2.4"/>');
      parts.push('<polyline points="' + meanLine(sim.empMeanO) + '" fill="none" stroke="#c17c10" stroke-width="2.4"/>');
      parts.push('<rect x="' + fr.margin.left + '" y="' + fr.margin.top + '" width="' + fr.pw +
        '" height="' + fr.ph + '" fill="none" stroke="#d9e2ed"/>');
      spread.innerHTML = parts.join("");
    }

    const body = document.getElementById("processMomentRows");
    if (body) {
      const rows = [
        ["GBM at T/2", sim.empMeanG[midIdx], gbmTheory(params, T / 2).mean,
          sim.empSdG[midIdx], gbmTheory(params, T / 2).sd],
        ["GBM at T", sim.empMeanG[endIdx], gbmTheory(params, T).mean,
          sim.empSdG[endIdx], gbmTheory(params, T).sd],
        ["OU at T/2", sim.empMeanO[midIdx], ouTheory(params, T / 2).mean,
          sim.empSdO[midIdx], ouTheory(params, T / 2).sd],
        ["OU at T", sim.empMeanO[endIdx], ouTheory(params, T).mean,
          sim.empSdO[endIdx], ouTheory(params, T).sd],
      ];
      body.innerHTML = rows.map(function (r) {
        return "<tr><th scope=\"row\">" + r[0] + "</th><td>" + fmt(r[1], 3) +
          "</td><td>" + fmt(r[2], 3) + "</td><td>" + fmt(r[3], 3) +
          "</td><td>" + fmt(r[4], 3) + "</td></tr>";
      }).join("");
    }
  }

  function readProcesses() {
    const params = {
      T: Number(document.getElementById("horizon").value),
      seed: Math.floor(Number(document.getElementById("procSeed").value)),
      paths: Math.floor(Number(document.getElementById("nPaths").value)),
      S0: Number(document.getElementById("s0").value),
      gbmMu: Number(document.getElementById("gbmMu").value),
      gbmSigma: Number(document.getElementById("gbmSigma").value),
      ouTheta: Number(document.getElementById("ouTheta").value),
      ouMean: Number(document.getElementById("ouMean").value),
      ouSigma: Number(document.getElementById("ouSigma").value),
      ensemble: 2000,
      steps: 200,
    };
    const ok = params.T >= 1 && params.T <= 10 && params.seed >= 1 &&
      params.paths >= 1 && params.paths <= 12 && params.S0 >= 1 && params.S0 <= 1000 &&
      params.gbmMu >= -0.3 && params.gbmMu <= 0.5 &&
      params.gbmSigma >= 0.01 && params.gbmSigma <= 0.8 &&
      params.ouTheta >= 0.05 && params.ouTheta <= 3 &&
      params.ouMean >= 0 && params.ouMean <= 1000 &&
      params.ouSigma >= 0.1 && params.ouSigma <= 80;
    return ok ? params : null;
  }

  function runProcesses() {
    const status = document.getElementById("processStatus");
    if (!status) return;
    const params = readProcesses();
    if (!params) {
      status.textContent = "Check the ranges: 1 ≤ T ≤ 10, positive seed, 1–12 paths, " +
        "0.01 ≤ GBM σ ≤ 0.8, 0.05 ≤ θ ≤ 3, OU σ between 0.1 and 80.";
      return;
    }
    const sim = simulateProcesses(params);
    renderProcesses(sim, params);
    const results = document.getElementById("processResults");
    if (results) results.hidden = false;
    status.textContent = "Simulated " + params.ensemble.toLocaleString("en-US") +
      " paired paths (seed " + params.seed + "); showing " + params.paths + " per process.";
  }

  // ---------------------------------------------------------------------------
  // Section 2: Binomial(n, lambda/n) -> Poisson(lambda)
  // ---------------------------------------------------------------------------

  function poissonPmf(k, lambda) {
    let p = Math.exp(-lambda);
    for (let i = 0; i < k; i++) p = (p * lambda) / (i + 1);
    return p;
  }

  function poissonProbs(lambda, K) {
    const out = [];
    let p = Math.exp(-lambda);
    for (let k = 0; k <= K; k++) {
      out.push(p);
      p = (p * lambda) / (k + 1);
    }
    return out;
  }

  // Probabilities P(X = k), k = 0..K, for X ~ Binomial(n, lambda/n), by recurrence.
  function binomProbs(n, lambda, K) {
    const p = lambda / n;
    const out = [];
    let cur = Math.exp(n * Math.log1p(-p));
    for (let k = 0; k <= K; k++) {
      out.push(cur);
      cur = (cur * (n - k) * p) / ((k + 1) * (1 - p));
    }
    return out;
  }

  // Total variation distance between Bin(n, lambda/n) and Poisson(lambda),
  // including both tails beyond the summation range exactly (via complements).
  function totalVariation(n, lambda) {
    let K = Math.ceil(lambda + 10 * Math.sqrt(lambda + 1) + 10);
    K = Math.min(n, Math.max(K, 40));
    const b = binomProbs(n, lambda, K);
    const q = poissonProbs(lambda, K);
    let sumB = 0, sumQ = 0, diff = 0;
    for (let k = 0; k <= K; k++) {
      sumB += b[k]; sumQ += q[k]; diff += Math.abs(b[k] - q[k]);
    }
    return 0.5 * (diff + Math.abs((1 - sumB) - (1 - sumQ)));
  }

  function renderPoissonLimit(lambda, n) {
    const Kplot = Math.min(n, 14, Math.max(8, Math.ceil(lambda + 4 * Math.sqrt(lambda + 4))));
    const b = binomProbs(n, lambda, Kplot);
    const q = poissonProbs(lambda, Kplot);

    const summary = document.getElementById("poissonLimitSummary");
    if (summary) {
      const tv = totalVariation(n, lambda);
      const seq = [10, 50, 200, 1000, 10000].filter(function (m) { return m > lambda; })
        .map(function (m) { return "n=" + m.toLocaleString("en-US") + ": " + fmt(totalVariation(m, lambda), 4); });
      summary.innerHTML = "λ = " + fmt(lambda, 2) + " fixed, n = " + n.toLocaleString("en-US") +
        ": total variation distance to Poisson(λ) is <strong>" + fmt(tv, 5) +
        "</strong>. At the same λ it shrinks as n grows — " + seq.join("; ") + ".";
    }

    const body = document.getElementById("poissonLimitRows");
    if (body) {
      let html = "";
      for (let k = 0; k <= Kplot; k++) {
        html += "<tr><th scope=\"row\">" + k + "</th><td>" + fmt(b[k], 5) +
          "</td><td>" + fmt(q[k], 5) + "</td><td>" + fmt(b[k] - q[k], 5) + "</td></tr>";
      }
      body.innerHTML = html;
    }

    const svg = document.getElementById("poissonLimitPlot");
    if (svg) {
      const width = 760, height = 320, count = Kplot + 1;
      const margin = { left: 58, right: 18, top: 14, bottom: 44 };
      const pw = width - margin.left - margin.right;
      const ph = height - margin.top - margin.bottom;
      let ymax = 0;
      for (let k = 0; k <= Kplot; k++) ymax = Math.max(ymax, b[k], q[k]);
      ymax *= 1.15;
      const sy = function (v) { return margin.top + (1 - v / ymax) * ph; };
      const parts = [];
      for (let i = 0; i <= 4; i++) {
        const yv = (ymax * i) / 4;
        parts.push(svgLine(margin.left, sy(yv), margin.left + pw, sy(yv), 'stroke="#edf2f8"'));
        parts.push(svgText(margin.left - 8, sy(yv) + 4, fmt(yv, 2), 'text-anchor="end"'));
      }
      const groupW = pw / count, barW = groupW * 0.36;
      for (let k = 0; k <= Kplot; k++) {
        const cx = margin.left + groupW * k + groupW / 2;
        parts.push('<rect x="' + (cx - barW - 1).toFixed(1) + '" y="' + sy(b[k]).toFixed(1) +
          '" width="' + barW.toFixed(1) + '" height="' + (sy(0) - sy(b[k])).toFixed(1) + '" fill="#235da6"/>');
        parts.push('<rect x="' + (cx + 1).toFixed(1) + '" y="' + sy(q[k]).toFixed(1) +
          '" width="' + barW.toFixed(1) + '" height="' + (sy(0) - sy(q[k])).toFixed(1) + '" fill="#e29a21"/>');
        parts.push(svgText(cx, height - 22, String(k), 'text-anchor="middle"'));
      }
      parts.push(svgText(margin.left + pw, height - 4, "k", 'text-anchor="end"'));
      parts.push('<rect x="' + margin.left + '" y="' + margin.top + '" width="' + pw +
        '" height="' + ph + '" fill="none" stroke="#d9e2ed"/>');
      svg.innerHTML = parts.join("");
    }
  }

  function runPoissonLimit() {
    const status = document.getElementById("poissonLimitStatus");
    if (!status) return;
    const lambda = Number(document.getElementById("poisLambda").value);
    const n = Math.floor(Number(document.getElementById("poisN").value));
    if (!(lambda >= 0.1 && lambda <= 8) || !(n >= 5 && n <= 100000) || n <= lambda) {
      status.textContent = "Use 0.1 ≤ λ ≤ 8 and an integer n with 5 ≤ n ≤ 100000 and n > λ (so λ/n ≤ 1).";
      return;
    }
    renderPoissonLimit(lambda, n);
    renderBounds(lambda);
    const results = document.getElementById("poissonLimitResults");
    if (results) results.hidden = false;
    status.textContent = "Compared Bin(" + n.toLocaleString("en-US") + ", " +
      fmt(lambda, 2) + "/" + n.toLocaleString("en-US") + ") with Poisson(" + fmt(lambda, 2) +
      "); the bounds table in Section 4 now uses this λ.";
  }

  // ---------------------------------------------------------------------------
  // Section 3 (numeric check): Markov and Chebyshev vs exact Poisson tails
  // ---------------------------------------------------------------------------

  function poissonAtLeast(lambda, kMin) {
    let p = Math.exp(-lambda), cdf = 0;
    for (let k = 0; k < kMin; k++) {
      if (k > 0) p = (p * lambda) / k;
      cdf += p;
    }
    return Math.max(0, 1 - cdf);
  }

  function poissonChebyshev(lambda, k) {
    const sd = Math.sqrt(lambda);
    const lo = Math.floor((lambda - k * sd) + 1e-9); // largest integer <= lambda - k*sd
    const hi = Math.ceil((lambda + k * sd) - 1e-12); // smallest integer >= lambda + k*sd
    let p = Math.exp(-lambda), total = 0;
    for (let x = 0; x <= hi + 10000; x++) {
      if (x > 0) p = (p * lambda) / x;
      if (x <= lo || x >= hi) total += p;
      if (x > hi && p < 1e-16) break;
    }
    return Math.min(1, total);
  }

  function renderBounds(lambda) {
    const caption = document.getElementById("boundCaption");
    if (caption) {
      caption.textContent = "X ~ Poisson(λ), λ = " + fmt(lambda, 2) +
        " (so E[X] = Var[X] = λ): exact probabilities stay below the distribution-free bounds.";
    }
    const body = document.getElementById("boundRows");
    if (!body) return;
    const rows = [
      ["Markov: P(X ≥ 2λ) ≤ λ/(2λ) = 1/2",
        poissonAtLeast(lambda, Math.ceil(2 * lambda)), 0.5],
      ["Markov: P(X ≥ 3λ) ≤ λ/(3λ) = 1/3",
        poissonAtLeast(lambda, Math.ceil(3 * lambda)), 1 / 3],
      ["Chebyshev: P(|X − λ| ≥ 2√λ) ≤ 1/4",
        poissonChebyshev(lambda, 2), 0.25],
      ["Chebyshev: P(|X − λ| ≥ 3√λ) ≤ 1/9",
        poissonChebyshev(lambda, 3), 1 / 9],
    ];
    body.innerHTML = rows.map(function (r) {
      return "<tr><th scope=\"row\">" + r[0] + "</th><td>" + fmt(r[1], 5) +
        "</td><td>" + fmt(r[2], 5) + "</td></tr>";
    }).join("");
  }

  function init() {
    const processForm = document.getElementById("processForm");
    if (processForm) {
      processForm.addEventListener("submit", function (event) {
        event.preventDefault();
        runProcesses();
      });
      runProcesses();
    }
    const poisForm = document.getElementById("poissonLimitForm");
    if (poisForm) {
      poisForm.addEventListener("submit", function (event) {
        event.preventDefault();
        runPoissonLimit();
      });
      runPoissonLimit();
    }
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      simulateProcesses: simulateProcesses, gbmTheory: gbmTheory, ouTheory: ouTheory,
      ouStationarySd: ouStationarySd, poissonPmf: poissonPmf, poissonProbs: poissonProbs,
      binomProbs: binomProbs, totalVariation: totalVariation,
      poissonAtLeast: poissonAtLeast, poissonChebyshev: poissonChebyshev,
      mulberry32: mulberry32, randn: randn, fmt: fmt,
    };
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
    } else {
      init();
    }
  }
})();
