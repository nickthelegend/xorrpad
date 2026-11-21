import type { ReactNode } from "react";
import { Reveal } from "./Reveal";

/** A bento tile: XORR's one panel surface on black, no outline. */
export function Card({
  children,
  className = "",
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  return (
    <Reveal
      delay={delay}
      className={`relative overflow-hidden rounded-[20px] bg-[#0f0f12] ${className}`}
    >
      {children}
    </Reveal>
  );
}

/** The large faint circle the reference lets bleed off a card's edge. */
export function Arc({ className = "" }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={`pointer-events-none absolute size-80 rounded-full border border-white/[0.05] ${className}`}
    />
  );
}
