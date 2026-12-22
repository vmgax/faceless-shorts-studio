# Autopilot (optional, macOS only)

The autopilot makes and publishes Shorts at night **with nobody watching**. Make at least a few Shorts in
owner mode first. You're responsible for everything your channel publishes.

What a night does: runs Claude Code on the days that are due, spends inside your per-Short budgets, uploads
videos that passed the reviewers, reads your stats, and commits the work locally.

1. Connect YouTube (`docs/setup-youtube.md`) and check `python3 tools/studio.py status`.
2. Set a start date: `python3 tools/studio.py start YYYY-MM-DD`.
3. In `studio.json`, set `autonomy.enabled` to `true`.
4. Preview: `python3 tools/autopilot.py run --dry-run`.
5. Install the two daily jobs, in your Mac's local time:
   `python3 tools/autopilot.py install --hour 21 --upload-hour 5`. Pick an upload hour at least an hour before
   your publish time.

**Stop it:** `python3 tools/autopilot.py uninstall`, or set `autonomy.enabled` to `false`. To veto one video,
set it to Private in YouTube Studio before its publish time.

**Backups:** `autonomy.push_to_github` is off. If you turn it on, `origin` must be your own **private** repo;
otherwise your scripts and stats become public.

It uses your Claude plan's limits, and your Mac must be on, awake and online. Set it up for one channel per Mac.
