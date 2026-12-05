import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { t } from "../i18n";
import { count } from "../i18n/format";
import { Markdown } from "./Markdown";
import type { SideSession } from "./sidesession";
import { StudioIcon } from "./StudioIcon";
import { listenAction } from "./listen";
import { takeSideFocus } from "./sideOpen";
import { RunClock } from "./RunClock";
import { useRevealed } from "./reveal";
import { useFitHeight } from "./fitHeight";

// The smallest the panel may be, and the largest it may grow. The largest is
// bounded by the conversation area it floats over, so it never reaches past
// what it covers.
const MIN_W = 320;
const MIN_H = 240;
const MAX_W = 720;
const MAX_H = 720;

interface Size {
  w: number;
  h: number;
}

const sizeKey = (scope: string) => `rx-side-size:${scope}`;

function readSize(scope: string): Size {
  try {
    const raw = localStorage.getItem(sizeKey(scope));
    if (!raw) return { w: 420, h: 460 };
    const at = JSON.parse(raw) as Partial<Size>;
    return {
      w: Math.max(MIN_W, Number(at.w) || 420),
      h: Math.min(MAX_H, Math.max(MIN_H, Number(at.h) || 460)),
    };
  } catch {
    return { w: 420, h: 460 };
  }
}

// The thought a side answer was written after, drawn the way the main
// conversation draws one: open while the model is still thinking, folded into
// how much there was once it is over.
function SideThought({ reasoning, live = false }: { reasoning: string; live?: boolean }) {
  const [open, setOpen] = useState(live);
  // Graphemes, not code units: an emoji in the reasoning is one character to
  // the reader and two to the string.
  const graphemes = useMemo(() => [...reasoning].length, [reasoning]);
  const shown = useRevealed(reasoning, live && open);
  return (
    <details
      className="think"
      open={open}
      data-live={live ? "" : undefined}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <span className="fold">
          <span className={live ? "think-label think-sweep" : "think-label"}>
            {live
              ? t("chat.thinking")
              : t("chat.thought_chars", { chars: t("chat.n_chars", { n: count(graphemes) }) })}
          </span>
        </span>
      </summary>
      <div className="tk">
        <div className="tk-in">
          {shown}
          {live && <span className="caret" />}
        </div>
      </div>
    </details>
  );
}

/** A side question beside the session: read-only, and never part of the main
 *  conversation. It floats over the conversation's own column, so the kernel
 *  holds one conversation per panel and releases it once it sits idle. */
export function SidePanel({
  session,
  scope,
  onClose,
  onQuote,
}: {
  session: SideSession;
  /** What the size is remembered against: one workspace and conversation. */
  scope: string;
  onClose: () => void;
  onQuote?: (text: string) => void;
}) {
  const { turns, quotes, draft, pending, error, busy, released } = session;
  const [collapsed, setCollapsed] = useState(false);
  const [resizing, setResizing] = useState(false);
  // The content fades in only when it is unfolded by hand: a panel that has
  // just opened is arriving as a whole, and its content with it.
  const [entering, setEntering] = useState(false);
  const [size, setSize] = useState<Size>(() => readSize(scope));
  const contentId = useId();
  const panel = useRef<HTMLElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  // The question box grows with what is written in it: a question that needs
  // three lines should not be typed into a slot one line high. The height is
  // written back from the content, so the box is exactly as tall as the
  // question — no more.
  useFitHeight(box, draft);

  // A panel opened from inside the conversation — the ask card's own button —
  // was opened to ask something, so its question box takes the focus.
  useEffect(() => {
    if (!takeSideFocus()) return;
    box.current?.focus();
  }, []);

  // The size is remembered per conversation, so a panel opened again opens at
  // the size it was left at.
  useEffect(() => {
    setSize(readSize(scope));
  }, [scope]);
  // The entrance is a moment, not a state: once the content has arrived, the
  // panel is simply open.
  useEffect(() => {
    if (!entering) return;
    const timer = setTimeout(() => setEntering(false), 400);
    return () => clearTimeout(timer);
  }, [entering]);
  useEffect(() => {
    try {
      localStorage.setItem(sizeKey(scope), JSON.stringify(size));
    } catch {
      // A window with no storage still gets a panel; it just forgets its size.
    }
  }, [scope, size]);

  // Pressing the button collapses the selection in some browsers, so the last
  // passage selected outside this panel is kept as it is made.
  const lastSelected = useRef("");
  useEffect(() => {
    const remember = () => {
      const sel = window.getSelection();
      const text = sel?.toString().trim() ?? "";
      if (text && !(sel?.anchorNode && panel.current?.contains(sel.anchorNode)))
        lastSelected.current = text;
    };
    return listenAction(document, "selectionchange", {
      action: "side.quote",
      listener: remember,
    });
  }, []);

  const quoteSelection = () => {
    const sel = window.getSelection();
    const live = sel?.toString().trim() ?? "";
    const text =
      live && !(sel?.anchorNode && panel.current?.contains(sel.anchorNode))
        ? live
        : lastSelected.current;
    if (!text) return;
    lastSelected.current = "";
    session.quote(text);
  };

  // The panel is anchored to the top right, so its free corner is the bottom
  // left one: dragging it there makes the panel wider and taller.
  const startResize = (e: ReactPointerEvent) => {
    e.preventDefault();
    // The size is about to change under the pointer, so the panel must not
    // wait for a transition to get there.
    setResizing(true);
    const startX = e.clientX;
    const startY = e.clientY;
    const from = size;
    const room = panel.current?.parentElement?.getBoundingClientRect();
    const widest = room ? room.width - 24 : MAX_W;
    const tallest = room ? Math.min(MAX_H, room.height - 24) : MAX_H;
    const move = (ev: PointerEvent) => {
      setSize({
        w: Math.min(widest, Math.max(MIN_W, from.w - (ev.clientX - startX))),
        h: Math.min(tallest, Math.max(MIN_H, from.h + (ev.clientY - startY))),
      });
    };
    const offMove = listenAction(window, "pointermove", {
      action: "side.resize",
      listener: move as EventListener,
    });
    const up = () => {
      offMove();
      offUp();
      setResizing(false);
    };
    const offUp = listenAction(window, "pointerup", {
      action: "side.resize",
      listener: up as EventListener,
    });
  };

  return (
    <aside
      className="sidepanel"
      data-collapsed={collapsed || undefined}
      data-resizing={resizing || undefined}
      data-entering={entering || undefined}
      style={{ "--side-panel-w": `${size.w}px`, "--side-panel-h": `${size.h}px` } as CSSProperties}
      ref={panel}
      role="complementary"
      aria-label={t("composer.side_question")}
      data-action-keydown="side.close"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
        e.stopPropagation();
        onClose();
      }}
    >
      <header>
        <StudioIcon name="chat" />
        <b>{t("composer.side_question")}</b>
        <span className="sidebadge">{t("composer.side_badge_read_only")}</span>
        <button
          type="button"
          className="sidenew"
          data-action="side.new"
          disabled={busy}
          onClick={() => session.newChat()}
        >
          {t("composer.side_new_chat")}
        </button>
        <div className="sideactions">
          <button
            type="button"
            className="sidecollapse"
            data-action="side.collapse"
            aria-expanded={!collapsed}
            aria-controls={contentId}
            aria-label={t(
              collapsed
                ? "composer.expand_the_side_question"
                : "composer.collapse_the_side_question",
            )}
            title={t(
              collapsed
                ? "composer.expand_the_side_question"
                : "composer.collapse_the_side_question",
            )}
            onClick={() => {
              const next = !collapsed;
              setCollapsed(next);
              if (!next) setEntering(true);
            }}
          >
            <StudioIcon name="down" />
          </button>
          <button
            type="button"
            data-action="side.close"
            aria-label={t("composer.close_the_side_question")}
            title={t("composer.close_the_side_question")}
            onClick={onClose}
          >
            <StudioIcon name="close" />
          </button>
        </div>
      </header>
      <div className="sidecontent" id={contentId} hidden={collapsed}>
        <div className="sidebody" aria-live="polite">
          {turns.length === 0 && !pending && (
            <p className="sidehint sideempty">
              {t("composer.ask_about_this_code_or")}
            </p>
          )}
          {turns.map((turn, i) => (
            <div key={i} className="sideturn" data-role={turn.role}>
              {turn.quotes?.map((q) => (
                <blockquote key={q}>{q}</blockquote>
              ))}
              {turn.role === "side" ? (
                <>
                  {turn.reasoning?.trim() && <SideThought reasoning={turn.reasoning} />}
                  <Markdown text={turn.text} images={false} />
                </>
              ) : (
                <p>{turn.text}</p>
              )}
              {turn.role === "side" && onQuote && (
                <button
                  type="button"
                  className="sidetomain"
                  data-action="side.quote-answer"
                  onClick={() =>
                    onQuote(
                      `${turn.text
                        .split("\n")
                        .map((line) => `> ${line}`)
                        .join("\n")}\n`,
                    )
                  }
                >
                  <StudioIcon name="quote" />
                  {t("composer.side_quote_to_main")}
                </button>
              )}
            </div>
          ))}
          {pending && (
            <>
              <div className="sideturn" data-role="me">
                {pending.quotes.map((q) => (
                  <blockquote key={q}>{q}</blockquote>
                ))}
                <p>{pending.question}</p>
              </div>
              {(pending.reasoning.trim() || pending.text) && (
                <div className="sideturn" data-role="side">
                  {pending.reasoning.trim() && (
                    <SideThought reasoning={pending.reasoning} live={pending.phase === "thinking"} />
                  )}
                  {pending.text && <Markdown text={pending.text} images={false} />}
                  {pending.phase === "failed" && (
                    <small className="sidehint">
                      {t("common.interrupted")}
                    </small>
                  )}
                </div>
              )}
            </>
          )}
          {error && !released && (
            <p className="sideerr" role="alert">
              {error}
            </p>
          )}
        </div>
        {busy && pending && (
          <p className="sidehint sideprogress" role="status">
            {pending.phase === "text"
              ? t("composer.answering")
              : pending.phase === "thinking"
                ? t("composer.thinking")
                : pending.phase === "tool"
                  ? t("common.working")
                  : t("composer.waiting_for_the_model")}
            {pending.tool && <> · {pending.tool}</>}
            {" · "}
            <RunClock since={pending.since} />
          </p>
        )}
        <footer>
          {released ? (
            <p className="sidenote sidereleased">{error}</p>
          ) : quotes.length === 0 ? (
            <p className="sidenote">{t("composer.side_select_first")}</p>
          ) : null}
          {quotes.length > 0 && !busy && (
            <ul className="sidequotes">
              {quotes.map((q, i) => (
                <li key={q}>
                  <em>{t("composer.side_quote_label")}</em>
                  <span title={q}>{q}</span>
                  <button
                    type="button"
                    data-action="side.unquote"
                    aria-label={t("composer.remove_quote_n", { n: i + 1 })}
                    onClick={() => session.unquote(i)}
                  >
                    <StudioIcon name="close" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            className="sidequote"
            data-action="side.quote"
            disabled={busy}
            onClick={quoteSelection}
          >
            {t("common.quote_selected_text")}
          </button>
          <div className="sideinput">
            <textarea
              ref={box}
              aria-label={t("composer.ask_the_side_question")}
              value={draft}
              rows={1}
              readOnly={busy || released}
              data-action-change="side.draft"
              data-action-keydown="side.send"
              placeholder={t("composer.ask")}
              onChange={(e) => session.setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  session.send();
                }
              }}
            />
            {/* The send button stays where it was while an answer is being
                written — it is the one that says what happens next, and
                replacing it would take the reader's place in the row. It
                simply cannot be pressed. */}
            <button
              type="button"
              className="sidesend"
              data-action="side.send"
              aria-label={t("common.send")}
              title={t("common.send")}
              disabled={busy || released || !draft.trim()}
              onClick={() => session.send()}
            >
              <StudioIcon name="arrow" />
            </button>
            {/* An answer that is still being written can be stopped: the
                kernel stops writing when the request goes away, and what was
                said before the stop is kept. */}
            {busy && (
              <button
                type="button"
                className="sidesend sidestop"
                data-action="side.stop"
                aria-label={t("common.stop")}
                title={t("common.stop")}
                onClick={() => session.stop()}
              >
                <StudioIcon name="stop" />
              </button>
            )}
          </div>
        </footer>
      </div>
      {!collapsed && (
        <div
          className="sideresize"
          data-action-pointerdown="side.resize"
          role="separator"
          aria-label={t("composer.resize_the_side_question")}
          title={t("composer.resize_the_side_question")}
          onPointerDown={startResize}
        />
      )}
    </aside>
  );
}
