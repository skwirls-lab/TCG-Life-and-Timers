"use client";
/**
 * "Share result": one small button for a past game's details and for the end-of-game screen. The
 * card itself (drawing, preview, sharing) loads when it is tapped, so the board doesn't carry it.
 *
 *   <ShareResultButton game={game} />      the game that just ended
 *   <ShareResultButton record={record} />  a past game
 */
import { Share } from "lucide-react";
import { useState, type ComponentProps } from "react";
import { Button } from "@/components/ui";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/share";
import { lazyComponent } from "@/lib/hooks/lazyComponent";
import type { ShareResultSheetProps } from "./ShareResultSheet";

const ShareResultSheet = lazyComponent<ShareResultSheetProps>(() =>
  import("./ShareResultSheet").then((m) => m.ShareResultSheet),
);

type Props = Pick<ShareResultSheetProps, "record" | "game"> &
  Pick<ComponentProps<typeof Button>, "className" | "variant" | "size" | "block">;

export function ShareResultButton({ record, game, ...button }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        icon={<Share aria-hidden size={18} />}
        onClick={() => setOpen(true)}
        data-testid="share-result"
        {...button}
      >
        {t("share.button")}
      </Button>
      {open && <ShareResultSheet record={record} game={game} onClose={() => setOpen(false)} />}
    </>
  );
}
