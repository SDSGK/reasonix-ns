import { useEffect, useState, type RefObject } from "react";

/** The block the reader is on.
 *
 *  The scroll of the column says which block is in front of them: the last
 *  one whose top has passed the top of the column. It outlives the flash
 *  that marks a landing — the flash says "here", this says where they
 *  stayed. */
export function useSettingHere(root: RefObject<HTMLElement | null>, at: string): string {
  const [here, setHere] = useState("");
  useEffect(() => {
    const panel = root.current?.querySelector<HTMLElement>(".prefs-main");
    if (!panel) return;
    const read = () => {
      const top = panel.getBoundingClientRect().top;
      let found = "";
      for (const block of panel.querySelectorAll<HTMLElement>("[data-setting]")) {
        // A block that is not drawn has no box of its own, and must not be
        // counted as the one being read.
        const box = block.getBoundingClientRect();
        if (!box.height) continue;
        if (box.top - top > 24) break;
        found = block.getAttribute("data-setting") ?? found;
      }
      setHere(found);
    };
    read();
    panel.addEventListener("scroll", read, { passive: true });
    const grew = new ResizeObserver(read);
    grew.observe(panel);
    return () => {
      panel.removeEventListener("scroll", read);
      grew.disconnect();
    };
  }, [root, at]);
  return here;
}
