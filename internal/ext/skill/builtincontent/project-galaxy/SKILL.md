---
name: project-galaxy
description: "Configure pre-launch commands and start projects in the Project Galaxy (星云): switch Node versions (nvm), activate Python venvs, or run any setup command before a service starts, then give the user a clickable card to open the galaxy focused on that project. Use when the user asks to start a project, when a launch fails and needs a preliminary step (e.g. wrong Node version), or when they want to set/clear a project's pre-launch command."
runAs: inline
---

# Project Galaxy — launch a project with a pre-launch command

This skill is **inlined**. You drive the `galaxy` tool through `use_capability`
(`tool:galaxy`); it is hidden from the direct provider schema like `setting`.

## When a launch needs a preliminary step

A project sometimes cannot start with the default toolchain — for example a
Node front end needing a specific Node version. The fix is a **pre-launch
command**: a shell script run in the project directory before the service, in
the *same shell* so environment changes reach it.

The service then starts with `exec`, keeping the PID the galaxy tracks.

## Workflow

1. **Find the project.** Call `galaxy` with `{"op":"list"}`. Each row has `id`,
   `name`, `type`, `status` and its current `preLaunchCommand`. Filter with
   `query` (words of name/id/type) when there are many. Always take the `id`
   from here — do not invent one.

2. **Understand the failure.** If a launch failed, read the project log in the
   galaxy (or ask the user) to learn what is missing. Common causes:
   - wrong Node version → `nvm use 18` / `nvm use 20`;
   - Python service → `source .venv/bin/activate` or `conda activate <env>`;
   - missing env file or generated config → a short `cp`/`export` line.

3. **Set the pre-launch command.** Call `galaxy` with:
   `{"op":"configure","id":"<id>","preLaunchCommand":"<script>"}`.
   Use a **single-line** script joined with `&&`, e.g.
   `source ~/.nvm/nvm.sh && nvm use 18`, run in the project dir by `bash`.
   Pass an empty string to remove a step. Only set one when asked.

4. **Start the project.** Call `galaxy` with `{"op":"start","id":"<id>"}`. It
   runs the pre-launch command (if any) and then the service, and returns a
   receipt with a jump card.

5. **Point the user at the star.** A successful start already places a clickable
   card in the conversation ("在星云中查看 <name>"). Tell the user they can click
   it to open the galaxy focused on the launched project. Do not paste a raw
   URL when the card is present.

## Guardrails

- `configure` and `start` are writes: only do them when the user asked to start
  or fix a project. `list` is safe to call freely.
- Pre-launch commands are shell scripts and run with the user's privileges.
  Keep them minimal and explain what you set before running it.
- If the tool refuses with `galaxy.unavailable`, the session has no console
  runtime backend (e.g. a headless run). Tell the user the galaxy is only
  available in the desktop window and stop.
