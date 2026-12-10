// Security cameras (chapter 7): can the level be finished with every dossier, how often do cameras raise an alarm,
// do crowds hide Pip from cameras, and how slowly do the level's bystanders answer the trumpet.
// Usage: node tools/cameras.mjs src/levels/level-07.json [--difficulty easy] [--starts 12] [--every 2500] [--only careful,hasty,blind] [--trace]
//
// Players (each from --starts start phases: Pip waits unseen at the start while everything moves on):
//   careful: walks to the dossiers (nearest first) and then the exit on a navigation grid with Pip's margin, at full speed,
//            and stops while the next stretch of its path (40 units ahead) lies in a camera or officer cone, for at most 6 s.
//   hasty:   like careful, but waits at most 1.5 s before walking on through a cone.
//   blind:   the same route at full speed, never stopping.
// A run ends at the exit (done), when caught, or after 180 s. During a chase both keep walking their route.
// Also reported: an alarm test (Pip stands in a camera's cone: the meter fills, the camera blinks, the two nearest guards
// walk there, and the run goes on), the crowd test (Pip stands in each standing crowd that a camera sweeps: meter stays 0),
// and the bystander reaction (Pip plays among the bystanders nearest the start; time until the first one walks over).
import { parseArgs, run } from './lib.mjs';

const args = parseArgs();
const starts = args.starts ?? 12;
const every = args.every ?? 2500;
const only = String(args.only ?? 'careful,hasty,blind').split(',');
await run(args._[0], async (page) => {
  const out = await page.evaluate(async ([starts, every, only, trace]) => {
    const { NavGrid } = await import('/Mobile-game/src/systems/nav.ts');
    const STEP = 16;
    const lines = [];
    const s0 = await window.__restart();
    const L = s0.level;

    // 1. Alarm: Pip stands where a camera looks; officers keep patrolling. Repeated for every camera.
    if (L.cameras?.length) {
      const rows = [];
      for (let i = 0; i < L.cameras.length; i++) {
        const s = await window.__restart();
        const cam = s.secCams[i];
        // A point 60 units out along the middle of the sweep, if it is in the open.
        const mid = cam.data.from + (((cam.data.to - cam.data.from) % 360) + 360) % 360 / 2;
        const a = (mid * Math.PI) / 180;
        const px = cam.x + Math.cos(a) * 60, py = cam.y + Math.sin(a) * 60;
        let t = 0, alarmAt = -1, caught = false;
        const guardsBefore = s.officers.map((o) => o.alerted);
        while (t < 15000) {
          s.player.x = px; s.player.y = py;
          s.update(0, STEP); t += STEP;
          if (s.finished) { caught = true; break; }
          if (alarmAt < 0 && s.cameraAlarms > 0) alarmAt = t;
          if (alarmAt >= 0 && t > alarmAt + 200) break;
        }
        const sent = s.officers.map((o, k) => (o.investigating && !guardsBefore[k] ? k : -1)).filter((k) => k >= 0);
        const dists = s.officers.map((o, k) => `${k}:${Math.round(o.walkDistanceTo(px, py))}`).join(' ');
        rows.push(`  camera ${i} at ${cam.x},${cam.y}, Pip at ${Math.round(px)},${Math.round(py)}: ` + (alarmAt >= 0 ? `alarm after ${(alarmAt / 1000).toFixed(2)} s, blinking ${cam.blinking}, guards sent ${sent.join(',') || 'none'} (walks ${dists})` : 'no alarm in 15 s') + (caught ? ', CAUGHT (an officer saw him)' : ''));
      }
      lines.push('Alarm test (Pip stands still in each camera\'s sweep):', ...rows);
    }

    // 2. Crowds hide Pip from cameras: stand at each standing crowd's centre for 20 s.
    {
      const rows = [];
      L.crowds.forEach((c, i) => { if (c.type === 'standing') rows.push(i); });
      const res = [];
      for (const i of rows) {
        for (const crowdOn of [true, false]) {
          const s = await window.__restart();
          s.officers.length = 0;
          const c = s.crowds[i];
          if (!crowdOn) c.active = false;
          let t = 0, peak = 0, sawFrames = 0;
          while (t < 20000) {
            s.player.x = c.data.x; s.player.y = c.data.y;
            s.update(0, STEP); t += STEP;
            for (const cam of s.secCams) { peak = Math.max(peak, cam.meter); if (cam.sees(s.player.x, s.player.y, s.blockers)) sawFrames++; }
          }
          res.push(`  standing crowd ${i} at ${c.data.x},${c.data.y}, ${crowdOn ? 'in the crowd' : 'crowd removed'}: in a camera's cone ${((sawFrames * STEP) / 1000).toFixed(1)} s of 20, peak meter ${peak.toFixed(2)}, alarms ${s.cameraAlarms}`);
        }
      }
      lines.push('Crowd test (cameras only, officers removed):', ...res);
    }

    // 3. Bystander reaction: play among the bystanders nearest the start, standing still.
    if (L.bystanders?.length && L.trumpet) {
      const s = await window.__restart();
      s.officers.length = 0;
      const bs = s.bystanders.people;
      const near = [...bs].sort((a, b) => Math.hypot(a.homeX - L.start.x, a.homeY - L.start.y) - Math.hypot(b.homeX - L.start.x, b.homeY - L.start.y))[0];
      const px = near.homeX, py = near.homeY - 30;
      let t = 0, first = -1, three = -1;
      s.trumpetOverride = true;
      while (t < 15000 && three < 0) {
        s.player.x = px; s.player.y = py;
        s.update(0, STEP); t += STEP;
        const drawn = bs.filter((p) => p.state === 'drawn').length;
        if (first < 0 && drawn > 0) first = t;
        if (three < 0 && s.bystanders.active) three = t;
      }
      lines.push(`Bystander reaction (playing at ${px},${py}): first walks over after ${first < 0 ? 'never' : (first / 1000).toFixed(2) + ' s'}, a group hides Pip after ${three < 0 ? 'never' : (three / 1000).toFixed(2) + ' s'} (bystanderReactMs ${L.bystanderReactMs ?? 'default'})`);
    }

    // 4. Whole level.
    if (L.dossiers?.length) {
      for (const plan of only) {
        const rows = [];
        for (let k = 0; k < starts; k++) rows.push(await attempt(plan, k * every));
        const done = rows.filter((r) => r.outcome === 'done');
        const alarms = rows.map((r) => r.alarms);
        const med = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : 0);
        lines.push(`${plan}: finished with ${L.dossiers.length} files in ${done.length} of ${starts}` + (done.length ? `, median ${Math.round(med(done.map((r) => r.t)) / 1000)} s` : '')
          + `; caught ${rows.filter((r) => r.outcome === 'caught').length}, timed out ${rows.filter((r) => r.outcome === 'timeout').length}`
          + `; camera alarms per run: total ${alarms.reduce((a, b) => a + b, 0)}, median ${med(alarms)}, max ${Math.max(...alarms)}, runs with none ${alarms.filter((a) => a === 0).length}; chases per run median ${med(rows.map((r) => r.chases))}`);
        lines.push('  ' + rows.map((r) => `${r.outcome}${r.outcome === 'done' ? '' : '@' + r.where} a${r.alarms}`).join(' '));
      }
    }
    return lines;

    async function attempt(plan, delay) {
      const s = await window.__restart();
      const nav = new NavGrid(L.width, L.height, L.obstacles, 20);
      let t = 0;
      const frame = () => { s.update(0, STEP); t += STEP; };
      for (let w = 0; w < delay; w += STEP) { s.player.x = L.start.x; s.player.y = L.start.y; frame(); s.suspicion = 0; for (const c of s.secCams) c.meter = 0; }
      s.cameraAlarms = 0;
      t = 0;
      const pip = s.player;
      // Dossiers nearest first, then the exit's middle.
      const todo = [...L.dossiers];
      const goals = [];
      let at = { x: pip.x, y: pip.y };
      while (todo.length) {
        todo.sort((a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y));
        at = todo.shift();
        goals.push(at);
      }
      goals.push({ x: L.finish.x + L.finish.width / 2, y: L.finish.y + L.finish.height / 2 });
      let chases = 0, wasChasing = false, waited = 0;
      for (const g of goals) {
        let path = nav.findPath(pip.x, pip.y, g.x, g.y), pathAt = t;
        while (!s.finished && t < 180000 && Math.hypot(g.x - pip.x, g.y - pip.y) > 14) {
          if (t - pathAt > 500) { path = nav.findPath(pip.x, pip.y, g.x, g.y); pathAt = t; }
          while (path.length > 1 && Math.hypot(path[0].x - pip.x, path[0].y - pip.y) < 12) path.shift();
          const w = path.length ? path[0] : g;
          const d = Math.hypot(w.x - pip.x, w.y - pip.y) || 1;
          let go = true;
          const chasing = s.officers.some((o) => o.chasing);
          if (chasing && !wasChasing) chases++;
          wasChasing = chasing;
          if ((plan === 'careful' || plan === 'hasty') && !chasing) {
            const ax = pip.x + ((w.x - pip.x) / d) * Math.min(40, d), ay = pip.y + ((w.y - pip.y) / d) * Math.min(40, d);
            const seenNow = s.secCams.some((c) => c.sees(pip.x, pip.y, s.blockers)) || s.officers.some((o) => o.canSee(pip.x, pip.y, s.blockers));
            const ahead = s.secCams.some((c) => c.sees(ax, ay, s.blockers)) || s.officers.some((o) => o.canSee(ax, ay, s.blockers));
            if (ahead && !seenNow && waited < (plan === 'hasty' ? 1500 : 6000)) { go = false; waited += STEP; }
            else if (!ahead) waited = 0;
          }
          s.joystick.vector.set(go ? (w.x - pip.x) / d : 0, go ? (w.y - pip.y) / d : 0);
          frame();
        }
        if (s.finished || t >= 180000) break;
      }
      // The exit closes the run in update(); a few frames to let it.
      for (let k = 0; k < 10 && !s.finished; k++) frame();
      const inFinish = pip.y <= L.finish.y + L.finish.height;
      const outcome = s.finished ? (inFinish ? 'done' : 'caught') : 'timeout';
      return { outcome, t, alarms: s.cameraAlarms, chases, where: `${Math.round(pip.x)},${Math.round(pip.y)}` + (trace ? ` files ${s.dossiers?.held}` : '') };
    }
  }, [starts, every, only, !!args.trace]);
  for (const l of out) console.log(l);
});
