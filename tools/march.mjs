// The march (chapter 8): how many marchers reach the end of the section with Pip.
// Usage: node tools/march.mjs src/levels/level-08.json [--difficulty easy] [--starts 6] [--every 3000]
//        [--sets "all false;all true;only vanTagged;only gaveNames false"] [--trace]
//
// Flag sets (each flag listed is set; others are left unset, which reads as false except for the march bonus:
// MARCH_BONUS_NO_NAMES needs gaveNames set to false, the choice made in chapter 6):
//   all false             vanTagged false, gaveNames false, helpedRuby false
//   all true              vanTagged true, gaveNames true, helpedRuby true (Teun with the DRUM, Ruby's horn)
//   only vanTagged        vanTagged true, the others unset
//   only gaveNames false  gaveNames false, the others unset
//   none                  no flags at all
//
// The bot (from --starts start phases: Pip and the march stand at the start while the officers walk on) leads the march
// along a fixed route: it recruits each bystander group with short trumpet presses, walks at crowd pace (102, under
// MARCH_SPEED) on a navigation grid with Pip's margin, stops while the next 40 units of its path lie in an officer's
// cone (at most 6 s), waits for the march when its last marcher falls more than 100 units behind the formation, and with
// Teun calls the DRUM when an officer on patrol is within 260 of Pip. Before the finish it waits for the march to close
// up. A run ends at the finish (done: the marchers counted there), when Pip is caught, or after 240 s.
import { parseArgs, run } from './lib.mjs';

const args = parseArgs();
const starts = args.starts ?? 6;
const every = args.every ?? 3000;
const SETS = {
  'all false': { vanTagged: false, gaveNames: false, helpedRuby: false },
  'all true': { vanTagged: true, gaveNames: true, helpedRuby: true },
  'only vanTagged': { vanTagged: true },
  'only gaveNames false': { gaveNames: false },
  none: {},
};
const sets = String(args.sets ?? 'all false;all true;only vanTagged;only gaveNames false').split(';').map((n) => n.trim());
for (const n of sets) if (!SETS[n]) throw new Error(`unknown set "${n}"; sets: ${Object.keys(SETS).join(', ')}`);

await run(args._[0], async (page) => {
  const out = await page.evaluate(async ([starts, every, sets, SETS, trace]) => {
    const { NavGrid } = await import('/Mobile-game/src/systems/nav.ts');
    const { MARCH } = await import('/Mobile-game/src/config.ts');
    const STEP = 16;
    const base = await window.__restart();
    const levelIndex = base.levelIndex;
    const difficulty = base.difficulty;
    const restart = async (flags) => {
      const s = window.game.scene.getScene('game');
      const old = s.player;
      s.scene.restart({ levelIndex, difficulty, flags });
      while (s.player === old || !s.sys.isActive()) await new Promise((r) => setTimeout(r, 10));
      s.scene.pause();
      return s;
    };
    const L = base.level;
    // The route: recruit the yard's group, the pocket by the harbor street and the fish market's pocket, then up the
    // market square's left lane to the finish.
    const route = [
      { x: 215, y: 1700, recruit: true },
      { x: 270, y: 1480 },
      { x: 425, y: 1395, recruit: true },
      { x: 270, y: 1060 },
      { x: 270, y: 840 },
      { x: 120, y: 645, recruit: true },
      { x: 140, y: 480 },
      { x: 140, y: 140, finish: true },
      { x: 140, y: 40 },
    ];
    const lines = [];
    for (const name of sets) {
      const rows = [];
      for (let k = 0; k < starts; k++) rows.push(await attempt(SETS[name], k * every));
      const done = rows.filter((r) => r.outcome === 'done');
      const ends = done.map((r) => r.atEnd).sort((a, b) => a - b);
      const med = (a) => (a.length ? a[Math.floor(a.length / 2)] : 0);
      lines.push(`${name} (start ${rows[0].start}${rows[0].teun ? ', Teun' : ''}${rows[0].ruby ? ', Ruby' : ''}): finished ${done.length} of ${starts}`
        + (done.length ? `; marchers at the end median ${med(ends)} (min ${ends[0]}, max ${ends[ends.length - 1]}), median ${Math.round(med(done.map((r) => r.t).sort((a, b) => a - b)) / 1000)} s` : '')
        + `; joined median ${med(rows.map((r) => r.joined).sort((a, b) => a - b))}, cuffed median ${med(rows.map((r) => r.cuffed).sort((a, b) => a - b))}; caught ${rows.filter((r) => r.outcome === 'caught').length}, timed out ${rows.filter((r) => r.outcome === 'timeout').length}`);
      lines.push('  ' + rows.map((r) => `${r.outcome}${r.outcome === 'done' ? ' ' + r.atEnd : '@' + r.where}(+${r.joined} -${r.cuffed}${r.drums ? ' d' + r.drums : ''})`).join('  '));
    }
    return lines;

    async function attempt(flags, delay) {
      const s = await restart(flags);
      const nav = new NavGrid(L.width, L.height, L.obstacles, 20);
      let t = 0;
      const pip = s.player;
      let firstChase = '';
      const frame = () => {
        s.update(0, STEP); t += STEP;
        const c = s.officers.findIndex((o) => o.chasing);
        if (c >= 0 && !firstChase) firstChase = `o${c}@${Math.round(s.officers[c].x)},${Math.round(s.officers[c].y)} pip ${Math.round(pip.x)},${Math.round(pip.y)} t${Math.round(t / 1000)}`;
      };
      for (let w = 0; w < delay; w += STEP) { pip.x = L.start.x; pip.y = L.start.y; frame(); s.suspicion = 0; }
      t = 0;
      const start = s.march.count;
      let drums = 0;
      const lagging = () => {
        const m = s.march.marching().filter((x) => !x.ally);
        const reach = MARCH.firstRowBack + Math.ceil(m.length / MARCH.columns) * MARCH.rowGap + 100;
        return m.some((x) => Math.hypot(x.ch.x - pip.x, x.ch.y - pip.y) > reach);
      };
      const tap = (ms) => { s.trumpetOverride = true; for (let q = 0; q < ms; q += STEP) { s.joystick.vector.set(0, 0); frame(); } s.trumpetOverride = false; };
      const stand = (ms) => { for (let q = 0; q < ms && !s.finished; q += STEP) { s.joystick.vector.set(0, 0); frame(); } };
      outer: for (const g of route) {
        let path = nav.findPath(pip.x, pip.y, g.x, g.y), pathAt = t, waited = 0, lag = 0;
        while (!s.finished && t < 240000 && Math.hypot(g.x - pip.x, g.y - pip.y) > 14) {
          if (t - pathAt > 500) { path = nav.findPath(pip.x, pip.y, g.x, g.y); pathAt = t; }
          while (path.length > 1 && Math.hypot(path[0].x - pip.x, path[0].y - pip.y) < 12) path.shift();
          const w = path.length ? path[0] : g;
          const d = Math.hypot(w.x - pip.x, w.y - pip.y) || 1;
          let go = true;
          const chasing = s.officers.some((o) => o.chasing);
          if (!chasing) {
            const ax = pip.x + ((w.x - pip.x) / d) * Math.min(40, d), ay = pip.y + ((w.y - pip.y) / d) * Math.min(40, d);
            const seenNow = s.officers.some((o) => o.canSee(pip.x, pip.y, s.blockers));
            const ahead = s.officers.some((o) => o.canSee(ax, ay, s.blockers));
            if (ahead && !seenNow && waited < 6000) { go = false; waited += STEP; }
            else if (!ahead) waited = 0;
            if (go && lagging() && lag < 8000) { go = false; lag += STEP; } else if (!lagging()) lag = 0;
            if (s.marchTeun && s.drumCooldown <= 0 && s.officers.some((o) => o.canTakeMarcher && Math.hypot(o.x - pip.x, o.y - pip.y) < 260)) { s.callDrum(); drums++; }
          }
          // Crowd pace while calm (the march keeps up), full speed in a chase.
          const push = chasing ? 1 : 0.6;
          s.joystick.vector.set(go ? ((w.x - pip.x) / d) * push : 0, go ? ((w.y - pip.y) / d) * push : 0);
          frame();
        }
        if (s.finished || t >= 240000) break outer;
        if (g.recruit) for (let r = 0; r < 4; r++) { tap(250); stand(500); }
        if (g.finish) for (let q = 0; q < 10000 && !s.finished && s.march.countNear(pip.x, pip.y, s.march.length + MARCH.finishSlack) < s.march.count; q += STEP) stand(STEP);
      }
      for (let k = 0; k < 20 && !s.finished; k++) { s.joystick.vector.set(0, -0.6); frame(); }
      const inFinish = pip.y <= L.finish.y + L.finish.height;
      const outcome = s.finished ? (inFinish ? 'done' : 'caught') : 'timeout';
      const info = s.marchInfo;
      return { outcome, t, start, joined: info.joined, cuffed: info.cuffed, atEnd: info.atEnd, drums, teun: !!s.marchTeun, ruby: s.marchRuby, where: `${Math.round(pip.x)},${Math.round(pip.y)}` + (trace && firstChase ? ` chase ${firstChase}` : '') };
    }
  }, [starts, every, sets, SETS, !!args.trace]);
  for (const l of out) console.log(l);
});
