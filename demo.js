// Made-up sample data, so every screen can be seen before connecting. Never saved.
(function (root) {
  function demo(today) {
    let s = 7; const R = () => (s = (s * 16807) % 2147483647) / 2147483647, N = () => Math.sqrt(-2 * Math.log(R())) * Math.cos(6.283185 * R());
    const days = {}, foods = [], done = {}, weights = [], workouts = [], lifts = [], sessions = [], glucose = []; let kg = 91.5;
    E.range(today, 75).forEach((d, i) => {
      const wd = (i + 2) % 7, last = d === today, box = wd === 1 || wd === 4, run = wd === 2 || wd === 6, lift = wd === 0 || wd === 3, sauna = wd === 3 || wd === 6;
      const asleep = 425 + 38 * N(), act = 430 + 80 * N() + (box ? 420 : run ? 380 : lift ? 180 : 0), burn = 1890 + act, eat = 2160 + 210 * N();
      const hrv = Math.exp(3.72 + 0.0022 * i + 0.0016 * (asleep - 425) + 0.09 * N());
      days[d] = { burn: Math.round(last ? burn * 0.56 : burn), active: Math.round(last ? act * 0.5 : act), steps: Math.round((last ? 0.5 : 1) * (8200 + 1900 * N() + (run ? 4200 : 0))), rhr: 59 - 0.045 * i + 1.1 * N(), hrv, rr: 14.4 + 0.25 * N(), spo2: 96.2 + 0.5 * N(), spo2lo: 93.5, temp: 0.12 * N(), vo2: 41.2 + 0.03 * i + 0.15 * N(), vo2sd: 1.6, vo2lvl: 'GOOD', sleep: { asleep, inBed: asleep + 42, deep: 0.17 * asleep, rem: 0.22 * asleep, light: 0.61 * asleep, awake: 42, eff: asleep / (asleep + 42) * 100, mid: (205 + 28 * N() + 1440) % 1440, startMin: 1420, naps: 0 } };
      const trueBurn = burn * 0.92; if (!last) kg += (eat - trueBurn) / 7700;
      if (R() > 0.15) weights.push({ id: 'w' + i, date: d, kg: kg + 0.45 * N() });
      foods.push({ id: 'f' + i, date: d, name: last ? 'Breakfast and lunch' : 'All meals', kcal: Math.round(last ? 1120 : eat), p: Math.round(last ? 84 : 158 + 14 * N()) }); if (!last) done[d] = true;
      const st = (h, m) => { const [y, mo, da] = d.split('-').map(Number), a = new Date(y, mo - 1, da, h); return { start: a.toISOString(), end: new Date(+a + m * 6e4).toISOString() }; };
      const prof = (n, b, a) => Array.from({ length: n }, (_, k) => Math.round(Math.min(186, b + a * Math.sin(k / 4 * 3.14) + 5 * N() + 14 * (1 - Math.exp(-k / 6)))));
      const W = (kind, name, h, m, b, a, x) => { const mins = prof(m, b, a); workouts.push({ id: kind + i, kind, name, date: d, ...st(h, m), min: m, mins, after: [mins[m - 1] - 14, mins[m - 1] - 31], peak: Math.max(...mins) + 4, hr: Math.round(E.mean(mins)), ...x }); };
      if (!last || lift) {
        if (box) W('box', 'Boxing', 17, 55, 138, 20, { kcal: 640 });
        if (run) { const m = wd === 6 ? 48 : 31; W('run', 'Run', 7, m, 143, 3, { kcal: m * 12.4, dist: m * (146 + 0.1 * i) }); }
        if (lift) { W('lift', 'Strength training', 12, 52, 104, 12, { kcal: 370 }); [['Bench press', 77.5], ['Back squat', 105], ['Barbell row', 67.5]].forEach(([ex, w], k) => lifts.push({ id: 'l' + i + k, date: d, ex, kg: w + 2.5 * Math.floor(i / 16), reps: 5 + (i + k) % 3, sets: 4 })); }
        if (sauna) W('sauna', 'Sauna', 19, 20, 98, 4, { kcal: 150 });
      }
      if (box && !last) sessions.push({ id: 's' + i, kind: 'box', date: d, min: 55, rounds: 9, rpe: 8, style: i % 2 ? 'spar' : 'bag' });
      if (i % 4 === 0) glucose.push({ id: 'b' + i, date: d, min: 430, mg: Math.round(98 - 0.08 * i + 5 * N()), when: 'fasting' });
    });
    return { profile: { sex: 'm', birth: (+today.slice(0, 4) - 30) + '-05-10', cm: 180, goalKg: 82, rate: 0.6, sleepNeed: 8 }, days, foods, foodDone: done, weights, workouts, lifts, sessions, glucose, tapes: [], labs: [{ id: 'x1', date: E.addDays(today, -160), tc: 212, hdl: 43, tg: 178, glu: 101, a1c: 5.6 }, { id: 'x2', date: E.addDays(today, -12), tc: 194, hdl: 48, tg: 132, glu: 94, a1c: 5.4 }] };
  }
  root.demo = demo;
})(typeof window === 'undefined' ? globalThis : window);
