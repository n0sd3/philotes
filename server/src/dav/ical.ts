// iCalendar components (RFC 5545) on the content-line grammar of the vCard reader. Every property keeps its
// LOGICAL line text: what Philotes does not change is written back exactly as it was read (only re-folded), so
// alarms, X- properties, exceptions and anything Philotes does not know survive an edit.
import { escapeText, foldLine, parseProperty, unescapeText, unfold } from "../modules/transfer/vcard-lines.js";

export type ICalProperty = { line: string; name: string; params: Map<string, string[]>; raw: string };
export type ICalComponent = { name: string; items: Array<ICalProperty | ICalComponent> };

export class ICalError extends Error {
  constructor() {
    super("Unreadable iCalendar");
    this.name = "ICalError";
  }
}

const MAX_DEPTH = 8;

export const isComponent = (item: ICalProperty | ICalComponent): item is ICalComponent => "items" in item;

/**
 * The first VCALENDAR of the text, and whether anything but blank lines follows its END (a second object or stray
 * lines: writing the first back would drop them). Throws `ICalError` when there is none or a component is not closed.
 */
export function parseICalLenient(text: string): { root: ICalComponent; trailing: boolean } {
  const stack: ICalComponent[] = [];
  let root: ICalComponent | null = null;
  let trailing = false;
  for (const line of unfold(text)) {
    if (root) {
      if (line.trim()) trailing = true;
      continue;
    }
    const marker = /^(BEGIN|END):([A-Za-z0-9-]+)$/i.exec(line.trim());
    if (marker) {
      const name = marker[2]!.toUpperCase();
      if (marker[1]!.toUpperCase() === "BEGIN") {
        if (!stack.length && name !== "VCALENDAR") continue;
        if (stack.length >= MAX_DEPTH) throw new ICalError();
        const component: ICalComponent = { name, items: [] };
        stack[stack.length - 1]?.items.push(component);
        stack.push(component);
      } else if (stack.length) {
        if (stack[stack.length - 1]!.name !== name) throw new ICalError();
        const closed = stack.pop()!;
        if (!stack.length) root = closed;
      }
      continue;
    }
    if (!stack.length) continue;
    const parsed = parseProperty(line);
    // A line that does not parse is kept as it is: it is someone else's, not ours to drop.
    stack[stack.length - 1]!.items.push(parsed ? { line, ...parsed } : { line, name: "", params: new Map(), raw: "" });
  }
  if (!root) throw new ICalError();
  return { root, trailing };
}

/** One VCALENDAR and nothing after it; anything else throws `ICalError`. */
export function parseICal(text: string): ICalComponent {
  const { root, trailing } = parseICalLenient(text);
  if (trailing) throw new ICalError();
  return root;
}

function serializeInto(component: ICalComponent, out: string[]): void {
  out.push(`BEGIN:${component.name}`);
  for (const item of component.items) {
    if (isComponent(item)) serializeInto(item, out);
    else out.push(foldLine(item.line));
  }
  out.push(`END:${component.name}`);
}

/** CRLF line ends, 75-octet folding (never inside a UTF-8 character), a final CRLF. */
export function serializeICal(component: ICalComponent): string {
  const out: string[] = [];
  serializeInto(component, out);
  return `${out.join("\r\n")}\r\n`;
}

export const componentsOf = (component: ICalComponent, name?: string): ICalComponent[] =>
  component.items.filter((i): i is ICalComponent => isComponent(i) && (name === undefined || i.name === name));
export const propertiesOf = (component: ICalComponent, name: string): ICalProperty[] =>
  component.items.filter((i): i is ICalProperty => !isComponent(i) && i.name === name);
export const propertyOf = (component: ICalComponent, name: string): ICalProperty | undefined => propertiesOf(component, name)[0];
export const paramOf = (property: ICalProperty, name: string): string | undefined => property.params.get(name)?.[0];
export const textOf = (property: ICalProperty | undefined): string | null => (property ? unescapeText(property.raw) : null);

const quoteParam = (value: string) => (/[:;,]/.test(value) ? `"${value.replace(/"/g, "")}"` : value);

/** A new property line; `value` is already in its iCalendar form. */
export function makeProperty(name: string, value: string, params: Array<[string, string]> = []): ICalProperty {
  const line = `${name}${params.map(([k, v]) => `;${k}=${quoteParam(v)}`).join("")}:${value}`;
  return { line, ...parseProperty(line)! };
}

export const textProperty = (name: string, text: string) => makeProperty(name, escapeText(text));

/**
 * Sets a property in place: the first one of that name is replaced (its position kept), the others removed. A new
 * one goes before the first sub-component (VALARM), where the grammar wants properties. `null` removes them all.
 */
export function setProperty(component: ICalComponent, name: string, property: ICalProperty | null): void {
  const at = component.items.findIndex((i) => !isComponent(i) && i.name === name);
  component.items = component.items.filter((i, index) => isComponent(i) || i.name !== name || (index === at && property !== null));
  if (!property) return;
  if (at !== -1) {
    component.items[component.items.findIndex((i) => !isComponent(i) && i.name === name)] = property;
    return;
  }
  const firstChild = component.items.findIndex(isComponent);
  component.items.splice(firstChild === -1 ? component.items.length : firstChild, 0, property);
}
