---
name: project-galaxy
description: "Start and recall projects in the Project Galaxy (星云). ALWAYS use this instead of a terminal command when the user asks to start/run/launch a project, open a dev server, or 启动项目 — the galaxy owns the process so it can be recalled, shows its live port/PID, and gives the user a click card. Also configures pre-launch commands (nvm, venv, env) when a launch needs a preliminary step. Use whenever the user wants a project running or stopped."
runAs: inline
---

# Project Galaxy — start projects so they stay in the galaxy

This skill is **inlined**. You drive the `galaxy` tool through `use_capability`
(`tool:galaxy`); it is hidden from the direct provider schema like `setting`.

## Starting a project? Use the galaxy, not the terminal

When the user asks to start, run or launch a project, open a dev server, or
says 启动项目, do **not** run `npm run dev`, `go run`, `pnpm dev` or any dev
server in `bash`. Start it here with `op=start`. A terminal-launched server is
invisible to the galaxy: the user cannot recall it from the star map, its port
and PID never appear on the star, and no jump card is produced. A galaxy start
owns the process, so it can be recalled cleanly and gives the user a card to
open the focused star. The only time a terminal command is appropriate here is
a one-off diagnostic — not the actual launch.

## When a launch needs a preliminary step

A project sometimes cannot start with the default toolchain — for example a
Node front end needing a specific Node version. The fix is a **pre-launch
command**: a shell script run in the project directory before the service, in
the *same shell* so environment changes reach it.

The service then starts with `exec`, keeping the PID the galaxy tracks.

## Workflow

1. **Find the project.** Call `galaxy` with `{"op":"list"}`. Each row has `id`,
   `name`, `type`, `status`, its current `preLaunchCommand` and `runScripts`
   (the package.json dev/start/serve scripts). Filter with `query` (words of
   name/id/type) when there are many. Always take the `id` from here — do not
   invent one. If `runScripts` has more than one entry, the project has several
   environments (dev / test / prod); choose from the conversation context and
   ask the person if it is unclear.

2. **Understand the failure.** If a launch failed, read the project log in the
   galaxy (or ask the user) to learn what is missing. Common causes:
   - wrong Node version → `nvm use 18` / `nvm use 20`;
   - Python service → `source .venv/bin/activate` or `conda activate <env>`;
   - missing env file or generated config → a short `cp`/`export` line.

3. **Configure the project if needed.** Call `galaxy` with
   `{"op":"configure","id":"<id>", ...}` to set any of:
   - `preLaunchCommand`: a **single-line** script joined with `&&`, e.g.
     `source ~/.nvm/nvm.sh && nvm use 18`, run in the project dir by `bash`.
     Pass an empty string to remove a step.
   - `mode`: how the service starts — use `web` for Node/Vite/front-end,
     `boot`/`tomcat` for Java. Fix this when a project has no runnable entry.
   - `port`: the listening port; pass 0 to clear the override.
   Only supply fields you actually want to change; others keep their value.
   If a project is missing from `op=list` or has a wrong type, configure it
   here before starting rather than starting it in the shell.

   To see how the person normally launches a project, call
   `{"op":"quick_list"}` — it returns their saved quick commands (name + step
   commands). Treat these as a hint for the right commands/port, then start
   through the galaxy. Do not run the steps yourself.

4. **Start the project.** Call `galaxy` with `{"op":"start","id":"<id>"}`. It
   runs the pre-launch command (if any) and then the service, and returns a
   receipt with a jump card. If the project has multiple `runScripts`, pass
   `"script":"<name>"` (e.g. `dev:test`) to start that environment; omit it for
   the default `dev`/`start` script.

5. **Point the user at the star.** A successful start already places a clickable
   card in the conversation ("在星云中查看 <name>"). Tell the user they can click
   it to open the galaxy focused on the launched project. Do not paste a raw
   URL when the card is present.

6. **Stopping a project.** Call `galaxy` with `{"op":"stop","id":"<id>"}`.
   Never stop a project by killing PIDs with `lsof` / `pkill` / `kill` in bash —
   a dev server leaves a chain of child processes (npm → node → vite) and a
   guessed PID misses them. The galaxy owns the whole chain and recalls it
   cleanly. Verify with `op=list` that the status changed if needed.

## Guardrails

- `configure`, `start` and `stop` are writes: only do them when the user asked
  to start, stop or fix a project. `list` and `quick_list` are safe to call freely.
- Pre-launch commands are shell scripts and run with the user's privileges.
  Keep them minimal and explain what you set before running it.
- If the tool refuses with `galaxy.unavailable`, the session has no console
  runtime backend (e.g. a headless run). Tell the user the galaxy is only
  available in the desktop window and stop.
