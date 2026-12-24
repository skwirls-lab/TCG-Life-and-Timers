"use client";
import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/ui/cn";
import type { Rotation } from "@/lib/ui/rotation";
import { useBackClose } from "@/lib/hooks/useBackClose";
import { t } from "@/lib/i18n";
import { IconButton } from "./Button";
import { TapButton } from "./TapButton";

interface Props {
  open: boolean;
  onClose: () => void;
  title?: string;
  /** rotate the whole sheet to face a seat's player (LifeTap rotated seat menu) */
  rotation?: Rotation;
  children: ReactNode;
  testId?: string;
  className?: string;
  /** Takes the title's place beside the close button (the title still names the dialog). */
  header?: ReactNode;
  /** Below the scrolling part, always in view. */
  footer?: ReactNode;
  /** Use nearly the whole screen, and a fixed height when the panel is turned to a side. */
  large?: boolean;
}

/** Distance of a large panel from the screen's edge (and its notch), per side. */
const edge = (side: "top" | "bottom" | "left" | "right") =>
  `max(0.375rem, env(safe-area-inset-${side}))`;

/**
 * Modal panel centered over a dimmed board. When `rotation` is 90/180/270 the panel turns to face
 * that seat's player. Closes on X, backdrop tap, Escape and Android Back (SEAT-005).
 */
export function Sheet({
  open,
  onClose,
  title,
  rotation = 0,
  children,
  testId,
  className,
  header,
  footer,
  large = false,
}: Props) {
  useBackClose(open, onClose);
  const panelRef = useRef<HTMLDivElement>(null);

  // Focus moves in once, when the sheet opens. It must not depend on `onClose`: callers pass a new
  // function on every render, and taking the focus back then closes the phone's keyboard mid-word.
  useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  const sideways = rotation === 90 || rotation === 270;
  // The room on the screen, along and across the panel's own reading direction.
  const tall = large ? `100dvh - ${edge("top")} - ${edge("bottom")}` : "92dvh";
  const across = large ? `100vw - ${edge("left")} - ${edge("right")}` : "92vw";
  const max = large ? "44rem" : "40rem";
  return (
    <div className="fixed inset-0 z-50" data-testid={testId}>
      <TapButton
        aria-label={t("common.close")}
        className="absolute inset-0 bg-black/70"
        onTap={onClose}
      />
      <div
        className="pointer-events-none absolute inset-0 flex items-center justify-center p-3"
        style={
          large
            ? {
                padding: `${edge("top")} ${edge("right")} ${edge("bottom")} ${edge("left")}`,
              }
            : undefined
        }
      >
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          tabIndex={-1}
          style={{
            transform: `rotate(${rotation}deg)`,
            width: sideways ? `min(calc(${tall}), ${max})` : `min(100%, ${max})`,
            maxHeight: `calc(${sideways ? across : tall})`,
            ...(large && sideways ? { height: `calc(${across})` } : {}),
          }}
          className={cn(
            "pointer-events-auto flex shrink-0 flex-col overflow-hidden rounded-[2rem] bg-surface text-fg shadow-2xl outline-none",
            className,
          )}
        >
          <div className={cn("@container shrink-0", !!header && "border-b border-border")}>
            <div
              className={cn(
                "flex items-center",
                header ? "flex-wrap gap-x-1 pl-4 pr-1.5" : "gap-2 px-4 pt-3",
              )}
            >
              {header ??
                (title ? (
                  <h2 className="flex-1 truncate text-lg font-semibold">{title}</h2>
                ) : (
                  <span className="flex-1" />
                ))}
              <IconButton
                label={t("common.close")}
                onTap={onClose}
                data-testid={testId ? `${testId}-close` : undefined}
                className={header ? "order-2" : undefined}
              >
                <X size={26} />
              </IconButton>
            </div>
          </div>
          <div
            className={cn(
              "min-h-0 flex-1 overflow-y-auto overscroll-contain",
              header ? "p-3" : "px-4 pb-4",
            )}
          >
            {children}
          </div>
          {footer}
        </div>
      </div>
    </div>
  );
}
