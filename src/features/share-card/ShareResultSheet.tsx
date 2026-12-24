"use client";
/** The result card as it will be sent, with Share (where the browser can) and Save image. */
import { Download, Share } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Sheet } from "@/components/ui";
import type { Game } from "@/engine";
import { t } from "@/lib/i18n";
import "@/lib/i18n/scoped/share";
import { getRecord } from "@/lib/records/repo";
import type { GameRecord } from "@/lib/records/types";
import { cardFileName, cardFromGame, cardFromRecord, cardText, type CardData } from "./model";
import { renderCard } from "./draw";
import { canSend, saveCard, sendCard } from "./share";

export interface ShareResultSheetProps {
  /** A past game… */
  record?: GameRecord;
  /** …or the one on the board. Its record counts when there is one (it may have been corrected). */
  game?: Game;
  onClose: () => void;
}

interface Card {
  data: CardData;
  file: File;
  url: string;
}

async function makeCard({ record, game }: Pick<ShareResultSheetProps, "record" | "game">) {
  const now = Date.now();
  const saved = record ?? (game && (await getRecord(game.id).catch(() => undefined)));
  if (!saved && !game) return null;
  const data = saved ? cardFromRecord(saved) : cardFromGame(game!, now);
  const file = await renderCard(data, cardFileName(saved?.endedAt ?? game?.endedAt ?? now));
  return { data, file, url: URL.createObjectURL(file) };
}

export function ShareResultSheet({ record, game, onClose }: ShareResultSheetProps) {
  const [card, setCard] = useState<Card | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    let url: string | null = null;
    makeCard({ record, game }).then(
      (c) => {
        url = c?.url ?? null;
        if (live) setCard(c);
        else if (url) URL.revokeObjectURL(url);
      },
      (e: unknown) => {
        console.warn("[share] card failed", e);
        if (live) setMessage(t("share.drawFailed"));
      },
    );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [record, game]);

  const save = () => {
    if (!card) return;
    saveCard(card.file);
    setMessage(t("share.saved", { file: card.file.name }));
  };
  // Tapped with the picture ready, so the browser still counts it as the user's own action.
  const send = async () => {
    if (!card) return;
    const r = await sendCard(card.file, t("share.message", { game: card.data.gameType }));
    if (r === "shared") onClose();
    else if (r === "failed") setMessage(t("share.failed"));
  };
  const sendable = card !== null && canSend(card.file);

  return (
    <Sheet open onClose={onClose} title={t("share.title")} testId="share-sheet">
      <div className="mx-auto aspect-[4/5] max-h-[58dvh] overflow-hidden rounded-2xl bg-surface-2">
        {card && (
          // eslint-disable-next-line @next/next/no-img-element -- a blob made here
          <img
            src={card.url}
            alt={`${t("share.preview")}. ${cardText(card.data)}`}
            className="size-full object-contain"
            data-testid="share-image"
          />
        )}
      </div>
      <p role="status" className="mt-2 min-h-6 text-center text-sm text-fg-muted">
        {message ?? (card ? "" : t("share.drawing"))}
      </p>
      <div className="mt-1 flex gap-3">
        <Button
          block
          variant={sendable ? "secondary" : "primary"}
          disabled={!card}
          icon={<Download aria-hidden size={20} />}
          onClick={save}
          data-testid="share-save"
        >
          {t("share.save")}
        </Button>
        {sendable && (
          <Button
            block
            variant="primary"
            icon={<Share aria-hidden size={20} />}
            onClick={() => void send()}
            data-testid="share-send"
          >
            {t("share.send")}
          </Button>
        )}
      </div>
    </Sheet>
  );
}
