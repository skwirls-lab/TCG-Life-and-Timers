"use client";
/** LIFE-002 / TOK-001 / TOK-004 badges; tapping a badge opens the counters tab (LIFE-003). */
import { useMemo } from "react";
import { GameIcon } from "@/components/icons/GameIcon";
import { TapButton } from "@/components/ui/TapButton";
import { t, tp } from "@/lib/i18n";
import { cn } from "@/lib/ui/cn";
import { useSeat } from "@/state/gameStore";
import { useSetting } from "@/state/settingsStore";
import { seatBadges, type BadgeView } from "./boardHelpers";
import type { Box } from "./tileLayout";

/** The badges a seat shows. */
export function useBadges(seatId: string): BadgeView[] {
  const mode = useSetting("badges");
  const key = useSeat(seatId, (_s, g) => JSON.stringify(seatBadges(g, seatId, mode)));
  return useMemo(() => (key ? (JSON.parse(key) as BadgeView[]) : []), [key]);
}

interface Props {
  index: number;
  badges: BadgeView[];
  box: Box;
  /** How many fit; with more, the last place says how many are left. */
  slots: number;
  onOpen: (counterId?: string) => void;
}

export function Badges({ index, badges, box, slots, onOpen }: Props) {
  if (badges.length === 0 || slots < 1) return null;
  const small = box.w < 40;
  // One place for several badges: the first one, with the count of the others beside it; on the
  // smallest tiles only the count.
  const keep = Math.max(small ? 0 : 1, slots - 1);
  const shown = badges.length > slots ? badges.slice(0, keep) : badges;
  const more = badges.length - shown.length;
  const folded = more > 0 && slots === 1 && !small;
  const chip = (key: string, testId: string, label: string, body: React.ReactNode, id?: string) => (
    <TapButton
      key={key}
      data-testid={testId}
      aria-label={label}
      onTap={() => onOpen(id)}
      className="relative flex h-[1.875rem] items-center justify-center rounded-full before:absolute before:-inset-x-1 before:inset-y-0 focus-visible:outline-2 focus-visible:outline-white"
      style={{ width: small ? box.w : 46 }}
    >
      <span
        className={cn(
          "flex h-[1.625rem] max-w-full items-center justify-center overflow-hidden rounded-full bg-black/65 font-bold tabular text-white",
          small ? "w-full text-xs" : "gap-0.5 px-1.5 text-sm",
        )}
      >
        {body}
      </span>
    </TapButton>
  );
  return (
    <div
      data-testid={`seat-${index}-badges`}
      className="pointer-events-auto absolute flex flex-row-reverse flex-wrap-reverse content-start gap-x-0.5"
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
    >
      {shown.map((b) =>
        chip(
          b.key,
          `seat-${index}-badge-${b.key}`,
          t("board.badge.label", { name: b.name, value: b.text }) +
            (folded ? `, ${tp("board.badge.more", more)}` : ""),
          <>
            <GameIcon id={b.icon} size={small ? 12 : 15} className="shrink-0" />
            {b.text && <span>{b.text}</span>}
            {folded && <span className="text-xs text-white/85">+{more}</span>}
          </>,
          b.counterId,
        ),
      )}
      {more > 0 &&
        !folded &&
        chip("more", `seat-${index}-badges-more`, tp("board.badge.more", more), `+${more}`)}
    </div>
  );
}
