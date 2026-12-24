/** Sends the card with the phone's share sheet, or saves it as a file. */

export type SendResult = "shared" | "cancelled" | "failed";

type ShareNavigator = Partial<Pick<Navigator, "share" | "canShare">>;

/** Can this browser hand a picture to other apps? (Most phones; few computers.) */
export function canSend(file: File, nav: ShareNavigator = navigator): boolean {
  return typeof nav.share === "function" && nav.canShare?.({ files: [file] }) === true;
}

export async function sendCard(
  file: File,
  title: string,
  nav: ShareNavigator = navigator,
): Promise<SendResult> {
  try {
    await nav.share!({ files: [file], title });
    return "shared";
  } catch (e) {
    return e instanceof Error && e.name === "AbortError" ? "cancelled" : "failed";
  }
}

export function saveCard(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
