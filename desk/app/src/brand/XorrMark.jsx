/**
 * XORR's mark and wordmark, copied from xorr-v2 (landing/src/components/XorrMark.tsx, web Mark): an X of two rounded
 * strokes, lavender falling and white rising over it through a gap cut in the ground colour, with a small lavender
 * point top right. ORR follows in the bold weight.
 */
const LAVENDER = "#AB9FF2";
const WHITE = "#F7F7F8";

export function XorrMark({ ground = "#000000", title }) {
  return (
    <svg viewBox="0 0 100 100" role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <line x1="25" y1="27" x2="73" y2="75" stroke={LAVENDER} strokeWidth="17" strokeLinecap="round" />
      <line x1="25" y1="75" x2="73" y2="27" stroke={ground} strokeWidth="27" strokeLinecap="round" />
      <line x1="25" y1="75" x2="73" y2="27" stroke={WHITE} strokeWidth="17" strokeLinecap="round" />
      <circle cx="84" cy="16" r="6.5" fill={LAVENDER} />
    </svg>
  );
}

export function XorrWordmark() {
  return (
    <span className="xorr-wordmark" role="img" aria-label="XORR">
      <XorrMark />
      <b aria-hidden="true">ORR</b>
    </span>
  );
}
