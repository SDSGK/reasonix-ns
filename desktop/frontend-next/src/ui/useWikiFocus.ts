import { useEffect, useSyncExternalStore } from "react";
import { watchWikiFocus, wikiFocusRequest } from "./wikiGenerate";

/** Show the pane a wiki is being generated in. The pane was just created on
 *  the kernel, so refresh the local list first — otherwise focusPane's id is
 *  not in it and the next reload resets to the first pane. */
export function useWikiFocus(refreshPanes: () => Promise<unknown>, focusPane: (id: string) => void): void {
  const request = useSyncExternalStore(watchWikiFocus, wikiFocusRequest);
  useEffect(() => {
    if (request) void refreshPanes().then(() => focusPane(request.id));
  }, [request?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
}
