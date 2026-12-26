// Run with: node test.mjs
import assert from 'node:assert/strict'; import { createRequire } from 'node:module';
const r = createRequire(import.meta.url); globalThis.localStorage = {}; r('./engine.js'); r('./google.js'); r('./demo.js');
const E = globalThis.E, G = globalThis.G, near = (a, b, t, m) => assert.ok(Math.abs(a - b) <= t, `${m}: got ${a}, want ${b} ± ${t}`);
let n = 0; const T = (name, f) => { f(); n++; console.log('ok  ' + name); };
const rng = s => () => (s = (s * 16807) % 2147483647) / 2147483647, gauss = R => () => Math.sqrt(-2 * Math.log(R())) * Math.cos(6.283185 * R());

T('resting burn matches hand-worked values', () => { near(E.bmrMifflin({ kg: 80, cm: 180, age: 30, sex: 'm' }), 1780, .01, 'male'); near(E.bmrMifflin({ kg: 60, cm: 165, age: 30, sex: 'f' }), 1320.25, .01, 'female'); near(E.bmrKatch(80, 20), 1752.4, .01, 'katch'); });
T('Navy body fat, 5 ft 10, neck 15.5, waist 36 in is about 19-20%', () => near(E.navyBodyFat({ sex: 'm', cm: 177.8, neck: 39.4, waist: 91.4 }), 19.4, 1.2, 'navy'));
T('LDL (Sampson-NIH) agrees with Friedewald at ordinary triglycerides', () => { const l = E.lipids({ tc: 200, hdl: 50, tg: 100 }).ldl; near(l, 130, 5, 'ldl'); assert.equal(E.lipids({ tc: 300, hdl: 40, tg: 900 }).ldl, undefined); });
T('running: Daniels 5K 20:00 is 49.8, Cooper 2400 m is 42.4, Riegel 5K to 10K', () => { near(E.vdot(5000, 20), 49.8, .1, 'vdot'); near(E.cooper(2400), 42.4, .1, 'cooper'); near(E.riegel(5000, 20, 10000), 41.7, .05, 'riegel'); });
T('one-rep max', () => { assert.equal(E.e1rm(100, 1), 100); near(E.e1rm(100, 5), 114.6, .3, 'e1rm'); assert.equal(E.e1rm(100, 20), null); });
T('trend ignores dehydrated weigh-ins', () => assert.equal(E.dailyWeights([{ date: '2026-01-01', kg: 80 }, { date: '2026-01-01', kg: 78, dry: true }])[0].kg, 80));
T('calorie correction recovers a known true burn, averaged over 200 simulated people', () => {
  const R = rng(11), N = gauss(R), err = [], cover = [];
  for (let k = 0; k < 200; k++) {
    const today = '2026-06-01', days = {}, intake = {}, weights = []; let kg = 90; const bias = 0.85 + 0.3 * R(), truth = [];
    E.range('2026-05-31', 28).forEach(d => { const burn = 2700 + 200 * N(), eat = 2200 + 200 * N(); truth.push(burn); days[d] = { burn: burn * bias, steps: 8000 }; intake[d] = eat; kg += (eat - burn) / 7700; weights.push({ date: d, kg: kg + .5 * N() }); });
    const c = E.calibrate({ days, intake, weights, today, base: 1800 }); assert.ok(c.ready); const e = c.tdee - E.mean(truth); err.push(e); cover.push(Math.abs(e) <= 2 * c.sd);
  }
  const band = 2700 * .075, mae = E.mean(err.map(Math.abs)); console.log(`      typical miss ${Math.round(mae)} kcal, band alone about ${Math.round(band)}; inside the stated range ${Math.round(E.mean(cover.map(Number)) * 100)}% of the time`);
  assert.ok(mae < band); assert.ok(E.mean(cover.map(Number)) > .9);
});
T('correction stays off without enough food days', () => assert.equal(E.calibrate({ days: {}, intake: {}, weights: [], today: '2026-06-01', base: 1800 }).ready, false));
T('safety: no deficit for minors, unhealthy goals or at goal; floor holds', () => {
  const b = { tdee: 2500, kg: 80, cm: 180, age: 30, sex: 'm', base: 1780, rate: 1 };
  assert.equal(E.calorieTarget({ ...b, age: 16 }).deficit, 0); assert.equal(E.calorieTarget({ ...b, goalKg: 55 }).deficit, 0); assert.equal(E.calorieTarget({ ...b, goalKg: 82 }).deficit, 0);
  assert.ok(E.calorieTarget({ ...b, goalKg: 72 }).deficit <= 2500 * .25 + 10); assert.ok(E.calorieTarget({ ...b, tdee: 1700, goalKg: 72 }).kcal >= 1500);
});
T('forecast is slower than the straight-line one', () => { const d = E.project({ kg: 90, tdee: 2700, intake: 2200, goalKg: 82 }).days; assert.ok(d > 8 * 7700 / 500); });
T('a day with hours missing never enters the averages', () => { assert.ok(!E.worn({ burn: 2400, steps: 9000, hrs: 11 }, 1800)); assert.ok(E.worn({ burn: 2400, steps: 9000, hrs: 23 }, 1800)); assert.ok(E.worn({ burn: 2400, steps: 9000 }, 1800)); });
T('mmol/L converts to the right clinical bands, and wrong units are refused', () => {
  const g = v => E.toMg('glu', v, true), f = v => E.band('fasting', g(v))[1]; assert.equal(f(5.5), 'Normal'); assert.equal(f(5.6), 'Prediabetes range'); assert.equal(f(6.9), 'Prediabetes range'); assert.equal(f(7.0), 'Diabetes range');
  near(E.toMg('tc', 5.17, true), 200, .5, 'chol'); near(E.toMg('tg', 1.7, true), 150, 1, 'tg'); near(E.toMg('a1c', 48, true), 6.5, .05, 'a1c'); assert.equal(E.toMg('a1c', 5.4, true), 5.4); near(E.fromMg('glu', g(5.5), true), 5.5, 1e-9, 'round trip');
  const us = { glu: 94, tc: 194, hdl: 48, tg: 132, ldl: 120, apob: 90 }, au = { glu: 5.2, tc: 5, hdl: 1.2, tg: 1.5, ldl: 3.1, apob: .9 };
  for (const k in us) { assert.ok(E.plausible(k, us[k]), k); assert.ok(E.plausible(k, E.toMg(k, au[k], true)), k); assert.ok(!E.plausible(k, E.toMg(k, us[k], true)), k + ' US as mmol'); assert.ok(!E.plausible(k, au[k]), k + ' mmol as US'); }
});
const P = { rest: 58, max: 187, sex: 'm', base: 1800, kg: 85, age: 30, vo2: 42 };
T('running burn is near 1 kcal per kg per km', () => { const b = E.burn({ kind: 'run', min: 50, dist: 10000, hr: 155, kcal: 850 }, P); near(b.best / 85 / 10, 1, .15, 'run'); });
T('sauna and weights are not inflated by heart rate', () => { assert.ok(E.burn({ kind: 'sauna', min: 20, hr: 120, kcal: 200 }, P).best < 60); assert.ok(E.burn({ kind: 'lift', min: 60, hr: 130, kcal: 500 }, P).methods.every(m => m.name !== 'Heart rate')); });
T('a typed session joins the band record, and unmatched ones stay', () => { const a = [{ id: 'g', kind: 'box', date: '2026-01-02', min: 58 }]; const m = E.mergeSessions(a, [{ id: 'm', kind: 'box', date: '2026-01-02', min: 60, rounds: 8 }, { id: 'n', kind: 'run', date: '2026-01-02', min: 30 }]); assert.equal(m.length, 2); assert.equal(m.find(x => x.id === 'g').rounds, 8); });
T('workout types map correctly', () => { const k = { BOXING: 'box', KICKBOXING: 'box', RUNNING: 'run', TREADMILL: 'run', TREADMILL_WALK: 'other', WALK_WITH_WEIGHTS: 'other', STRENGTH_TRAINING: 'lift', FREE_WEIGHTS: 'lift', SAUNA: 'sauna', BIKING: 'other' }; for (const t in k) assert.equal(E.kindOf(t), k[t], t); });
T('bedtimes either side of midnight count as close', () => { const days = {}; E.range('2026-02-10', 10).forEach((d, i) => (days[d] = { sleep: { asleep: 450, eff: 90, mid: i % 2 ? 1430 : 10 } })); near(E.sleepStats(days, '2026-02-10', 8).regular, 10, 1, 'spread'); });
T('patterns: rarely fooled by random data, finds a real link', () => {
  const R = rng(5), N = gauss(R); let f = 0, runs = 150;
  for (let k = 0; k < runs; k++) { const rows = E.range('2026-03-01', 60).map(date => ({ date, a: N(), b: N(), c: N() })); if (E.patterns(rows, [['a', 'b', 0], ['b', 'c', 1], ['a', 'c', 0], ['c', 'a', 1]]).found.length) f++; }
  console.log(`      false alarms on pure noise: ${(f / runs * 100).toFixed(1)}%`); assert.ok(f / runs < .08);
  const rows = E.range('2026-03-01', 60).map(date => { const a = N(); return { date, a, b: a + N() }; }); assert.equal(E.patterns(rows, [['a', 'b', 0]]).found.length, 1);
});

// A pretend Google, built from field names in Google's published API definition
await (async () => {
  const seen = []; const iv = (s, e, cs, ce) => ({ startTime: s, endTime: e, civilStartTime: cs, civilEndTime: ce }), D = (d, h = 0, m = 0) => ({ date: { year: 2026, month: 6, day: d }, time: { hours: h, minutes: m } });
  let flaky = 1;
  globalThis.fetch = async (u, o) => {
    u = decodeURIComponent(u.replace(/\+/g, ' ')); seen.push([u, o.body && JSON.parse(o.body)]); const J = (b, s = 200) => ({ ok: s < 400, status: s, json: async () => b });
    if (u.includes('/steps/') && flaky-- > 0) return J({}, 429);
    if (u.includes('total-calories/dataPoints:rollUp')) return J({ rollupDataPoints: [...Array(24)].map((_, h) => [19, h]).concat([13, 14, 15].map(h => [20, h])).map(([d, h]) => ({ startTime: new Date(2026, 5, d, h).toISOString(), totalCalories: { kcalSum: 80 } })) });
    if (u.includes('total-calories')) { const a = JSON.parse(o.body).range.start.date; return J({ rollupDataPoints: a.month === 6 && a.day <= 20 && a.day > 6 ? [{ civilStartTime: D(20), totalCalories: { kcalSum: 2711.4 } }] : [] }); }
    if (u.includes('/steps/')) return J({ rollupDataPoints: [{ civilStartTime: D(20), steps: { countSum: '8430' } }] });
    if (u.includes('daily-resting-heart-rate')) return u.includes('pageToken=p2') ? J({ dataPoints: [{ dailyRestingHeartRate: { date: { year: 2026, month: 6, day: 20 }, beatsPerMinute: '57' } }] }) : J({ dataPoints: [{ dailyRestingHeartRate: { date: { year: 2026, month: 6, day: 19 }, beatsPerMinute: '58' } }], nextPageToken: 'p2' });
    if (u.includes('daily-oxygen')) return J({ error: { message: 'nope' } }, 403);
    if (u.includes('/sleep/')) return J({ dataPoints: [{ sleep: { interval: iv('2026-06-20T03:30:00Z', '2026-06-20T11:30:00Z', D(19, 23, 30), D(20, 7, 30)), metadata: { mainSleep: true }, summary: { minutesAsleep: '440', minutesAwake: '40', stagesSummary: [{ type: 'DEEP', minutes: '80' }, { type: 'REM', minutes: '100' }, { type: 'LIGHT', minutes: '260' }] } } }, { sleep: { interval: iv('2026-06-20T18:00:00Z', '2026-06-20T18:30:00Z', D(20, 14), D(20, 14, 30)), summary: { minutesAsleep: '25' } } }] });
    if (u.includes('/weight/')) return J({ dataPoints: [{ weight: { sampleTime: { physicalTime: '2026-06-20T12:00:00Z', civilTime: D(20, 8) }, weightGrams: 84500 } }] });
    if (u.includes('/exercise/')) return J({ dataPoints: [{ dataPointName: 'tap', exercise: { exerciseType: 'KICKBOXING', interval: iv('2026-06-20T20:00:00Z', '2026-06-20T20:00:06Z', D(20, 16), D(20, 16)), activeDuration: '2s' } }, { dataPointName: 'x1', exercise: { exerciseType: 'BOXING', displayName: 'Boxing', interval: iv('2026-06-20T21:00:00Z', '2026-06-20T21:10:00Z', D(20, 17), D(20, 17, 10)), activeDuration: '600s', metricsSummary: { caloriesKcal: 120, averageHeartRateBeatsPerMinute: '150' } } }] });
    if (u.includes('heart-rate/dataPoints:rollUp')) return J({ rollupDataPoints: Array.from({ length: 12 }, (_, i) => ({ startTime: new Date(Date.parse('2026-06-20T21:00:00Z') + i * 6e4).toISOString(), heartRate: { beatsPerMinuteAvg: 140 + i, beatsPerMinuteMax: 150 + i } })).reverse() });
    return J({});
  };
  const r = await G.sync('tok', '2026-03-23', '2026-06-20', [], () => { }), d = r.days['2026-06-20'];
  T('sync reads each field, retries a busy answer, follows pages, survives one failure', () => { near(d.burn, 2711.4, .01, 'burn'); assert.equal(d.steps, 8430); assert.equal(d.rhr, 57); assert.equal(r.days['2026-06-19'].rhr, 58); assert.equal(d.sleep.asleep, 465); assert.equal(d.sleep.startMin, 1410); near(d.sleep.eff, 91.7, .1, 'eff'); assert.equal(r.weights[0].kg, 84.5); assert.deepEqual(r.errors.map(e => e.name), ['Blood oxygen']); });
  T('workout heart rate comes back in time order with recovery minutes apart', () => { const w = r.workouts[0]; assert.equal(w.kind, 'box'); assert.equal(w.mins.length, 10); assert.equal(w.mins[0], 140); assert.deepEqual(w.after, [150, 151]); assert.equal(w.peak, 161); });
  T('knows which hours were recorded, and drops accidental workouts', () => { assert.equal(r.days['2026-06-19'].hrs, 24); assert.equal(r.days['2026-06-19'].h0, 0); assert.equal(d.hrs, 3); assert.equal(d.h0, 13); assert.equal(r.workouts.length, 1); assert.equal(r.workouts[0].id, 'x1'); });
  T('calorie requests stay inside the 14-day limit and cover today', () => { const c = seen.filter(x => x[0].includes('total-calories/dataPoints:dailyRollUp')).map(x => x[1].range), n = x => Date.UTC(x.date.year, x.date.month - 1, x.date.day) / 864e5; c.forEach(x => assert.ok(n(x.end) - n(x.start) <= 14)); assert.equal(Math.max(...c.map(x => n(x.end))), Date.UTC(2026, 5, 21) / 864e5); });
  T('filters match the documented form', () => { assert.ok(seen.some(x => x[0].includes('filter=sleep.interval.civil_end_time >= "2026-03-23" AND sleep.interval.civil_end_time < "2026-06-21"'))); assert.ok(seen.some(x => x[0].includes('daily_resting_heart_rate.date >= "2026-03-23"'))); });
})();
console.log(`\n${n} checks passed`);
