"use strict";
const { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeTheme, powerSaveBlocker, screen, session, shell } = require("electron");
const { relaunchForOzonePlatform } = require("./ozone");

// Before the instance lock: this process must hold nothing its relaunch needs.
if (relaunchForOzonePlatform(app, process)) return;
const fs = require("node:fs/promises");
const { existsSync } = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFile } = require("node:child_process");
const { start, shouldRetry, HANDSHAKE_TIMEOUT_MS } = require("./host");
const { startEmbedded, createQuitGate } = require("./cua");
const { showStarting } = require("./starting");
const { StudioHost } = require("./hostclient");
const { installTray } = require("./tray");
const { instanceID, profileFor } = require("./instance");
const { watchLauncher, consoleEcho } = require("./launcher");
const { installApplicationMenu, installContextMenu } = require("./menu");
const { textContextMenuHandler } = require("./textcontextmenu");
const { uiLanguage } = require("./uilang");
const { runningCount, quitWithRunningText } = require("./quitguard");
const { installFullScreenKey } = require("./fullscreen");
const { installReload } = require("./reload");
const { externalTarget } = require("./links");
const { reveal, revealWorkspace, revealLogs, openWorkspace, openFile } = require("./reveal");
const { appIcon } = require("./appicon");
const { setUnreadBadge } = require("./badge");
const layout = require("./layout");
const { folderAnswer } = require("./folderpanel");
const { offerCleanup } = require("./legacy");
const { stripPackageGrants, unpaintedWindowCause } = require("./packagegrants");
const { BrowserProtocol } = require("./browserprotocol");
const { BrowserViews } = require("./browserviews");
const { startBrowserRelay } = require("./browserrelay");
const { groundFor, themeSourceFor } = require("./ground");
const { loadPrefs, savePrefs, pageSleepAfterMs, prefsFile, registerPrefs } = require("./prefs");
const { PREF_KEY: SHORTCUT_PREF, createGlobalShortcut, registerGlobalShortcutIPC } = require("./globalshortcut");
const { stateFile, openWindow } = require("./windowstate");
const { accelerationOff, shouldDisableGpu, graphicsHandler } = require("./graphics");
const { processMemoryHandler } = require("./procmem");
const { captureHandler } = require("./capture");
const { createPowerGuard, keepsAwake } = require("./powerguard");
const { openLogs, redactArgv, failStartup } = require("./shelllog");
const { probeHost } = require("./hostprobe");
const { raise } = require("./raise");
const { keepCredential, restoreIfStale } = require("./credential");
const { actHandler } = require("./acts");
const { crashDir, recordHostExit, pendingHostExit, clearHostExit, hostExitNotice, activeProjects, exitWithProjectsText, kernelStopText } = require("./hostexit");

// A page in a minimized or fully covered window counts as hidden, and a hidden
// page drops the input the agent sends it: measured, its clicks never arrive and
// the protocol call does not even answer. The agent works while the person is in
// another app, so occlusion must not reach its pages. The cost is that this
// application's renderers keep running at full rate while nobody is looking.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

// Must match serve.TokenCookie and the path the kernel serves the page on. The
// page owns the root: its assets are relative, so a path the kernel does not
// serve them under loads the shell and none of its modules.
const TOKEN_COOKIE = "reasonix_token";
const PAGE_PATH = "/";
// Puts the lights' centre on the content line the chrome row draws its own
// controls on. AppKit takes the top edge and seats them a point above what is
// asked, so this is measured against the window rather than computed from it.
const LIGHTS = { x: 11, y: 20 };
const DEFAULT_SIZE = { width: 1440, height: 900 };
const MIN_SIZE = { width: 760, height: 480 };
const HOST_DRAIN_MS = 1000;
const RETRY_DELAY_MS = 1000;

const where = {
  packaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  dirname: __dirname,
  platform: process.platform,
  env: process.env,
};
const hostBinary = layout.hostBinary(where);
const computerDriver = layout.computerDriver(where);
const pageDir = layout.pageDir(where);

const acts = actHandler({ app, showWindow: () => showWindow(), log: (line) => logs?.shell.line(line) });
const toConsole = consoleEcho(process.stderr);
let kernel = null;
let cua = null;
let win = null;
let origin = "";
let quitting = false;
// Record which path asked for the quit so shell.log can tell a person closing
// the window apart from a tray quit, a kernel exit or a lost launcher.
let quitSource = "unknown";
const quitFrom = (source) => { quitSource = source; app.quit(); };
let client = null;
let tray = null;
let grants = null;
let browserViews = null;
let browserRelay = null;
let reload = null;
let powerGuard = null;
let logs = null;
let windowShortcut = null;
let handshaken = false;

let starting = null;
function closeStarting() {
  const win = starting;
  starting = null;
  if (win && !win.isDestroyed()) win.close();
}

function handshakeTimeout() {
  const ms = Number(process.env.REASONIX_STUDIO_HANDSHAKE_TIMEOUT_MS);
  return Number.isFinite(ms) && ms > 0 ? ms : HANDSHAKE_TIMEOUT_MS;
}

// A kernel that exits or cannot be spawned within seconds is tried once more:
// a scanner holding a freshly written binary lets go about that fast. A slow
// kernel is waited for instead, never restarted.
async function launchKernel(args) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (quitting) throw new Error("the launch was ended by quit");
    const began = Date.now();
    logs.shell.line(`host: starting ${hostBinary} (attempt ${attempt})`);
    kernel = start(hostBinary, args, {
      systemLanguage: app.getPreferredSystemLanguages()[0] ?? app.getLocale(),
      timeoutMs: handshakeTimeout(),
      onSlow: () => {
        logs.shell.line("host: no handshake yet; showing the starting window");
        if (starting || quitting) return;
        const win = showStarting(app.getLocale());
        starting = win;
        win.once("closed", () => {
          if (starting !== win) return;
          starting = null;
          logs.shell.line("host: starting window closed; ending the launch");
          quitFrom("starting-window-closed");
        });
      },
      onStderr: (text) => {
        logs.host.raw(text);
        toConsole(text);
      },
      onExit: (code, signal) => {
        logs.shell.line(`host: exited code=${code} signal=${signal}${handshaken ? "" : " before its handshake"}`);
        // Before the handshake the launch itself fails, and boot's catch owns
        // telling the person why; quitting here would race that dialog.
        powerGuard?.close();
        if (handshaken && !quitting) {
          if (code !== 0) recordHostExit({ logs, userData: app.getPath("userData"), code, signal, startedAt: began });
          // Never end the shell on its own here: a kernel that drains (code 0)
          // or dies can leave the window behind, but killing the app without
          // asking also takes down whatever the person still has running and
          // turns every failed request into an unexplained disappearance.
          void offerKernelRestart(code, signal);
        }
      },
      onAct: (act) => acts(act),
    });
    const current = kernel;
    logs.shell.line(`host: pid ${current.child.pid ?? "(none)"}`);
    current.child.on("error", (err) => logs.shell.line(`host: spawn failed: ${err.message}`));
    current.child.stderr.on("close", () => logs.host.flush());
    current.child.stdin.on("close", () => logs.shell.line(`host: stdin lease closed (source=${quitSource})`));
    try {
      return await current.ready;
    } catch (err) {
      if (quitting || !shouldRetry(err, attempt, Date.now() - began)) {
        err.attempts = attempt;
        closeStarting();
        throw err;
      }
      logs.shell.line(`host: ${err.message}; retrying once`);
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
}

async function boot() {
  // Which build this is belongs to the shell: inside the bundle the kernel's
  // own os.Executable() names the host binary, not the application around it.
  // Only a packaged build has a version worth reporting -- app.getVersion()
  // falls back to Electron's own, which named a Studio that never shipped and
  // ranked it ahead of every published release.
  const args = ["-page", pageDir, "-crash-dir", crashDir(logs.dir)];
  if (computerDriver && existsSync(computerDriver)) {
    if (process.platform === "darwin") {
      const contract = JSON.parse(await fs.readFile(layout.computerDriverContract(where), "utf8"));
cua = await startEmbedded(computerDriver, contract, text => logs.host.raw(text));
      args.push("-computer-socket", cua.socket, "-computer-abort-socket", cua.abortSocket);
    }
    args.push("-cua-driver", computerDriver);
  }
  if (app.isPackaged) {
    args.push("-studio-version", app.getVersion());
    // The other half the kernel cannot work out: which file the application
    // runs as, and which process holds it open while an update waits to
    // replace it. Both are this process's, and the binary it spawned lives
    // inside the bundle rather than being it.
    args.push("-studio-app", process.execPath, "-studio-app-pid", String(process.pid));
  }
  const ready = await launchKernel(args);
  logs.addSecret(ready.token);
  handshaken = true;
  logs.shell.line(`host: handshake from ${ready.origin}`);
  origin = ready.origin;
  client = new StudioHost(ready.origin, ready.token);
  await armCredential(ready);
  powerGuard = createPowerGuard({
    blocker: powerSaveBlocker,
    running: () => client.trayRunning(),
    enabled: () => keepsAwake(loadPrefs(prefsFile(app.getPath("userData")))),
  });
  powerGuard.begin();
  // The poll alone leaves a turn unprotected for up to its period; the page's
  // own submit is the moment one starts, and this process sees it complete.
  session.defaultSession.webRequest.onCompleted({ urls: [`${ready.origin}/*`] }, (details) => {
    if (details.statusCode === 403) void restoreIfStale(session.defaultSession, credentialCookie, (line) => logs.shell.line(line));
    if (details.method === "POST" && details.statusCode < 300 && details.url.endsWith("submit")) void powerGuard?.refresh();
  });
  followTheme();
  win = createWindow();
  closeStarting();
  guard(win.webContents);
  win.webContents.once("render-process-gone", (_event, details) => {
    if (win.isVisible() || details.reason !== "crashed") return;
    const cause = unpaintedWindowCause(grants, app.getLocale());
    if (cause) dialog.showErrorBox(cause.title, cause.detail);
  });
  installContextMenu(win.webContents, win, uiLang);
  installFullScreenKey(win.webContents, win);
  reload = installReload(win.webContents, win);
  win.once("ready-to-show", () => win.show());
  // No icon, no backgrounding: the close button can only hide the window where
  // something is left that brings it back.
  tray = installTray(client, { onOpen: showWindow, onQuit: () => quitFrom("tray-quit") });
  win.on("close", onWindowClose);
  hostAgentBrowser();
  await probeHost(origin);
  await win.loadURL(origin + PAGE_PATH);
  await tray?.refresh();
  // After the window, deliberately. This asks about an install left behind by
  // the shell this one replaces, and a modal in front of a window that has not
  // painted reads as the application having failed to start.
  cleanUpLegacyInstalls();
  announceHostExit();
}

// The agent's browser draws its pages as views in this window: the kernel
// drives them through the relay, and the page decides where one is shown.
// Idle pages sleep only once the person turns rx-page-sleep on; prefs.js owns
// the threshold, and a save reaches the running window through onSave below.
function hostAgentBrowser() {
  browserViews = new BrowserViews({
    win,
    kernelOrigin: origin,
    sleepAfterMs: pageSleepAfterMs(storedPrefs()),
    // A real person's click or keystroke is reported on the kernel's browser
    // connection so it can interrupt the model with what the person just did.
    onUserInput: (userInput) => {
      const conn = protocol && [...protocol.conns.keys()][0];
      if (conn) browserRelay?.post({ conn, userInput });
    },
  });
  const protocol = new BrowserProtocol({
    createView: (spec) => browserViews.create(spec),
    post: (frame) => browserRelay?.post(frame),
  });
  browserRelay = startBrowserRelay({
    client,
    onFrame: (frame) => protocol.receive(frame),
    onDrop: () => protocol.drop(),
  });
}

// Told once: the marker stays until the person has seen the notice.
function announceHostExit() {
  const userData = app.getPath("userData");
  const exit = pendingHostExit(userData);
  if (!exit) return;
  const text = hostExitNotice(uiLang(), exit, logs.dir);
  dialog
    .showMessageBox(win, { type: "warning", message: text.message, detail: text.detail, buttons: [text.ok] })
    .then(() => clearHostExit(userData))
    .catch((err) => logs.shell.line(`host exit notice: ${err.message}`));
}

// The Wails install a dmg download leaves beside this one. Detached from boot:
// a launch must not wait on it, and a failure here is not a failed launch.
function cleanUpLegacyInstalls() {
  offerCleanup({
    packaged: app.isPackaged,
    execPath: process.execPath,
    userData: app.getPath("userData"),
    ask: async (bundle) => {
      const { response } = await dialog.showMessageBox(win, {
        type: "question",
        buttons: ["移到废纸篓", "先留着"],
        defaultId: 0,
        cancelId: 1,
        message: "找到一个旧版本的 Reasonix Studio",
        detail: `${bundle}\n\n它和当前这个共用同一份数据，所以两个图标打开的是同一个窗口。移到废纸篓不会动你的会话和设置。`,
      });
      return response === 0;
    },
    trash: (bundle) => shell.trashItem(bundle),
  }).catch((err) => {
    console.error("reasonix-studio: legacy cleanup:", err.message);
    logs.shell.line(`legacy cleanup: ${err.message}`);
  });
}

let credentialCookie;

// Set before anything is loaded, or the first request answers 403 and the
// window opens on a refusal. HttpOnly because nothing in the page ever reads
// it, Strict because no cross-site navigation ever needs to carry it, and no
// expiry so it dies with this session rather than outliving the launch.
async function armCredential(ready) {
  const cookie = {
    url: ready.origin + "/",
    name: TOKEN_COOKIE,
    value: ready.token,
    path: "/",
    httpOnly: true,
    secure: false,
    sameSite: "strict",
  };
  credentialCookie = cookie;
  await session.defaultSession.cookies.set(cookie);
  keepCredential(session.defaultSession, cookie, (line) => logs.shell.line(line));
}

// The galaxy's console runs projects as detached process groups with their
// state in process.json. GET /console/projects asks the kernel for the live
// view before it drains; a dead kernel answers null.
async function consoleProjects() {
  if (!client) return null;
  const view = await client.json("GET", "/console/projects");
  return view && typeof view === "object" ? view : null;
}

// Recall goes through the kernel's own route so StopProject kills the exact
// process group recorded in process.json and removes that record.
async function stopRunningProjects(projects) {
  if (!client || !Array.isArray(projects) || projects.length === 0) return 0;
  let stopped = 0;
  for (const p of projects) {
    const id = String(p?.id || "").split("/").map(encodeURIComponent).join("/");
    if (!id) continue;
    try {
      const res = await client.request("POST", `/console/projects/stop/${id}`);
      if (res.status >= 200 && res.status < 300) stopped++;
      else logs?.shell.line(`shell: stop project ${p.id}: HTTP ${res.status}`);
    } catch (err) {
      logs?.shell.line(`shell: stop project ${p.id}: ${err.message}`);
    }
  }
  return stopped;
}

// The console store lives under REASONIX_STATE_HOME / REASONIX_HOME / ~/.reasonix
// (config.Roots.defaultStateDir). Only used after the kernel has already exited
// and the person explicitly chose to close the projects.
function consoleRuntimeRoots() {
  const roots = [];
  const add = (base) => {
    if (base && typeof base === "string") roots.push(path.join(base, "console", "runtime"));
  };
  const pinned = process.env.REASONIX_STATE_HOME?.trim() || process.env.REASONIX_HOME?.trim();
  if (pinned) add(pinned);
  else {
    add(path.join(os.homedir(), ".reasonix"));
    if (process.platform === "win32" && process.env.APPDATA) add(path.join(process.env.APPDATA, "reasonix"));
  }
  return [...new Set(roots)];
}

async function recordedProjectFiles(roots = consoleRuntimeRoots()) {
  const out = [];
  for (const root of roots) {
    const walk = async (dir, parts) => {
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.isFile() && entry.name === "process.json" && parts.length > 0) {
          out.push({ dir, id: parts.join("/") });
        } else if (entry.isDirectory()) {
          await walk(path.join(dir, entry.name), [...parts, entry.name]);
        }
      }
    };
    await walk(root, []);
  }
  return out;
}

// Direct cleanup for a kernel that is no longer there to answer recall routes.
// A negative pid signals the detached process group, matching procKillTree.
async function stopRecordedProjects(files) {
  for (const { dir, id } of files) {
    const file = path.join(dir, "process.json");
    let info;
    try {
      info = JSON.parse(await fs.readFile(file, "utf8"));
    } catch {
      continue;
    }
    const pid = Number(info?.pid);
    if (Number.isInteger(pid) && pid > 0) {
      if (process.platform === "win32") {
        await new Promise((resolve) => execFile("taskkill", ["/PID", String(pid), "/T", "/F"], () => resolve()));
      } else {
        const signal = (target, name) => {
          try {
            process.kill(target, name);
          } catch {}
        };
        signal(-pid, "SIGTERM");
        signal(pid, "SIGTERM");
        const deadline = Date.now() + 1500;
        while (Date.now() < deadline) {
          let alive = false;
          try {
            process.kill(-pid, 0);
            alive = true;
          } catch {}
          if (!alive) break;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        signal(-pid, "SIGKILL");
        signal(pid, "SIGKILL");
      }
    }
    try {
      await fs.rm(file, { force: true });
    } catch {}
    logs?.shell.line(`shell: stopped recorded project ${id} (pid ${pid})`);
  }
}

let exitDialogOpen = false;

// The close button hides where an icon can bring the window back, and quits
// where it cannot. Read from the cached preference rather than asked for on the
// spot: a close must not wait on the kernel, nor fail once it has gone.
function onWindowClose(event) {
  logs.shell.line("shell: window close requested");
  if (quitting || !tray?.prefs()?.closeToTray) return;
  event.preventDefault();
  win.hide();
  // The window is already gone by the time the question is asked; a person who
  // stays gets it back. Choosing to close goes through before-quit with the
  // answer already made, rather than asking about the same work twice.
  void (async () => {
    const decision = await askExitDecision();
    if (decision.action === "cancel") {
      showWindow();
      return;
    }
    quitConfirmed = true;
    if (decision.action === "stop" && decision.projects.length) {
      await stopRunningProjects(decision.projects);
    }
    quitFrom("window-close");
  })();
}

// A window that closes while work is still running leaves that work without an
// owner: a background job writes its result back into the session that started
// it, and that session goes with the window. The galaxy's detached projects do
// not share that fate, so they get their own choice: keep them running, or stop
// them along with the window.
async function askExitDecision() {
  if (exitDialogOpen) return { action: "cancel", projects: [] };
  exitDialogOpen = true;
  try {
    if (tray?.prefs()?.keepProjects) {
      logs?.shell.line("shell: exit choice=keep (tray keeps galaxy projects)");
      return { action: "keep", projects: [] };
    }
    const [running, view] = await Promise.all([client?.trayRunning?.() ?? Promise.resolve(null), consoleProjects()]);
    const jobs = runningCount(running);
    const projects = activeProjects(view);
    const parent = win && !win.isDestroyed() ? win : null;
    if (projects.length === 0) {
      if (jobs <= 0) return { action: "stop", projects: [] };
      const text = quitWithRunningText(uiLang(), jobs);
      const { response } = await dialog.showMessageBox(parent, {
        type: "warning",
        message: text.message,
        detail: text.detail,
        buttons: [text.stay, text.leave],
        defaultId: 0,
        cancelId: 0,
      });
      return { action: response === 1 ? "stop" : "cancel", projects: [] };
    }
    const text = exitWithProjectsText(uiLang(), projects.length, jobs);
    const { response } = await dialog.showMessageBox(parent, {
      type: "warning",
      message: text.message,
      detail: text.detail,
      buttons: [text.cancel, text.keep, text.stop],
      defaultId: 0,
      cancelId: 0,
    });
    const action = response === 1 ? "keep" : response === 2 ? "stop" : "cancel";
    logs?.shell.line(`shell: exit choice=${action} projects=${projects.length} jobs=${jobs}`);
    return { action, projects };
  } finally {
    exitDialogOpen = false;
  }
}

// showWindow brings it back from wherever it went. Show alone is a no-op on a
// window that is merely buried, so the focus is what actually raises it.
function showWindow() {
  if (starting && !starting.isDestroyed()) starting.focus();
  if (quitting || !win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  reload?.revive();
  logs?.shell.line(`shell: window raised; focused=${raise(win)}`);
}

// A window larger than the display it opens on puts its own title bar off
// screen, and a frameless one takes the only way to move it along with it.
function fitted() {
  const area = screen.getPrimaryDisplay().workAreaSize;
  return {
    width: Math.max(MIN_SIZE.width, Math.min(DEFAULT_SIZE.width, area.width)),
    height: Math.max(MIN_SIZE.height, Math.min(DEFAULT_SIZE.height, area.height)),
  };
}

const storedPrefs = () => loadPrefs(prefsFile(app.getPath("userData")));
let paintedTheme = null;
const ground = () => groundFor(storedPrefs(), nativeTheme.shouldUseDarkColors, paintedTheme);
const followTheme = () => {
  const source = themeSourceFor(storedPrefs(), paintedTheme);
  if (nativeTheme.themeSource !== source) nativeTheme.themeSource = source;
  if (win && !win.isDestroyed()) win.setBackgroundColor(ground());
};

function createWindow() {
  const mac = process.platform === "darwin";
  const windows = process.platform === "win32";
  const chrome = mac || windows;
  return openWindow({
    BrowserWindow,
    screen,
    file: stateFile(app.getPath("userData")),
    fallback: fitted(),
    min: MIN_SIZE,
    options: {
      ...appIcon(),
      minWidth: MIN_SIZE.width,
      minHeight: MIN_SIZE.height,
      // Shown once it has been measured against the screen it landed on; sizing a
      // visible window makes the correction a flicker.
      show: false,
      backgroundColor: ground(),
      frame: !windows,
      titleBarStyle: mac ? "hiddenInset" : "default",
      ...(mac ? { trafficLightPosition: LIGHTS } : {}),
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        // Stated rather than left to the defaults: this is the list a reviewer
        // reads to know what the renderer may reach.
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webviewTag: false,
        webSecurity: true,
        additionalArguments: [`--reasonix-titlebar=${chrome ? "1" : "0"}`],
      },
    },
  });
}

// The page may only ever be the origin the kernel handed us. A navigation
// anywhere else is refused rather than followed, and a second window is never
// opened at all — a link leaves through the platform opener or not at all.
function guard(contents) {
  contents.on("will-navigate", (event, url) => {
    if (!url.startsWith(origin + "/")) event.preventDefault();
  });
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
}

// Every handler answers the one window this launch owns. A sender that is not
// its contents is refused rather than served.
function fromWindow(event) {
  return win && !win.isDestroyed() && event.sender === win.webContents ? win : null;
}

// The page reads navigator.languages[0], which is the first preferred system
// language; app.getLocale() is the locale Chromium resolved, which can differ.
const uiLang = () => uiLanguage(loadPrefs(prefsFile(app.getPath("userData"))), app.getPreferredSystemLanguages()[0] ?? app.getLocale());
registerPrefs(ipcMain, () => prefsFile(app.getPath("userData")), fromWindow, () => {
  installApplicationMenu(uiLang);
  followTheme();
  void powerGuard?.refresh();
  browserViews?.setSleepAfterMs(pageSleepAfterMs(storedPrefs()));
}, paint => {
  paintedTheme = paint;
  followTheme();
});
nativeTheme.on("updated", () => {
  if (win && !win.isDestroyed()) win.setBackgroundColor(ground());
});

ipcMain.handle("shell:graphics", (event) => graphicsHandler(app, fromWindow, gpuLaunch)(event));
registerGlobalShortcutIPC(ipcMain, fromWindow, () => windowShortcut);
const showTextContextMenu = textContextMenuHandler(Menu, fromWindow, () => origin, uiLang);
ipcMain.handle("text:context-menu", showTextContextMenu);
ipcMain.handle("shell:process-memory", (event) => processMemoryHandler(app, fromWindow)(event));

ipcMain.handle("window:unread-badge", (event, unread) => {
  const target = fromWindow(event);
  if (target && typeof unread === "boolean") setUnreadBadge(unread, target);
});

ipcMain.handle("window:minimise", (event) => {
  fromWindow(event)?.minimize();
});
ipcMain.handle("window:toggle-maximise", (event) => {
  const target = fromWindow(event);
  if (!target) return;
  if (target.isMaximized()) target.unmaximize();
  else target.maximize();
});
ipcMain.handle("window:is-maximised", (event) => fromWindow(event)?.isMaximized() ?? false);
ipcMain.handle("window:capture", (event) => captureHandler(fromWindow)(event));
ipcMain.handle("window:close", (event) => {
  fromWindow(event)?.close();
});
ipcMain.handle("browser:show", (event, targetId, rect) => {
  if (fromWindow(event)) browserViews?.show(String(targetId), rect);
});
ipcMain.handle("browser:hide", (event) => {
  if (fromWindow(event)) browserViews?.hide();
});
ipcMain.handle("browser:freeze", (event) => (fromWindow(event) ? (browserViews?.freeze() ?? "") : ""));
ipcMain.handle("browser:control", (event, targetId, action) => {
  if (fromWindow(event)) browserViews?.control(String(targetId), String(action));
});
ipcMain.handle("browser:navigate", (event, targetId, address) =>
  fromWindow(event) ? (browserViews?.navigate(String(targetId), String(address)) ?? "scheme") : "scheme",
);
ipcMain.handle("browser:pick", (event, targetId, labels) =>
  fromWindow(event) ? (browserViews?.pick(String(targetId), labels) ?? { cancelled: true }) : { cancelled: true },
);
ipcMain.handle("browser:pick-cancel", (event, targetId) =>
  fromWindow(event) ? (browserViews?.cancelPick(String(targetId)) ?? false) : false,
);
ipcMain.handle("browser:verify", (event, targetId, selector) =>
  fromWindow(event) ? (browserViews?.verify(String(targetId), String(selector)) ?? { found: false }) : { found: false },
);
ipcMain.handle("browser:trust-certificate", (event, targetId) =>
  fromWindow(event) ? (browserViews?.trustCertificate(String(targetId)) ?? false) : false,
);
ipcMain.handle("browser:login-answer", (event, id, username, password) => {
  if (fromWindow(event)) browserViews?.answerLogin(String(id), String(username || ""), String(password || ""));
});
ipcMain.handle("shell:open-external", (event, raw) => {
  if (!fromWindow(event)) return;
  const target = externalTarget(raw);
  if (target) return shell.openExternal(target);
});
ipcMain.handle("shell:reveal-workspace", (event, root) =>
  fromWindow(event) && client ? revealWorkspace(client, shell, String(root)) : { code: "", error: "no window" },
);
ipcMain.handle("shell:reveal-logs", (event) =>
  fromWindow(event) ? revealLogs(shell, logs?.dir) : { error: "no window" },
);
ipcMain.handle("shell:open-workspace", (event, root) =>
  fromWindow(event) && client ? openWorkspace(client, shell, String(root)) : { code: "", error: "no window" },
);
ipcMain.handle("shell:reveal", (event, base, rel) =>
  fromWindow(event) && client ? reveal(client, shell, String(base), String(rel)) : { code: "", error: "no window" },
);
ipcMain.handle("shell:open-file", (event, base, rel) =>
  fromWindow(event) && client ? openFile(client, shell, String(base), String(rel)) : { code: "", error: "no window" },
);

// A dismissed dialog answers with "", which is what the page reads as "they
// said no". Only a failure to write is an error.
async function saveTo(event, name, write) {
  const target = fromWindow(event);
  if (!target) return "";
  const picked = await dialog.showSaveDialog(target, { defaultPath: name });
  if (picked.canceled || !picked.filePath) return "";
  await write(picked.filePath);
  return picked.filePath;
}

ipcMain.handle("dialog:save-text", (event, name, content) =>
  saveTo(event, name, (path) => fs.writeFile(path, content, "utf8")),
);
ipcMain.handle("dialog:save-bytes", (event, name, bytes) =>
  saveTo(event, name, (path) => fs.writeFile(path, Buffer.from(bytes))),
);

// createDirectory is the half that carries meaning: a panel that can only open
// what exists reads as an app that cannot start a project, which is what the
// Wails picker was reported as before it said so. A dismissed panel answers ""
// like the save dialogs, a panel that could not be drawn answers null, and startIn
// is dropped when it names nothing.
ipcMain.handle("dialog:pick-folder", async (event, startIn) => {
  const target = fromWindow(event);
  if (!target) return "";
  const shownAt = Date.now();
  const picked = await dialog.showOpenDialog(target, {
    defaultPath: startIn || undefined,
    // Tools keep their working folders behind a leading dot, so those are listed too.
    properties: ["openDirectory", "createDirectory", "showHiddenFiles"],
  });
  return folderAnswer(picked, Date.now() - shownAt, process.platform);
});

// Named before any path is derived from it: userData hangs off the app name,
// and a name that depended on how this was launched would put two launches of
// the same install on two profiles — and so on two locks.
app.setName("Reasonix Studio");

// Claimed before anything is created: the profile decides which launches share
// a lock, and Chromium reads it the moment the app is ready. A launch that does
// not get the lock has to leave without spawning a kernel of its own — the one
// already running owns those session files.
const identity = instanceID(hostBinary);
app.setPath("userData", profileFor(app.getPath("userData"), identity));
// Chromium decides on the GPU before the app is ready, so this is the last
// point a saved choice can still reach it.
const savedPrefs = loadPrefs(prefsFile(app.getPath("userData")));
const gpuLaunch = { launchedOff: shouldDisableGpu({ prefs: savedPrefs, env: process.env, argv: process.argv }), savedOff: accelerationOff(savedPrefs) };
if (gpuLaunch.launchedOff) app.disableHardwareAcceleration();
// A launch from a shortcut has no console, so this file is the only place a
// failure before the window can be read back from.
logs = openLogs(app.getPath("userData"));
logs.shell.line(
  `shell: start version=${app.getVersion()} packaged=${app.isPackaged} platform=${process.platform}/${process.arch} ` +
    `instance=${identity || "(unknown)"} pid=${process.pid} argv=${JSON.stringify(redactArgv(process.argv))}`,
);
const primary = app.requestSingleInstanceLock();
if (!primary) {
  // The ordinary second launch: the running instance raises its own window.
  logs.shell.line(`shell: another instance holds the lock (instance=${identity || "(unknown)"}); leaving`);
  quitFrom("second-instance");
} else {
  app.on("second-instance", showWindow);
  // macOS reopens an existing app through activation, without a second process.
  app.on("activate", showWindow);
  watchLauncher({
    packaged: app.isPackaged,
    onLost: () => {
      logs.shell.line("shell: launcher gone; quitting");
      quitFrom("launcher-lost");
    },
  });
  grants = stripPackageGrants(hostBinary, { ...where, execPath: process.execPath });
  if (grants?.stripped.length) {
    const note = `removed app-package grants that stop sandboxed processes loading: ${grants.stripped.join(", ")}`;
    console.error(`reasonix-studio: ${note}`);
    logs.shell.line(note);
  }
  if (grants?.refused.length) logs.shell.line(`app-package grants that could not be removed: ${grants.refused.join(", ")}`);
}

app.whenReady().then(() => {
  if (!primary || quitting) return;
  windowShortcut = createGlobalShortcut({
    globalShortcut,
    binding: savedPrefs[SHORTCUT_PREF] ?? "",
    save: binding => {
      const file = prefsFile(app.getPath("userData"));
      savePrefs(file, { ...loadPrefs(file), [SHORTCUT_PREF]: binding });
    },
    windowOf: () => win,
    showWindow,
  });
  windowShortcut.start();
  installApplicationMenu(uiLang);
  boot().catch((err) => {
    console.error("reasonix-studio:", err.message);
    if (quitting) {
      logs.shell.line(`startup ended by quit: ${err.message}`);
      return;
    }
    void hostLastWords().then((words) => {
      if (quitting) return logs.shell.line(`startup ended by quit: ${err.message}`);
      failStartup({ app, dialog, logs, locale: app.getLocale() }, err, words);
    });
  });
});

// A child's exit can be reported before its stderr has drained, and what it
// said last is usually the reason it gave up. Bounded, for a host still running.
async function hostLastWords() {
  if (handshaken || !kernel) return "";
  const stderr = kernel.child.stderr;
  if (!stderr.closed) {
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, HOST_DRAIN_MS);
      stderr.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
  return logs.host.tail();
}

// Before the handshake the only window is the starting one, and the launch
// decides for itself whether to go on.
app.on("window-all-closed", () => {
  if (handshaken) quitFrom("window-all-closed");
});

// Closing this end of the pipe is what tells the kernel to drain. Without it a
// session file is left being written by a process nobody is holding open.
// What this launch is holding, for a test that drives the real shell rather
// than a copy of it.
module.exports = { current: () => ({ win, tray, client, origin }) };

const drainCua = createQuitGate(() => cua, () => quitFrom("cua-cleanup"), error => logs.shell.line(`CUA cleanup: ${error.message}`));

// Quitting is asked for as well: the same work loses its owner the same way.
let quitConfirmed = false;

// A kernel that drains and exits with code 0 while the shell is still alive
// leaves the window without a backend. Rather than silently closing the app
// (which loses the person's place) or leaving a zombie that answers every
// click with "Failed to fetch", ask once and cleanly relaunch on their choice.
let kernelStopDialog = false;
async function offerKernelRestart(code, signal) {
  if (kernelStopDialog || quitting) return;
  kernelStopDialog = true;
  // A clean code-0 drain while the shell is alive is a lost lease, not a
  // crash: relaunch quietly instead of interrupting with a warning dialog.
  if (code === 0 && !signal) {
    logs.shell.line("shell: restarting after kernel drain");
    app.relaunch();
    quitConfirmed = true;
    quitFrom("kernel-exit");
    return;
  }
  const how = signal ? `signal ${signal}` : `code ${code}`;
  const recorded = await recordedProjectFiles();
  const text = kernelStopText(uiLang(), how, recorded.length);
  const hasProjects = recorded.length > 0;
  try {
    const { response, checkboxChecked } = await dialog.showMessageBox(win && !win.isDestroyed() ? win : null, {
      type: "warning",
      message: text.message,
      detail: text.detail,
      buttons: [text.restart, text.quit],
      defaultId: 0,
      cancelId: 0,
      ...(hasProjects ? { checkboxLabel: text.keep, checkboxChecked: true } : {}),
    });
    if (response === 0) {
      logs.shell.line("shell: restarting after kernel exit");
      app.relaunch();
    }
    if (hasProjects && checkboxChecked === false) {
      logs.shell.line(`shell: closing ${recorded.length} project(s) after kernel exit`);
      await stopRecordedProjects(recorded);
    } else if (hasProjects) {
      logs.shell.line(`shell: keeping ${recorded.length} project(s) running after kernel exit`);
    }
  } catch (err) {
    logs.shell.line(`kernel exit dialog: ${err?.message || err}`);
  }
  quitConfirmed = true;
  quitFrom("kernel-exit");
}

app.on("before-quit", event => {
  if (!quitConfirmed) {
    event.preventDefault();
    void (async () => {
      const decision = await askExitDecision();
      if (decision.action === "cancel") return;
      quitConfirmed = true;
      if (decision.action === "stop" && decision.projects.length) {
        await stopRunningProjects(decision.projects);
      }
      quitFrom("before-quit-decision");
    })();
    return;
  }
  quitting = true;
  windowShortcut?.close();
  logs.shell.line(`shell: quitting (source=${quitSource})`);
  drainCua(event);
  browserRelay?.stop();
  powerGuard?.close();
  tray?.close();
  kernel?.child.stdin.end();
});
