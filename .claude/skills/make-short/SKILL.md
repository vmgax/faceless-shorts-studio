---
name: make-short
description: Build a fully-synthetic vertical short (1080×1920, ~40s) end-to-end from a topic — script + beats.json, linked TSX beats over a persistent canvas, phone-scale QA, render, ElevenLabs voice with exact word-synced captions, SFX audition, optional music bed. Use when the user wants to "make a short", "create a shorts video", build a TSX short for a niche (chess, math, algorithms, dev tips, Excel…), add voice/captions to a short, or continue the short-N series in this repo. This is the 100%-TSX track — for video-model pixels use make-ai-short, for the paper-collage documentary look use make-vox. Defers raw TSX crash rules to vidtsx-2d-generator and SFX taste to suggest-sfx + brand §7.
---

# make-short — fully-TSX vertical shorts, end to end

Everything is code: no footage, no stock. One short = one Remotion composition fed by a
beats contract, with voice and SFX layered on after render. Proven across the 12 example
shorts in `shorts/`. The idea bank + niche ranking lives in **`IDEAS.md`** — read it when
picking a topic, and grow it when brainstorming.

Run everything from the **repo root**. Tools are stdlib-only Python 3.10+; `ffmpeg`/`node`
must be on PATH; API keys live in `.env` (see `.env.example`).

## Artifact contract

```
shorts/short-N-<niche>/
  script.md        — hook, beat sheet table (time | on screen | VO), production notes
  beats.json       — machine contract: format, vo[] (text+start/end+words), shots[], beats[], niche timeline
  voice/           — per-line TTS clips + voice.wav        (gen_voice.py)   [gitignored]
  sfx-plan.json    — cue sheet on the global timeline       (mix_sfx.py)
  output/          — short-N-sfx.mp4 (+ music auditions)                    [gitignored]
remotion/src/shots/short-N/
  ShortN<Name>.tsx — THE composition (registered by npm run gen)
  vo.gen.ts        — AUTO-GENERATED VO with exact word times (never hand-edit)
```

Shared kit: `remotion/src/lib/shorts.tsx` (Captions, Kicker, BigTitle, Stamp, PauseCard,
StatChip, ProgressBar, ShortsBackdrop, SAFE areas, prog helper). Niche libs so far: `lib/chess.tsx`,
`lib/math.tsx`, `lib/algo.tsx`, `lib/sheet.tsx`, `lib/piano.tsx`, `lib/prob.tsx`, `lib/map.tsx`,
`lib/orbit.tsx`, `lib/chart.tsx`, `lib/story.tsx`… **Add at most ONE new niche lib per short**,
generic enough for a series.

## Stage 1 — script + beats

Beat grammar (length per `brand.md` §6: **28–35 s**): **HOOK** (0–3.4s,
frame 0 FULLY composed — the surprise itself on screen, big, under ONE sign plate, no fade from
black; `brand.md` §6 "Frame 0" and its stranger test) → **SETUP** → optional
**QUIZ** (PauseCard, ~2.5s — drives comments; **skip it when the hook already gives the answer
away** and open the reveal line with the question instead, per brand §1 Delivery) →
**REVEAL** in 2–4 steps, each synced to a VO word → **TWIST** → **LOOP** (last frame == frame 0,
dissolving the payoff back into the intro so it replays seamlessly).

**Every script carries the channel's fingerprint and its search phrase** (`brand.md` §1 "Human
fingerprint" and §8, read them first): one opinion or light-joke line marked
`(opinion)` in the beat sheet, the signature line and sound if `brand.md` sets them, and a `Search phrase:` plus a backticked `- **Title:** \`...\`` line in the
Production notes. The VO says the search phrase in its first two lines.

**The line after the hook is a moment or a clash**. The first VO line of
the SETUP does one of two things:
- **A moment in progress:** who, when, doing what ("December 17, 1903. Orville Wright takes off
  into a strong headwind.").
- **A fact that clashes with the hook,** so the viewer now holds a second question ("America's
  first airline ticket cost four hundred dollars." → "The regular fare was five dollars each
  way.").

It never restates the hook's claim, in numbers or in other words. It never steps back into
background or a textbook explanation before anything happens. **It never introduces the
subject:** "This is the X", "It's the X, and its job is…" and a spec or a number about the
subject all fail, even when the fact is new. The name goes inside a line that does something
("In 1964, the SR-71 outran…"), or waits for line 3. The numbers that prove the hook belong in
the REVEAL. Test: if a viewer could skip line 2 and lose nothing, rewrite it.
- Why: on the channel this was built for, retention fell fastest as line 2 started. Line 2s that
  opened a moment or clashed with the hook held best; ones that introduced the subject, gave
  background or restated the hook lost the most. That was a small sample: check it on your channel.

**The hook test**. The hook is frame 0's picture, its one sign,
and VO line 1. Write it to pass these tests. In a batch, a fresh `hook-check` agent
applies them before the fact-check (produce-batch, idea → script), and a FIX gets rewritten:
1. **What is this about?** Frame 0 and line 1 together make the subject clear: after line 1, a
   stranger could name it. A pronoun is fine when frame 0 shows the thing ("Its defense
   against missiles?" over the jet).
2. **What do I get if I stay?** Line 1 leaves one question open, and the REVEAL or TWIST
   answers it. Write it in the Production notes as `Open question: ...`. If you can't write
   it, there isn't one.
3. **The hook doesn't answer itself.** Line 1 states the strange thing, and the reason comes
   later. Test: could a viewer swipe away after line 1 feeling they got the whole Short? Then
   the hook closed its own loop. The usual cause is a "because" in line 1 ("<the strange
   thing> because <the reason>"), or a second sentence in line 1 that explains the first. Move
   the reason to the REVEAL and end line 1 on the strange part.
4. **It breaks an assumption.** Name what a viewer from your audience who isn't into the niche assumes that the
   hook contradicts. The yardstick: would most of them, hearing line 1 think "wait, what?",
   or "yeah, I knew that"? The second fails, however well it's worded. A number fails too when
   it only sounds strange after maths the viewer won't do (a 1914 price that sounds like an
   ordinary fare today). Write it in the Production notes as `Assumption broken: ...`.
5. **Curious, not confused.** One hearing next to frame 0 is enough: one idea, and no term
   the viewer must already know. A number is fine when the picture makes it concrete.
6. **Short (advisory).** Aim for line 1 to end by about 3.5 s, which is about 11 words at
   a typical pace (3–3.5 words a second). Once the line is voiced, its real end time counts, not
   the word count. Cut words, not the strange part. This test is reported but never makes a
   FIX on its own: the best-performing live hook ran 12 words and ended at 3.85 s.
7. **Line 2 adds something new** (above), and **nothing on frame 0 gives the answer away**
   (`brand.md` §6). That covers every piece of text on frame 0: the sign, pills, placards and
   readouts. A number on frame 0 that line 1 doesn't say fails. Line 2 passes only as a
   moment in progress or a fact that clashes with the hook. A line 2 that introduces or names
   the subject fails, with or without a new fact ("This is Roc, the biggest wingspan ever
   flown" fails), and so does a spec, background or a restated hook.
8. **The search phrase stays in lines 1–2** (`brand.md` §8). A "Why do...?" search phrase
   makes a good line 1 because the question is the open loop, as long as the same line
   doesn't answer it.

A FIX needs a failure on test 1, 2, 3, 4, 5, 7 or 8. Tests 3 and 4 matter most.

**Outros — no fluff.** NEVER end on an old-school engagement-CTA — no "what should I do next?",
no "comment below", no "which one should I break down". They read as dated. End on the PAYOFF
line, and let the visual LOOP blend back into the intro — the loop-into-intro *is* the ending.
Prefer a clean visual dissolve/reset that lands the last frame exactly on frame 0. If a seamless
loop genuinely isn't possible for a topic, just end on the payoff with no filler. Don't pad the
tail: trim the composition so it ends shortly after the payoff, not seconds of dead air.

**Plan the shots with the script** (`brand.md` §5 "Shots" and "The picture does what the voice
says"). In `beats.json`, next to `vo`, write `shots`: one
entry per picture, anchored to a VO line and optionally a word, so the plan re-times itself when
the voice is generated:

```json
"shots": [
  {"line": 0, "view": "top", "shows": "the surprise, pushed in, one sign", "covers": []},
  {"line": 1, "word": "built", "view": "chase", "move": "cut",
   "shows": "chase view, deck rushing and streaking at Mach 3", "covers": ["mach"]},
  {"at": 29.6, "view": "top", "move": "glide", "shows": "back to frame 0 for the loop"}
]
```
- `view`: `top` `chase` `side` `front` `close` `wide` (the 3D views in `lib/shots3d.tsx`) or
  `map` `diagram` `card` `inset` (2D pictures that fill the frame). `move`: `cut` (default) or
  `glide`. `shows`: what a viewer sees, in plain words. `covers`: the VO's action words this
  picture shows happening.
- **The first new picture by 3.5 s**, on a hook word or line 2's first word (`brand.md` §5;
  retention falls hardest from 0:04 to 0:08 while frame 0's picture is still up).
  `shot_plan.py` fails a plan whose second shot starts later.
- **A new picture at least every 5 s.** Sign and caption changes don't count.
- **Every action word gets its picture.** "Fast", "Mach", "accelerate", "climbs", "carries",
  "freezes" and the rest of `ACTION_WORDS` in `tools/shot_plan.py`: the shot on screen when the
  word is spoken shows it happening, and lists it in `covers`. If no picture can show it, reword
  the line.
- `straight down` only where the frame measures (§4); a number on a pill can ride any view.
- Run `python3 tools/shot_plan.py shorts/short-N-<niche>` until it says PASS, and paste its table
  into script.md's beat sheet (a `shot` column).

VO rules: ~2.7 words/sec × the target length (about 75–95 words at 28–35 s). Estimate line
windows at **~2.7 words/sec** (tighter forces audible atempo squeeze — 3.3wps needed a 1.3×
squeeze; 2.7wps peaked at 1.11×), and **pack the lines 0.1–0.3 s apart** (brand §1 Delivery:
long gaps feel slow). Facts must be verified before scripting,
with a source per number in `script.md`. Write `script.md` + `beats.json` (vo lines with
estimated start/end; niche timeline in global SECONDS).

## Stage 2 — the composition

- One `.tsx` under `remotion/src/shots/short-N/`, `compositionConfig` 1080×1920 @30, length
  per `brand.md` §6.
  Follow vidtsx-2d-generator's hard rules (frame-based only, monotonic ranges, Easing.bezier).
- Beats = `<Sequence>` scenes over ONE persistent canvas (the board/equation/array is the
  continuity — rewinds and evolutions happen in a single component's timeline). For the 3D
  Shorts the canvas stays too, but the CAMERA cuts and glides between views every few
  seconds (the shot plan); the world and the subject carry the continuity across cuts.
- `<Captions lines={VO} fit plate y={1400} size={52} accent=... />` + `ProgressBar` mounted at
  the ROOT (global time), scenes beneath. `fit` splits captions into phrases (never inside a
  number and its unit) and keeps each one on one line inside the safe band, so don't hand-split
  VO lines or set `maxWords`.
- **THE recurring bug: frames inside a `<Sequence>` are LOCAL.** Converting a global beat
  second to a scene cue is `local_f = global_s*fps − sequence_from`. Check every cue twice.
- Frame-0 rule: the hook scene shows the surprise visual pushed in (at least half the frame
  between the safe areas) under one `<SignTitle lines={[...]} />` plate of at most 6 words, and
  uses `warm` props and negative `at`s so everything is already on at f0. No second plate,
  kicker or pills at f0. Loop scene reverses the hook's punch-in (settle 1.06→1 vs grow
  1→1.06) so the video loops seamlessly.
- Safe areas per `brand.md` §6: captions centered ~y1400; nothing critical in the top 150px,
  bottom 500px (YouTube's title and handle), right 160px or left 60px.
- **3D scenes (optional):** `remotion/src/lib/real3d/README.md` documents a realistic three.js kit
  (skies, ground, rooms, aircraft). Use it only when `brand.md` calls for that look.

### First-pass rules (what the reviewers kept finding)

An unattended run stops a row after three.
Each rule below was one of those findings. Build to all of them before the first review.

- **Words in the safe band.** Captions as above. Signs: `<SignTitle ... fit />`, at most about 20
  characters a line; `fit` shrinks the whole sign just enough to clear the action rail. Every
  plate and panel edge, not only its text, stays inside x 60–920 and y 150–1420 (at 1080×1920).
  No text under 28 px (a 22 px legend was flagged as unreadable).
- **Cues from the voice.** Use `voCues(VO, fps)` from `lib/shorts.tsx` (`ls`, `le`,
  `ws(line, 'word')`). `ws` throws when the word is gone, so rewording a VO line can't silently
  move a cue to the line start.
- **Reveals land on their word**, 0–3 frames before it, never earlier. A sign that answers a word
  changes on that word (`ws(3, 'faster') - 2`), not at the line start. A sign's yellow second
  line comes in on its key word with `lineIn`.
- **No collisions, no snaps.** No two labels or pills overlap or share a row at the same moment.
  When a marker or pointer moves, QA a frame mid-move and one at rest. Ease every size or
  position change over 6–10 frames.
- **The payoff gets its moment.** Hold the final sign at least 18 frames (0.6 s) after the last
  word ends before the loop starts, and fade the captions out before the hook's sign returns.
- **The camera respects the signs.** At the closest push-in, the subject still clears every
  sign plate.
- **A new picture every 5 s, and the picture does what the voice says** (the shot plan above).
  Build every shot in the plan; a shot that turned out unreadable is replaced, not dropped.
  The action must be visible at 540 px wide: a small nudge isn't.
- **Two text blocks at most** (brand §6 "Text load"): captions plus one sign, pill or placard.
  Drop a sign that repeats the words being spoken.
- **Screen text carries the voice's hedges** ("About a third as dense", not "A third as dense").
  Units read imperial first, and a ratio reads as a percent, never a metric-only unit.

## Stage 3 — QA (do not skip, it catches real bugs every time)

```
cd remotion
node scripts/frames.mjs ShortNName 0,<beat-boundaries+hero-frames>,<last> --scale=0.5 --gl=angle
```
frames.mjs and render-all.mjs bundle only the shot you name, so no `npm run gen` is needed
first, and other shorts being built at the same time can't break them. Run `npm run gen` once
before committing. Building several shorts at once: follow "Building shorts in parallel" in
CLAUDE.md.
`--gl=angle` renders WebGL on the GPU; 3D shots need it on both commands here (measured
on an M2 Mac: 6–8 s per 3 s of video). 2D-only shots can drop it.
Pick frames that can catch the first-pass rules: frame 0, the last frame, every beat boundary,
the first frame of every shot and one mid-shot frame of each, the frame of every action word in
the plan's `covers`,
a frame 3 before and 2 after each key word, a frame mid-move for anything that slides, and the
loop start (the last word's end + 18).
READ every PNG (phone scale). Checklist: frame 0 composed & thumbnail-grade, and it passes
the stranger test (`brand.md` §6: would a stranger keep watching past second 1?) · every reveal
synced to its beat · nothing covering the payoff element · kickers swap with the narration ·
captions clear of UI zones · loop frame ≈ frame 0 · every planned shot is on screen at its
time and shows what its `shows` says · each action word visibly happens · the first-pass rules above. Fix, re-render
frames, only then:

```
node scripts/render-all.mjs ShortNName --scale=1 --gl=angle     # -> remotion/out/ShortNName.mp4
```

## Stage 4 — voice (ElevenLabs, word-exact captions)

```
python tools/gen_voice.py --beats shorts/short-N-<niche>/beats.json \
    --within-budget --emit-ts remotion/src/shots/short-N/vo.gen.ts
```
- **Spending:** `--within-budget` bills uncached lines from the Short's standing budget
  (studio.json `budgets`, 650 characters per Short), and only when the owner has approved the
  current VO text (`python3 tools/studio.py script DAY --approve`, the owner's step). Over the
  budget, or with an unapproved or changed script, it stops before any API call. Extra spend is
  `--max-spend N`, and only with the owner's OK in chat. Every billed line is logged in
  `shorts/<folder>/spend.json`.
- **The voice and its delivery settings come from `studio.json` `voice`.** Changing them changes
  the cache key, so the next run bills every line again.
- Per-line TTS with `/with-timestamps` → REAL per-word times (tempo-scaled, global) written
  into beats.json AND `vo.gen.ts`. The shot imports `{ VO } from './vo.gen'` — captions then
  highlight on the exact spoken word. Never estimate when a voice track exists.
- Clips are cached by text-hash: rewriting one line only re-bills that line.
- Voice: use a paid ElevenLabs plan for monetized videos. Don't switch voices without the owner's OK; a new voice re-bills every line.
- Then re-render the composition (captions retimed) and mux:
  `ffmpeg -i remotion/out/<Id>.mp4 -i shorts/.../voice/voice.wav -map 0:v -map 1:a -c:v copy
   -c:a aac -b:a 192k -t 42 remotion/out/<Id>-voiced.mp4`

## Stage 5 — SFX (the suggest-sfx machinery, shorts flavor)

Read `brand.md` §7 + `media/library/sfx/catalog.json`. Library-first; add generic recipes to
`palette.json` + `python tools/gen_sfx.py` only for genuine misses. Author
`shorts/short-N-<niche>/sfx-plan.json` (preview = the -voiced.mp4, out = output/short-N-sfx.mp4).

Shorts taste adaptations: **diegetic action sounds are the content** (piece thocks, digit
pops) and may exceed long-form density; decorative cues stay `optional: true`; layer the 2–3
hero moments (capture+stamp, carry flight+landing+chime). Cue times from EXACT landing frames:
`at_s = (move.at + move.dur + sequence_from) / fps`. A reverse whoosh or riser peaks at its
END, so start it one clip-length before its cue. **Levels come from brand §7 "Levels and
blend"**: every plan turns on `render.blend` and starts from the approved `gain_db`
table, with every cue below the voice and an understated final payoff.

```
PYTHONIOENCODING=utf-8 python tools/mix_sfx.py shorts/short-N-<niche>/sfx-plan.json --print
PYTHONIOENCODING=utf-8 python tools/mix_sfx.py shorts/short-N-<niche>/sfx-plan.json
```
The mix is an AUDITION — the user's ear is the audit gate before anything is called final.
Update catalog `used_in` afterwards.

Then run `python3 tools/motion_check.py shorts/short-N-<niche>/output/short-N-sfx.mp4` (about 2 s,
free). It measures every frame for stills, unplanned snaps, hitches and planned shots the render
doesn't show. It's report-only while on trial, so look at the frames it names and fix what you can
see before frame QA reviews the final.

## Stage 6 — music (optional, per video)

Library beds in `media/library/music/` (gen_music.py to grow). Audition over the SFX mix:
`python tools/mix_music.py --all --base shorts/short-N-<niche>/output/short-N-sfx.mp4`
(or `--bed <id>`). Hard-ducked under voice.

## Done =

script.md + beats.json authored (facts verified) · shot plan PASS (`tools/shot_plan.py`) · composition QA'd frame-by-frame · rendered
at scale 1 · voice generated with word-exact captions and muxed · SFX plan authored + audition
mixed (~−15.5 LUFS, awaiting the user's ear) · library used_in updated · IDEAS.md queue updated.
