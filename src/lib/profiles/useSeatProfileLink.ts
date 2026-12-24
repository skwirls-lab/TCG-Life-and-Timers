"use client";
/** The profile a seat is (or, since this editor opened, was) linked to; see ./link.ts. */
import { useEffect, useState } from "react";
import type { Seat } from "@/engine";
import type { ProfileLink } from "./link";
import { getProfile } from "./repo";

export function useSeatProfileLink(
  seat: Pick<Seat, "name" | "profileId" | "deckId" | "deckName">,
): ProfileLink | null {
  const [link, setLink] = useState<ProfileLink | null>(null);
  const { name, profileId, deckId, deckName } = seat;
  const known = link?.profileId === profileId && link?.deckId === deckId;
  useEffect(() => {
    // Unlinked by a new name: keep the last link, so typing the old name again restores it.
    if (!profileId || known) return;
    let live = true;
    void getProfile(profileId)
      .catch(() => undefined)
      .then((p) => {
        if (!live) return;
        setLink({
          profileId,
          profileName: p?.name ?? name,
          ...(deckId ? { deckId } : {}),
          ...(deckName ? { deckName } : {}),
        });
      });
    return () => {
      live = false;
    };
  }, [profileId, deckId, deckName, name, known]);
  return link;
}
