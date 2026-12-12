import { MAIL_INBOX_FOLDER_ID } from "@philotes/shared";

/** `/email/:accountId/:folderId[/:uidValidity/:uid]`, with the search kept in `?q=`. */
export function mailPath(accountId: string, folderId: string = MAIL_INBOX_FOLDER_ID, message?: { uidValidity: string; uid: number }, q = ""): string {
  const path = `/email/${accountId}/${folderId}${message ? `/${message.uidValidity}/${message.uid}` : ""}`;
  return q ? `${path}?q=${encodeURIComponent(q)}` : path;
}
