# Balance tools

Scripts that measure how hard a level is. Each one starts its own Vite dev server, opens the game in headless Chromium, loads the level you name and drives the real game code. Officers, crowds, detection and collision are the same code the player runs, stepped in fixed 16 ms frames, so results repeat exactly from run to run.

## Setup

Run `npm install` in the repository root. It installs Playwright 1.63.0. On a new machine, download its browser once:

```
npx playwright install chromium
```

To use a Chromium that is already installed elsewhere, set `CHROMIUM_PATH` to its executable. No dev server needs to be running; each script starts and stops its own. The game opens on the main menu; the scripts start the level scene directly.

## Running

Run every script from the repository root and pass a level file. The file must be in `src/levels/`, because the game only loads levels from there.

```
node tools/ride.mjs src/levels/level-01.json
```

Flags go after the level file. A script that runs the whole level many times takes a minute or two.

Every script takes `--difficulty easy` (shown to players as Relaxed) or `--difficulty normal` (default normal). It sets the catch time and cone length the same way the game does, and the first output line says which one ran. Running several scripts at once slows the machine and can shift results by a few ms; run them one at a time for exact numbers.

## ride.mjs: is riding a crowd safe?

Rides every marching group from its spawn to the finish, once per cycle (default 12 cycles, `--cycles N`). Each cycle starts later, so the officers are at different points of their patrols. The simulated player steers toward the group centre and never moves faster than 105 percent of the group's pace, so it stays hidden the whole way.

```
node tools/ride.mjs src/levels/level-01.json --cycles 12
node tools/ride.mjs src/levels/level-01.json --assist --difficulty easy
```

`--assist` replaces the precise steering with a casual thumb: a three-quarter joystick push along the group's heading, nudged toward its centre, leaving the speed to the crowd pace assist. Level 1 gives 23 of 24 on Normal and 24 of 24 on Easy.

Each line is one ride: the crowd's index in the level's `crowds` list, the cycle, when that group spawned, and the outcome (`finished`, `CAUGHT`, or `group vanished` if the group reached its end before the player reached the finish). `peak` is the highest the suspicion meter got, in ms; 500 means caught. `at` is where that peak happened. Next comes the finish time and the payout: coins picked up on the way plus the speed bonus. The finish time includes waiting at the start for that cycle's group, so later cycles earn the minimum bonus. The last part lists, per officer (index in the level's `officers` list), the longest unbroken time that officer saw the player. An officer above about 1500 ms is the one to fix. The summary gives survived rides out of total, the worst peak, and per crowd the coins a finished ride earns. Level 1 gives 24 of 24, worst peak 464 ms, and 60 (crowd 0) or 51 (crowd 1) coins when joining the first group. That figure is a "good run" for pricing shop items.

## blind.mjs: how risky is the same route alone?

Walks each marching group's path with no crowd protection, once at full speed and once at crowd pace, from 23 start times 1.5 s apart (`--every ms`, `--until ms`). It does not dodge or wait.

```
node tools/blind.mjs src/levels/level-01.json
```

Each line gives start times survived out of total. Compare with ride.mjs: if crowds are the safe route, blind runs should mostly fail. Level 1 gives 5 of 23 at full speed on Normal and 23 of 23 on Easy.

## stand.mjs: are the standing groups worth using?

Stands still at the centre of each standing group for 90 s (`--seconds N`), once inside the group and once with crowds switched off.

```
node tools/stand.mjs src/levels/level-01.json
```

Each line shows `survived` or `CAUGHT after N s`, plus the peak suspicion. A useful standing group survives in the group and gets caught alone. If it survives alone too, its crowd adds nothing; move it with spots.mjs.

## spots.mjs: where should standing groups go?

Checks a grid of points (`--grid 30` units) over 90 s of officer movement (`--seconds`). It lists points where standing alone gets caught but standing in a group keeps the meter under 300 ms (`--max-peak`).

```
node tools/spots.mjs src/levels/level-01.json
```

Each line is `x,y` and the peak a hidden player would reach there. Put a standing group's `x, y` on or near one of these points, then confirm with stand.mjs.

## solve.mjs: can a perfect player finish, and with how much slack?

Searches every possible route with full knowledge of where every officer and crowd will be. The player moves on a 10-unit grid in 100 ms steps at 100 to 141 units/s, slower than the real 170, so any route it finds is one a real player could also take.

```
node tools/solve.mjs src/levels/level-01.json
node tools/solve.mjs src/levels/level-01.json --range-mul 1.2 --angle-add 10
node tools/solve.mjs src/levels/level-01.json --crowds --draw route.png
```

The output says whether a route exists and when it reaches the finish, or when every option got caught. `--range-mul` and `--angle-add` make every cone bigger: if a route still exists, the solo route has slack. `--cap ms` sets the catch threshold (default: the difficulty's catch time), so `--cap 1` asks for a route on which the player is never seen at all. `--crowds` lets the search hide in crowds. `--max-sec` limits the search (default 120). `--draw file.png` saves a picture of the whole level with the route in magenta and labels in seconds along it. The search knows the future, so it is much better than a person. Use it to answer "is this possible at all", and use blind.mjs for "is this easy".

The hiding rules are copied from GameScene (1.1 speed margin, 25 units/s floor, 25 percent rate). Update `solve.mjs` if those constants change in `src/config.ts`.

## coins.mjs: where do the coins sit?

For every coin in the level, reports whether riding a marching group picks it up, how much of the time some officer sees the spot (over 60 s, `--seconds`), and how often a solo dash gets caught. The dash runs at full speed from the nearest point on any marching path to the coin and straight back, with no crowd cover, from 40 start times 1.5 s apart (`--every ms`). It knows nothing about timing, like blind.mjs. `--try "x,y;x,y"` adds candidate spots to the report without editing the level.

```
node tools/coins.mjs src/levels/level-01.json
node tools/coins.mjs src/levels/level-01.json --try "60,650;480,1350"
```

Common coins should say `on crowd N's route` (riding picks them up) and get caught on 0 dashes. Valuable coins should be more than the crowd radius (75) from every route, so a rider cannot drift over while hidden, and catch a blind dash in at least 40 percent of start times. Level 1's three valuable coins are caught on 28, 18 and 18 of 40 dashes on Normal, and 5, 4 and 2 on Easy. `(straight dash crosses an obstacle)` means the real route is longer than the measured one.

## coverage.mjs: where are the safe pockets?

Replays 60 s of officer movement (`--seconds N`) and colours the level: green squares were never inside a cone, red ones were, with darker red meaning more of the time.

```
node tools/coverage.mjs src/levels/level-01.json coverage.png
```

Green pockets behind cars and buildings are where a solo player waits. A route with no green near it can only be crossed by timing.

## trumpet.mjs: does the trumpet carry a guarded stretch?

For levels with the trumpet. Starts at a point before the guarded stretch (`--from x,y`, default 270,1330, level 2's square edge) and follows a route of points (`--route "x,y;x,y"`) to the finish, from 20 start times (`--starts N`, `--every ms`). Three ways across:

- alone, full speed, no trumpet: blind, like blind.mjs.
- gather, then move in the linger time: plays standing still until 5 bystanders have gathered (at most 3 s), then walks at a three-quarter push (the crowd pace assist keeps it at the group's pace). It plays again, while walking, only when fewer than 3 are gathered or the linger time is under 0.9 s, and never above 70 percent noise. It does not watch the cones.
- play nonstop while crossing: gathers the same way, then never stops playing.

Each gives survivals, average time and coins of the survivors, how many runs called officers, and `caught at` positions for the failures. Then, for each point in `--spots "x,y;x,y"`, it holds the trumpet standing still until the meter fills (with catching switched off), then waits 30 s, 10 start times each, and reports how long the meter took, in how many runs officers were called and reached the spot, and in how many they were all back on patrol.

```
node tools/trumpet.mjs src/levels/level-02.json --route "360,900;360,650;270,450;270,40"
```

Want: alone rarely survives, gather usually survives, nonstop calls officers nearly every run, and the level's practice spot calls nobody.

## posters.mjs: posters and tags at night

For levels with poster spots. First prints each spot: lit or dark, and how much of 60 s some officer can see it (darkness included, so a dark spot is only "seen" when an officer is within the dark range). Then walks plans from the start, from 20 start times (`--starts`, `--every`): to each stop bottom to top, stands still there until the game counts it done, then goes to the finish. It steps sideways when stuck on a car. It never watches the beams.

- `dark4`: the four darkest spots (unlit first, then least seen), or `--dark "i,j,k,l"`.
- `all`: all six.
- `dark4+tags`: the four darkest plus every tag spot (the van).

```
node tools/posters.mjs src/levels/level-03.json --difficulty easy
node tools/posters.mjs src/levels/level-03.json --light
```

`--light` prints only the spot report. Each plan gives survivals, average time and coins of the survivors, and `caught at` positions.

## chase.mjs: do chases and searches work, and who gets away?

For levels with `"chaseMode": true`, such as the practice level `src/levels/dev/practice-chase.json`. For each of 23 start times (`--starts`, `--every`) the level runs with the officers at a different point of their routes. Pip waits unseen at the start, is placed at the spot (`--spot x,y`, default 245,1140) and spotted: the nearest officer starts chasing and the others join as the level's rules say. Then one of these players takes over, both on a navigation grid like the officers' (with a wider margin for Pip's body):

- `run`: keeps running in a straight line at full speed, to the far end of the level and back, whatever happens.
- `flee`: the smart runner. Every 300 ms he picks the point he can reach well before the nearest chaser or searcher, out of their sight and not past an officer who is not after him yet (keeping 240 from those, or 130 if that leaves nowhere), and walks the navigation grid to it. He turns at corners, breaks sight and keeps going away from the nearest pursuer.
- `hide`: looks for a dark pocket first: the nearest unlit spot at least 100 from where he was seen that no officer within 260 has a line of sight to, reached before the chasers can get there and without crossing an unlit officer's view. If he finds one he walks to it and stands still until the chase is over. Without one he flees like `flee` until the chasers have lost him (the search begins), then (or in the pocket search, if still none) runs to a point on the marching crowd's route that he reaches first, slows to crowd pace on the last stretch, falls in with the crowd and walks on inside it. `--dark 0` takes the pockets away (crowd only).
- `--hold` adds `hold`: stands still where he was spotted.

The level does not end at the finish. A run ends when Pip is caught (a chasing officer touches him), when every officer is back on patrol with Pip free ("got away"), or after 60 s. The output gives, per player, how many got away, were caught or were still chased, how many runs had a search begin, how long until the chase was over, how many officers chased at once, and for `hide` how often a searching officer came within 80 units of him while he was hidden and how often it noticed him. `caught at` lists where.

`--case` makes Pip carry Ruby's case from the start (chapter 4: slower, drains stamina faster) and `--flags a,b` starts the level with those story flags true (for example `--flags vanTagged`; every tool that starts a level accepts it); `--speed`, `--react`, `--join`, `--alert`, `--ahead`, `--max`, `--spread` and `--search` override the difficulty's `chaseSpeedFactor`, `chaseReactMs`, `chaseJoinMs`, `chaseAlertRadius`, `searchAheadSec`, `searchAheadMax`, `searchSpread` and `searchMs`; `--drain`, `--recover`, `--rest` and `--tired` override the stamina values; several players now run one after another in separate browsers (no carried state); `--pursuit` overrides `chasePursuitMs`, `--only flee,hide` runs only those players (state carries over between players, so numbers differ slightly from a full run); `--why` prints each time a searcher took up the chase (distance, whether Pip was hidden) and, for `hide`, the closest searcher in every run for one run, to try values before putting them in `config.ts`.

```
node tools/chase.mjs src/levels/dev/practice-chase.json --hold
node tools/chase.mjs src/levels/dev/practice-chase.json --difficulty easy
node tools/chase.mjs src/levels/dev/practice-chase.json --speed 1.1 --react 600 --join 2000
node tools/chase.mjs src/levels/dev/practice-chase.json --trace hide,5 --shots shots
```

`--trace policy,N` prints a line every 500 ms for one run (start number N): Pip, whether he is hidden, and each officer's state (`C` chasing, `S` searching, `r` walking back, `.` patrol), position and distance. With `--shots dir` it also saves screenshots of that run: the spot, the first search, every 4 s, and when the officers are back on patrol. Pass the file path as for the other tools (levels in `src/levels/dev/` work).

## teun.mjs: can Pip and Tom get through chapter 5?

For levels with `"teun"` (chapter 5, `src/levels/level-05.json`). Two scripted players run the level from the start at 12 officer phases (`--starts`, `--every` 2000 ms; the players wait unseen at the start first):

- `lead`: Pip walks the route at crowd pace with Tom following the whole way, never parking him.
- `park`: the same route, but at each lane gate Pip walks into a dark pocket so Tom stops inside it, switches him to wait, walks to the pocket on the other side playing the trumpet (half speed, so the meter fills as he arrives), comes back once the officers show "?", switches Tom back to follow before his drum fills, waits until the officers who came are standing at the lure looking around, and walks both through the lane.

A run is `done` when Pip reaches the exit with Tom near, `caught` when an officer reaches either of them, `timeout` when a script step cannot finish (the stage is printed). `--trace` adds each officer's state and where Pip and Tom stood when the run ended. `--only lead,park` picks players, `--difficulty easy` Relaxed. The officer across the last stretch is walked blind, and the walk into the first pocket can meet the plaza officer, so `caught@final` and `caught@gate 1 park` rows are the script meeting an officer, not the gates failing. The point of the table is `lead` against `park` at the two gates.

```
node tools/teun.mjs src/levels/level-05.json
node tools/teun.mjs src/levels/level-05.json --difficulty easy --trace
```

## barricades.mjs: do the moving barricades work (chapter 6)?

```
node tools/barricades.mjs src/levels/level-06.json
node tools/barricades.mjs src/levels/level-06.json --difficulty easy --runs 24 --eager
```

Five checks in one run. Push-out: Pip stands in each timed bar as it closes and must end clear of every blocker. Teaching stretch: a careful bot waits for open bars and a reckless one walks straight at full speed, from several start phases; read the time range and the longest wait at a closed bar. Heavy bar: Pip pushes against the first heavy bar alone for 60 s (it must hold) and then rides the first marching crowd through it, several cycles (read how long the crowd stood pushing and the peak suspicion). Whole level: a bot that waits for open bars, rides both crowds and crosses the divider wall at an open gap, blind to the cones; `--eager` makes it walk straight to the nearer gap and wait in front. Routing: an officer plans a route across the divider wall at eight clock phases and no leg may cross a bar the grid counts closed. The tool is written for `level-06.json`'s layout (bar indices and y values); a new barricade level needs its numbers changed.

## Balancing workflow

Edit the level JSON, then run ride.mjs (crowds safe), blind.mjs (solo risky), stand.mjs (standing groups useful), solve.mjs (solo still possible) and coins.mjs (route coins safe, valuable coins risky). When a crowd ride fails, look at the officer with the longest sighting. Officers walking the same direction as a crowd, just behind it, are the usual cause; crosswise sweeps with narrow cones are kinder to crowds.

## cameras.mjs: chapter 7's security cameras

Four checks on a level with `cameras` (and `dossiers` for the last one).

```
node tools/cameras.mjs src/levels/level-07.json
node tools/cameras.mjs src/levels/level-07.json --difficulty easy --starts 12 --every 2500 --only careful,hasty,blind
```

Alarm test: Pip stands 60 units out along the middle of each camera's sweep (officers patrol as usual) until the camera raises an alarm. Each line gives the time to the alarm, whether the camera blinks, which guards were sent, and every guard's walking distance to the spot, so you can check that the two nearest went. "CAUGHT" means an officer saw him first.

Crowd test: with officers removed, Pip stands 20 s at the centre of every standing crowd, once in the crowd and once with it switched off. It prints how long some camera's cone covered him, the peak camera meter and the alarms. In the crowd the meter stays 0.

Bystander reaction: Pip plays the trumpet next to the bystander nearest the start; it prints when the first one walks over and when the gathered group hides him. It also runs on levels without cameras (chapter 2 gives 0.02 s and 1.22 s, chapter 7 2.51 s and 3.02 s).

Whole level: three bots walk to the dossiers (nearest first) and then the exit on Pip's navigation grid at full speed, from `--starts` start phases `--every` ms apart. careful stops while the next 40 units of its path lie in a camera or officer cone (at most 6 s), hasty waits at most 1.5 s, blind never stops. None uses crowds or the trumpet. Each line gives finished runs (all files held and at the exit), the median time, caught and timed-out runs, camera alarms (total, median, maximum, runs with none) and the median number of chases, then one entry per run (`done`, or the outcome and where, and `aN` for its alarms). Level 7 on Normal: careful 10 of 12 with no alarm, hasty 9 of 12 with 5 alarms, blind 2 of 12 with 6; on Relaxed 12 of 12 for all three.

## march.mjs: chapter 8's march

How many marchers reach city hall with Pip over the whole of level 8 (three sections, two checkpoints), for several flag sets, and which ending that gives.

```
node tools/march.mjs src/levels/level-08.json
node tools/march.mjs src/levels/level-08.json --difficulty easy --starts 8 --every 2500 --sets "all false;all true;only vanTagged;none" --retries 3 --trace
```

Flag sets: `all false` (vanTagged, gaveNames and helpedRuby set to false), `all true` (all three true: Tom with the DRUM and Ruby's horn), `only vanTagged` (vanTagged true, the others unset), `only gaveNames false` (gaveNames false, the others unset) and `none` (no flags). An unset flag reads as false everywhere, but the march bonus for `gaveNames` false needs the flag set, so `none` starts with 20 and `all false` with 30; `all false` and `only gaveNames false` are the same game state. The default sets are `all false;all true;only vanTagged;none`.

The bot leads the march from `--starts` start phases `--every` ms apart (Pip and the march stand at the start while the officers and bars run on). It walks a fixed route at crowd pace on Pip's navigation grid and recruits each bystander group with four short trumpet presses. It stops while the next 40 units of its path lie in an officer's cone (at most 6 s), waits for the march when its last marcher falls more than 100 units behind the formation (at most 8 s), waits in front of a timed bar until it is open with at least 2 s left (at most 12 s; at the divider for whichever of its two bars is), leans on a heavy bar until it is open (at most 20 s), and calls the DRUM when Tom is there and an officer on patrol is within 260. Below the line of officers in the square it plays the trumpet by the right-hand bystanders until the noise meter fills, then crosses the line on the left while the officers walk over to look. Before the finish it waits for the march to close up (at most 10 s). It runs at full speed during a chase. Caught past a checkpoint, it takes Try again (the game's own restart at that checkpoint), stands 3 s per try so far (an immediate try would replay the last one exactly) and goes on from there, up to `--retries` (3) times per run; caught in section 1 ends the run. A try ends at the finish, at a catch, or after 420 s of game time.

Each flag set prints three lines. The first: the start count (and Tom, Ruby), finished runs, the median count on the result screen with its range and the median time (all tries added up), the median joined and cuffed (all tries added up), how many runs used a checkpoint and how many Try agains there were, and caught and timed-out runs. The second: the ending labels of the finished runs by `END_THRESHOLDS` in `config.ts`, and the 25th and 75th percentile of the finish counts (the value at index round(p times (n - 1)) of the sorted counts). `END_THRESHOLDS` is set from the `all false` row on Normal: `standoff` its 25th percentile, `bigNoise` its 75th. The third: one entry per run (`done N` or the outcome and where, `(+joined -cuffed rTries dDrums)`). `--trace` adds who started the first chase and where, and where each earlier try was caught. The march's formation offsets are seeded, so runs repeat exactly when only one tool process runs at a time (see CLAUDE.md, level 8). The route is written for level 8; another march level needs its own.

## export-script.mjs: the game's script for review

Not a balance tool. `npm run script` writes `docs/script.md`: every piece of player-visible text, read from the game's own files, so it never drifts from the game. It needs no browser or dev server and runs in under a second. In order: the chapter list; for each chapter its dialogue scenes in play order (each line with an id `scene:line`, the speaker, narration and Pip's thoughts marked, and the flag a line needs in plain words), the level's labels, hint cards and messages, and a "Reading paths" note on which flags change which lines; then the shared screens (menu, chapter map, locker and its items, dialogue screen, level HUD, result and Caught screens); then Police mode; then the hand-listed strings.

Dialogue, cast names, level labels, hint cards, item names and difficulty names come from the JSON data and `config.ts`. Text in code is found by scanning string literals in the scene, UI and entity files listed in `CODE_FILES` (templates show their `${...}` parts as `{...}`). A visible text built only from numbers (the timer, coin counts, countdowns) cannot be found that way and is in `HAND_LISTED` at the bottom of the script; add an entry there when you add such a text. A new file with player-visible text goes into `CODE_FILES`. The header names the date and the commit it was generated from, so two runs on the same day and commit give identical files. Rerun it after any change to text and commit `docs/script.md` with it.

## process-art.mjs (npm run art)

Not a balance tool: turns the painted sources in `art-source/` into the game files in `public/art/` and prints a report per file (size, luminance, the 2x2 seam check for tiles, the curb rows and joints it found, the props' trimmed size). Deterministic; see "Painted art pipeline" in `CLAUDE.md`.

## front-reach.mjs

`node tools/front-reach.mjs` draws every front-view outfit, hat, sign and hairstyle on the default look over a green screen and measures how far it reaches left, right and up from the feet (units). It fails when a part reaches further than `FRONT_REACH` in `src/entities/cosmetics.ts` lists; the dialogue stage uses that table to keep characters apart. `--all` prints every part, not only those wider or taller than the plain body.

## stage-layout.mjs

`node tools/stage-layout.mjs` spreads every dialogue scene's cast across the stage. It finds who can stand on stage together under every combination of the story flags, takes each character's reach (the painted pictures' from `src/data/pip-art.json` and `src/data/cast-art.json`, Tom's drum included, else `FRONT_REACH`), picks the largest of `STAGE_SIZES` (`src/story/stageFit.ts`) at which the cast fits, and spaces the cast so every gap is as wide as it can be. It prints, per scene, the largest size that would fit, the size used, what `fitScale` gives in the game, the size with `?art=old`, and the old and new x positions. `--write` puts the positions into `src/story/dialogue/*.json`. Run it after replacing a cast picture or changing a scene's cast.
