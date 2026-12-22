import type { Item } from "../../state/session";
import { t } from "../../i18n";
import { leftoverDetail, noticeWording } from "../../i18n/notice_wording";
import { workspaceLeaseDetail } from "../../i18n/workspace_lease";
import { StudioIcon } from "../StudioIcon";
import { LazyMarkdown } from "../LazyMarkdown";
import { settingScreen } from "../settingScreens";

// A host notice is a bar, not a card: one sentence with a glyph, and under it
// the diagnostic the kernel wrote beside the headline it wrote for a person.
// Severity is the glyph's ink and nothing else — no box, no wash, no side rule.
// These name a rule as their detail: a command or target, set as code.
const PERMISSION = new Set(["permission_saved", "permission_covered", "setting_changed", "setting_open"]);
// These carry what the model wrote as their detail, so it reads the way the
// model's own replies do.
const AUTHORED = new Set(["await_user"]);

// A galaxy_launch notice carries a jump card as its Detail. Clicking it opens
// the galaxy focused on the launched star. A malformed payload degrades to an
// ordinary notice rather than breaking the transcript.
type GalaxyLaunch = { projectId: string; name: string; url?: string };
const galaxyLaunch = (raw?: string): GalaxyLaunch | null => {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const { projectId, name, url } = value as Record<string, unknown>;
    return typeof projectId === "string" && projectId && typeof name === "string"
      ? { projectId, name, ...(typeof url === "string" ? { url } : {}) }
      : null;
  } catch {
    return null;
  }
};

// The address a launched dev server is reachable at, shown as `localhost:port`
// so the person can tell the launch worked. The link itself goes through the
// window's link router, which opens it in the right-hand workbench.
function connectionLabel(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname === "127.0.0.1" || u.hostname === "::1" ? "localhost" : u.hostname;
    return u.port ? `${host}:${u.port}` : host;
  } catch {
    return url;
  }
}

// A notice whose sentence carries a stack is one line by design. When the
// stack a provider reported is long enough to wrap, the line is clipped and
// the full text waits for the pointer; a short one is left exactly as it is.
const LONG_STACK = 40;
const longNoticeLine = (vars: Record<string, string | number> | undefined): boolean =>
  typeof vars?.stack === "string" && vars.stack.length > LONG_STACK;
export function NoticeCard({ item, onSettings, onGalaxyFocus }: { item: Extract<Item, { t: "notice" }>; onSettings?: (at?: string) => void; onGalaxyFocus?: (projectId: string) => void }) {
  const lvl = item.level === "error" ? "err" : item.level === "warn" ? "warn" : undefined;
  // The kernel writes in English for its own logs. Where this build has the
  // same notice in the reader's language, that is the one to show.
  const wording = noticeWording(item.code, item.detail);
  const vars = wording?.vars;
  const claim = item.workspaceLease;
  const launch = item.code === "galaxy_launch" ? galaxyLaunch(item.detail) : null;
  const detail = claim
    ? workspaceLeaseDetail(claim, item.code !== "workspace_lease_resumed") || item.detail
    : leftoverDetail(item.code, item.detail, vars);
  return (
    <div className="notice-bar" data-lvl={lvl ?? "info"} role={lvl === "err" ? "alert" : "status"}>
      <span className="sr-only">{t(lvl === "err" ? "chat.error" : lvl === "warn" ? "chat.warning" : "chat.notice")}：</span>
      <StudioIcon name={lvl === "err" ? "fail" : lvl === "warn" ? "warning" : "info"} className="nb-ic" aria-hidden="true" />
      <div className="nb-body">
        <span
          className="t"
          data-long={longNoticeLine(vars) ? "" : undefined}
          title={longNoticeLine(vars) ? String(vars?.stack) : undefined}
        >
          {wording ? t(wording.text, vars) : item.text}
          {/* Repeats are folded rather than stacked: three identical lines
              say the same thing as one and a count, and bury whatever came
              before them. */}
          {item.count && item.count > 1 ? <b className="ntimes">×{item.count}</b> : null}
        </span>
        {item.code === "setting_open" && onSettings && (
          <button className="nbtn" data-action="settings.section" data-value={item.detail ?? ""} onClick={() => onSettings(settingScreen(item.detail ?? ""))}>{t("chat.open_settings")}</button>
        )}
        {launch && (
          <span className="nlink-row">
            {onGalaxyFocus && (
              <button className="nlink" data-action="galaxy.focus" data-value={launch.projectId} onClick={() => onGalaxyFocus(launch.projectId)}>{t("chat.view_in_galaxy", { name: launch.name })}</button>
            )}
            {launch.url && (
              <a className="nlink" href={launch.url} title={launch.url}>{connectionLabel(launch.url)}</a>
            )}
          </span>
        )}
        {detail && !launch && (PERMISSION.has(item.code ?? "")
          ? <code className="nrule" title={item.text}>{item.detail}</code>
          : AUTHORED.has(item.code ?? "")
            ? <div className="nmd"><LazyMarkdown text={detail} /></div>
            : <span className="nwhy">{detail}</span>)}
      </div>
    </div>
  );
}
