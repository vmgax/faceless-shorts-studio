# short-13 · Aviation — "The First Plane Flight Was Shorter Than This"

The aviation channel's first short (AVIATION-IDEAS #6). New niche lib: `lib/aero.tsx`, with
house-livery aircraft silhouettes drawn to true scale from real dimensions, plus blueprint-style
dimension lines. #7 (A380), #9 (helicopter), #10 (Beluga) and #14 (Stratolaunch) reuse it.

**The idea.** The Wright brothers' first flight covered 120 ft. A 747's wings span 211 ft. Lay
the whole first flight along the wing and it fits with 91 ft to spare, and the first jumbo jet
flew only 65 years later.

---

## Facts (verified 2026-12-12)

| claim | value | source |
|---|---|---|
| First powered flight: date, pilot | 17 Dec 1903, Orville Wright | Smithsonian NASM (si.edu/newsdesk/snapshot/wright-brothers-flight); NPS (nps.gov/articles/firstflight.htm); NASA (nasa.gov/history/120-years-ago-the-first-powered-flight-at-kitty-hawk) |
| …distance and duration | **120 ft (36.6 m), 12 s** | same three |
| …flown into a strong headwind | ~20–27 mph wind | NPS |
| 747-400 wingspan | **211 ft 5 in (64.4 m)** | aerospaceweb.org/aircraft/jetliner/b747; SKYbrary B744 |
| original 747 (-100/-200/-300/SP) wingspan | 195 ft 8 in (59.6 m): still longer than the flight | aerospaceweb.org (same page) |
| 747 first flight | **9 Feb 1969**, Paine Field, Everett | historylink.org/file/1181; thisdayinaviation.com/9-february-1969 |
| gap | Dec 1903 → Feb 1969 = **65 years** (and 54 days) | computed |
| room to spare | 211 − 120 = **91 ft** · 64.4 − 36.6 = **27.8 m** | computed in the composition |

**Units.** The VO uses feet because both source numbers are feet-native (the Wrights measured
120 ft; Boeing specs the span in feet). The screen shows both: `120 FT · 36.6 M`.

**Words kept out of the VO.** "747" is on screen but never spoken. The narration says "jumbo
jet", so the voice can't mispronounce the model number.

**Accuracy notes.**
- The hook says "first *airplane* flight", not "first flight": balloons flew in 1783
  (AVIATION-IDEAS #16).
- "One lifetime": someone born the day of the Wright flight would have been 65 when the 747
  first flew. The phrase is rhetorical framing, not a claim about Orville (who died in 1948).
- Aircraft are drawn to true scale in the house livery. The jumbo is drawn to 747-400 dimensions
  with no Boeing marks or airline livery.

---

## Beat sheet (v2 timings shown; the paid-plan take runs 28.5 s and every cue re-times from its word map)

| time | on screen | VO |
|---|---|---|
| **0.0–4.3 · HOOK** | Frame 0 fully composed: a true-scale jumbo jet seen from above, house livery. Above it, two blueprint dimension lines start at the left wingtip: the white **wingspan, 211 FT · 64.4 M**, and the amber **first flight, 120 FT · 36.6 M**, with the tiny Wright Flyer (also true scale) at its end. Title: THE FIRST PLANE FLIGHT / WAS SHORTER THAN THIS. | "The first airplane flight ever was shorter than a jumbo jet's wings." |
| **4.3–13.4 · SETUP** | **The rewind.** The jumbo ghosts out, the wingspan line retracts, and the amber path un-draws back to the start. The camera pushes in on the left. Kicker DEC 17, 1903. Headwind streaks blow toward the Flyer. On "Twelve seconds" it flies left to right, drawing the amber path, while a mono clock counts 0 → 12.0 s. It lands on "lands", and the distance counts to 120 FT on "a hundred and twenty feet". | "December 17, 1903. Orville Wright takes off into a strong headwind." · "Twelve seconds later, he lands. A hundred and twenty feet." |
| **13.4–20.9 · REVEAL** | The question is the turn, with no pause card: the hook already gave the answer away, so a quiz only stalled. The camera eases back out, and on "jumbo" the jet returns at full strength. The white wingspan dimension line draws tip to tip as its label counts up to **211 FT · 64.4 M** on "two hundred and eleven". Then the amber flight glows inside it and the leftover span lights up: **+91 FT TO SPARE**. A footnote notes that even the original 747 spanned 196 ft. | "A jumbo jet's wings? Two hundred and eleven feet, tip to tip." · "His whole flight fits inside that span, with room to spare." |
| **20.9–27.4 · TWIST** | A timeline card: the Flyer at 1903, the jumbo at 1969, and the line between them drawing on "sixty-five years" with **65 YEARS** in amber. Then "12 SECONDS → JUMBO JET". | "And here's the wild part." · "The first jumbo jet flew just sixty-five years later." · "One lifetime. From twelve seconds to this." |
| **27.4–29.5 · LOOP** | The card fades on "this" to reveal the full jet. The title and both dimension lines settle back → **last frame == frame 0**. | (none; no CTA) |

**VO:** 8 lines, 75 words, packed with 0.1–0.3 s between lines; speech ends at 27.75 s.

---

## Production notes

- **True scale is the argument.** Both aircraft come from real dimensions in meters through ONE
  px/m constant, so the two dimension lines are honest: the screen can't overstate the gap.
- **The rewind earns the loop** (short-10/11/12's trick). Frame 0 is the reveal's end state.
  The setup un-draws it, the reveal rebuilds it, and the loop closes for free.
- **Cues are computed from the VO word times** (`cue(line, word)` in the shot), so after
  `gen_voice.py` writes real timings every animation re-syncs itself. Nothing is hand-retimed.
- **Voice (2026-12-12):** ElevenLabs "Liam", one paid run of 465 characters. Line 1
  ("December 17, 1903…") came back at 6.04 s, which would have needed a 1.30× squeeze, so the
  following lines were re-spaced and re-fitted from the cached clips at no extra cost. Every line
  now plays at tempo 1.00, and the last word lands at 35.4 s of 37.
- **Paid-plan take (2026-12-13):** all 8 lines re-recorded on the ElevenLabs Starter plan with the
  same settings, so the published voice is commercially licensed. 28.5 s. The 3 generated SFX were
  regenerated too (radio-click trimmed to its first click). Free-tier copies in output/freetier/:
  comparison only, never publish.
- **Voice v2 (2026-12-13):** the owner found v1 too plain and too slow. The hook was auditioned
  two ways (v2 expressive vs eleven_v3 `[excited]`) and v2 expressive was picked by ear. Settings:
  `--stability 0.3 --style 0.65 --max-pause 0.3`. The quiz line was cut, the hook take reused,
  and 7 lines billed (365 characters). `--max-pause` cuts ElevenLabs' ~0.7 s sentence pauses to
  0.3 s locally (no API). The lines sit 0.1–0.3 s apart. The v1 cut is kept as
  `remotion/out/Short13FirstFlight-voiced-v1.mp4`.
- **Mixed projections on purpose.** The jumbo is a top view (that's where wingspan lives) and the
  Flyer a side view icon (a biplane is unreadable from above). Both use the same px/m.
