import { stripObsidianComments } from './comments';

function cleanValue(value: string) {
  if (!value.includes('%%')) return value;
  const { content, unclosed } = stripObsidianComments(value);
  // A stray marker makes the pairing ambiguous, so nothing after the first one is kept.
  const stray = unclosed || content.split('%%').length % 2 === 0;
  return stray ? value.slice(0, value.indexOf('%%')) : content;
}

// Dataview keeps the key and value of a list row on a class instance.
function isListPair(value: object) {
  return (value as { $widget?: unknown }).$widget === 'dataview:list-pair';
}

/** Copies a query result with the comments removed from each string. The source stays as it is. */
export function stripValueComments<T>(source: T): T {
  const copies = new Map<object, object>();

  function copy(value: unknown): unknown {
    if (typeof value === 'string') return cleanValue(value);
    if (typeof value !== 'object' || value === null) return value;

    const seen = copies.get(value);
    if (seen) return seen;

    if (Array.isArray(value)) {
      const list: unknown[] = [];
      copies.set(value, list);
      for (const item of value) list.push(copy(item));
      return list;
    }

    const prototype = Object.getPrototypeOf(value) as object | null;
    const listPair = isListPair(value);
    // Dates, links and HTML elements depend on their class, so they are not copied.
    if (!listPair && prototype !== Object.prototype && prototype !== null) return value;

    const target = Object.assign(Object.create(prototype) as Record<string, unknown>, value);
    copies.set(value, target);
    for (const key of listPair ? ['key', 'value'] : Object.keys(target)) {
      target[key] = copy(target[key]);
    }
    return target;
  }

  return copy(source) as T;
}
