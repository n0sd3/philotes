// The simple repetition of the event form, as form values and back to the contract's `IcloudRepeat`.
import { icloudWeekdays, type IcloudRepeat, type IcloudWeekday } from "@philotes/shared";

export type RepeatValues = {
  frequency: "none" | IcloudRepeat["frequency"];
  weekdays: IcloudWeekday[];
  ends: IcloudRepeat["ends"]["type"];
  /** Last day, `YYYY-MM-DD`. */
  until: string;
  count: string;
};

export const NO_REPEAT: RepeatValues = { frequency: "none", weekdays: [], ends: "never", until: "", count: "10" };

export function repeatToValues(repeat: IcloudRepeat | null): RepeatValues {
  if (!repeat) return NO_REPEAT;
  const { ends } = repeat;
  return {
    frequency: repeat.frequency,
    weekdays: repeat.weekdays ?? [],
    ends: ends.type,
    until: ends.type === "until" ? ends.date : "",
    count: ends.type === "count" ? String(ends.count) : NO_REPEAT.count,
  };
}

/** Null for "does not repeat". The weekdays go in Monday-first order, as the server writes them. */
export function valuesToRepeat(v: RepeatValues): IcloudRepeat | null {
  if (v.frequency === "none") return null;
  const ends: IcloudRepeat["ends"] =
    v.ends === "until" ? { type: "until", date: v.until } : v.ends === "count" ? { type: "count", count: Number(v.count) } : { type: "never" };
  return { frequency: v.frequency, ...(v.frequency === "weekly" && { weekdays: icloudWeekdays.filter((d) => v.weekdays.includes(d)) }), ends };
}
