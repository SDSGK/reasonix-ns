"use strict";
const fs = require("node:fs");
const path = require("node:path");

const CRASH_DIR = "crash";
const MARKER = "unexpected-host-exit.json";
const CRASH_FILE = /^host-.*\.log$/;
const TAIL_BYTES = 8192;
const TAIL_LINES = 30;

const crashDir = (logsDir) => path.join(logsDir, CRASH_DIR);
const markerFile = (userData) => path.join(userData, MARKER);

// Only a file written during this launch can belong to this death.
function newestCrashFile(dir, startedAt) {
  let best = null;
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {}
  for (const name of names) {
    if (!CRASH_FILE.test(name)) continue;
    try {
      const at = fs.statSync(path.join(dir, name)).mtimeMs;
      if (at >= startedAt && (!best || at > best.at)) best = { name, at };
    } catch {}
  }
  return best?.name ?? "";
}

function tailOf(file) {
  try {
    const fd = fs.openSync(file, "r");
    try {
      const size = fs.fstatSync(fd).size;
      const len = Math.min(size, TAIL_BYTES);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      return buf.toString("utf8").split(/\r?\n/).filter((l) => l.trim() !== "").slice(-TAIL_LINES).join("\n");
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return "";
  }
}

// recordHostExit is for a kernel that died after its handshake without the
// shell asking it to: the cause goes to shell.log, and a marker waits for the
// next launch to tell the person.
function recordHostExit({ logs, userData, code, signal, startedAt, now = () => new Date() }) {
  const dir = crashDir(logs.dir);
  const crashFile = newestCrashFile(dir, startedAt);
  logs.shell.line(`host: died code=${code} signal=${signal} crash=${crashFile || "(none)"}`);
  const tail = crashFile ? tailOf(path.join(dir, crashFile)) : "";
  if (tail) logs.shell.line(`host: last output of ${crashFile}:\n${tail}`);
  try {
    fs.writeFileSync(markerFile(userData), JSON.stringify({ at: now().toISOString(), code, signal, crashFile }), { mode: 0o600 });
  } catch {}
}

function pendingHostExit(userData) {
  try {
    const seen = JSON.parse(fs.readFileSync(markerFile(userData), "utf8"));
    return seen && typeof seen === "object" ? seen : null;
  } catch {
    return null;
  }
}

function clearHostExit(userData) {
  try {
    fs.rmSync(markerFile(userData), { force: true });
  } catch {}
}

function hostExitNotice(locale, exit, logsDir) {
  const zh = String(locale).toLowerCase().startsWith("zh");
  const how = exit?.signal ? `signal ${exit.signal}` : `code ${exit?.code}`;
  if (zh) {
    return {
      message: "上次运行时内核异常退出了",
      ok: "知道了",
      detail: `内核进程在上次使用中途停止（${exit?.signal ? `信号 ${exit.signal}` : `退出码 ${exit?.code}`}）。会话记录不受影响。反馈问题时请附上这个目录里的 shell.log、host.log 和 crash 文件夹：\n\n${logsDir}`,
    };
  }
  return {
    message: "The kernel exited unexpectedly last time",
    ok: "OK",
    detail: `The kernel process stopped partway through the last session (${how}). Your sessions are not affected. When reporting a problem, attach shell.log, host.log and the crash folder from:\n\n${logsDir}`,
  };
}

// The galaxy's GET /console/projects answers with a ProjectsView. Only a
// project that the kernel reported as running or starting has a detached
// process group and a process.json worth keeping or stopping on exit.
const ACTIVE_PROJECT_STATES = new Set(["running", "starting"]);

function activeProjects(view) {
  const list = Array.isArray(view) ? view : Array.isArray(view?.projects) ? view.projects : [];
  return list.filter(
    (p) => p && typeof p.id === "string" && p.id !== "" && ACTIVE_PROJECT_STATES.has(String(p.status?.state || "")),
  );
}

// exitWithProjectsText is the close/quit question when the galaxy has live
// projects. "Keep it open" is first so Escape and the default answer never
// take down a project; the second button is the literal "close the window,
// keep the projects running" choice.
function exitWithProjectsText(locale, projects, jobs = 0) {
  const zh = String(locale || "").toLowerCase().startsWith("zh");
  const count = Number(projects) || 0;
  const work = Number(jobs) || 0;
  if (zh) {
    return {
      message: `星云中还有 ${count} 个正在运行的项目`,
      detail:
        `关掉窗口可以保持这些项目在后台继续运行（不清理进程组、保留 process.json，重开软件后仍能接管与回收）；也可以一并关闭它们。` +
        (work > 0 ? `\n\n另外还有 ${work} 个任务在跑，关闭窗口后它们会变成「状态不明」。` : ""),
      cancel: "先不关",
      keep: "关掉窗口保持项目启动",
      stop: "关闭项目并退出",
    };
  }
  return {
    message: `${count} project(s) are still running in the galaxy`,
    detail:
      `Closing the window can leave these projects running in the background (process groups and process.json stay untouched, and reopening the app takes them over); or stop them as well.` +
      (work > 0 ? `\n\n${work} other job(s) are still running and would turn into "state unknown" if the window closes.` : ""),
    cancel: "Keep it open",
    keep: "Close window, keep projects running",
    stop: "Stop projects and quit",
  };
}

// kernelStopText is asked after the kernel has already gone. The checkbox
// defaults to keeping projects: a stopped kernel is no reason to kill services
// that were launched detached and are still serving their ports.
function kernelStopText(locale, how, projects) {
  const zh = String(locale || "").toLowerCase().startsWith("zh");
  const count = Number(projects) || 0;
  if (zh) {
    return {
      message: "内核已停止",
      detail: count > 0
        ? `内核进程已退出（${how}），需要重新启动软件才能继续使用。星云中还有 ${count} 个正在运行的项目，默认保持它们运行；取消勾选「保持项目运行」会一并关闭它们。会话记录不受影响。`
        : `内核进程已退出（${how}），需要重新启动软件才能继续使用。会话记录不受影响。`,
      restart: "重新启动",
      quit: "退出",
      keep: "保持项目运行",
    };
  }
  return {
    message: "The kernel has stopped",
    detail: count > 0
      ? `The kernel process exited (${how}). Restart the app to continue. ${count} project(s) are still running in the galaxy and stay running by default; clear "Keep projects running" to stop them too. Your sessions are not affected.`
      : `The kernel process exited (${how}). Restart the app to continue. Your sessions are not affected.`,
    restart: "Restart",
    quit: "Quit",
    keep: "Keep projects running",
  };
}

module.exports = {
  crashDir, recordHostExit, pendingHostExit, clearHostExit, hostExitNotice,
  activeProjects, exitWithProjectsText, kernelStopText,
};
