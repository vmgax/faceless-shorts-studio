# CLAUDE.md: faceless-shorts-studio

A **faceless-shorts factory** driven by Claude Code. Three production tracks, one repo — the
right skill is picked automatically from the request:

| The user asks for… | Skill | Pixels come from | Projects live in |
|---|---|---|---|
| "make a short about X" (default) | `/make-short` | 100% TSX (Remotion animation) | `shorts/short-N-<niche>/` |
| "make an AI video short", "blue-man video" | `/make-ai-short` | a fal video model (locked recurring character) | `ai-shorts/<series>/` |
| "vox style / documentary / explainer short" | `/make-vox` | layered paper-collage (AI images + cutouts) | `vox-shorts/vox-N-<topic>/` |

All three share the same backbone: a `beats.json` contract, ElevenLabs voice with word-exact
captions (`gen_voice.py`), frame-by-frame QA at phone scale, library-first SFX (`/suggest-sfx`),
optional music bed, seamless frame-0==last-frame loops, no CTA outros. TSX crash rules live in
`/vidtsx-2d-generator`.

**First run:** if `studio.json` `channel.niche` is empty, the channel isn't set up. Tell the user to run
`python3 setup.py` in their own terminal (keys never go in chat), then run `/setup-channel`.

## Layout

```
tools/            Python tools: gen_voice, gen_sfx, gen_music, mix_sfx, mix_music, gen_chords,
                  gen_image, gen_clip, bakeoff_clip, cutout, capture_web, shot_plan,
                  motion_check (stills/snaps/hitches in a finished mp4, report-only),
                  watch_video (Gemini watches a finished mp4 with sound; advisory, for frame-qa)
remotion/         the Remotion project — src/lib/ (shared + niche kits incl. collage.tsx and
                  shots3d.tsx, the 3D camera views + speed effects),
                  src/shots/{short-N, ai-N, vox-N}/
media/            Remotion's public root: library/ (reusable: sfx, music, logos)
                  + projects/<proj>/ (media for ONE video — incl. committed AI clips & layers)
shorts/           TSX shorts: script.md, beats.json, sfx-plan.json each
ai-shorts/        generative shorts: + character.json (LOCKED reference), shot sidecars, IDEAS.md
vox-shorts/       collage shorts: + DESIGN.md (the visual language — read before any vox work)
brand.md          the style contract every skill reads (palette, motion, safe areas, SFX taste)
IDEAS.md          the TSX-shorts idea bank + niche ranking
.claude/skills/   make-short, make-ai-short, make-vox, vidtsx-2d-generator, suggest-sfx,
                  produce-batch (the batch coordinator), setup-channel (first-run niche setup)
.claude/agents/   hook-check, fact-checker, frame-qa (fresh-context reviewers produce-batch spawns)
```

## Conventions (hard rules)

- **Run everything from the repo root.** Tools resolve engine paths (media/library, catalogs)
  against their own location, but project paths (`shorts/...`) against the CWD.
- **Python:** any Python 3.10+ — the core pipeline is stdlib-only. Only vox layer production
  needs extras: `pip install pillow rembg` (cutout.py) and `pip install playwright &&
  playwright install chromium` (capture_web.py). `ffmpeg`/`ffprobe` and `node`/`npx` on PATH.
- **API keys** live in `.env` at the repo root (copy `.env.example`). Never commit `.env`.
  ELEVENLABS_API_KEY = voice/SFX/music · FAL_KEY = AI clips + images · GEMINI_API_KEY = images + the frame-qa watch pass.
- **Registry is generated:** `frames.mjs <ShotId>` and `render-all.mjs <ShotId>` bundle only
  the shots named, found straight from `src/shots/`. They need no `npm run gen`, and another
  short's half-written file can't break them. Run `cd remotion && npm run gen` before Remotion
  Studio, before a full `render-all` (no ids), and before committing (the registry is committed).
- **Building shorts in parallel:** several shorts can be built at once in this one checkout,
  one worker per short. A worker writes only its own short's files (`shorts/short-N-*/`,
  `remotion/src/shots/short-N/`, `media/projects/short-N-*/`) and renders only its own shot
  id. Shared things are done by one coordinator, one at a time: `remotion/src/lib/` kits,
  `brand.md`, `media/library/` and its catalogs (so new SFX too), `batch-tracker.csv`,
  `npm run gen`, git. A worker that needs a kit change builds the piece inside its own shot
  folder, and the coordinator moves it into `lib/` afterwards. Only the visuals (scene, frame
  QA, render) are worth running in parallel. Script, voice, SFX and mixing take seconds to
  minutes, so they stay serial. Each one-shot bundle keeps a webpack cache of about 145 MB in
  `remotion/node_modules/.cache/webpack/`, which is safe to delete at any time.
- **Media rules:** `media/library/` is for CROSS-VIDEO reusable assets only (each with a
  catalog). Anything generated FOR ONE video (story frames, AI clips, collage layers) goes in
  `media/projects/<proj>/`, referenced as `staticFile('projects/<proj>/x')`. Reuse before you
  generate — check the catalogs first.
- **Committed vs gitignored media:** AI-generated clips and collage layers in
  `media/projects/` ARE committed (paid, non-reproducible pixels). `*/voice/` and `*/output/`
  are gitignored everywhere (regenerable); `ai-shorts/*/shots/*.mp4` working copies too — the
  canonical clip lives in `media/projects/<name>/`.
- **Costs (ai-shorts only):** state the derived generation cost BEFORE spending it, and never
  regenerate a locked character from text (see /make-ai-short's iron rules).
- **QA is not optional:** render frames at phone scale and READ them before any full render.

## Studio (track → approve → schedule)

`batch-tracker.csv` is the single source of truth: one row per Short, with a `stage`: idea → script →
visuals → voice → final → scheduled → live → measured. Channel settings are in `studio.json`.

```
python3 tools/studio.py status                 # the board in the terminal
python3 tools/studio.py serve                  # the board in a browser, with Approve + Schedule buttons
python3 tools/studio.py script DAY [--approve] # the VO lines + budget; --approve is the owner's step
python3 tools/studio.py stage DAY final --final shorts/<folder>/output/<file>.mp4
python3 tools/studio.py meta DAY               # draft the title and description
python3 tools/studio.py start YYYY-MM-DD       # local date of batch day 1
python3 tools/studio.py schedule               # dry run; the owner adds --go to upload
python3 tools/studio.py metrics                # views + Analytics into the tracker
python3 tools/youtube.py auth                  # one-time Google sign-in (docs/setup-youtube.md)
python3 -m unittest discover -s tests          # tests against a fake Google server
```

Hard rules:
- **Owner mode is the default** (`studio.json` `autonomy.enabled: false`). Only the owner approves
  scripts, titles and descriptions, in chat or on the board, never on their behalf. Only the owner
  publishes. Changing any VO wording un-approves the script.
- **Autonomous mode** is the owner's switch, never Claude's. When on, the reviewers' PASS verdicts
  approve (`--auto`) and `tools/autopilot.py` uploads. Never write or edit a reviewer's verdict.
  See `docs/autopilot.md`.
- **Claude never uploads.** The guard hook (`.claude/hooks/guard.py`) denies `schedule --go` and
  `autopilot.py run`. It asks the owner before approvals, spending over budget, and edits to
  `studio.json`, spend logs, the guard or `.claude/settings*.json`. Don't route around it.
- **Budgets per Short** are in `studio.json` `budgets`. `gen_voice.py --within-budget` bills only the
  approved VO text; over budget it stops before any API call. Paid calls are logged in `spend.json`.
- **Reviewers** in `.claude/agents/` start with fresh context: `hook-check` (the opening),
  `fact-checker` (every script), `frame-qa` (frames and the finished mp4).
- Uploads go up **private** with a publish time. A row with a `youtube_video_id` is never uploaded
  again. `CHECK-STUDIO` means the connection broke mid-upload: look in YouTube Studio first.
- `.env` and `.secrets/` hold keys and sign-ins. They're gitignored, and never go in chat.
