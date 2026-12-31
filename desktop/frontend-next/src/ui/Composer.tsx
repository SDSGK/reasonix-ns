import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ArrowUp, Square } from "lucide-react";
import { useFolded } from "./usefold";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import { reason } from "../i18n/kernel";
import { keepPasteAsFile, type PasteChip } from "./pastekeep";
import { attachmentRefsFor, dropUnlinkedCards, receiveAttachmentRefs, restoreAttachmentCards, sendableText, uploadedCard, uploadedName } from "./attachment_handoff";
import { TooltipButton } from "./TooltipButton";
import type { AgentPort, ChipCall, SessionStatus, WorkspaceGit, WorkspaceInfo } from "../port/port";
import { Picker } from "./Menu";
import { BranchChip } from "./BranchChip";
import { WorktreeChip } from "./WorktreeChip";
import { useWorktreeSetup, WorktreeSetupFailure } from "./useWorktreeSetup";
import { WorktreeSetupPage } from "./WorktreeSetupPage";
import { Policy } from "./Policy";
import { chosenGroups, groupHeadings, modelLabel, modelMenu, modelTooltip, narrowToGroups } from "./modelmenu";
import { useModelRefusal } from "./modelrefusal";
import { ModelGroupChips } from "./ModelGroupChips";
import { useModelHealth } from "./modelhealth";
import { effortReading, effortShort, effortsFor, forcesThinkingFor } from "./effort";
import { ModelEffortAside } from "./modeleffort";
import { hasVendorMark, VendorMark } from "./vendormarks";
import { CompletionMenu, useCompletion } from "./Completion";
import { ChipMirror, useSkillChips } from "./ChipMirror";
import { SkillDetail } from "./SkillDetail";
import { useIme } from "./ime";
import { usePlaceholderFit } from "./placeholderfit";
import { useTypedPlaceholder } from "./firstRise";
import { useFitHeight } from "./fitHeight";
import { onComposerHintChange, showsComposerHint, useRunningMessageIntent, useSendShortcut } from "../state/prefs";
import { runningSendIntent, sendAria, sendHint, sendsOnKey } from "./sendkey";
import { countLines, pasteIsLong, planTone, planVerb } from "./intake";
import { nameOf, previewURL } from "./chipfile";
import { useIntake } from "./useIntake";
import type { Dropped } from "./filedrop";
import type { Quote } from "./cards/SayCard";
import { StudioIcon } from "./StudioIcon";
import { usePromptRefine } from "./PromptRefine";
import { useProviderOrder } from "../state/providerorder";
import { useModelFilter, writeModelFilter } from "../state/modelfilter";
import { useDraft } from "./useDraft";
import type { Submitted } from "./usesubmit";
import { touchKeyboard } from "./touchKeyboard";
import { chipId, chipName, isPicture, quoteBlock, releaseChip, wrapHeld, type Chip } from "./composerChips";
import { ComposerShots } from "./composer_shots";
import { ComposerExpandDialog, HeldEditDialog } from "./ComposerExpandDialog";
import { useAttachmentPreview, attachmentRefNamesInText, isImageAttachmentName } from "./AttachmentRefDialog";
import { readRememberedModel, type ModelMemoryScope } from "./modelMemory";
import { UNCONFIGURED_REF } from "./ConnectNote";

// What the composer says about the model it took: the one it carried over
// from the memory, or the one it could not carry because the catalogue no
// longer offers it.
type ModelNote =
  | { kind: "carried"; model: string; from: ModelMemoryScope }
  | { kind: "missing"; model: string };

interface Props {
  worktreeTarget?: HTMLElement | null;
  onWorktreePhase?: (phase: string | null) => void;
  fresh?: boolean;
  // The project this conversation belongs to. The model memory is kept per
  // project, and a project with no reading of its own falls back to the one
  // the machine keeps for every project.
  scope?: string;
  // How many times this conversation was opened as a new one. A new
  // conversation may take the remembered model even when it already carries a
  // transcript; an old one may not.
  newAt?: number;
  port: AgentPort;
  status: SessionStatus | null;
  running: boolean;
  queued?: boolean;
  // Text a card asked to be quoted, and a counter that makes the same text
  // twice two requests. Quoting the same reply again is an ordinary thing to
  // do, and comparing the string alone would drop the second one.
  quote?: Quote;
  // A line taken back from the queue. The counter makes the same text twice
  // two requests, as it does for a quote.
  restore?: { n: number; text: string };
  // Text another surface hands the composer, such as a file reference; it goes
  // in at the caret with a space on either side.
  inject?: { n: number; text: string; session?: { id: string; title: string } };
  // Resolves false when the line never left, so what was typed comes back
  // rather than being lost to a refusal the user could not have prevented.
  // Bumped when something outside asks for the cursor — answering a plan card
  // with "revise" is a request to say what to change, and the saying happens here.
  focus?: number;
  onSubmit: (text: string, chips?: ChipCall) => Promise<Submitted>;
  onChanged: () => void;
  onError: (e: unknown) => void;
  onSettings?: (section?: string) => void;
  queueStrip?: ReactNode;
  changeCount?: number;
  countElsewhere?: boolean;
  // Git state follows changeCount's refresh path (turn boundaries and writes).
  // null is unread; repo:false is a workspace without a repository.
  git?: WorkspaceGit | null;
  workspace?: WorkspaceInfo | null;
  // The switch already answers with the workspace's Git state.
  onTreeChanged?: (git: WorkspaceGit) => void;
  // Bumped when settings change; a source edited there can change the ladder.
  pulse?: number;
  draftKey?: string;
}

export function Composer({ port, status, running, queued = false, quote, restore, inject, focus, onSubmit, onChanged, onError, onSettings = () => {}, queueStrip, changeCount = 0, countElsewhere = false, git = null, workspace = null, onTreeChanged, pulse = 0, draftKey = "", fresh = false, scope = "", newAt = 0, worktreeTarget, onWorktreePhase }: Props) {
  const touch = touchKeyboard();
  const refPreview = useAttachmentPreview(port);
  const providerOrder = useProviderOrder();
  const modelGroups = useModelFilter();
  const [submitting, setSubmitting] = useState(false);
  // The model the last conversation in this browser ran on. A new window that
  // has no model of its own — or one still sitting on the machine's default —
  // starts on it; a session that named a model keeps it.
  const [modelNote, setModelNote] = useState<ModelNote | null>(null);
  // The kernel's answer when it refuses a model switch: said inside the menu,
  // because the menu is open over the corner a toast would land in.
  const { note: modelRefusalNote, setRefusal: setModelRefusal, refuse: refuseModelChange } = useModelRefusal();
  const worktree = useWorktreeSetup(port, fresh && !!git?.repo, status?.workspaceRoot ?? "", onChanged, onTreeChanged, status?.sessionPath ?? "");
  const [setupDraft, setSetupDraft] = useState<{ text: string; files: string[] }>({ text: "", files: [] });
  const setupPhase = worktree.stage?.phase ?? null;
  useEffect(() => { onWorktreePhase?.(setupPhase); }, [onWorktreePhase, setupPhase]);
  const { text, setText, beginSubmit, finishSubmit } = useDraft(draftKey, submitting);
  // The caret decides which token is being completed, so it is state here
  // rather than something read off the element when a menu happens to open.
  const [caret, setCaret] = useState(0);
  const [shots, setShots] = useState<Chip[]>([]);
  const uploads = useRef(new Map<string, AbortController>());
  useEffect(() => () => {
    uploads.current.forEach((upload) => upload.abort());
    uploads.current.clear();
  }, []);
  const [stopping, setStopping] = useState(false);
  const phone = useFolded("phone");
  const [toolsOpen, setToolsOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // Layout, not a value typed in a box: ref测量后只在结论翻转时 render 一次。
  const [canExpand, setCanExpand] = useState(false);
  const [editingChip, setEditingChip] = useState<string | null>(null);
  const [editBody, setEditBody] = useState("");
  const submittingRef = useRef(false);
  const stoppingRef = useRef(false);
  const picker = useRef<HTMLInputElement>(null);
  const modelHealth = useModelHealth(port, pulse);
  const { models, loadModels } = modelHealth;
  const menuItems = modelMenu(models, providerOrder, status?.modelRef, modelHealth.readings);
  const chosenModelGroups = chosenGroups(menuItems, modelGroups);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const box = useRef<HTMLTextAreaElement>(null);
  const hadSetup = useRef(false);
  useEffect(() => {
    if (hadSetup.current && !setupPhase) box.current?.focus();
    hadSetup.current = !!setupPhase;
  }, [setupPhase]);
  const refine = usePromptRefine(port, text, (next) => {
    setText(next);
    setCaret(next.length);
    box.current?.focus();
  });
  const guide = useId();
  const completionId = useId();
  const attachTipId = useId();
  // Set only when a completion moved the caret: the browser puts it at the end
  // of a programmatic value, which is wrong for anything accepted mid-line.
  const pending = useRef<number | [number, number] | null>(null);

  // A drop lands where the caret is, and the handler that receives it was built
  // once — so the position it reads has to be a ref, not the render's copy.
  const caretRef = useRef(0);
  const type = (next: string, at: number) => {
    setText(next);
    setCaret(at);
    caretRef.current = at;
  };

  // A quote rides above the box like a long paste does, for the same reason: an
  // answer pasted into the composer becomes the composer. It is material for
  // the question, not the question, so it stays removable until the turn goes.
  useEffect(() => {
    if (!quote?.n) return;
    setShots((prev) => [
      ...prev,
      { k: "quote", id: chipId(), body: quote.text, turn: quote.turn, source: quote.source, lines: countLines(quote.text) },
    ]);
    queueMicrotask(() => box.current?.focus());
  }, [quote?.n]);

  const restoredAt = useRef(restore?.n ?? 0);
  useEffect(() => {
    if (!restore?.n || restore.n === restoredAt.current) return;
    restoredAt.current = restore.n;
    setText((prev) => {
      const next = !prev.trim() || prev.trim() === restore.text.trim()
        ? restore.text : `${prev.replace(/\s+$/, "")}\n${restore.text}`;
      pending.current = next.length;
      return next;
    });
    queueMicrotask(() => box.current?.focus());
  }, [restore?.n]);

  const injectedAt = useRef(inject?.n ?? 0);
  useEffect(() => {
    if (!inject?.n || inject.n === injectedAt.current) return;
    injectedAt.current = inject.n;
    if (inject.session) {
      addSession(inject.session);
      queueMicrotask(() => box.current?.focus());
      return;
    }
    const where = caret;
    setText((prev) => {
      const at = Math.min(where, prev.length);
      const lead = at > 0 && !/\s$/.test(prev.slice(0, at)) ? " " : "";
      const piece = lead + inject.text + " ";
      pending.current = at + piece.length;
      return prev.slice(0, at) + piece + prev.slice(at).replace(/^ /, "");
    });
    queueMicrotask(() => box.current?.focus());
  }, [inject?.n]);

  const moveTo = useCallback((next: string, at: number) => {
    pending.current = at;
    type(next, at);
  }, []);
  const chips = useSkillChips(box, text, moveTo);
  const addSession = useCallback((s: { id: string; title: string }) => setShots((prev) => prev.some((c) => c.k === "session" && c.session === s.id) ? prev : [...prev, { k: "session", id: chipId(), session: s.id, title: s.title }]), []);
  const menu = useCompletion(port, text, caret, (next, at) => {
    moveTo(next, at);
    box.current?.focus();
  }, chips, addSession);
  // The body of the panel beside the list, so the right arrow can hand the
  // focus over to it and the panel can hand it back.
  const detailBody = useRef<HTMLDivElement>(null);
  // The row the panel is about. It is the highlighted one: the list and the
  // panel are two views of the same row. The panel stands for the whole
  // command, so it says what the one line of the list had to cut away.
  // Only the command menu has commands to explain: the menu that completes a
  // parameter's value has nothing to say about the value.
  const detailItem = menu.open && menu.completion.kind === "slash"
    ? menu.completion.items[menu.active]
    : undefined;
  const ime = useIme();
  const sendShortcut = useSendShortcut();
  const runningIntent = runningSendIntent(useRunningMessageIntent(), chips.list.some((c) => c.kind !== "attachment"));

  // A counter, not a boolean: asking twice in a row has to move the cursor twice.
  useEffect(() => {
    if (focus) box.current?.focus();
  }, [focus]);

  // The kernel's own report that no turn is live ends a stop even when the
  // turn-done event never reached this window.
  const kernelIdle = status?.running === false;
  useEffect(() => {
    if (running && !kernelIdle) return;
    stoppingRef.current = false;
    setStopping(false);
  }, [running, kernelIdle]);

  const placeCaret = useCallback((el: HTMLTextAreaElement) => {
    if (pending.current === null) return;
    const [from, to] = typeof pending.current === "number" ? [pending.current, pending.current] : pending.current;
    el.setSelectionRange(from, to);
    pending.current = null;
  }, []);
  // Cap the growing box so a long draft scrolls and earns the expand icon;
  // an unbounded box never reports overflow for typed text.
  const fitRoom = useCallback((el: HTMLTextAreaElement) => {
    const line = parseFloat(getComputedStyle(el).lineHeight) || 22;
    const cap = typeof window === "undefined" ? line * 10 : Math.min(line * 10, window.innerHeight * 0.4);
    return Math.max(line * 2, cap);
  }, []);
  useFitHeight(box, text, placeCaret, fitRoom);
  // A held paste is the other "does not fit" case, before text overflows.
  const measureOverflow = useCallback(() => {
    const el = box.current;
    const next = !!el && (el.scrollHeight > el.clientHeight + 1 || shots.length > 0);
    setCanExpand((prev) => prev === next ? prev : next);
  }, [shots.length]);
  useLayoutEffect(measureOverflow, [measureOverflow, text]);
  useEffect(() => {
    window.addEventListener("resize", measureOverflow);
    return () => window.removeEventListener("resize", measureOverflow);
  }, [measureOverflow]);
  const showHint = useSyncExternalStore(onComposerHintChange, showsComposerHint, showsComposerHint);
  const fittedPlaceholder = usePlaceholderFit(box, queued ? [t("composer.keep_typing_to_queue_further"), t("composer.keep_typing"), "…"] : running ? [t("composer.you_can_keep_typing_while"), t("composer.keep_typing"), "…"] : [t("composer.describe_a_task_question_or"), t("composer.describe_a_task"), "…"]);
  const typedPlaceholder = useTypedPlaceholder(fittedPlaceholder, text.length > 0);
  const placeholder = showHint ? typedPlaceholder : "";
  // Attachments ride into the turn as path references, exactly as they do from
  // the CLI; a held-back paste follows the typed text as the material it is about.
  const keepPaste = (chip: PasteChip) => keepPasteAsFile(port, chip, setShots, (name) => { chips.attachRef(name); setShots((prev) => prev.filter((x) => x.id !== chip.id)); });
  const send = () => {
    if (submittingRef.current || shots.some((c) => c.k === "attachment" && c.state !== "ready")) return;
    const v = text.trim();
    if (!v && shots.length === 0) return;
    // The note said where the model came from; a message on its way has
    // answered it.
    setModelNote(null);
    setExpanded(false);
    setEditingChip(null);
    const refs = [...attachmentRefsFor(text, shots), ...shots.flatMap((c) => (c.k === "session" ? ["@session:" + c.session] : []))];
    // 未存文件的粘贴和引用仍整段送给模型，只在外面包一层渲染层认得的标记：
    // 消息渲染时收成下划线锚点，不必给 wire 加分段字段，历史重读也认得。
    const pastes = shots.flatMap((c) => (c.k === "paste" ? [c.saved ? c.saved.pointer.trim() : wrapHeld("paste", c.body)] : []));
    // A quote is what the question is about, so it leads; a held-back paste is
    // the material the answer needs and follows what was typed.
    const quotes = shots.flatMap((c) => (c.k === "quote" ? [wrapHeld("quote", quoteBlock(c))] : []));
    const compose = (t: string) => [...quotes, [...refs, sendableText(t).trim()].filter(Boolean).join(" "), ...pastes].filter(Boolean).join("\n\n");
    const line = compose(v);
    const call = chips.call(compose);
    const draft = { text, shots, caret: caretRef.current, chips: chips.held() };
    if (worktree.selection || worktree.stage) setSetupDraft({ text: v, files: shots.map(chipName) });
    const restoreDraft = (select = false) => {
      finishSubmit(false);
      pending.current = select ? [0, draft.text.length] : draft.caret;
      type(draft.text, draft.caret);
      chips.restore(draft.chips);
      setShots((current) => [...draft.shots, ...current]);
      if (!worktree.selection && !worktree.stage) queueMicrotask(() => box.current?.focus());
    };
    beginSubmit(text);
    submittingRef.current = true;
    setSubmitting(true);
    type("", 0);
    setShots([]);
    void (async () => {
      try {
        if (worktree.selection || worktree.stage) {
          const prepared = await worktree.prepare(draft.shots.flatMap((chip) => chip.k === "attachment" && chip.a ? [chip.a.path] : chip.k === "paste" && chip.saved ? [chip.saved.path] : []));
          if (!prepared) { restoreDraft(); return; }
        }
        const sent = await (call ? onSubmit(line, call) : onSubmit(line));
        if (sent === true) {
          finishSubmit(true);
          worktree.dismiss();
          draft.shots.forEach(releaseChip);
        }
        else {
          // A command this connection will never run is left selected, so the
          // next thing typed replaces it instead of joining it.
          restoreDraft(sent === "shell_unavailable");
          worktree.dismiss();
        }
      } catch (e) {
        restoreDraft();
        if (!(e instanceof WorktreeSetupFailure)) onError(e);
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    })();
  };

  const insert = useCallback((snippet: string) => {
    const el = box.current;
    const at = el ? el.selectionStart : caretRef.current;
    setText((prev) => {
      const cut = Math.min(at, prev.length);
      const next = prev.slice(0, cut) + snippet + prev.slice(cut);
      pending.current = cut + snippet.length;
      return next;
    });
  }, []);

  const discard = useCallback((c: Chip) => {
    uploads.current.get(c.id)?.abort(); uploads.current.delete(c.id);
    if (c.k === "attachment" && c.inBox) chips.detachRef(c.name);
    releaseChip(c); setShots((prev) => prev.filter((x) => x !== c));
  }, [chips]);
  // Names come from the text, not chips.list (briefly empty between a keystroke
  // and the chip reconcile); a chip that reappears gets its card back too.
  const boxRefs = attachmentRefNamesInText(text).join("\n"); const chipRefs = chips.list.flatMap((c) => (c.kind === "attachment" ? [c.name] : [])).join("\n");
  useEffect(() => { setShots((prev) => dropUnlinkedCards(prev, boxRefs ? boxRefs.split("\n") : [])); restoreAttachmentCards(chipRefs ? chipRefs.split("\n") : [], setShots, port); }, [boxRefs, chipRefs, port]);
  const upload = useCallback(
    (id: string, blob: File) => {
      const controller = new AbortController();
      uploads.current.get(id)?.abort();
      uploads.current.set(id, controller);
      void port
        .attach(blob, blob.name, controller.signal)
        .then((a) => {
          const name = uploadedName(a); if (name) chips.attachRef(name);
          setShots((prev) => prev.map((c) => uploadedCard(c, id, a)));
        })
        .catch((e: unknown) =>
          setShots((prev) => prev.map((c) => (c.k === "attachment" && c.id === id ? { ...c, state: "failed", error: reason(e) } : c))),
        )
        .finally(() => {
          if (uploads.current.get(id) === controller) uploads.current.delete(id);
        });
    },
    [port],
  );

  const attach = useCallback(
    (blobs: File[]) => {
      if (blobs.length === 0 || submittingRef.current) return;
      const added: Chip[] = blobs.map((blob) => ({
        k: "attachment",
        id: chipId(),
        name: blob.name,
        state: "adding",
        blob,
        url: blob.type.startsWith("image/") ? previewURL(blob) : undefined,
      }));
      setShots((prev) => [...prev, ...added]);
      for (const c of added) if (c.k === "attachment" && c.blob) upload(c.id, c.blob);
    },
    [upload],
  );

  // A dropped file is referenced where it lives. Copying it in is what let a
  // turn edit the copy and report the edit as done while the file the user
  // pointed at never changed. Only the host can mint the token: whether a path
  // is inside the workspace compares two spellings of one location.
  const refIn = useCallback(
    (paths: string[]) => {
      port
        .dropRefs(paths)
        .then((refs) => {
          const took = refs.flatMap((r) =>
            r.ref
              ? [{
                  k: "attachment" as const,
                  id: chipId(),
                  name: nameOf(r.path ?? r.ref),
                  state: "ready" as const,
                  a: { path: r.path ?? "", ref: r.ref, image: r.image },
                }]
              : [],
          );
          if (took.length > 0) setShots((prev) => [...prev, ...took]);
          const refused = refs.flatMap((r) => (r.error ? [r.error] : []));
          if (refused.length > 0) onError(new Error(refused.join("\n")));
        })
        .catch(onError);
    },
    [port, onError],
  );

  // One place decides what a payload becomes, whichever channel carried it.
  // Clipboard files are copied into host-owned attachments. Their native
  // paths can belong to a source application's restricted or short-lived cache.
  const paste = (e: { preventDefault(): void; clipboardData: DataTransfer }) => {
    if (submitting) { e.preventDefault(); return; }
    const files = [...e.clipboardData.files];
    if (files.length > 0) { e.preventDefault(); attach(files.map((file) => new File([file], file.name, { type: file.type }))); return; }
    const body = e.clipboardData.getData("text/plain");
    if (!pasteIsLong(body)) return;
    // Long enough to bury the composer. It still goes with the turn — it is
    // just held beside the box instead of becoming it.
    e.preventDefault(); setShots((prev) => [...prev, { k: "paste", id: chipId(), body, lines: countLines(body) }]);
  };

  const receive = useCallback(
    (d: Dropped) => {
      if (d.attachments?.length) receiveAttachmentRefs(d.attachments, chips, setShots, port);
      if (d.paths.length > 0) refIn(d.paths);
      else if (d.files.length > 0) attach(d.files);
      if (d.text) insert(d.text + " ");
      box.current?.focus();
    },
    [chips, refIn, attach, insert, port],
  );

  const { plan: drag, ref: dropzone } = useIntake({
    root: status?.workspaceRoot ?? status?.cwd,
    onReceive: receive,
  });

  const efforts = effortsFor(models, status?.modelRef);
  const currentMark = models.find((m) => m.ref === status?.modelRef)?.mark;
  // Whether this model says anything about reasoning levels at all. The session
  // may still carry one from a model that did, and printing that would be the
  // composer answering for an endpoint that never spoke.
  const declared = efforts.length > 0;
  const forcedThinking = forcesThinkingFor(models, status?.modelRef);
  const modelLb = modelLabel(models, status);
  const carriedAt = useRef(false);
  const lastNewAt = useRef(newAt);
  useEffect(() => {
    // A conversation opened as new gets another reading of the memory: the
    // one it was opened with is no longer the last word on what to use.
    if (lastNewAt.current !== newAt) {
      lastNewAt.current = newAt;
      carriedAt.current = false;
    }
    if (carriedAt.current || !status) return;
    const remembered = readRememberedModel(scope);
    if (!remembered) return;
    const current = status.modelRef;
    if (current === remembered.ref) return;
    const named = !!current && current !== UNCONFIGURED_REF;
    if (named) {
      // A session that chose a model of its own keeps it. One still on the
      // machine's default has nothing of its own to lose, but it only gives
      // it up while the conversation is a new one.
      if (!models.some((m) => m.ref === current && m.default)) return;
      if (!fresh && !newAt) return;
    }
    // A model the catalogue no longer offers cannot be chosen; the memory
    // stays for the day its provider comes back, and the composer says so
    // rather than leaving the reader to think it forgot. An empty catalogue
    // is the catalogue not read yet, and says nothing either way.
    if (!models.some((m) => m.ref === remembered.ref)) {
      if (!models.length) return;
      carriedAt.current = true;
      setModelNote({ kind: "missing", model: remembered.ref });
      return;
    }
    carriedAt.current = true;
    void port.setModel(remembered.ref).then(() => {
      setModelNote({ kind: "carried", model: remembered.ref, from: remembered.scope });
      onChanged();
    }, onError);
  }, [status, models, fresh, newAt, scope, port, onChanged, onError]);
  // A model switch rebuilds the runtime kernel-side; other controls here may
  // land at once. Each click needs its own pending state: greying the whole
  // shelf says nothing can change while only one control waits on the kernel.
  const busyRef = useRef(new Set<string>());
  // onFailure is for the one control whose failure is told where it happened:
  // the model menu covers the corner a toast lands in. Others keep the toast.
  const change = (key: string, call: () => Promise<void>, onFailure?: (e: unknown) => void) => {
    if (busyRef.current.has(key)) return;
    busyRef.current.add(key);
    setBusy((b) => ({ ...b, [key]: true }));
    void Promise.resolve().then(call).then(onChanged).catch(onFailure ?? onError).finally(() => {
      busyRef.current.delete(key);
      setBusy((b) => ({ ...b, [key]: false }));
    });
  };

  const adding = shots.some((c) => c.k === "attachment" && c.state === "adding");
  const failed = shots.some((c) => c.k === "attachment" && c.state === "failed");
  const hasDraft = text.trim().length > 0 || shots.some((c) => c.k !== "attachment" || c.state === "ready");
  const lines = countLines(text);
  const showCount = text.length >= 240 || lines > 3;
  const sendDisabled = submitting || stopping || adding || failed || !hasDraft || !!worktree.stage;
  const warnPictures = status?.vision === false && (shots.some((c) => c.k === "attachment" && c.state === "ready" && isPicture(c)) || attachmentRefNamesInText(text).some(isImageAttachmentName));

  const setupPage = worktree.stage && <WorktreeSetupPage stage={worktree.stage} task={setupDraft.text} files={setupDraft.files} busy={submitting} onRetry={send} onCancel={() => void worktree.cancel()} onEdit={worktree.dismiss}/>;
  // composer_shots.tsx 不在本任务写域，编辑入口做成紧贴 chip 行的一排小按钮；
  // 展开弹窗里也放同一排，两级都能单独编辑同一段 shot。
  const editableShots = shots.filter((c): c is Extract<Chip, { k: "paste" | "quote" }> => c.k === "paste" || c.k === "quote");
  const editingShot = editableShots.find((c) => c.id === editingChip);
  const saveEdit = () => {
    if (!editingShot) return;
    const next = editBody;
    setShots((prev) => prev.map((c) => c.id === editingShot.id && (c.k === "paste" || c.k === "quote") ? { ...c, body: next, lines: countLines(next) } as Chip : c));
    setEditingChip(null);
  };
  // Editing is now an icon inside each paste/quote card itself, not a
  // separate row below the chips.
  const openShotEdit = useCallback((c: Chip) => {
    if (c.k !== "paste" && c.k !== "quote") return;
    setEditingChip(c.id);
    setEditBody(c.body);
  }, []);
  const stop = () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    setStopping(true);
    void port.cancel().then(onChanged, (e: unknown) => {
      stoppingRef.current = false;
      setStopping(false);
      onError(e);
    });
  };
  return (<>
    {setupPage && (worktreeTarget ? createPortal(setupPage, worktreeTarget) : setupPage)}
    <div className="dropzone" ref={dropzone} data-worktree-setup={worktree.stage ? "" : undefined} inert={!!worktree.stage}>
      {menu.open && (
        <CompletionMenu
          id={completionId}
          items={menu.completion.items}
          active={menu.active}
          kind={menu.completion.kind}
          query={menu.completion.query ?? ""}
          kb={menu.kb}
          onPick={menu.accept}
          onHover={menu.hover}
          detail={detailItem ? (
            <SkillDetail
              item={detailItem}
              home={box}
              bodyRef={detailBody}
              onSwitch={menu.move}
              onRelease={() => box.current?.focus()}
              onLeave={() => menu.dismiss()}
            />
          ) : undefined}        />
      )}
      <div role="status" aria-live="polite" aria-label={t("common.completions")}>
        {menu.loading && !menu.open && <div className="menu slashmenu">
          <div className="mnone">{t("composer.loading_commands_and_skills")}</div>
        </div>}
      </div>
      {/* What letting go will do, said before it happens. A drop that only
          reports afterwards is the pattern this replaces. */}
      {drag && (
        <p className="intake" data-tone={planTone(drag)} role="status" aria-live="polite">
          {planVerb(drag)}
        </p>
      )}
      {refine.card}
      {shots.length > 0 && (
        <ComposerShots shots={shots} setShots={setShots} discard={discard} insert={insert} onUpload={upload} keepPaste={keepPaste} onEdit={openShotEdit} onOpen={refPreview.open} />
      )}
      {/* A warning cannot be the last horizontally scrolling attachment: that
          is exactly where it disappears when there are enough files to matter. */}
      {warnPictures && (
        <p className="shotwarn" role="status">
          {status?.visionDeclared === false
            ? t("composer.nobody_has_said_whether_this")
            : t("composer.this_model_does_not_read")}
        </p>
      )}
      {queueStrip}
      <div className="fmain">
        {canExpand && (
          <TooltipButton
            className="composer-expand-toggle"
            data-action="composer.expand"
            title={t(expanded ? "composer.collapse_input" : "composer.expand_input")}
            aria-label={t(expanded ? "composer.collapse_input" : "composer.expand_input")}
            aria-expanded={expanded}
            onClick={() => setExpanded((on) => !on)}
          >
            <StudioIcon name={expanded ? "collapseAll" : "expand"} />
            <span className="sr-only">{t(expanded ? "composer.collapse_input" : "composer.expand_input")}</span>
          </TooltipButton>
        )}
        <textarea
          data-action-keydown="session.send" data-window-keys=""
          ref={box}
          rows={1}
          value={text}
          data-chips={chips.list.length > 0 ? "" : undefined}
          placeholder={placeholder}
          role="combobox"
          aria-label={t("composer.task_input")}
          aria-describedby={guide}
          aria-keyshortcuts={sendAria(sendShortcut, touch)}
          aria-busy={submitting}
          readOnly={submitting}
          aria-expanded={menu.open}
          aria-controls={menu.open ? completionId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={menu.open ? `${completionId}-${menu.active}` : undefined}
          onChange={(e) => type(e.target.value, e.target.selectionStart)}
          // Focus that lands in the panel beside the list is not focus that
          // left the box: the menu is still being read.
          onBlur={(e) => {
            const next = e.relatedTarget as HTMLElement | null;
            if (next?.closest?.(".skilldetail")) return;
            menu.dismiss();
          }}
          // Arrow keys and clicks move the caret without changing the text, and
          // the caret is what decides which token the menu is completing.
          onKeyUp={(e) => setCaret(chips.snap(e.currentTarget, caret))}
          onClick={(e) => setCaret(chips.snap(e.currentTarget, caret))}
          data-action-paste="session.attach"
          onPaste={paste}
          {...ime.handlers}
          onKeyDown={(e) => {
            if (!ime.isIme(e.nativeEvent) && refine.onKey(e)) return;
            // Picking a word from an input method is not typing in this box: its
            // Enter confirms a candidate, and acting on it would send a
            // half-written message or accept a completion nobody asked for.
            if (ime.isIme(e.nativeEvent)) {
              // Esc dismisses the candidate window; letting it through would
              // cancel the running turn as a side effect of closing an IME.
              if (e.key === "Escape") e.stopPropagation();
              // That Enter belongs to the input method, so it must do nothing —
              // returning without stopping it left the textarea to insert a
              // newline, which is why the first Enter after a word broke the line
              // and only the second one sent.
              if (e.key === "Enter") e.preventDefault();
              return;
            }
            const sendKey = sendsOnKey(e, sendShortcut, touch);
            if (menu.open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              menu.move(e.key === "ArrowDown" ? 1 : -1);
              return;
            }
            // Tab descends into directories; Enter confirms the highlighted reference.
            // The configured modifier chord sends the draft even with a menu open.
            if (menu.open && (e.key === "Tab" || (e.key === "Enter" && !menu.typedChosen && !(sendShortcut === "modifier_enter" && sendKey))) && !e.shiftKey) {
              e.preventDefault();
              menu.accept(undefined, e.key === "Tab" ? "descend" : "confirm");
              return;
            }
            // Esc closes the menu and stops there: reaching the app would cancel
            // the running turn, which is not what dismissing a menu means.
            if ((menu.open || menu.loading) && e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              menu.dismiss();
              return;
            }
            if (sendKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <ChipMirror box={box} text={text} chips={chips.list} onRef={refPreview.open} />
      </div>
      <div className="composeguide" id={guide}>
        <span className="composecaps" aria-hidden="true">
          <span><kbd>/</kbd>{t("composer.commands_and_skills")}</span>
          <span><kbd>@</kbd>{t("composer.reference_files")}</span>
        </span>
        <span className="composehint" aria-live="polite">
          {stopping
            ? t("composer.stopping")
            : submitting
            ? t("common.sending")
            : adding
              ? t("composer.adding_attachments")
              : failed
                ? t("composer.an_attachment_failed_retry_or")
                : sendHint(sendShortcut, running, touch, runningIntent)}
        </span>
        {showCount && <span className="fcount">{t("composer.n_characters_lines_lines", { n: text.length, lines })}</span>}
      </div>
      <div className="row">
        {/* 拖进来和粘贴都走同一条路，但那两个都得先有一张图在手边。点开系统
            选择器是唯一不需要预备动作的入口。 */}
        <input
          ref={picker}
          data-action-change="session.attach"
          type="file"
          multiple
          hidden
          onChange={(e) => {
            attach([...(e.target.files ?? [])]);
            // 同一张图再选一次也要能进来，所以每次用完清空。
            e.target.value = "";
          }}
        />
        <div className="turntools" data-more={phone && toolsOpen ? "" : undefined}>
          <button
            className="mode plain attach studio-attach studio-addfile"
            aria-label={t("composer.add_an_attachment")}
            aria-describedby={attachTipId}
            onClick={() => picker.current?.click()}
          >
            <StudioIcon name="plus" />
            <span className="studio-control-tip" id={attachTipId} role="tooltip">
              <b>{t("composer.add_an_attachment")}</b>
              <span>{t("composer.you_can_also_drop_or")}</span>
            </span>
          </button>
        <div className="studio-mode-control">
          <Picker
            className="mode studio-mode-picker"
            triggerAction="plan.mode"
            data-action="plan.mode"
            ariaPressed={status?.plan ?? false}
            place="bottom"
            title={t("composer.work_mode")}
            menuClassName="composer-menu mode-menu"
            current={status?.plan ? "plan" : "agent"}
            pending={busy["plan"]}
            items={[
              { value: "__mode", label: t("composer.work_mode"), right: t("common.current_task"), header: true },
              { value: "agent", label: "Agent", desc: t("composer.run_tasks_with_enabled_tools") },
              { value: "plan", label: "Plan", desc: t("composer.plan_steps_before_changing_files") },
            ]}
            onPick={(value) => change("plan", () => port.setPlanMode(value === "plan"))}
            label={<><StudioIcon name={status?.plan ? "tasks" : "agent"} /><span className="studio-sr-label">{t("common.plan")}</span><span>{status?.plan ? "Plan" : "Agent"}</span><StudioIcon name="down" /></>}
          />
        </div>
        {git?.repo && (worktree.sources || status?.workspaceRoot) ? <WorktreeChip port={port} workspace={workspace} onChanged={onChanged} onSwitched={onTreeChanged} onError={onError} changeCount={countElsewhere ? 0 : changeCount} sources={worktree.sources ?? { available: false, sourceRoot: status?.workspaceRoot ?? "", sources: [] }} canCreate={fresh && !!worktree.sources?.available} selection={worktree.selection} branch={git.branch} busy={submitting || running} onSelect={worktree.setSelection} refresh={worktree.refresh} /> : <BranchChip port={port} git={git} changeCount={changeCount} countElsewhere={countElsewhere} onChanged={onChanged} onSwitched={onTreeChanged} onError={onError} />}
        {/* The toggle keeps its legacy meaning: it follows `plan`, which the
            kernel turns off the moment a plan is approved. The lifecycle is a
            separate reading — an approved plan is still running, and saying so
            here is not the same as offering to turn planning back on. */}
        {status?.planPhase === "executing" && (
          <span className="mode plain" data-plan-phase="executing" title={t("composer.executing_an_approved_plan")}>
            <span className="lb">{t("composer.executing_plan")}</span>
          </span>
        )}
        <Policy port={port} status={status} onChanged={onChanged} onBoundary={() => onSettings("tools:sandbox")} />
        {/* The two that work on what is being written stand beside the model
            that would answer them, rather than beside the button that brings
            files in. */}
        {refine.button}
        <div className="studio-model-group">
          {modelNote && (
            <span className="studio-model-hint" role="status" data-note={modelNote.kind}>
              <StudioIcon name={modelNote.kind === "carried" ? "history" : "warning"} />
              <span>{modelNote.kind === "carried"
                ? t(modelNote.from === "project" ? "composer.model_carried_over_in_project" : "composer.model_carried_over", { model: modelLabel(models, { modelRef: modelNote.model }) })
                : t("composer.model_memory_missing", { model: modelLabel(models, { modelRef: modelNote.model }) })}</span>
            </span>
          )}
          <Picker
            wrapClassName="studio-model-control"
            className="mode model-picker"
            data-action="model.select"
            sheet
            place="bottom"
            align="end"
            title={modelTooltip(models, status?.modelRef, modelLb, status && declared ? effortReading(status.effort, status.modes) : undefined)}
            current={status?.modelRef}
            items={narrowToGroups(menuItems, chosenModelGroups)}
            head={<>{modelRefusalNote}<ModelGroupChips headings={groupHeadings(menuItems)} chosen={chosenModelGroups} onChange={writeModelFilter} /></>}
            menuClassName="studio-model-menu composer-menu"
            searchAlways
            searchPlaceholder={t("composer.search_models_or_providers")}
            menuTitle={<><b>{t("composer.choose_model")}</b><small>{t("composer.for_future_tasks")}</small></>}
            onOpen={() => { setModelNote(null); setModelRefusal(""); void modelHealth.check(loadModels()); }}
            pending={busy["model"] || busy["effort"] || busy["mode"]}
            asideClassName="studio-effort-menu"
            stayOpen={(ref) => ref !== "__manage-models"}
            onPick={(ref) => {
              setModelNote(null);
              setModelRefusal("");
              if (ref === "__manage-models") { onSettings("providers"); return; }
              // A pick is not what the next window should open on: only a turn
              // that ran on it says so.
              change("model", () => port.setModel(ref), (e) => refuseModelChange(e, onError));
            }}
            aside={status ? (close) => (
              <ModelEffortAside close={close} efforts={efforts} modelLb={modelLb} effort={status.effort} modes={status.modes}
                declared={declared} forcedThinking={forcedThinking} onSettings={onSettings}
                onEffort={(level) => change("effort", () => port.setEffort(level))}
                onMode={(mode) => change("mode", () => port.setModelMode(mode))} />
            ) : undefined}
            label={<>{hasVendorMark(currentMark) && <VendorMark slug={currentMark} size={14} />}<span className="nm">{modelLb}</span>{status && <><i className="studio-model-sep" aria-hidden="true" /><span className="studio-effort-reading"><StudioIcon name="brain" />{declared ? effortShort(status.effort, status.modes) : t("common.not_declared")}</span></>}<StudioIcon name="down" /></>}
          />
        </div>
        {phone && (
          <button type="button" className="mode plain turn-more" data-action="composer.more-tools" aria-expanded={toolsOpen} aria-label={t("composer.more_tools")} onClick={() => setToolsOpen((on) => !on)}>
            <StudioIcon name="more" />
          </button>
        )}
        </div>
        <span className="go">
          {/* While a turn runs the single go button is two states of one
              control: an empty draft turns it into Stop (cancel the whole
              turn), a typed draft turns it into Steer (join the next tool
              boundary). The two acts are different and must never be mixed —
              only the shape is shared. The prompt glyph sits beside the button
              rather than in the box, so it cannot be dragged into a selection. */}
          <span className="prompt" aria-hidden="true">
            <StudioIcon name="chevron" />
          </span>
          {running && !hasDraft ? (
            <button
              className="btn stop"
              data-primary
              data-action="session.stop"
              data-pending={stopping ? "" : undefined}
              aria-label={t(stopping ? "composer.stopping" : "composer.stop")}
              disabled={stopping}
              aria-busy={stopping}
              onClick={stop}
            >
              <span className="ic" aria-hidden="true">
                <Square fill="currentColor" strokeWidth={0} />
              </span>
              <span>{t(stopping ? "composer.stopping" : "composer.stop")}</span>
            </button>
          ) : (
            <button
              className="btn send"
              aria-label={t(submitting ? "common.sending" : running ? runningIntent === "followup" ? "composer.queue" : "common.steer" : "common.send")}
              data-primary={running ? undefined : ""}
              data-action="session.send"
              data-running={running ? "" : undefined}
              disabled={sendDisabled}
              aria-busy={submitting}
              onClick={send}
            >
              <span className="ic" aria-hidden="true">
                <ArrowUp />
              </span>
              <span>{t(submitting ? "common.sending" : running ? runningIntent === "followup" ? "composer.queue" : "common.steer" : "common.send")}</span>
            </button>
          )}
        </span>
      </div>
    </div>
    <ComposerExpandDialog
      open={expanded}
      value={text}
      onChange={type}
      onClose={() => setExpanded(false)}
      chips={chips.list}
      onRef={refPreview.open}
      onPaste={paste}
    >
      <div className="composer-expand-shots">
        {shots.length > 0 && (
          <ComposerShots shots={shots} setShots={setShots} discard={discard} insert={insert} onUpload={upload} keepPaste={keepPaste} onEdit={openShotEdit} onOpen={refPreview.open} />
        )}
      </div>
    </ComposerExpandDialog>
    <HeldEditDialog
      open={!!editingShot}
      kind={editingShot?.k === "quote" ? "quote" : "paste"}
      body={editBody}
      onChange={setEditBody}
      onSave={saveEdit}
      onClose={() => setEditingChip(null)}
    />
  {refPreview.dialog}</>);
}
