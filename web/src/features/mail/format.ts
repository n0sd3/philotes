/** Date and time of a message in the owner's time zone: "14 Mar 2027, 10:20". */
export const fullDate = (iso: string, locale: string, timeZone: string | undefined) =>
  new Intl.DateTimeFormat(locale, { timeZone, dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
