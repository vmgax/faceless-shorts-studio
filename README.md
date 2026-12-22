# faceless-shorts-studio

Run your own faceless YouTube Shorts channel with [Claude Code](https://claude.com/claude-code). You bring the
niche, your own ElevenLabs account and your own YouTube channel. The repo brings the workflow: scripts,
fact-checking, animation, voice, captions, sound, quality checks and scheduling.

## What you need

| | For | Cost |
|---|---|---|
| Claude Code | runs the whole workflow | paid Claude plan or API |
| ElevenLabs key | voice and sound effects | your plan; use a paid one for monetized videos |
| Node 18+, Python 3.10+, ffmpeg | rendering and mixing | free |
| Google Cloud project | scheduled uploads (optional) | free |
| Gemini key | AI images and a video watch check (optional) | pay as you go |
| fal.ai key | AI video clips (optional) | pay as you go |

Works on macOS and Linux. On Windows, use WSL. The nightly autopilot is macOS only.
Remotion is free for individuals and small teams; larger companies need
[a license](https://www.remotion.dev/docs/license).

## Set up

```bash
git clone https://github.com/vmgax/faceless-shorts-studio.git my-channel
cd my-channel
python3 setup.py      # checks your tools, asks about your channel, saves your keys privately
claude                # then type: /setup-channel
```

`/setup-channel` turns your niche into a style guide, 12 video ideas and a starting schedule. Then say
**"make day 1"**. Claude stops for your approval of the script before it spends anything on voice.

To upload from the studio, follow [docs/setup-youtube.md](docs/setup-youtube.md).

**Keep your channel private.** Your scripts, schedule and stats live in this folder. If you back it up to
GitHub, use a new private repo rather than a public fork.

## How a Short gets made

```
idea → script → hook check → fact check → YOU approve
     → animation → frame check → voice + captions → sound → final check → YOU approve and schedule
```

| Skill | What it does |
|---|---|
| `/setup-channel` | sets up your niche, look and ideas |
| `/produce-batch` | takes planned Shorts from idea to final |
| `/make-short` | builds one animated Short, all in code |
| `/make-ai-short` | builds one from AI video clips with a recurring character |
| `/make-vox` | builds one in a paper-collage documentary style |
| `/suggest-sfx` | adds sound effects |
| `/vidtsx-2d-generator` | animation rules that keep renders from failing |

Three reviewers check the work with fresh eyes: `hook-check`, `fact-checker` and `frame-qa`. A guard stops
Claude from uploading, and asks you before it goes over budget.

`python3 tools/studio.py serve` opens the board where you approve and schedule. There's also an optional
[nightly autopilot](docs/autopilot.md), off by default.

## Sound effects

The repo ships recipes, not audio files, because ElevenLabs' terms don't allow generated sounds to be passed
on as a library. Generate the ones you need with your key; add `--dry-run` first to preview:

```bash
python3 tools/gen_sfx.py --only whoosh-soft,impact-soft,pop-reveal --dry-run
```

## Examples

`shorts/` has 12 example productions, plus one AI-character short in `ai-shorts/` and one collage in
`vox-shorts/`. Browse the animations with `cd remotion && npm run gen && npm run studio`.

## Your responsibility

Check facts, follow YouTube's rules on repetitive and AI-made content, and only use material you have the rights
to. Nothing here guarantees views or income.

## Credits and license

MIT, see [LICENSE](LICENSE). Built on
[claude-faceless-shorts-creator](https://github.com/hassancs91/claude-faceless-shorts-creator) by Hasan Aboul
Hasan, who made the three video tracks, the core tools and all the example videos. This version adds the
studio board, reviewers, budgets, guard, YouTube scheduling, analytics, autopilot, 3D kit and guided setup.
