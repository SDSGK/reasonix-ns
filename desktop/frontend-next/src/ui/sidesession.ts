import { useCallback, useEffect, useRef, useState } from "react";
import { reason, say } from "../i18n/kernel";
import { HttpError, type AgentPort } from "../port/port";
import type { SideHandle, SideProgress } from "../port/side";

// A side conversation beside the session: read-only, billed to this session,
// and never part of the main transcript. Its history lives here, in the
// window, rather than in the panel that shows it: closing the panel keeps the
// record, the way a chat tab keeps what was said in it.
//
// The kernel holds the conversation itself and releases it once it has sat
// without a question for the idle window. When that happens the record is still
// here but the thread behind it is gone, so the panel says so and asks for a
// new conversation rather than failing one question at a time.

const QUOTE_CAP = 20000;

export interface SideTurn {
  role: "me" | "side";
  text: string;
  quotes?: string[];
  /** The thought the answer was written after, kept so it can be read again. */
  reasoning?: string;
}

export interface SidePending {
  question: string;
  quotes: string[];
  text: string;
  /** What the model has been thinking while it answers, so far. */
  reasoning: string;
  phase: SideProgress["kind"] | "failed";
  tool?: string;
  since: number;
}

export interface SideSession {
  /** What was said, oldest first. It survives the panel being closed. */
  turns: SideTurn[];
  /** Passages carried into the next question. */
  quotes: string[];
  draft: string;
  pending: SidePending | null;
  error: string;
  busy: boolean;
  /** The kernel released this conversation for sitting idle: the record is
   *  still here, but the model no longer remembers it, so the only way on is
   *  a new conversation. */
  released: boolean;
  setDraft: (text: string) => void;
  quote: (text: string) => void;
  unquote: (index: number) => void;
  send: () => void;
  /** Stops an answer that is still being written. What was said before the
   *  stop is kept: the reader stops it, they do not lose it. */
  stop: () => void;
  /** Start over: the record goes, and the kernel's conversation with it. */
  newChat: () => void;
}

/** Whether the kernel said it released the conversation rather than refusing
 *  the question for some other reason. */
function wasReleased(e: unknown): boolean {
  return e instanceof HttpError && e.reason?.code === "side.released";
}

/** The sentence a released conversation gets. The kernel words it, so a reader
 *  is told the same thing whichever side noticed the release first. */
const releasedSentence = () => say({ code: "side.released" });

export function useSideSession(port: AgentPort): SideSession {
  const [turns, setTurns] = useState<SideTurn[]>([]);
  const [quotes, setQuotes] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<SidePending | null>(null);
  const [error, setError] = useState("");
  const [released, setReleased] = useState(false);
  // The conversation the kernel is holding for this window, and the promise
  // that opened it: the handle names what to release, the promise is what to
  // release once it arrives.
  const opened = useRef<Promise<SideHandle> | null>(null);
  const handle = useRef<SideHandle | null>(null);
  // The last moment the conversation did something, and the window the kernel
  // will hold it for. Together they say when the thread behind the record goes.
  const active = useRef({ at: Date.now(), idleSeconds: 0 });
  // Whether this window still wants the conversation. A pane that goes away
  // stops holding it, even if the kernel has not answered the opening yet.
  const alive = useRef({ here: true });
  // The thought the current answer is being written after. It is held here
  // rather than read back off the pending state, because the answer arrives
  // after the last frame of thinking and the record needs the whole of it.
  const thought = useRef("");
  // The answer so far, and the handle that can stop it: the kernel stops
  // writing when the request goes away, so a stop is a request withdrawn.
  const said = useRef("");
  const asking = useRef<AbortController | null>(null);

  const quote = useCallback((text: string) => {
    const said = text.trim();
    if (!said) return;
    setQuotes((all) => (all.includes(said) ? all : [...all, said.slice(0, QUOTE_CAP)]));
  }, []);

  const unquote = useCallback((index: number) => {
    setQuotes((all) => all.filter((_, at) => at !== index));
  }, []);

  // The kernel releases the conversation on its own. When that happens the
  // record stays, but the thread is gone, and the panel says so before the
  // next question is refused.
  const release = useCallback(() => {
    handle.current = null;
    opened.current = null;
    setReleased(true);
    setError(releasedSentence());
  }, []);

  useEffect(() => {
    const window = active.current.idleSeconds;
    if (!window) return;
    const left = active.current.at + window * 1000 - Date.now();
    if (left <= 0) {
      release();
      return;
    }
    const timer = setTimeout(release, left);
    return () => clearTimeout(timer);
  }, [release, released, turns.length, pending]);

  const send = useCallback(() => {
    const question = draft.trim();
    if (!question || released) return;
    // An answer that is still being written is the only thing that stops a
    // question. A failed one does not: the box gets the question back and the
    // person can ask it again, and the interrupted answer goes with the retry.
    if (pending && pending.phase !== "failed") return;
    const sent = quotes;
    thought.current = "";
    said.current = "";
    const ctl = new AbortController();
    asking.current = ctl;
    setPending({ question, quotes: sent, text: "", reasoning: "", phase: "waiting", since: Date.now() });
    setError("");
    // What was asked leaves the box the moment it is sent, and comes back only
    // if the ask fails.
    setDraft("");
    setQuotes([]);
    void (async () => {
      try {
        opened.current ??= port.openSide();
        const held = await opened.current;
        if (!alive.current.here) {
          // The window left while the kernel was opening it: nothing here will
          // ever ask it a question, so it goes back. The cleanup that ran with
          // the window is what releases it — closing it here would ask the
          // kernel to forget the same conversation twice.
          return;
        }
        handle.current = held;
        active.current = { at: Date.now(), idleSeconds: held.idleSeconds };
        const answer = await port.askSide(held.id, question, sent, (progress) => {
          if (progress.kind === "thinking") thought.current += progress.reasoning ?? "";
          if (progress.kind === "text") said.current += progress.text ?? "";
          setPending((current) =>
            current && {
              ...current,
              text: progress.kind === "text" ? current.text + (progress.text ?? "") : current.text,
              reasoning: thought.current,
              phase: progress.kind,
              tool: progress.tool,
            },
          );
        }, ctl.signal);
        active.current = { at: Date.now(), idleSeconds: held.idleSeconds };
        setTurns((all) => [
          ...all,
          { role: "me", text: question, quotes: sent },
          { role: "side", text: answer, reasoning: thought.current },
        ]);
        setPending(null);
      } catch (e) {
        // A stop is not a failure: the answer that was being written is kept,
        // and the question is not handed back to be asked again.
        if (ctl.signal.aborted) {
          setTurns((all) => [
            ...all,
            { role: "me", text: question, quotes: sent },
            { role: "side", text: said.current, reasoning: thought.current },
          ]);
          setPending(null);
          return;
        }
        setDraft((now) => now || question);
        setQuotes((now) => (now.length ? now : sent));
        if (wasReleased(e)) {
          // The kernel has no conversation left to answer in: the record stays,
          // the thread is gone, and the way on is a new conversation.
          setPending(null);
          release();
          return;
        }
        setError(reason(e));
        setPending((current) => current && { ...current, phase: "failed" });
        // An opening that never produced a handle must not be reused: the next
        // question opens a fresh one rather than asking the same dead promise.
        if (!handle.current) opened.current = null;
      } finally {
        if (asking.current === ctl) asking.current = null;
      }
    })();
  }, [draft, pending, quotes, released, port, release]);

  // stop ends an answer that is still being written. The kernel stops when the
  // request goes away, so withdrawing it is the stop.
  const stop = useCallback(() => {
    asking.current?.abort();
  }, []);

  const newChat = useCallback(() => {
    const held = handle.current;
    handle.current = null;
    opened.current = null;
    active.current = { at: Date.now(), idleSeconds: 0 };
    setTurns([]);
    setQuotes([]);
    setDraft("");
    setPending(null);
    setError("");
    setReleased(false);
    // The kernel's copy goes with the record: this is the one way to give the
    // quota back before the idle window does it.
    if (held) void port.closeSide(held.id).catch(() => {});
  }, [port]);

  // A session that ends takes its side conversation with it: the kernel
  // releases it, and this window stops holding an id that names nothing.
  useEffect(() => {
    alive.current = { here: true };
    return () => {
      alive.current = { here: false };
      const held = handle.current;
      const opening = opened.current;
      handle.current = null;
      opened.current = null;
      if (held) void port.closeSide(held.id).catch(() => {});
      else if (opening) void opening.then((h) => port.closeSide(h.id)).catch(() => {});
    };
  }, [port]);

  return {
    turns,
    quotes,
    draft,
    pending,
    error,
    busy: pending !== null && pending.phase !== "failed",
    released,
    setDraft,
    quote,
    unquote,
    send,
    stop,
    newChat,
  };
}
