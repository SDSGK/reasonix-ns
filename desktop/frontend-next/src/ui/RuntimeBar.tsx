import { t } from "../i18n";
import { EXTENSION_SKIPPED } from "../i18n/extension_skipped";
import { leftoverDetail, noticeWording } from "../i18n/notice_wording";
import type { RuntimeNotice } from "../state/session";
import type { SessionState } from "../state/session_types";
import { stallShown } from "../state/stall";
import { StudioIcon } from "./StudioIcon";
import { StallBar, type StallAction } from "./StallBar";
import { DismissProgress, useAutoDismiss } from "./useAutoDismiss";

// A runtime notice says one thing and asks nothing: it clears itself after a
// short read, the same as pressing 知道了. The one with a settings link is
// still dismissible by the timer — the link stays available until it goes.
function NoticeRow({ notice, onSeen, onSettings }: { notice: RuntimeNotice; onSeen: (id: string) => void; onSettings?: (section: string) => void }) {
  const wording = noticeWording(notice.code, notice.detail);
  const why = leftoverDetail(notice.code, notice.detail, wording?.vars);
  useAutoDismiss(true, () => onSeen(notice.id));
  return (
    <div className="rtbar" data-lvl={notice.level} role="status">
      <StudioIcon name={notice.level === "warn" ? "warning" : "info"} />
      <span className="t">{wording ? t(wording.text, wording.vars) : notice.text}</span>
      {why && <span className="why">{why}</span>}
      {notice.code === EXTENSION_SKIPPED && wording?.vars && onSettings && (
        <button data-action="settings.section" data-value="ext" onClick={() => onSettings("extensions")}>{t("app.open_tools_and_integrations")}</button>
      )}
      <button onClick={() => onSeen(notice.id)}>{t("common.got_it")}</button>
      <DismissProgress />
    </div>
  );
}

// Something the runtime has to report about itself. It sits with the composer
// rather than in the transcript — nobody in the conversation said it — and it is
// dismissible, because reading it is the whole of the response it needs. The
// headline is the kernel's code said in this window's language, and the kernel's
// own English stands in for a code nothing here maps.
export function RuntimeBar({ notices, onSeen, watch, onStall, onSettings }: {
  notices: RuntimeNotice[];
  onSeen: (id: string) => void;
  watch?: Pick<SessionState, "stall" | "stallMuted">;
  onStall?: (a: StallAction) => void;
  onSettings?: (section: string) => void;
}) {
  const stall = watch && stallShown(watch);
  return (
    <>
      {stall && onStall && <StallBar stall={stall} onAct={onStall} />}
      {notices.map((n) => <NoticeRow key={n.id} notice={n} onSeen={onSeen} onSettings={onSettings} />)}
    </>
  );
}
