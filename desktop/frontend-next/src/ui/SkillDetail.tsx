import { useEffect, useState, type FocusEvent, type KeyboardEvent, type RefObject } from "react";
import { t } from "../i18n";
import type { CompletionItem } from "../port/port";
import { KIND } from "./completionKinds";

interface Props {
  item: CompletionItem;
  // The box that owns the list the panel was opened from. Focus going back
  // there is leaving the panel, not leaving the menu.
  home: { readonly current: HTMLElement | null };
  // The body of the panel, so the box can hand the focus over to it.
  bodyRef: RefObject<HTMLDivElement | null>;
  // The next command, or the one before it. The panel is where the list is
  // read, so the same keys that moved the highlight move it here.
  onSwitch?: (delta: number) => void;
  // The panel is being left on purpose: the box takes the focus back.
  onRelease: () => void;
  // The panel is being left because the pointer went elsewhere: whatever was
  // open goes with it, the panel included.
  onLeave: () => void;
}

// The side of the menu that says what the row could not fit. A row shows one
// line of the description and cuts the rest away; here it is said in full,
// and the keys that opened it scroll it.
export function SkillDetail({ item, home, bodyRef, onSwitch, onRelease, onLeave }: Props) {
  const body = bodyRef;
  // The panel is drawn beside the list from the moment the list appears, but
  // it takes the focus only when it is clicked: the caret stays in the box
  // that opened the menu.
  const [reading, setReading] = useState(false);

  // Another command is another document: the panel starts at its top rather
  // than halfway down the one that was read before it.
  useEffect(() => { if (body.current) body.current.scrollTop = 0; }, [body, item]);

  const scrollBy = (dy: number) => {
    const el = body.current;
    if (el) el.scrollTop = el.scrollTop + dy;
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      // Leaving is Escape, as it is everywhere else. It stops there:
      // reaching the app would cancel the running turn, which is not what
      // closing a panel means.
      e.preventDefault();
      e.stopPropagation();
      onRelease();
      return;
    }
    // The rows are walked from the panel as well: the panel is where the list
    // is read, so the same keys that moved the highlight move it here. The
    // left one goes back a row and the right one goes on.
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && onSwitch) {
      e.preventDefault();
      e.stopPropagation();
      onSwitch(e.key === "ArrowRight" ? 1 : -1);
      return;
    }
    const el = body.current;
    if (!el) return;
    const page = Math.max(el.clientHeight - 48, 120);
    if (e.key === "ArrowDown") { e.preventDefault(); scrollBy(48); }
    else if (e.key === "ArrowUp") { e.preventDefault(); scrollBy(-48); }
    else if (e.key === "PageDown") { e.preventDefault(); scrollBy(page); }
    else if (e.key === "PageUp") { e.preventDefault(); scrollBy(-page); }
    else if (e.key === "Home") { e.preventDefault(); el.scrollTop = 0; }
    else if (e.key === "End") { e.preventDefault(); el.scrollTop = el.scrollHeight; }
  };
  // Focus that lands inside the panel is not focus that left it, and focus
  // going back to the box that owns the list is the panel closing itself.
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget as HTMLElement | null;
    if (next?.closest?.(".skilldetail")) return;
    setReading(false);
    if (next && home.current?.contains(next)) {
      onRelease();
      return;
    }
    onLeave();
  };

  const name = item.label.replace(/^\//, "");

  return (
    <aside
      className="skilldetail"
      role="dialog"
      aria-modal="false"
      aria-label={t("composer.the_details_of", { name })}
    >
      <div className="skilldetail-head">
        <span className="skilldetail-name">{name}</span>
        <span className="skilldetail-kind">{t(KIND[item.kind ?? ""] ?? item.kind ?? "")}</span>
      </div>
      <div
        className="skilldetail-body"
        ref={body}
        tabIndex={0}
        data-reading={reading ? "" : undefined}
        // The panel's keys are its aimed-at input: Escape leaves it, the
        // arrows walk it. Blur is the other way out, and blur is nobody's
        // aim — so the same leaving is reachable from a key a person
        // pressed, on this same element.
        data-action-keydown="composer.skill-detail-keys"
        onFocus={() => setReading(true)}
        onKeyDown={onKey}
        onBlur={onBlur}
      >
        {item.hint && <p className="skilldetail-desc">{item.hint}</p>}
        {item.args?.map((a) => (
          <p className="skilldetail-arg" key={a.name}>
            <b>{a.name}</b> {t(a.required ? "chat.required" : "common.optional")}
            {a.description ? ` · ${a.description}` : ""}
          </p>
        ))}
        {item.moreArgs ? <p className="skilldetail-arg">{t("chat.n_more", { n: item.moreArgs })}</p> : null}
      </div>
    </aside>
  );
}
