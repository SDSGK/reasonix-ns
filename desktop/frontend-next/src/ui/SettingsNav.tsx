import { StudioIcon } from "./StudioIcon";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { ICON, NAV, SECTION_DESC, SETTINGS, leavesOf, pageHome, type Section, type SettingEntry } from "./prefsnav";
import { arrowTabs } from "./tablist";
import { pagesOf } from "./settingPages";
import { UpdateDot } from "./UpdateDot";
import { useFolded } from "./usefold";
import { listenAction } from "./listen";
import { useShellGraphics } from "./GraphicsSection";
import { host } from "../port/host";

interface Props {
  at: Section;
  values: Record<Section, string>;
  shown: (id: Section) => boolean;
  danger: (id: Section) => boolean;
  disabled: boolean;
  onSelect: (id: Section) => void;
  page?: string;
  onPage?: (section: Section, page: string) => void;
  /** Where the reader asked to be taken: a block inside a section. The scroll
   *  belongs to the screen that owns the column — this list only says which
   *  block, and the screen decides where the column is scrolled to. */
  onAnchor?: (section: Section, anchor: string) => void;
  /** The blocks the page draws, in the order it draws them. */
  order?: readonly string[];
  /** The block the reader is on. */
  current?: string;
}

/** How long a fold takes. The tree that is folding away stays on screen for
 *  the length of it, so the list does not jump while the fold is read. */
const FOLD_MS = 240;

export function SettingsNav({ at, values, shown, danger, disabled, onSelect, page, onPage, onAnchor, order, current }: Props) {
  const strip = useRef<HTMLElement>(null);
  const phone = useFolded("phone");
  // The section whose blocks are on screen, the one that is folding away, and
  // whether the one on screen has finished growing. One section at a time —
  // every block of every section at once is a list nobody can aim at.
  const [open, setOpen] = useState<Section | null>(null);
  const [closing, setClosing] = useState<Section | null>(null);
  const [grown, setGrown] = useState(false);
  // The section on screen, kept beside the state: a fold has to know what was
  // open before it can fold it away.
  const held = useRef<Section | null>(null);
  const frame = useRef(0);

  /** Unfold a tree on the next frame, so the fold is seen rather than jumped. */
  const unfold = useCallback((id: Section) => {
    cancelAnimationFrame(frame.current);
    setGrown(false);
    frame.current = requestAnimationFrame(() => {
      if (held.current === id) setGrown(true);
    });
  }, []);

  // The tree follows the page: the section being read shows its blocks, and
  // the one that was showing them goes with the page it belonged to.
  useEffect(() => {
    held.current = at;
    setOpen(at);
    setClosing(null);
    unfold(at);
    return () => cancelAnimationFrame(frame.current);
  }, [at, unfold]);

  // A tree that is folding away is taken off the screen once the fold is over.
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => setClosing(null), FOLD_MS);
    return () => clearTimeout(timer);
  }, [closing]);

  /** Open a section's blocks, folding away the one that was open. */
  const show = useCallback((id: Section) => {
    const was = held.current;
    if (was === id) return;
    held.current = id;
    setOpen(id);
    setClosing(was && was !== id ? was : null);
    unfold(id);
  }, [unfold]);

  /** Fold a section's blocks away. */
  const fold = useCallback((id: Section) => {
    if (held.current !== id) return;
    held.current = null;
    setOpen(null);
    setGrown(false);
    // The tree stays for the length of the fold, so the list does not jump
    // while the fold is being read.
    setClosing(id);
  }, []);

  // The same visibility the search answers by, so the list never offers a
  // block the page does not draw.
  const graphics = useShellGraphics();
  const inShell = host().inShell();
  const drawable = (e: SettingEntry) =>
    !e.hidden && shown(e.section) &&
    (e.anchor !== "graphics" || graphics !== null) &&
    (e.anchor !== "global-shortcut" || inShell);
  useEffect(() => {
    if (!phone) return;
    strip.current?.querySelector("[aria-selected='true']")?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }, [phone, at, page]);
  useEffect(() => {
    const nav = strip.current;
    if (!phone || !nav) return;
    const sideways = (e: Event) => {
      const wheel = e as WheelEvent;
      if (wheel.deltaX !== 0 || wheel.deltaY === 0) return;
      nav.scrollLeft += wheel.deltaY;
      wheel.preventDefault();
    };
    return listenAction(nav, "wheel", { action: "settings.sections-scroll", listener: sideways }, { passive: false });
  }, [phone]);
  const jump = (entry: SettingEntry) => {
    // Without a screen to scroll, the best the list can do is open the page
    // the block lives on.
    if (onAnchor) onAnchor(entry.section, entry.anchor);
    else onSelect(pageHome(entry.section));
  };
  // Where a block sits on the page is where the page draws it: the catalogue
  // files a block under the section that owns it, and the page draws it where
  // it reads best. A reader who picks a name from the list lands on the block
  // that name is on, so the list follows the page.
  const rank = (anchor: string) => {
    const place = order?.indexOf(anchor) ?? -1;
    return place < 0 ? Number.MAX_SAFE_INTEGER : place;
  };
  return (
    <nav ref={strip} className="prefs-nav" role="tablist" aria-label={t("settings.settings_sections")} onKeyDown={arrowTabs}>
      {NAV.map(([group, items]) => {
        const rows = items.filter(([id]) => shown(id));
        if (rows.length === 0) return null;
        return (
          <Fragment key={group}>
            {group && <div className="navsec">{t(group)}</div>}
            {rows.map(([id, name]) => {
              const leaves = leavesOf(id)
                .filter((leaf) => drawable(leaf.entry))
                .map((leaf) => ({ ...leaf, children: leaf.children.filter(drawable).sort((a, b) => rank(a.anchor) - rank(b.anchor)) }))
                .sort((a, b) => rank(a.entry.anchor) - rank(b.entry.anchor));
              const isOpen = open === id;
              // A tree that is folding away is still on screen: it is being
              // read as it goes.
              const onScreen = isOpen || closing === id;
              return (
                <Fragment key={id}>
                  <div className="prefs-row">
                    <button id={`prefs-${id}`} role="tab" className="prefs-tab" title={[t(name), values[id]].filter(Boolean).join(" · ")}
                      data-action="settings.section" data-value={id}
                      tabIndex={at === id && pagesOf(id).length === 0 ? 0 : -1} data-open={isOpen ? "" : undefined}
                      aria-selected={at === id} disabled={disabled} data-danger={danger(id) ? "" : undefined}
                      onClick={() => onSelect(id)}>
                      {ICON[id]}
                      {id === "account" && <UpdateDot />}
                      <span className="nm">{t(name)}</span>
                    </button>
                    <button className="prefs-twist" title={`${isOpen ? t("收起") : t("展开")}：${t(name)}`}
                      data-action="settings.nav-toggle" data-value={id}
                      aria-expanded={isOpen} aria-label={`${isOpen ? t("收起") : t("展开")}：${t(name)}`}
                      disabled={disabled} onClick={() => (isOpen ? fold(id) : show(id))}>
                      <StudioIcon name={isOpen ? "minus" : "plus"} />
                    </button>
                  </div>
                  {onScreen && (
                    <div className="prefs-tree" data-open={isOpen && grown ? "" : undefined}
                      data-closing={closing === id ? "" : undefined} role="group" aria-label={t(name)}>
                      <div className="prefs-tree-items">
                        <div className="prefs-tree-scroll">
                        {leaves.map((leaf) => (
                          <Fragment key={leaf.entry.anchor}>
                            <button id={`prefs-${id}-${leaf.entry.anchor}`} role="link" className="prefs-leaf" title={t(leaf.entry.title)}
                              data-action="settings.section" data-value={leaf.entry.section} data-target={leaf.entry.anchor}
                              aria-current={current === leaf.entry.anchor ? "true" : undefined}
                              tabIndex={0} disabled={disabled}
                              onClick={() => jump(leaf.entry)}>
                              <span className="nm">{t(leaf.entry.title)}</span>
                            </button>
                            {leaf.children.map((child) => (
                              <button key={child.anchor} id={`prefs-${id}-${child.anchor}`} role="link" className="prefs-leaf prefs-leaf-sub" title={t(child.title)}
                                data-action="settings.section" data-value={child.section} data-target={child.anchor}
                                aria-current={current === child.anchor ? "true" : undefined}
                                tabIndex={0} disabled={disabled}
                                onClick={() => jump(child)}>
                                <span className="nm">{t(child.title)}</span>
                              </button>
                            ))}
                          </Fragment>
                        ))}
                        {pagesOf(id).map((p) => (
                          <button key={p.id} id={`prefs-${id}-${p.id}`} role="tab" className="prefs-page" title={t(p.label)}
                            data-action="settings.page" data-value={`${id}:${p.id}`}
                            tabIndex={page === p.id ? 0 : -1} aria-selected={page === p.id} disabled={disabled}
                            onClick={() => onPage?.(id, p.id)}>
                            <span className="nm">{t(p.label)}</span>
                          </button>
                        ))}
                        </div>
                      </div>
                    </div>
                  )}
                </Fragment>
              );
            })}
          </Fragment>
        );
      })}
    </nav>
  );
}

export function SettingsTitle({ at }: { at: Section }) {
  const group = NAV.find(([, items]) => items.some(([id]) => id === at));
  const name = group?.[1].find(([id]) => id === at)?.[1] ?? at;
  const count = SETTINGS.filter((e) => !e.hidden && !e.within && pageHome(e.section) === at).length;
  const desc = SECTION_DESC[at];
  return (
    <div className="prefs-pagetitle">
      {group?.[0] && <span className="group">{t(group[0])}<StudioIcon name="chevron" /></span>}
      <h2>{t(name)}</h2>
      {(desc || count > 0) && (
        <span className="desc">
          {desc && <span className="what">{t(desc)}</span>}
          {count > 0 && <span className="count">{t("settings.n_items", { n: count })}</span>}
        </span>
      )}
      <p className="usual">{t("settings.page_usual")}</p>
    </div>
  );
}
