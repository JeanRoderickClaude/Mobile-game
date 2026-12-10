// The march (chapter 8): how many marchers reach city hall with Pip, over the whole level (three sections, two
// checkpoints).
// Usage: node tools/march.mjs src/levels/level-08.json [--difficulty easy] [--starts 8] [--every 2500]
//        [--sets "all false;all true;only vanTagged;none"] [--retries 3] [--trace]
//
// Flag sets (each flag listed is set; others are left unset, which reads as false except for the march bonus:
// MARCH_BONUS_NO_NAMES needs gaveNames set to false, the choice made in chapter 6):
//   all false             vanTagged false, gaveNames false, helpedRuby false (30 marchers)
//   all true              vanTagged true, gaveNames true, helpedRuby true (28, Teun with the DRUM, Ruby's horn)
//   only vanTagged        vanTagged true, the others unset (28)
//   only gaveNames false  gaveNames false, the others unset (30)
//   none                  no flags at all (20)
//
// The bot (from --starts start phases: Pip and the march stand at the start while the officers and bars run on) leads
// the march along a fixed route: it recruits each bystander group with four short trumpet presses, walks at crowd pace
// (102, under MARCH_SPEED) on a navigation grid with Pip's margin, stops while the next 40 units of its path lie in an
// officer's cone (at most 6 s), waits for the march when its last marcher falls more than 100 units behind the formation
// (at most 8 s), waits in front of a timed bar until it is open with at least 2 s left (at the divider, for whichever of its two bars is), leans on a heavy bar until it
// is open (at most 20 s), and with Teun calls the DRUM when an officer on patrol is within 260 of Pip. Below the line
// of officers in the square it plays the trumpet by the right-hand bystanders until the noise meter fills (the
// officers walk over to look), then crosses the line on the left while they are away. Before the finish it waits for
// the march to close up.
// Caught after a checkpoint, it presses Try again (the game's restart at that checkpoint), stands 3 s per try so far
// (a try that started at once would replay the last one exactly) and goes on from there, up to --retries times per run; caught in section 1 ends the run. A try ends at the finish, when Pip is caught, or after
// 420 s of game time.
//
// Per flag set it prints the finished runs, the marchers at the end (median, min, max), the median cuffed (all tries
// of a run added up), how many runs used a checkpoint (and how many Try agains in all), the ending labels by
// END_THRESHOLDS, and the 25th and 75th percentile of the finish counts (what END_THRESHOLDS is set from).
import { parseArgs, run } from './lib.mjs';

const args = parseArgs();
const starts = args.starts ?? 8;
const every = args.every ?? 2500;
const retries = args.retries ?? 3;
const SETS = {
  'all false': { vanTagged: false, gaveNames: false, helpedRuby: false },
  'all true': { vanTagged: true, gaveNames: true, helpedRuby: true },
  'only vanTagged': { vanTagged: true },
  'only gaveNames false': { gaveNames: false },
  none: {},
};
const sets = String(args.sets ?? 'all false;all true;only vanTagged;none').split(';').map((n) => n.trim());
for (const n of sets) if (!SETS[n]) throw new Error(`unknown set "${n}"; sets: ${Object.keys(SETS).join(', ')}`);

await run(args._[0], async (page) => {
  const out = await page.evaluate(async ([starts, every, sets, SETS, trace, retries]) => {
    const { NavGrid } = await import('/Mobile-game/src/systems/nav.ts');
    const { MARCH, END_THRESHOLDS } = await import('/Mobile-game/src/config.ts');
    const { endingFor } = await import('/Mobile-game/src/scenes/GameScene.ts');
    const STEP = 16;
    const LIMIT = 420000;
    const base = await window.__restart();
    const levelIndex = base.levelIndex;
    const difficulty = base.difficulty;
    const restart = async (flags, checkpoint) => {
      const s = window.game.scene.getScene('game');
      const old = s.player;
      s.events.once('create', () => s.scene.pause()); // no real-time frame before the tool steps it (see lib.mjs)
      s.scene.restart({ levelIndex, difficulty, flags, checkpoint });
      while (s.player === old || !(s.sys.isActive() || s.sys.isPaused())) await new Promise((r) => setTimeout(r, 10));
      s.scene.pause();
      return s;
    };
    const L = base.level;
    // The route. cp: the checkpoint a restart there goes on from (the step after it). recruit: four presses there.
    // push: lean on the heavy bar ahead until it is open. lure: play until the meter fills. finish: wait for the march.
    const route = [
      // Section 1, the harbor to the market.
      { x: 215, y: 4900, recruit: true },
      { x: 270, y: 4680 },
      { x: 425, y: 4595, recruit: true },
      { x: 270, y: 4260 },
      { x: 270, y: 4040 },
      { x: 120, y: 3845, recruit: true },
      { x: 140, y: 3680 },
      { x: 140, y: 3300 },
      // Section 2, the barricaded avenue.
      { x: 150, y: 3230, cp: 0, recruit: true },
      { x: 270, y: 3140, push: true },
      { x: 270, y: 2960 },
      { x: 225, y: 2760, recruit: true },
      { x: 320, y: 2790, recruit: true },
      { x: 270, y: 2620 },
      { x: 270, y: 2420 },
      { x: 190, y: 2200, recruit: true, gate: [{ bar: 4, x: 200 }, { bar: 5, x: 340 }] },
      { x: 370, y: 1960, recruit: true },
      { x: 270, y: 1820, push: true },
      { x: 270, y: 1640 },
      // Section 3, the square before city hall.
      { x: 270, y: 1500, cp: 1 },
      { x: 380, y: 1150, recruit: true, lure: true },
      { x: 170, y: 1180, recruit: true },
      { x: 100, y: 1000 },
      { x: 100, y: 700 },
      { x: 220, y: 420 },
      { x: 300, y: 330, finish: true },
      { x: 270, y: 250 },
    ];
    const lines = [];
    for (const name of sets) {
      const rows = [];
      for (let k = 0; k < starts; k++) rows.push(await attempt(SETS[name], k * every));
      const done = rows.filter((r) => r.outcome === 'done');
      const ends = done.map((r) => r.atEnd).sort((a, b) => a - b);
      const med = (a) => (a.length ? a[Math.floor(a.length / 2)] : 0);
      const pct = (a, p) => (a.length ? a[Math.min(a.length - 1, Math.max(0, Math.round((p / 100) * (a.length - 1))))] : 0);
      const labels = {};
      for (const r of done) labels[r.ending] = (labels[r.ending] ?? 0) + 1;
      lines.push(`${name} (start ${rows[0].start}${rows[0].teun ? ', Teun' : ''}${rows[0].ruby ? ', Ruby' : ''}): finished ${done.length} of ${starts}`
        + (done.length ? `; marchers at the end median ${med(ends)} (min ${ends[0]}, max ${ends[ends.length - 1]}), median ${Math.round(med(done.map((r) => r.t).sort((a, b) => a - b)) / 1000)} s` : '')
        + `; joined median ${med(rows.map((r) => r.joined).sort((a, b) => a - b))}, cuffed median ${med(rows.map((r) => r.cuffed).sort((a, b) => a - b))}`
        + `; checkpoint used in ${rows.filter((r) => r.retries > 0).length} runs (${rows.reduce((a, r) => a + r.retries, 0)} Try agains)`
        + `; caught ${rows.filter((r) => r.outcome === 'caught').length}, timed out ${rows.filter((r) => r.outcome === 'timeout').length}`);
      lines.push(`  endings (standoff ${END_THRESHOLDS.standoff}, bigNoise ${END_THRESHOLDS.bigNoise}): ` + ['Big Noise', 'Standoff', 'Silenced'].map((l) => `${l} ${labels[l] ?? 0}`).join(', ')
        + `; finish counts 25th percentile ${pct(ends, 25)}, 75th ${pct(ends, 75)}`);
      lines.push('  ' + rows.map((r) => `${r.outcome}${r.outcome === 'done' ? ' ' + r.atEnd : '@' + r.where}(+${r.joined} -${r.cuffed}${r.retries ? ' r' + r.retries : ''}${r.drums ? ' d' + r.drums : ''})`).join('  '));
    }
    return lines;

    async function attempt(flags, delay) {
      let s = await restart(flags);
      const nav = new NavGrid(L.width, L.height, L.obstacles, 20);
      const start = s.march.count;
      let t = 0;
      let total = 0;
      let drums = 0;
      let cuffed = 0;
      let used = 0;
      let joined = 0;
      const tries = [];
      let firstChase = '';
      let pip = s.player;
      const frame = () => {
        s.update(0, STEP); t += STEP; total += STEP;
        const c = s.officers.findIndex((o) => o.chasing);
        if (c >= 0 && !firstChase) firstChase = `o${c}@${Math.round(s.officers[c].x)},${Math.round(s.officers[c].y)} pip ${Math.round(pip.x)},${Math.round(pip.y)} t${Math.round(t / 1000)}`;
      };
      for (let w = 0; w < delay; w += STEP) { pip.x = L.start.x; pip.y = L.start.y; frame(); s.suspicion = 0; }
      t = 0;
      const f = L.finish;
      const inFinish = () => pip.x >= f.x && pip.x <= f.x + f.width && pip.y >= f.y && pip.y <= f.y + f.height;
      let from = 0;
      for (;;) {
        await go(from);
        if (s.finished && inFinish()) break;
        if (!s.finished || !s.checkpoint || used >= retries) break;
        // Caught past a checkpoint: Try again restarts there, as the result screen's button does.
        cuffed += s.marchInfo.cuffed;
        joined += s.marchInfo.joined;
        tries.push(`${Math.round(pip.x)},${Math.round(pip.y)}${firstChase ? ' [' + firstChase + ']' : ''}`);
        firstChase = '';
        used++;
        const cp = s.checkpoint;
        s = await restart(flags, cp);
        pip = s.player;
        from = route.findIndex((g) => g.cp === cp.index) + 1;
        // A player trying again does not move at the same instant: stand 3 s per try first, so officers and bars differ.
        for (let q = 0; q < 3000 * used; q += STEP) { s.joystick.vector.set(0, 0); frame(); }
      }
      const outcome = s.finished ? (inFinish() ? 'done' : 'caught') : 'timeout';
      const info = s.marchInfo;
      cuffed += info.cuffed;
      joined += info.joined;
      return { outcome, t: total, start, joined, cuffed, atEnd: info.atEnd, ending: endingFor(info.atEnd), drums, retries: used, teun: !!s.marchTeun, ruby: s.marchRuby, where: `${Math.round(pip.x)},${Math.round(pip.y)}` + (trace ? (firstChase ? ` chase ${firstChase}` : '') + (tries.length ? ` tries: ${tries.join('; ')}` : '') : '') };

      async function go(i0) {
        const t0 = t;
        const lagging = () => {
          const m = s.march.marching().filter((x) => !x.ally);
          const reach = MARCH.firstRowBack + Math.ceil(m.length / MARCH.columns) * MARCH.rowGap + 100;
          return m.some((x) => Math.hypot(x.ch.x - pip.x, x.ch.y - pip.y) > reach);
        };
        const tap = (ms) => { s.trumpetOverride = true; for (let q = 0; q < ms && !s.finished; q += STEP) { s.joystick.vector.set(0, 0); frame(); } s.trumpetOverride = false; };
        const stand = (ms) => { for (let q = 0; q < ms && !s.finished; q += STEP) { s.joystick.vector.set(0, 0); frame(); } };
        const bars = () => s.barricades?.snapshot() ?? [];
        for (let i = i0; i < route.length; i++) {
          const g = route[i];
          let path = nav.findPath(pip.x, pip.y, g.x, g.y), pathAt = t, waited = 0, lag = 0, barWait = 0;
          while (!s.finished && t - t0 < LIMIT && Math.hypot(g.x - pip.x, g.y - pip.y) > 14) {
            if (t - pathAt > 500) { path = nav.findPath(pip.x, pip.y, g.x, g.y); pathAt = t; }
            while (path.length > 1 && Math.hypot(path[0].x - pip.x, path[0].y - pip.y) < 12) path.shift();
            const w = path.length ? path[0] : g;
            const d = Math.hypot(w.x - pip.x, w.y - pip.y) || 1;
            const dx = (w.x - pip.x) / d, dy = (w.y - pip.y) / d;
            let go = true;
            const chasing = s.officers.some((o) => o.chasing);
            if (!chasing) {
              const ax = pip.x + dx * Math.min(40, d), ay = pip.y + dy * Math.min(40, d);
              const seenNow = s.officers.some((o) => o.canSee(pip.x, pip.y, s.blockers));
              const ahead = s.officers.some((o) => o.canSee(ax, ay, s.blockers));
              if (ahead && !seenNow && waited < 6000) { go = false; waited += STEP; }
              else if (!ahead) waited = 0;
              if (go && lagging() && lag < 8000) { go = false; lag += STEP; } else if (!lagging()) lag = 0;
              // A timed bar just ahead that is shut, or about to shut: wait in front of it.
              const timed = bars().find((b) => {
                if (b.kind !== 'timed') return false;
                const f = b.full, cx = f.x + f.width / 2, cy = f.y + f.height / 2;
                const near = Math.hypot(pip.x - Math.max(f.x, Math.min(pip.x, f.x + f.width)), pip.y - Math.max(f.y, Math.min(pip.y, f.y + f.height)));
                return near < 70 && (cx - pip.x) * dx + (cy - pip.y) * dy > 0 && !(b.phase === 'open' && b.openLeftMs > 2000);
              });
              if (go && timed && barWait < 12000) { go = false; barWait += STEP; } else if (!timed) barWait = 0;
              if (s.marchTeun && s.drumCooldown <= 0 && s.officers.some((o) => o.canTakeMarcher && Math.hypot(o.x - pip.x, o.y - pip.y) < 260)) { s.callDrum(); drums++; }
            }
            // Crowd pace while calm (the march keeps up), full speed in a chase.
            const push = chasing ? 1 : 0.6;
            s.joystick.vector.set(go ? dx * push : 0, go ? dy * push : 0);
            frame();
            if (g.push && Math.hypot(g.x - pip.x, g.y - pip.y) < 40) break;
          }
          if (s.finished || t - t0 >= LIMIT) return;
          if (g.recruit) for (let r = 0; r < 4; r++) { tap(250); stand(500); }
          if (g.push) {
            // Lean on the heavy bar ahead: walk into it until it is open (the march closes up round Pip meanwhile).
            const heavy = () => bars().filter((b) => b.kind === 'heavy').sort((a, b) => Math.hypot(a.full.x + 80 - pip.x, a.full.y - pip.y) - Math.hypot(b.full.x + 80 - pip.x, b.full.y - pip.y))[0];
            for (let q = 0; q < 20000 && !s.finished && heavy() && heavy().phase !== 'open'; q += STEP) {
              const h = heavy();
              s.joystick.vector.set(0, Math.sign(h.full.y - pip.y) * 0.4);
              frame();
            }
          }
          if (g.gate) {
            // The divider: wait until one of its two bars is open with at least 2 s left (at most 12 s), then go through it.
            let pick = null;
            for (let q = 0; q < 12000 && !s.finished && !pick; q += STEP) {
              const b = bars();
              pick = g.gate.find((e) => b[e.bar].phase === 'open' && b[e.bar].openLeftMs > 2000) ?? null;
              if (!pick) stand(STEP);
            }
            pick ??= g.gate[0];
            const y = bars()[pick.bar].full.y;
            for (const p of [{ x: pick.x, y: y + 60 }, { x: pick.x, y: y - 60 }]) {
              for (let q = 0; q < 8000 && !s.finished && Math.hypot(p.x - pip.x, p.y - pip.y) > 10; q += STEP) {
                const d = Math.hypot(p.x - pip.x, p.y - pip.y);
                s.joystick.vector.set(((p.x - pip.x) / d) * 0.6, ((p.y - pip.y) / d) * 0.6);
                frame();
              }
            }
          }
          if (g.lure) {
            // Play until the meter fills: the officers in reach walk to this spot to look.
            for (let q = 0; q < 12000 && !s.finished && !s.officers.some((o) => o.investigating); q += STEP) { s.trumpetOverride = true; s.joystick.vector.set(0, 0); frame(); }
            s.trumpetOverride = false;
          }
          if (g.finish) for (let q = 0; q < 10000 && !s.finished && s.march.countNear(pip.x, pip.y, s.march.length + MARCH.finishSlack) < s.march.count; q += STEP) stand(STEP);
        }
        for (let k = 0; k < 20 && !s.finished; k++) { s.joystick.vector.set(0, -0.6); frame(); }
      }
    }
  }, [starts, every, sets, SETS, !!args.trace, retries]);
  for (const l of out) console.log(l);
});
