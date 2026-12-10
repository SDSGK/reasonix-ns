// modelrefusal.tsx — the kernel's answer to a refused model switch.
import { useEffect, useRef, useState } from "react";
import { modelRefusalText } from "./modelmenu";

/** The refusal and the element to show it in. A menu is open over the corner a
 *  toast lands in, so the answer is said inside it and scrolled into view. */
export function useModelRefusal() {
  const [refusal, setRefusal] = useState("");
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => { if (refusal) holder.current?.scrollIntoView?.({ block: "nearest" }); }, [refusal]);
  const note = refusal ? <div className="studio-policy-note" role="alert" ref={holder}>{refusal}</div> : null;
  // A refusal is the kernel saying "not now", not a failure: everything else
  // stays a failure and goes where failures go.
  const refuse = (e: unknown, otherwise: (e: unknown) => void) => {
    const said = modelRefusalText(e);
    if (said) setRefusal(said);
    else otherwise(e);
  };
  return { note, setRefusal, refuse };
}