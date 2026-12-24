/**
 * When a seat still counts for the profile it was loaded from. One rule for Setup, the seat menu
 * and the settings page: the seat keeps the profile (and its deck) as long as it carries the
 * profile's name. A different name is a different person, so the game must not go to the profile's
 * or the deck's record; the way a name is written (capitals, spacing) makes no difference.
 */
import type { Seat, SeatAction } from "@/engine";
import { normalizeName } from "@/lib/db";

/** What a seat was linked to, with the profile's own name to compare against. */
export interface ProfileLink {
  profileId: string;
  profileName: string;
  deckId?: string;
  deckName?: string;
}

/** Is `name` the profile's name? An empty name is nobody's. */
export function sameProfileName(profileName: string, name: string): boolean {
  const n = normalizeName(name);
  return n !== "" && n === normalizeName(profileName);
}

type LinkedSeat = Pick<Seat, "id" | "name" | "profileId">;

/**
 * Seat actions for renaming a seat: the name, and the profile link when the name says otherwise.
 *
 * @param link the link the seat had when the editing started, if known: its profile's name decides
 *   (else the seat's current name does), and typing that name again links the seat back.
 */
export function renameSeatActions(
  seat: LinkedSeat,
  name: string,
  link?: ProfileLink | null,
): SeatAction[] {
  if (!name.trim()) return [];
  const out: SeatAction[] = [{ type: "SEAT_RENAME", seatId: seat.id, name }];
  if (seat.profileId !== undefined) {
    const reference = link?.profileId === seat.profileId ? link.profileName : seat.name;
    if (!sameProfileName(reference, name)) out.push({ type: "SEAT_SET_PROFILE", seatId: seat.id });
  } else if (link && sameProfileName(link.profileName, name)) {
    const { profileName: _name, ...rest } = link;
    out.push({ type: "SEAT_SET_PROFILE", seatId: seat.id, ...rest });
  }
  return out;
}
