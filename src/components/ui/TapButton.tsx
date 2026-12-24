"use client";
import type { ButtonHTMLAttributes, Ref, SyntheticEvent } from "react";
import { useTap } from "@/lib/hooks/useTap";

export interface TapButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "onClick" | "type"
> {
  /** Finger, mouse, keyboard or screen reader; also while other fingers are on the screen. */
  onTap: (e: SyntheticEvent<HTMLButtonElement>) => void;
  ref?: Ref<HTMLButtonElement>;
}

/** An unstyled button for the board: it works while other people touch the screen (INP-001). */
export function TapButton({ onTap, ref, children, ...rest }: TapButtonProps) {
  const tap = useTap<HTMLButtonElement>(onTap);
  return (
    <button ref={ref} type="button" {...rest} {...tap}>
      {children}
    </button>
  );
}
