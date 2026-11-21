import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

/** The small pill that sits above each section heading, with its white disc. */
export function Badge({
  children,
  icon = "arrowUpRight",
}: {
  children: ReactNode;
  icon?: IconName;
}) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full bg-[#1d1d21] py-1 pl-3.5 pr-1 text-[12.5px] text-ink/80">
      {children}
      <span
        aria-hidden
        className="grid size-5 place-items-center rounded-full bg-ink text-black"
      >
        <Icon name={icon} className="size-3" strokeWidth={2.4} />
      </span>
    </span>
  );
}
