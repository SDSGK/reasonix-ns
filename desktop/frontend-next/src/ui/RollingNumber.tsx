import { memo } from "react";

// A number that rolls to its new value instead of snapping. Each digit is a
// vertical strip of 0-9; moving the strip to the new digit animates with a CSS
// transition. Non-digits (separators, signs, a compact "k") render as one
// glyph — sliding "," to "." reads as a glitch, not a count. Formatting is the
// caller's: thousands separators, a leading +/−, or "1.2k" all arrive as text.
const DIGITS = "0123456789";

function Cell({ ch }: { ch: string }) {
  const digit = DIGITS.indexOf(ch);
  if (digit < 0) return <span className="rollnum-glyph">{ch}</span>;
  return (
    <span className="rollnum-cell" aria-hidden="true">
      <span className="rollnum-strip" style={{ transform: `translateY(${-digit * 10}%)` }}>
        {DIGITS.split("").map((d) => <span key={d}>{d}</span>)}
      </span>
    </span>
  );
}

/** Counts and numeric readouts that change while the user watches.
 *  `format` maps the value to the displayed string (default: decimal).
 *  Under prefers-reduced-motion the strip switches with no slide. */
export const RollingNumber = memo(function RollingNumber({ value, format, className, title }: {
  value: number;
  format?: (n: number) => string;
  className?: string;
  title?: string;
}) {
  const text = (format ?? ((n: number) => String(n)))(value);
  return (
    <span className={className ? `rollnum ${className}` : "rollnum"} title={title} aria-label={text} role="text">
      {[...text].map((ch, i) => <Cell ch={ch} key={i} />)}
      <span className="rollnum-sr">{text}</span>
    </span>
  );
});
