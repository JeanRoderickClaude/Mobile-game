// Writes docs/script.md: every piece of player-visible text in the game, read from the game's own files.
// Run with `npm run script`. The output is generated; never edit docs/script.md by hand.
//
// Sources:
// - Data: src/story (chapters, cast, dialogue), src/levels (names, finish labels, hint cards, tag and
//   dossier labels), src/data/shop.json (shop item names), src/config.ts (difficulty labels, ending thresholds).
// - Code: string literals in the scene, UI and entity files below, found by a small scanner that skips
//   comments, developer errors and technical strings (keys, fonts, colours). A literal built from a template
//   shows its ${...} parts as {...}. Text the scanner cannot see is in HAND_LISTED at the bottom of this file.
//
// Output is deterministic for a given commit and date: no timestamps beyond the day, stable ordering.

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'docs/script.md');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const json = (p) => JSON.parse(read(p));

// ---------- Game data ----------

const chapters = json('src/story/chapters.json');
const cast = json('src/story/cast.json');
const dialogueDir = 'src/story/dialogue';
const dialogues = Object.fromEntries(
  fs.readdirSync(path.join(ROOT, dialogueDir)).filter((f) => f.endsWith('.json')).sort().map((f) => [f.replace(/\.json$/, ''), json(`${dialogueDir}/${f}`)]),
);
const levelFiles = fs.readdirSync(path.join(ROOT, 'src/levels')).filter((f) => f.endsWith('.json')).sort();
const levels = Object.fromEntries(levelFiles.map((f) => { const l = json(`src/levels/${f}`); return [l.id, { ...l, file: f }]; }));
const devLevels = fs.readdirSync(path.join(ROOT, 'src/levels/dev')).filter((f) => f.endsWith('.json')).sort().map((f) => ({ ...json(`src/levels/dev/${f}`), file: `dev/${f}` }));
const shop = json('src/data/shop.json');
const items = shop.items.filter((i) => !i.default);
const defaultItems = shop.items.filter((i) => i.default);
const config = read('src/config.ts');

// ---------- Text helpers ----------

/** Shows text as plain text in Markdown: brackets, stars and underscores are escaped, new lines become " / ". */
function plain(s) {
  return String(s).replace(/\n/g, ' / ').replace(/([\\`*_[\]<>#|~])/g, '\\$1');
}

function conditionWords(cond) {
  if (!cond) return '';
  return Object.entries(cond).map(([k, v]) => `${k} is ${typeof v === 'string' ? `"${v}"` : v}`).join(' and ');
}

function setWords(set) {
  return Object.entries(set).map(([k, v]) => `sets ${k} to ${v}`).join(', ');
}

/** GitHub's heading anchor. */
function slug(heading) {
  return heading.toLowerCase().replace(/[^a-z0-9 -]/g, '').replace(/ /g, '-');
}

// ---------- Code scanner ----------

/** String literals in a TypeScript source with line numbers; comments are skipped, template parts shown as {expr}. */
function literals(src) {
  const out = [];
  let i = 0;
  let line = 1;
  const n = src.length;
  const escape = (c) => (c === 'n' ? '\n' : c === 't' ? '\t' : c);
  function template() {
    let text = '';
    const start = line;
    while (i < n) {
      const c = src[i];
      if (c === '\\') { text += escape(src[i + 1]); i += 2; continue; }
      if (c === '`') { i++; break; }
      if (c === '$' && src[i + 1] === '{') {
        i += 2;
        let depth = 1;
        let expr = '';
        while (i < n) {
          const ch = src[i];
          if (ch === '{') depth++;
          else if (ch === '}' && --depth === 0) break;
          if (ch === '\n') line++;
          expr += ch;
          i++;
        }
        i++;
        text += `{${expr.trim().replace(/\s+/g, ' ')}}`;
        continue;
      }
      if (c === '\n') line++;
      text += c;
      i++;
    }
    return { text, line: start };
  }
  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; }
      i += 2;
      continue;
    }
    if (c === "'" || c === '"') {
      const q = c;
      const start = line;
      let text = '';
      i++;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') { text += escape(src[i + 1]); i += 2; continue; }
        text += src[i];
        i++;
      }
      i++;
      out.push({ text, line: start });
      continue;
    }
    if (c === '`') { i++; out.push(template()); continue; }
    i++;
  }
  return out;
}

/** Player-visible text, judged by its shape: words, not keys, colours, fonts or easing names. */
function looksVisible(s) {
  if (/^\+\{[^}]+\}$/.test(s)) return true; // "+5" popups over coins and police coins
  const words = s.replace(/\{[^}]*\}/g, '');
  if (!/[A-Za-z]{2,}|^[A-Z]$/.test(words)) return false;
  if (/sans-serif|^#[0-9a-f]{3,8}$|px$|^\w+\.\w+$/i.test(s)) return false;
  if (/[|]/.test(s) || /^[a-z0-9:{}._\-/]+$/i.test(s) && /[:/]/.test(s)) return false;
  if (/^[a-z][a-zA-Z0-9-]*$/.test(s)) return false; // keys, ids, event names
  return /\s/.test(words.trim()) || /^[A-Z[+{]/.test(s);
}

/** Lines that hold developer text, never shown to a player. */
const DEV_LINE = /throw |fail\(|console\.|Error\(|checkFlagMap|import\.meta\.env\.DEV/;

/** Strings the scanner keeps that a player never sees (keyboard key names, shader code and the like). */
const NOT_VISIBLE = new Set(['DialogueScene.ts:Skip-key']);

/** Name of the method, function or top-level constant a line sits in. */
function enclosing(lines, lineNo) {
  for (let i = lineNo - 1; i >= 0; i--) {
    const l = lines[i];
    let m = /^ {2}(?:(?:private|public|protected|static|async|get) )*([A-Za-z]\w*)\s*\(.*\)(?::[^{]*)?\{\s*$/.exec(l);
    if (m && !['if', 'for', 'while', 'switch'].includes(m[1])) return `${m[1]}()`;
    m = /^(?:export )?(?:async )?function (\w+)/.exec(l);
    if (m) return `${m[1]}()`;
    m = /^(?:export )?const (\w+)/.exec(l);
    if (m) return m[1];
    m = /^(?:export )?class (\w+)/.exec(l);
    if (m) return m[1];
  }
  return 'top level';
}

const CODE_FILES = [
  'src/scenes/MenuScene.ts',
  'src/scenes/ChapterMapScene.ts',
  'src/scenes/LockerScene.ts',
  'src/scenes/DialogueScene.ts',
  'src/scenes/GameScene.ts',
  'src/scenes/ResultScene.ts',
  'src/scenes/PoliceScene.ts',
  'src/ui/hintCard.ts',
  'src/ui/widgets.ts',
  'src/entities/Barricades.ts',
  'src/entities/StandSpots.ts',
  'src/entities/Coin.ts',
  'src/entities/Dossiers.ts',
  'src/entities/SecurityCamera.ts',
  'src/entities/MarchCrowd.ts',
  'src/entities/Teun.ts',
  'src/entities/CaseItem.ts',
  'src/police/Barricade.ts',
  'src/police/FixedOfficer.ts',
];

/** Every visible string literal in the code files, with its id (file:line), enclosing method and nearby card id. */
const codeStrings = [];
for (const file of CODE_FILES) {
  const src = read(file);
  const lines = src.split('\n');
  const base = path.basename(file);
  const seen = new Set();
  for (const lit of literals(src)) {
    const lineText = lines[lit.line - 1] ?? '';
    if (DEV_LINE.test(lineText) || !looksVisible(lit.text)) continue;
    const id = `${base}:${lit.line}`;
    const key = `${id}|${lit.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // A card's id is the first quoted police-... or hint id within the call (this line or the two before).
    const window = lines.slice(Math.max(0, lit.line - 3), lit.line).join('\n');
    const card = [...window.matchAll(/queueCard\(\s*'([^']+)'/g)].pop()?.[1];
    codeStrings.push({ file: base, path: file, line: lit.line, id, text: lit.text, where: enclosing(lines, lit.line), card });
  }
}

// ---------- Features: which chapter first shows a level text ----------

/** Level features, how to tell a level has one, and which GameScene strings belong to it. */
const FEATURES = [
  { key: 'march', name: 'the march', has: (l) => l.march, text: [/march|marcher|checkpoint|Big Noise|Standoff|Silenced|They follow me/i, /\bDRUM\b|\bPLAY\b/], where: /march|checkpoint|toast|drum|ending/i },
  { key: 'cameras', name: 'security cameras', has: (l) => l.cameras, text: /camera/i, where: /camera/i },
  { key: 'dossiers', name: 'dossiers', has: (l) => l.dossiers, text: /\bfiles?\b/i, where: /dossier|files/i },
  { key: 'barricades', name: 'moving barricades', has: (l) => l.barricades, text: /barricade|\bCROWD\b/, where: /barricade/i },
  { key: 'teun', name: 'Tom', has: (l) => l.teun, text: [/teun|\bTom\b/i, /\bWAIT\b|\bCOME\b|\bRUN\b/], where: /[Tt]eun|Tom/ },
  { key: 'case', name: "Ruby's case", has: (l) => l.instrumentCase, text: /\bcase\b|PICK UP|\bDROP\b/, where: /case/i },
  { key: 'posters', name: 'posters and tags', has: (l) => l.posters || l.tags, text: /poster|hold still|CLOSED/i, where: /poster|stand/i },
  { key: 'trumpet', name: 'the trumpet', has: (l) => l.trumpet, text: /music/i, where: /noise|trumpet/i },
];
const FEATURE_FILES = { 'Barricades.ts': 'barricades', 'StandSpots.ts': 'posters', 'Dossiers.ts': 'dossiers', 'SecurityCamera.ts': 'cameras', 'MarchCrowd.ts': 'march', 'Teun.ts': 'teun', 'CaseItem.ts': 'case' };

function featureOf(s) {
  if (FEATURE_FILES[s.file]) return FEATURE_FILES[s.file];
  if (s.file !== 'GameScene.ts') return null;
  for (const f of FEATURES) if ([f.text].flat().some((r) => r.test(s.text))) return f.key;
  for (const f of FEATURES) if (f.where.test(s.where)) return f.key;
  return null;
}

/** The first chapter whose level has each feature: its strings are listed there. */
const featureChapter = {};
for (const f of FEATURES) {
  const i = chapters.findIndex((c) => c.level && levels[c.level] && f.has(levels[c.level]));
  if (i >= 0) featureChapter[f.key] = i;
}

// ---------- Output ----------

const out = [];
const w = (s = '') => out.push(s);
const commit = execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim();
const today = new Date().toISOString().slice(0, 10);
const counts = []; // per chapter: dialogue lines and other strings

const sceneRefs = (ref) => (ref === undefined ? [] : typeof ref === 'string' ? [{ scene: ref }] : ref);

function speakerLabel(line) {
  if (line.speaker === undefined) return 'Narration';
  const name = cast[line.speaker]?.name ?? line.speaker;
  if (line.speaker === 'pip' && /^\[.*\]$/s.test(line.text.trim())) return `${name}, thought`;
  return name;
}

/** Prints one dialogue scene; returns its line count and the flags it reads. */
function printScene(id, role) {
  const d = dialogues[id];
  const reads = [];
  w(`#### ${id}`);
  w();
  w(`${role}. Stage: ${d.stage}. Tone at the start: ${d.tone ?? 'color'}. On stage at the start: ${d.cast.filter((p) => !p.offstage).map((p) => cast[p.id].name).join(', ') || 'nobody'}.`);
  w();
  d.lines.forEach((line, i) => {
    const lid = `${id}:${i + 1}`;
    const cond = line.if ? ` (only if ${conditionWords(line.if)})` : '';
    const moves = [];
    if (line.enter) moves.push(`${line.enter.map((c) => cast[c].name).join(' and ')} walks on`);
    if (line.exit) moves.push(`${line.exit.map((c) => cast[c].name).join(' and ')} walks off`);
    if (line.tone) moves.push(`backdrop turns ${line.tone}`);
    if (line.genderChoice) moves.push('two posters on the door, the player taps one: the left sets Pip\'s gender to male, the right to female');
    const stage = moves.length ? ` [stage: ${moves.join('; ')}]`.replace(/[[\]]/g, (b) => `\\${b}`) : '';
    w(`- \`${lid}\` ${speakerLabel(line)}${line.choices ? ', choice' : ''}${cond}${stage}: ${plain(line.text)}`);
    if (line.textFemale !== undefined) w(`  - (female version) ${plain(line.textFemale)}`);
    for (const [j, c] of (line.choices ?? []).entries()) w(`  - Option ${j + 1}: ${plain(c.text)} (${setWords(c.set)})`);
    if (line.if) reads.push({ id: lid, cond: line.if });
  });
  w();
  return { lines: d.lines.length, reads, sets: d.lines.flatMap((l, i) => (l.choices ?? []).map((c) => ({ id: `${id}:${i + 1}`, set: c.set }))) };
}

function codeLine(s, note) {
  return `- \`${s.id}\` ${plain(s.text)} (${note ?? `in ${s.where}`})`;
}

// Header and contents.
w('# Tacet: game script');
w();
w(`Generated ${today} from commit ${commit} by tools/export-script.mjs (npm run script). Do not edit by hand.`);
w();
w('Ids: a dialogue line is scene:line, counted from 1 in the scene file. Data text is file:field. Code text is file:line in src. A line with a female version shows it under its id as "(female version)"; the first text is the male default. {…} marks a value filled in while playing.');
w();
const sections = ['Chapters', ...chapters.map((c, i) => `Chapter ${i + 1}: ${c.title}`), 'Shared screens', 'Police mode', 'Hand-listed strings'];
w('## Contents');
w();
for (const s of sections) w(`- [${plain(s)}](#${slug(s)})`);
w();

// Chapter list.
w('## Chapters');
w();
w('The chapter map shows each chapter by number and title, with a status (listed under Shared screens). There are no blurbs.');
w();
for (const [i, c] of chapters.entries()) w(`- \`chapters.json:${c.id}\` ${i + 1}. ${plain(c.title)}${c.level ? '' : ' (no level yet)'}`);
w();

// Chapters.
const usedCode = new Set();
for (const [ci, ch] of chapters.entries()) {
  const heading = `Chapter ${ci + 1}: ${ch.title}`;
  w(`## ${heading}`);
  w();
  let dialogueLines = 0;
  let other = 0;
  const reads = [];
  const sets = [];
  const variantNotes = [];

  w('### Scenes in play order');
  w();
  const intros = sceneRefs(ch.intro);
  const outros = sceneRefs(ch.outro);
  const order = [];
  // The prologue is not in chapters.json: it plays before chapter 1's intro for a save that has not seen it.
  if (ci === 0 && dialogues.prologue) order.push({ scene: 'prologue', role: 'Prologue, plays once before the intro, on a save that has not made the poster choice', many: false });
  intros.forEach((v, j) => order.push({ ...v, role: 'Intro', many: intros.length > 1, last: j === intros.length - 1 }));
  outros.forEach((v, j) => order.push({ ...v, role: ch.endings ? 'Outro, shared by every ending' : 'Outro', many: outros.length > 1, last: j === outros.length - 1 }));
  for (const v of order) {
    let role = v.role;
    if (v.many) role += v.if ? `, plays only if ${conditionWords(v.if)}` : ', plays otherwise';
    if (v.many) variantNotes.push(`${v.role.split(',')[0]} \`${v.scene}\` ${v.if ? `plays if ${conditionWords(v.if)}` : 'plays otherwise'}.`);
    const r = printScene(v.scene, role);
    dialogueLines += r.lines;
    reads.push(...r.reads);
    sets.push(...r.sets);
  }
  const thresholds = /END_THRESHOLDS\s*=\s*\{([^}]*)\}/.exec(config)?.[1] ?? '';
  const th = Object.fromEntries([...thresholds.matchAll(/(\w+):\s*(\d+)/g)].map((m) => [m[1], Number(m[2])]));
  for (const [ending, scene] of Object.entries(ch.endings ?? {})) {
    const rule = ending === 'Big Noise' ? `${th.bigNoise} or more marchers at the finish` : ending === 'Standoff' ? `${th.standoff} to ${th.bigNoise - 1} marchers` : `fewer than ${th.standoff} marchers`;
    const r = printScene(scene, `Ending "${ending}", after the outro, with ${rule}`);
    dialogueLines += r.lines;
    reads.push(...r.reads);
  }
  if (!order.length) w('No scenes.\n');

  // Level text.
  const level = ch.level && levels[ch.level];
  if (level) {
    w(`### Level text: ${plain(level.name)}`);
    w();
    w(`- \`${level.file}:name\` ${plain(level.name)} (level name; in a chapter the HUD shows "${ci + 1}. ${plain(ch.title)}" instead)`);
    other++;
    if (level.finishLabel) { w(`- \`${level.file}:finishLabel\` ${plain(level.finishLabel)} (written on the finish zone)`); other++; }
    for (const h of level.hints ?? []) { w(`- \`${level.file}:hints.${h.id}\` ${plain(h.text)} (hint card, once per save)`); other++; }
    for (const t of level.tags ?? []) { w(`- \`${level.file}:tags.${t.flag}\` ${plain(t.label)} (tag spot label; ${t.flag} is set when the chapter is finished)`); other++; }
    for (const d of level.dossiers ?? []) { w(`- \`${level.file}:dossiers\` ${plain(d.label)} (floats up when the folder is picked up)`); other++; }
    for (const f of FEATURES.filter((f) => featureChapter[f.key] === ci)) {
      const list = codeStrings.filter((s) => featureOf(s) === f.key);
      if (!list.length) continue;
      w();
      w(`From the code, first used in this chapter (${f.name}):`);
      w();
      for (const s of list) { w(codeLine(s)); usedCode.add(s); other++; }
    }
    const later = FEATURES.filter((f) => f.has(level) && featureChapter[f.key] < ci).map((f) => `${f.name} (chapter ${featureChapter[f.key] + 1})`);
    if (later.length) { w(); w(`Also shows the texts of ${later.join(', ')}.`); }
    w();
  }

  // Reading paths.
  const levelReads = level ? [
    ...['obstacles', 'officers', 'crowds', 'coins', 'bystanders', 'barricades', 'cameras'].flatMap((k) => (level[k] ?? []).filter((e) => e.if).map((e) => ({ k, cond: e.if }))),
  ] : [];
  const mods = level?.modifiers ?? [];
  const caseFlag = level?.instrumentCase?.flag;
  if (reads.length || sets.length || levelReads.length || mods.length || caseFlag || level?.tags || level?.march || ch.endings || variantNotes.length) {
    w('### Reading paths');
    w();
    for (const n of variantNotes) w(`- ${n}`);
    const byFlag = new Map();
    for (const r of reads) for (const [k, v] of Object.entries(r.cond)) {
      const key = `${k} is ${v}`;
      if (!byFlag.has(key)) byFlag.set(key, []);
      byFlag.get(key).push(r.id);
    }
    for (const [key, ids] of [...byFlag].sort()) w(`- When ${key}, these lines show: ${ids.map((x) => `\`${x}\``).join(', ')}.`);
    const choiceIds = [...new Set(sets.map((s) => s.id))];
    for (const id of choiceIds) w(`- The choice at \`${id}\`: ${sets.filter((s) => s.id === id).map((s, j) => `option ${j + 1} ${setWords(s.set)}`).join('; ')}.`);
    if (caseFlag) w(`- Finishing the level ${'sets'} ${caseFlag} to true when Pip carries Ruby's case over the line, false when not.`);
    for (const t of level?.tags ?? []) w(`- Finishing the level sets ${t.flag} to true if "${plain(t.label)}" was done in that run, false if not.`);
    if (levelReads.length) {
      const g = new Map();
      for (const r of levelReads) { const key = conditionWords(r.cond); g.set(key, (g.get(key) ?? 0) + 1); }
      for (const [key, n] of g) w(`- The level places ${n} extra entr${n === 1 ? 'y' : 'ies'} only if ${key}.`);
    }
    for (const m of mods) w(`- The level's tuning changes when ${conditionWords(m.if)} (${Object.keys(m).filter((k) => k !== 'if').join(', ')}).`);
    if (level?.march) w('- The march: its starting size reads vanTagged and gaveNames; Tom walks with it only if gaveNames is true and Ma Ruby only if helpedRuby is true. These change no text.');
    if (ch.endings) w(`- The ending is picked by the marchers at the finish, not by a flag: Big Noise at ${th.bigNoise} or more, Standoff at ${th.standoff} or more, otherwise Silenced. Each ending scene also reads gaveNames and helpedRuby.`);
    w();
  }
  counts.push({ chapter: ci + 1, title: ch.title, dialogueLines, other });
}

// Shared screens.
w('## Shared screens');
w();
const shared = (file) => codeStrings.filter((s) => s.file === file && !usedCode.has(s) && !(file === 'MenuScene.ts' && s.text === 'Police mode'));
const blocks = [
  ['Main menu', 'MenuScene.ts', 'The first screen.'],
  ['Chapter map', 'ChapterMapScene.ts', 'Opened from Play. Each row also shows the chapter number, its title (see Chapters) and one of the status words below.'],
  ['Locker', 'LockerScene.ts', 'The shop. Tabs, default items and buttons; the items for sale follow.'],
  ['Dialogue screen', 'DialogueScene.ts', 'Under every scene. A choice button reads "n. option". The signs from drawStage() show only on a stage whose painted backdrop fails to load.'],
  ['Hint cards', 'hintCard.ts', 'The one-time cards in the chapters and in Police mode.'],
  ['Level screen', 'GameScene.ts', 'Texts in every level, whatever the chapter.'],
  ['Coins', 'Coin.ts', 'Over a picked-up coin.'],
  ['Result and Caught screens', 'ResultScene.ts', 'After a run.'],
];
for (const [title, file, note] of blocks) {
  w(`### ${title}`);
  w();
  w(note);
  w();
  for (const s of shared(file)) w(codeLine(s));
  if (file === 'MenuScene.ts') {
    for (const m of config.matchAll(/^\s*(\w+): \{\s*\n?\s*label: '([^']+)'/gm)) {
      const line = config.slice(0, m.index).split('\n').length + (m[0].startsWith('\n') ? 1 : 0);
      w(`- \`config.ts:DIFFICULTIES.${m[1]}.label\` ${plain(m[2])} (difficulty button on the menu; also shown under the level name in the HUD)`);
    }
  }
  if (file === 'LockerScene.ts') {
    w();
    w('Default items (always owned; the default hat reads "No hat" where the painted Pip shows it bare-headed):');
    w();
    for (const it of defaultItems) w(`- \`shop.json:${it.id}\` ${plain(it.name)} (${it.category} tab)` + (it.paintedName ? `; ${plain(it.paintedName)} with the painted Pip` : ''));
    w();
    w('Items for sale (prices left out):');
    w();
    for (const it of items) w(`- \`shop.json:${it.id}\` ${plain(it.name)} (${it.category} tab)`);
  }
  if (file === 'DialogueScene.ts') {
    w();
    w('Speaker names, shown with a colon before each spoken line:');
    w();
    for (const [id, c] of Object.entries(cast)) w(`- \`cast.json:${id}\` ${plain(c.name)}`);
  }
  if (file === 'ResultScene.ts') {
    w();
    w('Ending labels under "Marchers: n" in chapter 8: Big Noise, Standoff, Silenced (`story.ts:ENDINGS`).');
  }
  w();
}
w('### Practice level');
w();
for (const l of devLevels) w(`- \`levels/${l.file}:name\` ${plain(l.name)} (HUD title in the practice level)`);
w();
const leftover = codeStrings.filter((s) => !usedCode.has(s) && !blocks.some(([, f]) => f === s.file) && s.file !== 'PoliceScene.ts' && !['Barricade.ts', 'FixedOfficer.ts'].includes(s.file) && !(s.file === 'MenuScene.ts'));
if (leftover.length) {
  w('### Other');
  w();
  for (const s of leftover) w(codeLine(s));
  w();
}

// Police mode.
w('## Police mode');
w();
w('A separate game mode from the menu. Texts in {…} are filled in from Police mode\'s tuning while playing.');
w();
const police = codeStrings.filter((s) => s.file === 'PoliceScene.ts' || s.file === 'Barricade.ts' || s.file === 'FixedOfficer.ts');
const menuEntry = codeStrings.filter((s) => s.file === 'MenuScene.ts' && s.text === 'Police mode');
const policeGroups = [
  ['Menu entry', () => false],
  ['HUD and street labels', (s) => /^(buildHud|updateHud|showReady|earn|drawEntrance|create)\(\)$/.test(s.where) && !s.card],
  ['Build tray', (s) => /^(buildBuildUi|setMode|choose)\(\)$/.test(s.where)],
  ['Action button', (s) => /^(updateAction|buildActionUi|pressAction)\(\)$/.test(s.where) && !s.card],
  ['Police station and shop', (s) => /^(UPGRADES|buildStation|drawStation|updateStation|buildShop|openShop|closeShop|refreshShop|buyUpgrade\(\))/.test(s.where) && !s.card],
  ['End screens', (s) => s.where === 'endRun()'],
  ['Tutorial cards', (s) => !!s.card],
];
const placed = new Set();
for (const [title, test] of policeGroups) {
  const list = title === 'Menu entry' ? menuEntry : police.filter((s) => !placed.has(s) && test(s));
  list.forEach((s) => placed.add(s));
  w(`### ${title}`);
  w();
  if (title === 'Menu entry') w('Button on the main menu (P on a keyboard).\n');
  if (title === 'Tutorial cards') w('One-time cards, stored in the save under their id.\n');
  for (const s of list) w(codeLine(s, s.card ? `card ${s.card}` : undefined));
  if (title === 'Police station and shop') w('- Upgrade prices are shown as numbers (prices left out here).');
  w();
}
const policeRest = police.filter((s) => !placed.has(s));
if (policeRest.length) {
  w('### Other Police mode texts');
  w();
  for (const s of policeRest) w(codeLine(s));
  w();
}

// Hand-listed strings: visible text the scanner cannot read as a literal.
const HAND_LISTED = [
  ['ChapterMapScene.ts', 'String(i + 1)', 'chapter number badge on each row (1 to 8)'],
  ['GameScene.ts', 'this.timerText.setText(formatTime(this.elapsedMs))', 'the run timer in the HUD, minutes and seconds, for example "0:23"'],
  ['GameScene.ts', '`${left}s`', 'the DRUM button counting down its pause in seconds (chapter 8), for example "12s"'],
  ['Barricades.ts', 'String(this.countdown(it))', 'the 2, 1 countdown over a timed barricade before it shuts (chapter 6)'],
  ['widgets.ts', 'String(value)', 'the coin count next to the coin icon (menu, chapter map, locker, HUD, Police mode)'],
  ['PoliceScene.ts', '`${r.cost}`', 'an upgrade\'s price in the station shop'],
];
w('## Hand-listed strings');
w();
w('Shown to the player but built from numbers in code, so the scanner cannot read them as text.');
w();
for (const [file, expr, note] of HAND_LISTED) {
  const src = read(CODE_FILES.find((f) => f.endsWith(file)));
  const idx = src.split('\n').findIndex((l) => l.includes(expr));
  w(`- \`${file}:${idx + 1}\` ${plain(expr)}: ${note}${idx < 0 ? ' (expression not found; check the file)' : ''}`);
}
w();

fs.writeFileSync(OUT, out.join('\n'));

// Summary on the console, for the report.
const code = codeStrings.length;
console.log(`docs/script.md: ${out.length} lines`);
for (const c of counts) console.log(`chapter ${c.chapter} ${c.title}: ${c.dialogueLines} dialogue lines, ${c.other} other strings`);
console.log(`shared and Police mode code strings: ${code - usedCode.size}, hand-listed: ${HAND_LISTED.length}`);
