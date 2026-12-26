// Reads your data straight from Google to this device. There is no server in between.
(function (root) {
  const API = 'https://health.googleapis.com/v4/users/me/dataTypes/';
  const SC = 'https://www.googleapis.com/auth/googlehealth.';
  const SCOPES = ['activity_and_fitness.readonly', 'health_metrics_and_measurements.readonly', 'sleep.readonly'].map(s => SC + s);
  const { addDays, toN, num } = E;
  const ymd = d => d && `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
  const civ = c => ({ year: +c.slice(0, 4), month: +c.slice(5, 7), day: +c.slice(8, 10) });
  const secs = s => (s ? parseFloat(s) : 0);
  const redirect = () => location.origin + location.pathname.replace(/index\.html$/, '');

  function signIn(clientId, silent) {
    const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem('oauth', JSON.stringify({ state, silent: !!silent, at: Date.now() }));
    const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirect(), response_type: 'token', scope: SCOPES.join(' '), state });
    if (silent) q.set('prompt', 'none');
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + q);
  }
  // Call first on load. Returns null, {token,exp,missing} or {error}.
  function handleReturn() {
    if (!/access_token=|error=/.test(location.hash)) return null;
    const h = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', location.pathname);
    let o = null; try { o = JSON.parse(localStorage.getItem('oauth')); } catch { }
    localStorage.removeItem('oauth');
    if (!o || !o.state || h.get('state') !== o.state) return { error: 'state', silent: false };
    if (h.get('error')) return { error: h.get('error'), silent: o.silent };
    const got = (h.get('scope') || '').split(' ');
    return { token: h.get('access_token'), exp: Date.now() + (+h.get('expires_in') || 3600) * 1000 - 60000, missing: SCOPES.filter(s => !got.includes(s)).map(s => s.slice(SC.length)) };
  }

  async function call(token, path, body) {
    for (let i = 0; ; i++) {
      const r = await fetch(API + path, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
      if (r.ok) return r.json();
      if ((r.status === 429 || r.status >= 500) && i < 4) { await new Promise(s => setTimeout(s, 1000 * 2 ** i)); continue; }
      let msg = ''; try { msg = (await r.json()).error.message; } catch { }
      throw Object.assign(new Error(msg || 'HTTP ' + r.status), { status: r.status });
    }
  }
  async function list(token, type, field, from, to) {
    const out = []; let page = '';
    const f = `${field} >= "${from}" AND ${field} < "${to}"`;
    do {
      const q = new URLSearchParams({ filter: f }); if (page) q.set('pageToken', page);
      const j = await call(token, `${type}/dataPoints:reconcile?${q}`);
      out.push(...(j.dataPoints || [])); page = j.nextPageToken;
    } while (page);
    return out;
  }
  async function daily(token, type, from, to, span) {
    const out = [];
    for (let a = from; a < to; a = addDays(a, span)) {
      const b = addDays(a, span) < to ? addDays(a, span) : to; let page;
      do {
        const j = await call(token, `${type}/dataPoints:dailyRollUp`, { range: { start: { date: civ(a) }, end: { date: civ(b) } }, windowSizeDays: 1, ...(page && { pageToken: page }) });
        out.push(...(j.rollupDataPoints || [])); page = j.nextPageToken;
      } while (page);
    }
    return out;
  }
  // Which local hours of each day have calorie data. The first day with a new band only starts part way through.
  async function hours(token, from, to) {
    const iso = d => new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)).toISOString(), by = {}; let n = 0;
    for (let a = from; a < to; a = addDays(a, 14)) {
      const b = addDays(a, 14) < to ? addDays(a, 14) : to; let page;
      do {
        const j = await call(token, 'total-calories/dataPoints:rollUp', { range: { startTime: iso(a), endTime: iso(b) }, windowSize: '3600s', pageSize: 1000, ...(page && { pageToken: page }) });
        (j.rollupDataPoints || []).forEach(p => { if (!(p.totalCalories && p.totalCalories.kcalSum > 0)) return; const t = new Date(p.startTime), d = ymd({ year: t.getFullYear(), month: t.getMonth() + 1, day: t.getDate() }); (by[d] = by[d] || new Set()).add(t.getHours()); n++; });
        page = j.nextPageToken;
      } while (page);
    }
    return { by, n };
  }
  async function minutes(token, w) {
    const j = await call(token, 'heart-rate/dataPoints:rollUp', { range: { startTime: w.start, endTime: new Date(Date.parse(w.end) + 12e4).toISOString() }, windowSize: '60s', pageSize: 1000 });
    const pts = (j.rollupDataPoints || []).filter(p => p.heartRate && p.heartRate.beatsPerMinuteAvg).sort((a, b) => a.startTime.localeCompare(b.startTime));
    const end = Date.parse(w.end), v = p => Math.round(p.heartRate.beatsPerMinuteAvg);
    return { mins: pts.filter(p => Date.parse(p.startTime) < end).map(v), after: pts.filter(p => Date.parse(p.startTime) >= end).map(v), peak: Math.max(0, ...pts.map(p => p.heartRate.beatsPerMinuteMax || 0)) || null };
  }

  function mapSleep(points) {
    const by = {};
    points.forEach(p => {
      const s = p.sleep; if (!s || !s.summary) return;
      const date = ymd(s.interval.civilEndTime && s.interval.civilEndTime.date); if (!date) return;
      const st = {}; (s.summary.stagesSummary || []).forEach(x => (st[x.type] = +x.minutes || 0));
      const ct = s.interval.civilStartTime.time || {}, inBed = (Date.parse(s.interval.endTime) - Date.parse(s.interval.startTime)) / 6e4;
      const startMin = (ct.hours || 0) * 60 + (ct.minutes || 0);
      (by[date] = by[date] || []).push({ asleep: +s.summary.minutesAsleep || 0, inBed, deep: num(st.DEEP), rem: num(st.REM), light: num(st.LIGHT), awake: num(st.AWAKE) ?? num(s.summary.minutesAwake), startMin, mid: (startMin + inBed / 2) % 1440, main: !!(s.metadata && s.metadata.mainSleep) });
    });
    const out = {};
    for (const d in by) {
      const m = by[d].find(x => x.main) || by[d].sort((a, b) => b.asleep - a.asleep)[0];
      const naps = by[d].filter(x => x !== m).reduce((t, x) => t + x.asleep, 0);
      out[d] = { ...m, naps, asleep: m.asleep + naps, eff: m.inBed ? Math.min(100, m.asleep / m.inBed * 100) : null };
    }
    return out;
  }
  function mapExercise(p) {
    const x = p.exercise; if (!x || !x.interval) return null; const m = x.metricsSummary || {}, i = x.interval;
    return { id: p.dataPointName || 'g' + i.startTime, src: 'google', type: x.exerciseType, name: x.displayName || x.exerciseType, kind: E.kindOf(x.exerciseType || ''), date: ymd(i.civilStartTime && i.civilStartTime.date) || i.startTime.slice(0, 10), start: i.startTime, end: i.endTime, min: (secs(x.activeDuration) || (Date.parse(i.endTime) - Date.parse(i.startTime)) / 1000) / 60, kcal: num(m.caloriesKcal), hr: num(m.averageHeartRateBeatsPerMinute), dist: m.distanceMillimeters ? m.distanceMillimeters / 1000 : null };
  }

  // Each source is independent: if one fails, the rest still sync and the failure is reported by name.
  async function sync(token, from, today, prev, onStep) {
    const to = addDays(today, 1), days = {}, res = { days, weights: [], glucose: [], workouts: null, errors: [], counts: {} };
    const put = (d, k, v) => { if (d && v !== null && v !== undefined && isFinite(v)) (days[d] = days[d] || {})[k] = +v; };
    const roll = (type, span, key, f) => daily(token, type, from, to, span).then(a => { a.forEach(p => put(ymd(p.civilStartTime && p.civilStartTime.date), key, f(p))); return a.length; });
    const day = (type, prop, f) => list(token, type, type.replace(/-/g, '_') + '.date', from, to).then(a => { a.forEach(p => p[prop] && f(ymd(p[prop].date), p[prop])); return a.length; });
    const samp = (type, prop, f) => list(token, type, type.replace(/-/g, '_') + '.sample_time.civil_time', from, to).then(a => { a.forEach(p => { const v = p[prop]; if (v) f(ymd(v.sampleTime.civilTime && v.sampleTime.civilTime.date) || v.sampleTime.physicalTime.slice(0, 10), v, p); }); return a.length; });
    const jobs = [
      ['Calories burned', () => roll('total-calories', 14, 'burn', p => p.totalCalories && p.totalCalories.kcalSum)],
      ['Hours recorded', () => hours(token, from, to).then(r => { for (const d in r.by) { put(d, 'hrs', r.by[d].size); put(d, 'h0', Math.min(...r.by[d])); } return r.n; })],
      ['Active calories', () => roll('active-energy-burned', 90, 'active', p => p.activeEnergyBurned && p.activeEnergyBurned.kcalSum)],
      ['Steps', () => roll('steps', 90, 'steps', p => p.steps && p.steps.countSum)],
      ['Resting heart rate', () => day('daily-resting-heart-rate', 'dailyRestingHeartRate', (d, v) => put(d, 'rhr', v.beatsPerMinute))],
      ['Heart rate variability', () => day('daily-heart-rate-variability', 'dailyHeartRateVariability', (d, v) => put(d, 'hrv', v.averageHeartRateVariabilityMilliseconds))],
      ['Breathing rate', () => day('daily-respiratory-rate', 'dailyRespiratoryRate', (d, v) => put(d, 'rr', v.breathsPerMinute))],
      ['Blood oxygen', () => day('daily-oxygen-saturation', 'dailyOxygenSaturation', (d, v) => { put(d, 'spo2', v.averagePercentage); put(d, 'spo2lo', v.lowerBoundPercentage); })],
      ['Skin temperature', () => day('daily-sleep-temperature-derivations', 'dailySleepTemperatureDerivations', (d, v) => put(d, 'temp', v.nightlyTemperatureCelsius - v.baselineTemperatureCelsius))],
      ['VO2 max', () => day('daily-vo2-max', 'dailyVo2Max', (d, v) => { put(d, 'vo2', v.vo2Max); if (v.vo2MaxCovariance > 0) put(d, 'vo2sd', Math.sqrt(v.vo2MaxCovariance)); if (days[d]) { days[d].vo2lvl = v.cardioFitnessLevel; days[d].vo2est = !!v.estimated; } })],
      ['Sleep', () => list(token, 'sleep', 'sleep.interval.civil_end_time', from, to).then(a => { const s = mapSleep(a); for (const d in s) (days[d] = days[d] || {}).sleep = s[d]; return a.length; })],
      ['Weight', () => samp('weight', 'weight', (d, v, p) => res.weights.push({ id: 'g' + v.sampleTime.physicalTime, src: 'google', date: d, kg: v.weightGrams / 1000 }))],
      ['Body fat', () => samp('body-fat', 'bodyFat', (d, v) => put(d, 'bf', v.percentage))],
      ['Blood sugar', () => samp('blood-glucose', 'bloodGlucose', (d, v) => { const t = (v.sampleTime.civilTime && v.sampleTime.civilTime.time) || {}; res.glucose.push({ id: 'g' + v.sampleTime.physicalTime, src: 'google', date: d, min: (t.hours || 0) * 60 + (t.minutes || 0), mg: v.bloodGlucoseMilligramsPerDeciliter, when: v.measurementTiming === 'FASTING' ? 'fasting' : v.measurementTiming === 'AFTER_MEAL' ? 'after' : 'other' }); })],
      ['Workouts', () => list(token, 'exercise', 'exercise.interval.civil_start_time', from, to).then(a => { res.workouts = a.map(mapExercise).filter(w => w && Date.parse(w.end) - Date.parse(w.start) >= 6e4); return res.workouts.length; })]
    ];
    let done = 0; const queue = jobs.slice();
    await Promise.all([0, 1, 2, 3].map(async () => {
      for (let j; (j = queue.shift());) {
        try { res.counts[j[0]] = await j[1](); } catch (e) { if (e.status === 401) throw e; res.errors.push({ name: j[0], msg: e.message }); }
        onStep(++done, jobs.length, j[0]);
      }
    }));
    if (res.workouts) {
      const old = {}; prev.forEach(w => (old[w.id] = w));
      const need = [];
      res.workouts.forEach(w => { const o = old[w.id]; if (o && o.mins && o.end === w.end) Object.assign(w, { mins: o.mins, after: o.after, peak: o.peak }); else if (w.min >= 5 && w.min < 360) need.push(w); });
      need.sort((a, b) => b.start.localeCompare(a.start));
      const q2 = need.slice(0, 80), n = q2.length; let k = 0, failed = 0;
      await Promise.all([0, 1, 2].map(async () => { for (let w; (w = q2.shift());) { try { Object.assign(w, await minutes(token, w)); } catch { failed++; } onStep(++k, n, 'Workout heart rate'); } }));
      if (failed) res.errors.push({ name: 'Heart rate detail for ' + failed + ' workouts', msg: 'Averages are used for these.' });
    }
    return res;
  }
  root.G = { SCOPES, redirect, signIn, handleReturn, sync, mapSleep, mapExercise, toN };
})(typeof window === 'undefined' ? globalThis : window);
