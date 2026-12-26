// Pure calculations. No storage, no network, no page access, so test.mjs can check every formula.
(function (root) {
  const KCAL_PER_KG = 7700;
  const num = v => (v === null || v === undefined || v === '' || !isFinite(+v) ? null : +v);
  const has = v => v !== null && v !== undefined && isFinite(v);
  const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
  const sd = a => { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

  // Dates are local "YYYY-MM-DD" strings; the arithmetic is done in UTC so daylight saving cannot shift a day.
  const toN = d => Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5);
  const fromN = n => new Date(n * 864e5).toISOString().slice(0, 10);
  const addDays = (d, n) => fromN(toN(d) + n);
  const range = (end, n) => Array.from({ length: n }, (_, i) => addDays(end, i - n + 1));

  function linreg(xs, ys) {
    const n = xs.length; if (n < 3) return null;
    const mx = mean(xs), my = mean(ys);
    let sxx = 0, sxy = 0; xs.forEach((x, i) => { sxx += (x - mx) ** 2; sxy += (x - mx) * (ys[i] - my); });
    if (!sxx) return null;
    const slope = sxy / sxx, icpt = my - slope * mx;
    const sse = xs.reduce((s, x, i) => s + (ys[i] - icpt - slope * x) ** 2, 0);
    return { slope, icpt, se: Math.sqrt(sse / (n - 2) / sxx), n };
  }

  // ---- Body ----
  const bmrMifflin = p => 10 * p.kg + 6.25 * p.cm - 5 * p.age + (p.sex === 'f' ? -161 : 5);
  const bmrKatch = (kg, bf) => 370 + 21.6 * kg * (1 - bf / 100);
  const bmr = p => (has(p.bf) ? bmrKatch(p.kg, p.bf) : bmrMifflin(p));
  const bmi = (kg, cm) => kg / (cm / 100) ** 2;
  function navyBodyFat({ sex, cm, neck, waist, hip }) {
    const L = Math.log10;
    if (!(cm && neck && waist) || (sex === 'f' && !hip)) return null;
    const g = sex === 'f' ? waist + hip - neck : waist - neck; if (g <= 0) return null;
    const den = sex === 'f' ? 1.29579 - 0.35004 * L(g) + 0.221 * L(cm) : 1.0324 - 0.19077 * L(g) + 0.15456 * L(cm);
    const v = 495 / den - 450; return v > 2 && v < 70 ? v : null;
  }

  // One value per day (mean), skipping weigh-ins marked as dehydrated.
  function dailyWeights(ws) {
    const by = {}; ws.filter(w => !w.dry && w.kg > 0).forEach(w => (by[w.date] = by[w.date] || []).push(w.kg));
    return Object.keys(by).sort().map(date => ({ date, kg: mean(by[date]) }));
  }
  // Exponential smoothing with a 10-day time constant that respects gaps between weigh-ins.
  function weightTrend(ws, tau = 10) {
    let t = null, last = null;
    return dailyWeights(ws).map(w => {
      const n = toN(w.date);
      t = t === null ? w.kg : t + (1 - Math.exp(-(n - last) / tau)) * (w.kg - t); last = n;
      return { date: w.date, kg: w.kg, trend: t };
    });
  }
  function weightSlope(ws, end, days = 28) {
    const lo = toN(end) - days + 1, a = dailyWeights(ws).filter(w => toN(w.date) >= lo && w.date <= end);
    if (a.length < 5 || toN(a[a.length - 1].date) - toN(a[0].date) < 10) return null;
    const r = linreg(a.map(w => toN(w.date)), a.map(w => w.kg)); if (!r) return null;
    // Day-to-day water swings are correlated, so the textbook error is too optimistic; widen it.
    return { perDay: r.slope, perWeek: r.slope * 7, se: r.se * 1.5, seWeek: r.se * 1.5 * 7, n: a.length };
  }

  // ---- Energy ----
  // A day the band mostly was not worn: total near resting burn and almost no steps.
  // Nor does a day count if hours are missing, such as the day the band was set up. 22 allows for clock changes.
  const whole = d => !(d && has(d.hrs) && d.hrs < 22);
  const worn = (d, base) => d && has(d.burn) && whole(d) && !(d.burn < base * 1.1 && (d.steps || 0) < 1000);

  /* Back-calculates true expenditure from food and weight change, then blends it with the band.
     Prior: the band is unbiased but could be 15% off (1 sd). Evidence: measured / band, with its own error. */
  function calibrate({ days, intake, weights, today, base, window = 28 }) {
    const end = addDays(today, -1), list = range(end, window);
    const dev = list.filter(d => worn(days[d], base)).map(d => days[d].burn);
    const eat = list.filter(d => has(intake[d])).map(d => intake[d]);
    const slope = weightSlope(weights, end, window);
    const need = { food: Math.max(0, Math.ceil(window * 0.7) - eat.length), weigh: Math.max(0, 8 - (slope ? slope.n : dailyWeights(weights).filter(w => w.date > addDays(end, -window) && w.date <= end).length)) };
    const device = dev.length >= 3 ? mean(dev) : null;
    if (need.food || need.weigh || !slope) return { ready: false, need, device, factor: 1, sdFactor: 0.15, tdee: device, sd: device && device * 0.15 };
    const measured = mean(eat) - slope.perDay * KCAL_PER_KG;
    const seM = Math.hypot(slope.se * KCAL_PER_KG, mean(eat) * 0.07);
    if (!device) return { ready: true, need, device, measured, seM, factor: 1, sdFactor: 0.15, tdee: measured, sd: seM };
    const r = measured / device, sr = seM / device, p0 = 1 / 0.15 ** 2, p1 = 1 / sr ** 2;
    const factor = clamp((p0 + p1 * r) / (p0 + p1), 0.7, 1.3), sdFactor = Math.sqrt(1 / (p0 + p1));
    return { ready: true, need, device, measured, seM, factor, sdFactor, tdee: device * factor, sd: device * sdFactor };
  }

  // Calories to eat, with guard rails. rate = wanted loss in % of body weight per week.
  function calorieTarget({ tdee, kg, cm, age, sex, goalKg, rate = 0.5, base }) {
    if (!has(tdee)) return null;
    const notes = [];
    if (age < 18) return { kcal: Math.round(tdee), deficit: 0, notes: ['Under 18: no calorie deficit is set. Talk to a doctor first.'] };
    if (bmi(kg, cm) < 18.5 || (goalKg && bmi(goalKg, cm) < 18.5)) return { kcal: Math.round(tdee), deficit: 0, notes: ['That goal is below a healthy weight for your height, so no deficit is set.'] };
    if (goalKg && kg <= goalKg) return { kcal: Math.round(tdee), deficit: 0, notes: ['You are at your goal, so this is maintenance.'] };
    let deficit = clamp(rate, 0, 1) / 100 * kg * KCAL_PER_KG / 7;
    if (deficit > tdee * 0.25) { deficit = tdee * 0.25; notes.push('Deficit capped at 25% of your burn to protect muscle and training.'); }
    const floor = Math.max(sex === 'f' ? 1200 : 1500, base * 0.95);
    let kcal = tdee - deficit;
    if (kcal < floor) { kcal = Math.min(floor, tdee); notes.push('Raised to a safe minimum, so loss will be slower than you asked for.'); }
    return { kcal: Math.round(kcal / 10) * 10, deficit: Math.round(tdee - kcal), notes };
  }
  // Burn falls about 22 kcal/day for each kg lost, so weight loss slows; straight-line forecasts ignore that.
  function project({ kg, tdee, intake, goalKg, maxDays = 730 }) {
    let w = kg; const pts = [{ day: 0, kg: w }];
    for (let d = 1; d <= maxDays; d++) {
      w += (intake - (tdee - 22 * (kg - w))) / KCAL_PER_KG;
      if (d % 7 === 0) pts.push({ day: d, kg: w });
      if (goalKg && w <= goalKg) return { days: d, pts };
    }
    return { days: null, pts };
  }
  const protein = (kg, goalKg) => { const r = goalKg && goalKg < kg ? (kg + goalKg) / 2 : kg; return { lo: Math.round(1.6 * r), hi: Math.round(2.2 * r) }; };

  // ---- Heart, load, workouts ----
  const hrMaxTanaka = age => 208 - 0.7 * age;
  const hrr = (hr, rest, max) => clamp((hr - rest) / (max - rest), 0, 1);
  const zoneOf = f => (f < 0.5 ? 0 : f < 0.6 ? 1 : f < 0.7 ? 2 : f < 0.8 ? 3 : f < 0.9 ? 4 : 5);
  const trimpMin = (f, sex) => (sex === 'f' ? f * 0.86 * Math.exp(1.67 * f) : f * 0.64 * Math.exp(1.92 * f));
  function trimp(w, p) { // minute-by-minute where we have it; the session average hides intervals
    if (w.mins && w.mins.length) return w.mins.reduce((s, h) => s + trimpMin(hrr(h, p.rest, p.max), p.sex), 0);
    if (has(w.hr)) return w.min * trimpMin(hrr(w.hr, p.rest, p.max), p.sex);
    if (has(w.rpe)) return w.min * w.rpe * 0.22; // rough scale so effort-only sessions still count
    return 0;
  }
  function zones(w, p) { const z = [0, 0, 0, 0, 0, 0]; (w.mins || []).forEach(h => z[zoneOf(hrr(h, p.rest, p.max))]++); return z; }
  function loadSeries(byDay, start, end) { // 42-day fitness, 7-day fatigue
    let c = 0, a = 0; const out = [];
    for (let n = toN(start); n <= toN(end); n++) {
      const date = fromN(n), l = byDay[date] || 0;
      c += (1 - Math.exp(-1 / 42)) * (l - c); a += (1 - Math.exp(-1 / 7)) * (l - a);
      out.push({ date, load: l, fitness: c, fatigue: a, form: c - a });
    }
    return out;
  }
  function keytel(hr, p) { // kcal/min, Keytel 2005; steady aerobic work only
    const { kg, age, vo2 } = p;
    const kj = p.sex === 'f'
      ? (has(vo2) ? -59.3954 + 0.45 * hr + 0.38 * vo2 + 0.103 * kg + 0.274 * age : -20.4022 + 0.4472 * hr - 0.1263 * kg + 0.074 * age)
      : (has(vo2) ? -95.7735 + 0.634 * hr + 0.404 * vo2 + 0.394 * kg + 0.271 * age : -55.0969 + 0.6309 * hr + 0.1988 * kg + 0.2017 * age);
    return Math.max(0, kj / 4.184);
  }
  const runVO2 = mPerMin => 3.5 + 0.2 * mPerMin; // ACSM, flat ground
  function burn(w, p) {
    const rest = p.base / 1440, m = [], add = (name, kcal, wt) => has(kcal) && kcal > 0 && m.push({ name, kcal, wt });
    const met = x => x * rest * w.min;
    if (w.kind === 'sauna') { // heart rate rises from heat, not work, so heart-rate formulas do not apply
      return { best: met(1.5), low: met(1.2), high: met(2), net: met(0.5), methods: [{ name: 'Resting burn × 1.5 (assumption)', kcal: met(1.5), wt: 1 }] };
    }
    const byHr = () => w.mins && w.mins.length ? w.mins.reduce((s, h) => s + (h >= 90 ? Math.max(rest, keytel(h, p)) : rest * 2), 0) : has(w.hr) && w.hr >= 90 ? keytel(w.hr, p) * w.min : null;
    if (w.kind === 'run') {
      add('Band', w.kcal, 1); add('Heart rate', byHr(), 1);
      if (w.dist) add('Pace and weight', runVO2(w.dist / w.min) * p.kg / 1000 * 5 * w.min, 2);
    } else if (w.kind === 'box') {
      add('Band', w.kcal, 1); add('Heart rate', byHr(), 1);
      add('Activity tables', met(w.style === 'bag' || w.style === 'shadow' ? 5.5 : 7.8), 1);
    } else if (w.kind === 'lift') { // straining raises heart rate without matching oxygen use
      add('Band', w.kcal, 1); add('Activity tables', met((w.rpe || 0) >= 8 ? 6 : 3.5), 2);
    } else { add('Band', w.kcal, 2); add('Heart rate', byHr(), 1); }
    if (!m.length) return null;
    const best = m.reduce((s, x) => s + x.kcal * x.wt, 0) / m.reduce((s, x) => s + x.wt, 0);
    const v = m.map(x => x.kcal);
    return { best, low: Math.min(...v, best * 0.85), high: Math.max(...v, best * 1.15), net: Math.max(0, best - rest * w.min), methods: m };
  }
  // Attach what you typed (rounds, effort) to the band's record of the same session instead of counting it twice.
  function mergeSessions(auto, manual) {
    const used = new Set(), out = auto.map(a => ({ ...a }));
    manual.forEach(m => {
      const c = out.filter(a => a.kind === m.kind && a.date === m.date && !used.has(a.id) && (!m.start || !a.start || Math.abs(new Date(a.start) - new Date(m.start)) < 3 * 36e5));
      if (!c.length) return out.push({ ...m, manual: true });
      const a = c.sort((x, y) => Math.abs(x.min - m.min) - Math.abs(y.min - m.min))[0]; used.add(a.id);
      ['rounds', 'rpe', 'style', 'tempC', 'pre', 'post', 'note'].forEach(k => { if (has(m[k]) || (typeof m[k] === 'string' && m[k])) a[k] = m[k]; });
      if (!a.dist && m.dist) a.dist = m.dist; a.manualId = m.id;
    });
    return out.sort((a, b) => (a.start || a.date).localeCompare(b.start || b.date));
  }
  const kindOf = t => /SAUNA/.test(t) ? 'sauna'
    : /BOX|MUAY|MARTIAL|KRAV|LETHWEI/.test(t) ? 'box'
    : /WALK/.test(t) ? 'other'
    : /RUN|^TREADMILL$/.test(t) ? 'run'
    : /WEIGHT|STRENGTH|POWERLIFT/.test(t) && t !== 'BODY_WEIGHT' ? 'lift' : 'other';

  // ---- Lifting ----
  function e1rm(kg, reps) { if (!(kg > 0) || reps < 1 || reps > 12) return null; return reps === 1 ? kg : (kg * (1 + reps / 30) + kg * 36 / (37 - reps)) / 2; }

  // ---- Running and VO2 max ----
  const riegel = (m, min, m2) => min * (m2 / m) ** 1.06;
  function vdot(m, min) { // Daniels; needs an all-out effort
    const v = m / min, vo2 = -4.6 + 0.182258 * v + 0.000104 * v * v;
    return vo2 / (0.8 + 0.1894393 * Math.exp(-0.012778 * min) + 0.2989558 * Math.exp(-0.1932605 * min));
  }
  const cooper = m => (m - 504.9) / 44.73;
  function vo2FromRun(w, p) { // easy or steady runs only: oxygen cost of the pace ÷ share of heart-rate reserve used
    if (w.kind !== 'run' || !w.dist || !has(w.hr) || w.min < 15) return null;
    const v = w.dist / w.min, f = hrr(w.hr, p.rest, p.max);
    if (v < 120 || f < 0.55 || f > 0.92) return null;
    return (runVO2(v) - 3.5) / f + 3.5;
  }

  // ---- Recovery and sleep ----
  function baseline(days, key, date, n = 28, f = x => x) {
    const a = range(addDays(date, -1), n).map(d => days[d] && days[d][key]).filter(has).map(f);
    return a.length >= 7 ? { mean: mean(a), sd: sd(a), n: a.length } : null;
  }
  const FLOOR = { hrv: 0.06, rhr: 1.2, rr: 0.3, temp: 0.15 };
  function readiness(days, date, sleepNeed) {
    const d = days[date] || {}, parts = [], z = {};
    const go = (k, label, sign, wt, f = x => x) => {
      const b = baseline(days, k, date, 28, f); if (!b || !has(d[k])) return;
      z[k] = (f(d[k]) - b.mean) / Math.max(b.sd, FLOOR[k]);
      if (wt) parts.push({ k, label, z: clamp(sign * z[k], -2.5, 2.5), wt });
    };
    go('hrv', 'Heart rate variability', 1, 0.4, Math.log); go('rhr', 'Resting heart rate', -1, 0.3); go('rr', '', 1, 0); go('temp', '', 1, 0);
    if (!has(z.hrv) && !has(z.rhr)) return null;
    if (d.sleep) parts.push({ k: 'sleep', label: 'Sleep last night', z: clamp((d.sleep.asleep / 60 - sleepNeed) / 0.9 + 0.5, -2.5, 1.5), wt: 0.3 });
    const w = parts.reduce((s, x) => s + x.wt, 0), s = parts.reduce((t, x) => t + x.z * x.wt, 0) / w;
    const flags = [];
    if (z.rr > 2) flags.push('breathing rate'); if (z.temp > 2) flags.push('skin temperature'); if (z.rhr > 2) flags.push('resting heart rate');
    return { score: Math.round(clamp(65 + 20 * s, 1, 99)), parts, flags };
  }
  function sleepStats(days, end, need, n = 14) {
    const ds = range(end, n).map(d => ({ date: d, s: days[d] && days[d].sleep })).filter(x => x.s && x.s.asleep > 0);
    if (!ds.length) return null;
    const mids = ds.map(x => x.s.mid).filter(has); let reg = null;
    if (mids.length >= 5) { // circular spread, so 23:50 and 00:10 count as 20 minutes apart
      const a = mids.map(m => m / 1440 * 2 * Math.PI), R = Math.hypot(mean(a.map(Math.cos)), mean(a.map(Math.sin)));
      reg = Math.sqrt(-2 * Math.log(Math.max(R, 1e-9))) * 1440 / (2 * Math.PI);
    }
    const g = k => mean(ds.map(x => x.s[k]).filter(has));
    return { nights: ds.length, asleep: g('asleep'), deep: g('deep'), rem: g('rem'), light: g('light'), eff: g('eff'), regular: reg, debt: ds.reduce((t, x) => t + (need * 60 - x.s.asleep), 0) / ds.length };
  }

  // ---- Blood ----
  function lipids({ tc, hdl, tg, ldl }) {
    const r = {}; if (tc && hdl) { r.nonHdl = tc - hdl; r.ratio = tc / hdl; }
    if (tg && hdl) r.tgHdl = tg / hdl;
    if (ldl) { r.ldl = ldl; r.ldlFrom = 'lab'; }
    else if (tc && hdl && tg && tg <= 800) { r.ldl = tc / 0.948 - hdl / 0.971 - (tg / 8.56 + tg * r.nonHdl / 2140 - tg * tg / 16100) - 9.44; r.ldlFrom = 'calculated'; }
    return r;
  }
  // Blood results are always stored in mg/dL and percent; these convert what a lab or meter shows.
  const PER_MMOL = { glu: 18.016, tc: 38.67, hdl: 38.67, ldl: 38.67, nonHdl: 38.67, tg: 88.57, apob: 100 }; // ApoB is g/L beside mmol/L
  const LIMITS = { glu: [20, 900], tc: [50, 1000], hdl: [7, 200], ldl: [10, 800], tg: [10, 3500], apob: [10, 400], ins: [0.1, 1000], a1c: [3, 20] };
  const toMg = (k, v, mmol) => k === 'a1c' ? (v > 20 ? 0.09148 * v + 2.152 : v) : mmol && PER_MMOL[k] ? v * PER_MMOL[k] : v; // A1c above 20 can only be mmol/mol
  const fromMg = (k, v, mmol) => (mmol && PER_MMOL[k] ? v / PER_MMOL[k] : v);
  const plausible = (k, mg) => mg >= LIMITS[k][0] && mg <= LIMITS[k][1];
  const homaIr = (glu, ins) => (glu && ins ? glu * ins / 405 : null);
  const band = (k, v, sex) => { // [status, words] from standard US adult cut-offs
    const T = {
      ldl: [[100, 'good', 'Optimal'], [130, 'good', 'Near optimal'], [160, 'warn', 'Borderline high'], [190, 'bad', 'High'], [1e9, 'bad', 'Very high']],
      tg: [[150, 'good', 'Normal'], [200, 'warn', 'Borderline high'], [500, 'bad', 'High'], [1e9, 'bad', 'Very high']],
      tc: [[200, 'good', 'Desirable'], [240, 'warn', 'Borderline high'], [1e9, 'bad', 'High']],
      nonHdl: [[130, 'good', 'Optimal'], [160, 'good', 'Near optimal'], [190, 'warn', 'Borderline high'], [1e9, 'bad', 'High']],
      a1c: [[5.7, 'good', 'Normal'], [6.5, 'warn', 'Prediabetes range'], [1e9, 'bad', 'Diabetes range']],
      fasting: [[70, 'bad', 'Low'], [100, 'good', 'Normal'], [126, 'warn', 'Prediabetes range'], [1e9, 'bad', 'Diabetes range']]
    };
    if (!has(v)) return null;
    if (k === 'hdl') return v < (sex === 'f' ? 50 : 40) ? ['warn', 'Low'] : v >= 60 ? ['good', 'Protective'] : ['good', 'Fine'];
    const t = T[k] && T[k].find(x => v < x[0]); return t ? [t[1], t[2]] : null;
  };
  function glucoseStats(g) {
    if (!g.length) return null; const v = g.map(x => x.mg), m = mean(v), days = new Set(g.map(x => x.date)).size, s = sd(v);
    const cgm = days >= 10 && v.length / days >= 70; // enough coverage for whole-day statistics
    return { n: v.length, days, mean: m, cv: s && s / m * 100, inRange: v.filter(x => x >= 70 && x <= 140).length / v.length * 100, cgm, gmi: cgm ? 3.31 + 0.02392 * m : null };
  }

  // ---- Patterns: correlations that survive a shuffle test and a correction for looking at many pairs ----
  function pearson(x, y) { const mx = mean(x), my = mean(y); let a = 0, b = 0, c = 0; x.forEach((v, i) => { a += (v - mx) * (y[i] - my); b += (v - mx) ** 2; c += (y[i] - my) ** 2; }); return b && c ? a / Math.sqrt(b * c) : 0; }
  function patterns(rows, pairs, minN = 20) {
    const at = {}; rows.forEach(r => (at[r.date] = r));
    const tested = pairs.map(([x, y, lag, text]) => {
      const X = [], Y = []; rows.forEach(r => { const q = at[addDays(r.date, lag)]; if (q && has(r[x]) && has(q[y])) { X.push(r[x]); Y.push(q[y]); } });
      if (X.length < minN || new Set(X).size < 2) return null;
      const r = pearson(X, Y); let hit = 0; const N = X.length, S = N - 7;
      // Shift one series against the other: keeps each one's own day-to-day drift, which a plain shuffle destroys.
      for (let k = 3; k <= N - 3; k++) if (Math.abs(pearson(X, Y.map((_, i) => Y[(i + k) % N]))) >= Math.abs(r)) hit++;
      const t = Math.abs(r) * Math.sqrt((N - 2) / Math.max(1e-9, 1 - r * r));
      return { x, y, lag, text, r, n: N, t, shift: (hit + 1) / (N - 4) , S };
    }).filter(Boolean);
    const m = tested.length || 1, crit = Math.abs(zq(0.025 / m));
    return { tested: tested.length, found: tested.filter(p => p.t > crit && p.shift <= 0.1).sort((a, b) => Math.abs(b.r) - Math.abs(a.r)) };
  }
  function zq(p) { let lo = -9, hi = 0; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; ncdf(m) < p ? (lo = m) : (hi = m); } return lo; }
  function ncdf(z) { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = Math.exp(-z * z / 2) / 2.5066282746; const q = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return z < 0 ? q : 1 - q; }

  root.E = { KCAL_PER_KG, num, has, mean, sd, clamp, toN, fromN, addDays, range, linreg, bmrMifflin, bmrKatch, bmr, bmi, navyBodyFat, dailyWeights, weightTrend, weightSlope, whole, toMg, fromMg, plausible, worn, calibrate, calorieTarget, project, protein, hrMaxTanaka, hrr, zoneOf, trimp, zones, loadSeries, keytel, runVO2, burn, mergeSessions, kindOf, e1rm, riegel, vdot, cooper, vo2FromRun, baseline, readiness, sleepStats, lipids, homaIr, band, glucoseStats, pearson, patterns };
})(typeof window === 'undefined' ? globalThis : window);
