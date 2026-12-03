import { useLayoutEffect, useState, type RefObject } from "react";

/** The blocks a page draws, in the order it draws them.
 *
 *  The catalogue files a block under the section that owns it, but the page
 *  draws it where it reads best — so the list on the left follows the page,
 *  not the table. It is read off the drawn page, because that page is the
 *  only thing that knows the order.
 *
 *  It is read again when the page changes and when the page grows, because
 *  most of these blocks arrive with their data rather than with the page. */
export function useSettingOrder(root: RefObject<HTMLElement | null>, at: string): string[] {
  const [order, setOrder] = useState<string[]>([]);
  useLayoutEffect(() => {
    const column = root.current?.querySelector(".prefs-col");
    if (!column) return;
    const read = () => {
      const drawn = [...column.querySelectorAll<HTMLElement>("[data-setting]")]
        .map((el) => el.getAttribute("data-setting") ?? "")
        .filter((id) => id !== "");
      setOrder((was) => (was.length === drawn.length && was.every((id, i) => id === drawn[i]) ? was : drawn));
    };
    read();
    const arrived = new MutationObserver(read);
    arrived.observe(column, { childList: true, subtree: true });
    return () => arrived.disconnect();
  }, [root, at]);
  return order;
}
