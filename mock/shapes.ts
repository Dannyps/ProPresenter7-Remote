/**
 * Describe JSON by its structure only (field names and types, no content), so
 * the mock can be compared with a real ProPresenter without committing a
 * church's data.
 */
export interface Shape {
  types: string[];
  /** Object fields; `optional` ones were missing from some samples. */
  fields?: Record<string, Shape & { optional?: boolean }>;
  /** List items, all samples merged. Absent when every list was empty. */
  items?: Shape;
  /** Values seen, only for fields that hold API keywords. */
  values?: string[];
}

/** Fields whose values are API keywords, not content. */
const KEYWORDS = new Set(["period", "state", "type", "field_type", "destination", "screen_type", "update_type", "status"]);

const typeOf = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);

export function shapeOf(samples: unknown[], key = ""): Shape {
  const shape: Shape = { types: [...new Set(samples.map(typeOf))].sort() };
  const objects = samples.filter((v): v is Record<string, unknown> => typeOf(v) === "object");
  if (objects.length) {
    shape.fields = {};
    for (const k of [...new Set(objects.flatMap(Object.keys))].sort()) {
      const having = objects.filter((o) => k in o);
      shape.fields[k] = shapeOf(having.map((o) => o[k]), k);
      if (having.length < objects.length) shape.fields[k].optional = true;
    }
  }
  const items = samples.filter(Array.isArray).flat() as unknown[];
  if (items.length) shape.items = shapeOf(items);
  if (KEYWORDS.has(key)) {
    const values = samples.filter((v): v is string => typeof v === "string");
    if (values.length) shape.values = [...new Set(values)].sort();
  }
  return shape;
}

/** Every way `value` departs from what was recorded, as "path: problem". */
export function mismatches(value: unknown, real: Shape, path = ""): string[] {
  const type = typeOf(value);
  const at = path || "(root)";
  if (!real.types.includes(type)) return [`${at}: ${type}, recorded ${real.types.join("|")}`];
  const out: string[] = [];
  if (typeof value === "string" && real.values && !real.values.includes(value)) out.push(`${at}: "${value}" never recorded`);
  if (Array.isArray(value) && real.items) {
    for (const item of value) out.push(...mismatches(item, real.items, `${path}[]`));
  } else if (type === "object" && real.fields) {
    const object = value as Record<string, unknown>;
    for (const [k, v] of Object.entries(object)) {
      const field = real.fields[k];
      out.push(...(field ? mismatches(v, field, `${path}.${k}`) : [`${path}.${k}: unknown field`]));
    }
    for (const [k, field] of Object.entries(real.fields)) {
      if (!field.optional && !(k in object)) out.push(`${path}.${k}: missing`);
    }
  }
  return [...new Set(out)];
}
