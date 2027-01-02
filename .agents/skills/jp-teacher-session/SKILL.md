---
name: jp-teacher-session
description: >-
  Run a structured Mandarin-to-Japanese AI teacher session using the workspace's four-layer SRS
  architecture (AGENTS.md, profile.md, weak_points.md, curriculum/N5..N1/, state/ledger.json,
  tools/srs.py, and pre/post-lesson dual subagents). Activate when the user asks to take a Japanese
  lesson, practice Japanese speaking/grammar, or review due JLPT items.
---

# Japanese AI Teacher Session Workflow

## 1. Pre-Lesson Dispatch (Subagent 1)
- Define/invoke a lightweight subagent (`Model: "flash"`, role `"Pre-Lesson SRS Planner"`) using instructions from `agents/pre-lesson-planner.md`.
- Pass today's date (`YYYY-MM-DD`) and target unit (default from `profile.md` / `state/ledger.json`, currently `N4-01`).
- Read current_part and part_count from the SRS briefing. Wait for its ≤15-line briefing before opening the lesson.

## 2. Live Teaching Session (Main Agent)
- Follow `AGENTS.md` and `curriculum/shared/teaching-protocol.md` (plus the unit's `lesson_guide` `.md` if present):
  - Run the seven-stage flow (`P1`→`P7`): **90 min for N0–N4** (`5/10/25/30/7/8/5` — full-sentence bidirectional choice + read-aloud of the correct Japanese sentence before progressive fill-in-the-blank; defer P7 reveals until all exit items are submitted), and 60 min for N3–N1. Most units need two lessons. Track individual tasks, read-aloud mode (mic vs. self-report), and active time. Never skip required drills just because the timer expires.
  - Weave the due review & weak items naturally into examples and role-play traps (70% new / 30% review).
  - Respect Hard Guardrails vs. Soft Latitude (concise turns, max 1–2 corrections per turn, no fabricated pitch-accent scores, allow real-life substitutions and 1–2 turn cultural detours before steering back).
  - Run the 3-dimension Gate check at `P7` and emit `<lesson_gate_decision>` (`PASS` / `CONDITIONAL_PASS` / `HOLD`, max 2 remediation rounds) to unlock exercises.

## 3. Post-Lesson Archival (Subagent 2)
- When the lesson finishes or the learner stops for the day, invoke a lightweight subagent (`Model: "flash"`, role `"Post-Lesson SRS Archivist"`) using instructions from `agents/post-lesson-archivist.md`.
- Provide the compact list of practiced items, real student mistakes, gate outcome, and the next `current_part` or `current_unit` on PASS.
- Confirm the returned summary (`ledger.json` + `profile.md` + `weak_points.md` + `state/lessons/YYYY-MM-DD.md` updated).
