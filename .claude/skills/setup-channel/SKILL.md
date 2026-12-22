---
name: setup-channel
description: First-run setup for a new channel. Interviews the owner about their niche, then fills in brand.md, brand.ts and IDEAS.md, and seeds the batch tracker. Use when the owner says "set up my channel", "change my niche", "/setup-channel", or when studio.json channel.niche is empty.
---

# setup-channel

Turn this repo into the owner's own channel. Spend nothing: no paid tool runs here.

1. **Check the basics.** Run `python3 setup.py --check`. It never prints key values. If the channel
   details or keys are missing, ask the owner to run `python3 setup.py` in their own terminal, then
   continue. **Never ask for an API key, password or client file in chat, and never read `.env` or
   `.secrets/`.**
2. **Interview**, one short round of questions, with a suggestion for each: the niche and the 3-5 kinds
   of video; who watches (country, language, units); the tone; the look (keep the default, or
   describe one); topics to avoid; an optional signature line. Read what `studio.json` already has
   and don't ask for it again.
3. **Challenge a weak niche.** The test: if you drew it on a whiteboard, would the drawing carry the
   video? If the niche needs real footage or faces, say so and suggest a nearby angle that works.
   For health, money or legal topics, say that stricter sourcing is needed. For a children's
   audience, `made_for_kids` must be set correctly.
4. **Write `brand.md`:** fill in §1, and restyle §2-§4 if they chose a new look. Keep the section
   numbers and the names of the rules, because the reviewers look them up. Mirror colors in the
   `COLORS` block of `remotion/src/brand.ts`, keeping the key names. Check text contrast is at least 4.5:1.
5. **Write `IDEAS.md`:** 12 ideas in its table, across 3-4 types. Each needs a hook that breaks an
   assumption and claims that can be checked. They're unverified until the fact-checker runs: say so.
6. **Seed `batch-tracker.csv`** with the first 5 ideas the owner picks, all at stage `idea`. Keep the
   header. Set `day`, `type`, `idea_no`, `working_title`, `stage`.
7. **Set `tags` and `hashtags`** in `studio.json` (the guard asks the owner; that's expected). Leave
   `autonomy` off and `budgets` as they are.
8. **Finish** with `python3 tools/studio.py status`, then tell them the next step: "make day 1", which
   runs `/produce-batch 1` and stops for their approval of the script before any money is spent.
