import { plural, t } from "../i18n";
import type { DotTone } from "../state/outcomes";

export function UnreadDot() {
  return <i className="unread-dot" role="img" aria-label={t("common.unread")} title={t("common.unread")} />;
}

/** The label a dot carries: what it says about the conversation it stands
 *  for. A dot without a tone says nothing, and stays silent. */
export function dotLabel(tone: DotTone): string {
  switch (tone) {
    case "running":
      return t("common.running");
    case "completed":
      return t("common.done_2");
    case "failed":
      return t("common.failed");
    case "awaiting":
      return t("session.needs_you");
    case "unread":
      return t("common.unread");
  }
}

/** A row's lead dot. The dot alone carries the word, so it says what it
 *  means — done, failed, or waiting on you. */
export function LeadDot({ tone }: { tone?: DotTone }) {
  const label = tone ? dotLabel(tone) : undefined;
  return <span className="ds-lead"><i className="pip ds-dot" role={label && "img"} aria-label={label} title={label} /></span>;
}

export function UnreadCount({ n }: { n: number }) {
  if (n <= 0) return null;
  const label = plural(n, "session.n_1_unread_session", "session.n_unread_sessions");
  return (
    <i className="unread-count" role="img" aria-label={label} title={label}>
      {n > 9 ? "9+" : n}
    </i>
  );
}
