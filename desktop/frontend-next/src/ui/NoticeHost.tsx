import { Fragment, type ReactNode } from "react";
import { t } from "../i18n";
import { FEEDBACK_RETIRED } from "../feedbackchannel";
import { dismissNotice, useNoticeSources, useNotices, type Notice, type NoticeSlot } from "../state/notices";
import { ToastRow } from "./ToastRow";
import { DismissProgress, ERROR_LIFETIME_MS, useAutoDismiss, useDismissSeconds } from "./useAutoDismiss";
import { reportProblem } from "./reportproblem";

// The single presentation and distribution point for pushed notices.
// emitNotice() in state/notices.ts is the only entry; CornerNotices and
// ComposerNotices subscribe by slot and both render through NoticeRow, so
// timing, labels, actions and layering are decided in one place.

export function NoticeRow({ notice, onFeedback }: { notice: Notice; onFeedback?: () => void }) {
  const dismiss = () => dismissNotice(notice.id);
  const action = notice.action;
  const isOffer = !!action;
  const ms = notice.tone === "error" ? ERROR_LIFETIME_MS : undefined;
  useAutoDismiss(!isOffer, dismiss, ms);
  const left = useDismissSeconds(!isOffer, ms);
  const kind = notice.tone === "error" ? "error" : "note";
  return (
    <ToastRow
      kind={kind}
      role={kind === "error" ? "alert" : "status"}
      className={kind === "note" ? "note" : undefined}
      actions={isOffer ? (
        <>
          <button
            className="act"
            data-action="toast.act"
            data-target={String(notice.id)}
            onClick={() => { dismiss(); action?.run(); }}
          >
            {action.label}
          </button>
          <button className="act ghost" data-action="toast.dismiss" data-target={String(notice.id)} onClick={dismiss}>
            {t("common.got_it")}
          </button>
        </>
      ) : (
        <>
          {kind === "error" && !FEEDBACK_RETIRED && (
            <button
              className="act ghost"
              data-action="toast.report"
              onClick={() => { reportProblem(notice.text); onFeedback?.(); dismiss(); }}
            >
              {t("app.report_this_problem")}
            </button>
          )}
          <span className="toast-countdown" data-action="toast.countdown" data-target={String(notice.id)}>
            {left}s
          </span>
          <button className="act ghost" data-action="toast.dismiss" data-target={String(notice.id)} onClick={dismiss}>
            {t("common.got_it")}
          </button>
        </>
      )}
    >
      <>
        {notice.text}
        {!isOffer && <DismissProgress ms={ms} />}
      </>
    </ToastRow>
  );
}

/** The rows for one slot. Callers own the DOM container (corner .toasts or
 *  composer .composenotes) so existing layout, positioning and tests hold,
 *  while every pushed notice is distributed and rendered through here. */
export function NoticeRows({ slot, onFeedback }: { slot: NoticeSlot; onFeedback?: () => void }) {
  const notices = useNotices(slot);
  return <>{notices.map((notice) => <NoticeRow key={notice.id} notice={notice} onFeedback={onFeedback} />)}</>;
}

export function ComposerNotices({ onFeedback, sources }: { onFeedback?: () => void; sources?: ReactNode }) {
  const live = useNoticeSources("composer");
  return (
    <>
      {sources}
      {live.map((s) => <Fragment key={s.id}>{s.node}</Fragment>)}
      <NoticeRows slot="composer" onFeedback={onFeedback} />
    </>
  );
}
