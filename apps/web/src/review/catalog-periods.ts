import {currentLocale, t} from "@/language/language";

interface Period<Item> {
  readonly items: readonly Item[];
  readonly key: string;
  readonly name: string;
}

/** The number of a calendar day in the time zone of the device. A day with a clock change has 23 or 25 hours. */
function dayNumber(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

function periodOf(date: Date, now: Date): Omit<Period<never>, "items"> {
  const days = dayNumber(now) - dayNumber(date);
  // The clock of the server can be ahead of the device.
  if (days <= 0) return {key: "today", name: t("Today")};
  if (days === 1) return {key: "yesterday", name: t("Yesterday")};
  if (days <= 7) return {key: "week", name: t("Last 7 days")};
  const month = date.toLocaleDateString(
    currentLocale(),
    date.getFullYear() === now.getFullYear() ? {month: "long"} : {month: "long", year: "numeric"},
  );
  return {
    key: `${date.getFullYear()}-${date.getMonth() + 1}`,
    name: month.charAt(0).toLocaleUpperCase(currentLocale()) + month.slice(1),
  };
}

/** The day of an artifact in words: today, yesterday, or its date. */
export function formatDay(timestamp: string, now = new Date()): string {
  const date = new Date(timestamp);
  const days = dayNumber(now) - dayNumber(date);
  if (days <= 0) return t("Today");
  if (days === 1) return t("Yesterday");
  return date.toLocaleDateString(currentLocale(), date.getFullYear() === now.getFullYear()
    ? {day: "numeric", month: "short"}
    : {day: "numeric", month: "short", year: "numeric"});
}

/** Put a list that is in the order of its dates under today, yesterday, the last 7 days, and each month. */
export function groupByPeriod<Item>(
  items: readonly Item[],
  dateOf: (item: Item) => string,
  now = new Date(),
): readonly Period<Item>[] {
  const periods = new Map<string, Period<Item> & {readonly items: Item[]}>();
  for (const item of items) {
    const {key, name} = periodOf(new Date(dateOf(item)), now);
    const period = periods.get(key) ?? {items: [], key, name};
    period.items.push(item);
    periods.set(key, period);
  }
  return [...periods.values()];
}
