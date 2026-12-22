---
name: produce-batch
description: Run the batch pipeline. Takes the next Shorts in batch-tracker.csv from idea to final one stage at a time, with fresh-context reviewers (the hook-check, fact-checker and frame-qa agents). In owner mode it stops at the owner's three gates; in autonomous mode (studio.json autonomy on) the reviewers' PASS verdicts approve and the nightly autopilot job uploads, so nothing waits on the owner. Spends only inside the owner's standing per-Short budgets. Use when the owner says "produce the batch", "run the pipeline", "make the next Shorts", "work on day N", or "/produce-batch [DAY ...]". The how-to for each stage stays in make-short and suggest-sfx; this skill decides what to do next, who reviews it, and when to stop.
---

# produce-batch — the batch coordinator

`batch-tracker.csv` is the state. The Python tools do the mechanical work. `make-short` is the
craft (how to script, build, QA, voice and mix a Short); `suggest-sfx` is the sound pass. This
skill moves each row to its next stage, has fresh agents review the work, spends only inside the
owner's budgets, and stops whenever a decision is the owner's.

## Before anything

Read `CLAUDE.md`, `brand.md`, `IDEAS.md` (your idea bank) and `.claude/skills/make-short/SKILL.md`.
Read `suggest-sfx` when you reach the sound pass. **`brand.md` wins** over older text. If
`studio.json` `channel.niche` is empty, stop and have the owner run `/setup-channel` first.

```
python3 tools/studio.py status        # mode, stage, publish time and spend for every row
```

## Two modes

`studio.py status` prints the mode on its first line. It comes from `studio.json`
`autonomy.enabled`, which only the owner changes.

- **Owner mode** (autonomy off): the owner's three gates, as described in each stage below.
- **Autonomous mode** (autonomy on): nothing waits on the owner.
  - **Gate 1 becomes the fact-checker's PASS.** Save its full report verbatim to
    `shorts/<folder>/factcheck.md`, then run `python3 tools/studio.py script DAY --auto`. The
    tool approves only a PASS whose `vo_hash` matches the current VO text.
  - **Gate 2 becomes frame-qa's PASS on the finished mp4.** Save its report to
    `shorts/<folder>/qa-final.md`, then run `studio.py meta DAY` and
    `studio.py meta DAY --auto`. The tool approves only a PASS written after the final's last
    render, with a script approval that still matches and a title with no warnings. If the title
    is over 60 characters, shorten it in `publish.json` (keep the hook's meaning) and retry.
  - **Gate 3 is the autopilot job.** `tools/autopilot.py` uploads approved finals after your
    run, on the owner's launchd schedule. You never upload; the guard blocks it.
  - **Never ask anyone anything.** These runs are headless, so a question or a permission
    prompt is simply refused. When a row is blocked (over budget, QA failing three rounds, a
    tool error), stop that row, add a note
    (`studio.py stage DAY <current stage> --note "blocked: ..."`), and move on. The autopilot
    reports it.
  - **SWAP** (the idea fails its fact check): switch the row to an unused idea of the same type from
    `IDEAS.md`. Check the tracker's `idea_no` column so none is used twice. Run
    `studio.py stage DAY idea --idea-no N --title "<the idea's hook>" --note "swapped: <why>"`, then
    start the row again. If there's none left, write one new idea of that type into `IDEAS.md`.
  - **Commit your own work locally** as each day reaches `final` (or stops), and again at the
    end of the run. Run `cd remotion && npm run gen`, then `git add` only the paths you created
    or changed (your shorts' folders and shot folders, the registry, the tracker, catalog
    changes) and commit. Never push. The autopilot also commits each produced day's folders
    after the run, in case the run ends early.
  - **Reviewers may run in the background.** The autopilot keeps a headless run open until
    they finish (a run can otherwise end mid-review). Don't
    end the run with a reviewer still out; take its verdict first.
  - **A row at `final` without an approved title** was cut off mid-review. Run frame-qa on its
    finished mp4 again (`--auto` won't use a report older than the mp4), save the report to
    `qa-final.md`, keeping any earlier one as `qa-final-round<N>.md`, then run
    `studio.py meta DAY --auto`. Don't rebuild anything that already passed.

## Pick the work

- `/produce-batch 3 7` means those days. With no days given, take every row at `idea`, `script`,
  `visuals` or `voice`, soonest publish time first.
- **Deadline:** a row must be `final` with its `publish.json` drafted by **12 hours before its
  publish time** in owner mode, so the owner can watch, approve and schedule it. In autonomous
  mode the deadline is **3 hours before**, so the autopilot's upload still has its 60 minutes of
  lead. Report rows that can't make it. Don't cut QA to make a deadline.
- Take one row as far as its gates allow. When it waits on the owner, move to the next row.
  **Batch the owner's asks:** collect every script that is waiting for approval and ask once.

## The stages

| From → to | Work | Reviewer | Then |
|---|---|---|---|
| idea → script | research, script.md, beats.json | **hook-check**, then **fact-checker** | **Gate 1:** owner approves the script |
| script → visuals | composition, QA frames, render | **frame-qa** on QA frames | — |
| visuals → voice | voice in budget, re-render, mux | — | — |
| voice → final | SFX in budget, mix, publish.json | **frame-qa** on the mp4 | **Gates 2–3:** owner watches + approves title, then publishes |

### idea → script

1. Find the idea in `IDEAS.md` by the row's `idea_no`: hook, frame 0, payoff and twist,
   and the Verify column.
2. Research primary sources (WebSearch, WebFetch). Every number gets a source and a short quote.
3. Create `shorts/short-N-<slug>/`, where N is the highest existing short number + 1. Write
   `script.md` in the shape of `tests/fixtures/script-example.md` (The idea · Facts table
   with quotes · Dropped · Accuracy notes · Beat sheet · Production notes). Write `beats.json`
   per make-short Stage 1. Aim for 28–35 s, about 75–95 words. **Keep the VO under ~550
   characters** so one full voice pass plus a re-roll of a line or two fits the 650 budget.
   **The VO line after the hook is a moment in progress or a fact that clashes with the hook**
   (make-short Stage 1, "The line after the hook"; a hard rule). It never introduces or names the subject. In
   script.md's Production notes, say in one line which of the two line 2 is.
   **Write the hook to pass make-short's "The hook test"**. The
   idea's hook in `IDEAS.md` is a starting point, not the final wording. Put the
   `Open question:` and `Assumption broken:` lines in the Production notes.
   **Write for one fact-check round** (a row stops after three):
   - List every on-screen string in the beat sheet's "on screen" column exactly as it will
     render: sign lines, pills, labels, units. The checker reads them as claims, and a string
     added later costs a round.
   - Put the hedge in the VO and on screen alike ("around", "about a third", "can be",
     "up to"). The title must be literally true as worded.
   - **Fingerprint and search** (`brand.md` §1 and §8):
     pick the search phrase first and check it against YouTube's search suggestions; put it in
     the Production notes as `Search phrase: ...`, in a backticked `- **Title:** \`...\`` line
     (under 60 characters; `studio.py meta` uses it) and in the first two VO lines. Add one
     line marked `(opinion)`, use the signature line if `brand.md` sets one, and plan the frame-0 shot as the
     surprise under one sign (§6). The opinion and signature lines go to the fact-checker like the rest.
   - Units on screen follow `brand.md` §1; a ratio reads as a percent, never a metric-only unit.
   - **Plan the shots with the script** (make-short Stage 1, `brand.md` §5 "Shots", the owner's
     rules): a `shots` list in beats.json, the first new picture by 3.5 s, a new
     picture at least every 5 s after it, numbers on screen only from the word that says them, and
     every action word in the VO shown by the picture on screen when it's spoken. Run
     `python3 tools/shot_plan.py shorts/<folder>` until it says PASS. A line whose action no
     picture can show gets reworded now, before the fact-check, not after.
   - Draw a quantity to scale, or label it with a number, only when a source gives that number.
     Otherwise leave it unlabeled and say "not to scale" in script.md's Dropped section.
   - For health and safety claims, word what the rule requires, not what you assume
     happens on every flight.
4. **Hook check.** Spawn the **hook-check** agent (Agent tool, `subagent_type: "hook-check"`;
   if that type isn't offered, a general-purpose agent told to follow
   `.claude/agents/hook-check.md`). Give it the folder path and nothing else. Save its whole
   report to `shorts/<folder>/hookcheck.md`.
   - **FIX:** use its recommended rewrite, another of its three, or your own that answers its
     reasons. Update `beats.json`, the beat sheet, frame 0's plan (`shots[0]` and its sign) and
     the `Open question:` / `Assumption broken:` lines, and run `shot_plan.py` again. A rewrite
     marked `NEW CLAIM` gets its own Facts row with a source. Then run the hook check once more,
     keeping the first report as `hookcheck-round1.md`.
   - **Two rounds at most.** If round 2 is still FIX, go on with the round-2 text and say so in
     the stage note (step 6). A weak hook isn't a reason to miss a slot, and the note lets the
     batch measure whether the check predicts views.
   - If a fact-check fix later rewrites line 1 or 2 beyond a hedge word, run the hook check
     once more before the next fact-check round. It doesn't count toward the fact-check's three.
   - Scripts that are already approved aren't re-checked: a VO change would un-approve them.
5. Spawn the **fact-checker** agent (Agent tool, `subagent_type: "fact-checker"`). Give it the
   folder path and the `vo_hash` that `studio.py script DAY` prints, and nothing else: not your
   verdicts, not your sources list. Its read should not be anchored on yours. Save its whole
   report to `shorts/<folder>/factcheck.md`.
   - **FIX:** apply the changes, including any it marks optional that hedge or soften a claim:
     a later round may require them. If a fix changed a claim, run the
     fact-checker again, up to **three rounds** in all.
     If the third round still doesn't pass, stop the row and report. Keep each earlier report
     as `factcheck-round<N>.md`; `factcheck.md` always holds the latest round.
   - **SWAP:** stop the row. Tell the owner why, and offer the reserve idea of the same type
     from `IDEAS.md`. It's their call.
6. `python3 tools/studio.py stage DAY script --folder short-N-<slug> --note "hook-check PASS; fact-check PASS"`.
   Name the round when it took more than one (`hook-check PASS (round 2)`). If the hook check
   never passed, write `hook-check FIX x2 (tests=<numbers>)` instead.
7. **Autonomous mode:** `python3 tools/studio.py script DAY --auto`, then go on to visuals.
   **Owner mode, Gate 1: the owner approves the script.** Show them `python3 tools/studio.py script DAY`
   (the VO lines, character count and budget), the hook with the hook-check verdict, and the
   fact-check result in a line or two. Wait for their words in chat, naming the day. Only then run
   `python3 tools/studio.py script DAY --approve`. The guard asks them once more, which is
   expected. Never approve on their behalf.
   - Changing any VO wording later un-approves the script (the approval is a fingerprint of the
     text), and the voice tool refuses to spend until they approve again.

### script → visuals

Needs `studio.py script DAY` to say APPROVED. Follow make-short Stages 2–3. `frames.mjs` and
`render-all.mjs` bundle only the shot you name, so no `npm run gen` is needed first.

```
cd remotion && node scripts/frames.mjs <CompId> 0,<beat boundaries>,<hero frames>,<last> --scale=0.5 --gl=angle
```

**Several rows at once:** this is the one stage worth running in parallel. Give each approved
row its own worker (Agent tool) under CLAUDE.md's "Building shorts in parallel" rules: a worker
writes only its own short's files and renders only its own shot id. You stay the coordinator
for everything shared, one at a time: `lib/` kits (a worker builds a kit piece in its own shot
folder, and you move it into `lib/` afterwards), the tracker, `npm run gen` and git. Run
frame-qa on each worker's frames yourself; don't take the worker's word that they pass.

Build to make-short's **First-pass rules** before the first review: each one is a finding that
cost a round before. Pick the frames the way make-short Stage 3 says (key words, mid-move,
loop start), so the review can see them.

Before building, run `python3 tools/shot_plan.py shorts/<folder>` again: the VO text is approved
now, so the plan can't drift from it. Run it once more after voicing (the word anchors then have
the voice's real times), before the final frame-qa. It must say PASS each time.

Spawn the **frame-qa** agent with the composition id, the folder and the frame list. Fix,
re-render the frames, and ask again. After three rounds without a PASS, stop the row and report
what's left. Then render at full scale and advance:

```
node scripts/render-all.mjs <CompId> --scale=1 --gl=angle
python3 tools/studio.py stage DAY visuals
```

### visuals → voice

The voice comes from `studio.json`. Dry-run, then voice:

```
python3 tools/gen_voice.py --beats shorts/<folder>/beats.json --within-budget \
    --emit-ts remotion/src/shots/short-N/vo.gen.ts --dry-run      # then again without --dry-run
```

- `--within-budget` bills uncached lines from the Short's standing budget, and only for the VO
  text the owner approved. Every billed line is logged in `shorts/<folder>/spend.json`.
- **No time-stretching** (brand §1): if a line's clip overflows its window, move the following
  lines' starts in `beats.json` to fit the real clip lengths and run again. Cached lines cost
  nothing, and re-timing never needs a new approval.
- If it stops (over budget, or the script isn't approved), stop the row and tell the owner the
  number. **Never add `--max-spend` yourself.** Use it only after the owner OKs that amount in
  chat for that run.
- Re-render (captions retime from `vo.gen.ts`), mux per make-short Stage 4, then
  `python3 tools/studio.py stage DAY voice`.

### voice → final

- Run the suggest-sfx flow: library first, with the blended recipe and gains from `brand.md` §7.
  Music is optional; leave it out unless `brand.md` asks for it.
- For a genuine miss, add a generic recipe to `palette.json`, then dry-run and generate:
  `python3 tools/gen_sfx.py --within-budget --for shorts/<folder> --only <id,...> [--dry-run]`.
  If it's over budget, drop the cue if it's optional, or ask the owner. Never use `--force`.
- Mix with `mix_sfx.py`. Spawn the **frame-qa** agent on the finished mp4, with the voice-only
  cut for the loudness comparison. Fix until it passes, then:

```
python3 tools/studio.py stage DAY final --final shorts/<folder>/output/short-N-sfx-blended.mp4
python3 tools/studio.py meta DAY          # drafts publish.json: title = script.md's Title line (else the hook), under 60 characters
```

- Update the SFX catalog's `used_in`, as make-short says.
- **Autonomous mode:** save frame-qa's report on the final to `shorts/<folder>/qa-final.md`, run
  `python3 tools/studio.py meta DAY --auto`, and you're done; the autopilot uploads it.
- **Owner mode, Gate 2:** the owner watches the final and approves the title and description, on
  the board (`python3 tools/studio.py serve`, then Approve) or in chat.
- **Owner mode, Gate 3:** the owner publishes with the board's Schedule button. The guard blocks
  you from it.

## Hard rules

- Never delete and re-upload a published Short (`brand.md` §8); a weak one gets a new title in
  Studio (the owner's step) or a new Short.
- Never use `--approve` on a script, title or description, and never upload. In autonomous mode
  approve only through `--auto`, which checks the reviewers' verdicts; the upload is the
  autopilot's. Never write a reviewer's report yourself or edit its verdict line: save the
  agent's output exactly as it came back.
- Spend only through `--within-budget`. Anything else (`--max-spend`, `gen_sfx` without
  `--within-budget`, `gen_music`, image or clip generation) needs the owner's OK in chat for
  that run.
- Never edit the budgets in `studio.json`, a `spend.json`, a `script-approval.json`, the guard
  or `.claude/settings*.json`. The guard asks the owner about those; that prompt is not a way
  through.
- If the guard denies or asks something you didn't expect, stop and tell the owner. Don't route
  around it.
- Put the owner's taste notes in `brand.md` or the relevant skill, not only in memory. A fresh
  agent follows the repo.
- Never push. Commit when the owner asks, or at the end of an autonomous run as described in
  "Two modes". Run `cd remotion && npm run gen` first so the registry includes the new shots.

## Report at the end

One line per row you touched: **day · stage now · spend (voice x/650, sfx y/150) · what waits
on the owner** (script approval, watch + title, publish) or what stopped it. Then name the next
deadline (the soonest publish time whose row isn't final).
