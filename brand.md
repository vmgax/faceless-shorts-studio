# Brand: your channel's style contract

> Every skill and reviewer reads this file, so all your videos feel like one channel.
> Run `/setup-channel` in Claude Code to fill in §1 and restyle §2–§4 for your niche. The palette
> also lives in code in `remotion/src/brand.ts`: change one, change the other.

## 1. Identity & voice

<!-- setup:identity -->
- **Channel:** not set yet. Run `python3 setup.py`, then `/setup-channel`.
- **Niche:** not set yet.
- **Audience:** not set yet. Spelling, units and reference objects follow the audience.
<!-- /setup:identity -->
- **Subjects:** (3–5 kinds of video this channel makes)
- **Narration voice:** confident but friendly. Short declarative sentences, one idea per line. Lead
  with the surprising fact, then show why it's true. No hype, no clickbait, no "follow for more".
- **Human fingerprint.** YouTube's monetization rules exclude mass-produced, templated videos.
  Every Short here shares one pipeline, so each must carry choices that are recognizably yours:
  - **One opinion or light joke per script**, marked `(opinion)` in script.md's beat sheet. Any
    number, name, date or superlative inside it is still a claim and needs a source.
  - **A signature line** (optional): (a short phrase that opens your twist)
  - **A signature sound** (optional): (one library clip at 0.0 s)
- **Delivery:** voice id and settings live in `studio.json` `voice`. No time-stretching: size each
  line's window to its real clip. Pack lines 0.1–0.3 s apart. Skip the quiz beat when the hook
  already gives the answer away. Audition the hook line alone before re-voicing a whole Short.
- **Units:** (which system comes first for your audience)
- **Content guardrails:** facts are verified before scripting, with a source per number in
  `script.md`. No real logos, footage or likenesses you don't have the rights to.
  (Add topics your channel avoids.)

## 2. Color palette (exact hex)

| Role | Name | Hex | Use in video |
|---|---|---|---|
| **Primary accent** | indigo | `#6366F1` | key words, highlights, active state, progress |
| Secondary accent | violet | `#9b7cc4` | pairs with indigo in gradients, secondary emphasis |
| Success / positive | teal | `#4db8a8` | "free", confirms, checkmarks, positive callouts |
| Success alt | green | `#4ecdc4` | teal companion for gradients/success |
| Warn / attention | yellow | `#f5d76e` | highlight sweeps, "watch this", attention pops |
| Danger / contrast | pink | `#e8879f` | errors, "the hard/expensive way", negative contrast |
| Ink (text/dark) | ink | `#1a1a2e` | primary text on light; base dark bg |
| Muted text | muted | `#6b6b7b` | secondary text, captions |
| Surface (paper) | paper | `#fffef7` | light full-screen bg, cards |
| Surface 2 (cream) | cream | `#faf8f5` | alt light band |

**Dark UI / terminal scale** (GitHub-ink — for terminal & code mockups):
`#0d1117` (bg) · `#161b22` (panel) · `#30363d` (border) · `#8b949e` (dim text) · `#c9d1d9` (text).

**Signature gradient:** indigo → violet → teal (`#6366F1 → #9b7cc4 → #4db8a8`). Used for dividers and
full-screen animated backgrounds.

## 3. Typography (3-font system)

| Role | Font | Weights | Use |
|---|---|---|---|
| **Display / headlines** | **Space Grotesk** | 500 / 600 / 700 | titles, big statements, kickers |
| **Body / UI** | **Inter** | 400 / 500 / 600 | subtitles, labels, captions |
| **Code / mono** | **JetBrains Mono** | 400 / 500 / 700 | terminal mockups, code, stats, tech labels |

All three load from `@remotion/google-fonts` (see `remotion/src/fonts.ts`) — nothing to install.
Headlines tight tracking; body normal; mono for anything literally code/terminal/numbers.

## 4. Shape & depth

- **Radius:** ~14px (cards/panels), pills fully rounded. Terminal/code windows: ~10px with a title bar.
- **Depth:** soft shadows (e.g. `0 8px 32px rgba(0,0,0,.10)`), 1px light borders. Airy.
- **Never:** hard offset shadows (`4px 4px 0 #000`), 3px black borders, sticker/pop look.
- **Window chrome** (browser/terminal mockups): rounded panel, top bar with 3 traffic-light dots
  + a mono label; content on the dark ink scale.

## 5. Motion language: calm and smooth

- **Entrances:** fade + rise. `opacity 0→1`, `translateY 24px→0` over ~8 frames at 30 fps, ease-out.
  No overshoot, no bounce. **Exits:** fade + fall, a little faster.
- **Camera:** every held shot drifts a little (about 4%), so no shot is ever a still.
- **Emphasis:** an accent highlight on the key word. Scale pop max 1.03–1.06. Stagger 3–4 frames.
- **Shots:** a **new picture at least every 5 s**, and the **first new picture by 3.5 s**. A new
  picture is a new view, a cut, or a new subject filling the frame. A sign or caption changing does
  not count. Hard cuts are fine between sentences and on key words. Plan them in `beats.json`
  `shots` and run `python3 tools/shot_plan.py shorts/<folder>` before building.
- **The picture does what the voice says.** When the VO says something happens, it happens on screen
  at that word, big enough to see at phone size. A label naming the action doesn't count.

## 6. Delivery specs (shorts)

- **Canvas:** 1080×1920, **30 fps**, length per `studio.json` `duration_s` (28–35 s by default,
  about 75–95 words of VO).
- **Safe areas** (match `SAFE` in `remotion/src/lib/shorts.tsx`): top 150px, bottom 500px, right
  160px, left 60px. Captions centered at ~y1400, on a plate over any bright scene.
- **Frame 0 shows the surprise itself.** It is also the thumbnail. The visual fills at least half the
  frame between the safe areas, under **one** title of at most 6 words. No fade from black, nothing
  still animating in. The first word starts by 0.3 s.
  - **The stranger test:** would someone who has never heard of this channel keep watching past
    second 1, with the sound off?
- **Text load:** at most **two text blocks** on screen at once, captions included.
- **A number appears when the voice says it**, never earlier.
- **Loop:** the last frame returns to frame 0's composition.

## 7. Sound design: SFX

Calm, felt-not-heard. Choose each cue by its FUNCTION: motion (`whoosh-soft`), tension
(`riser-soft`), emphasis (`impact-soft`, `chime-reward`), snap (`ui-click-soft`). Recipes are in
`media/library/sfx/palette.json`; generate the ones you need with your own ElevenLabs key.

- **Under the voice, always.** Silence is part of the mix. Decorative cues are `"optional": true`.
- **Layer only the 2–3 hero moments.** Sync to the visual beat and the exact word.
- **No static or glitch textures under narration.** They read as noise.
- **Levels and blend.** Put this in the `render` block of every `sfx-plan.json`:
  ```json
  "duck": true,
  "blend": {"eq": [60, 9000], "space": -9, "space_s": 0.9,
            "duck": {"threshold": 0.08, "ratio": 2.5, "attack": 40, "release": 450, "makeup": 1},
            "bed": -27}
  ```
  Targets under the speech median: whooshes about −10 dB, hits −8 dB, hero moments −4 to −5 dB, the
  final payoff −11 dB. The whole mix stays within ~0.5 LU of the voice-only cut.

  | Cue | Starting `gain_db` |
  |---|---|
  | `whoosh-soft` | −6 to −8 |
  | `whoosh-wind` | −1.5; −4.5 into the payoff |
  | `impact-soft` (hero / final payoff) | −7.5 / −9 |
  | `impact-deep-soft` | −3 |
  | `pop-reveal` | +3.5 |
- **Licensing:** ElevenLabs' terms let you use generated sounds inside your videos, not pass the
  files on as a sound library. That's why this repo ships recipes and keeps clips out of git.

## 8. Titles, search and descriptions

- **Pick the exact search phrase first**, the words a curious person would type, and check it in
  YouTube's search suggestions. Write it in script.md's Production notes as `Search phrase: ...`.
- **The title holds the phrase**, under 60 characters and literally true. The voiceover says it in
  the first two lines, and the description's first sentence repeats it.
- Hashtags barely matter: keep the ones in `studio.json`.
- **Don't delete and re-upload a weak Short.** Retitle it, or make a new one.
