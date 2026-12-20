// A small JSON Schema checker for the bridge contract: the subset bridge.v1.json
// uses (type, const, enum, required, properties, additionalProperties, items,
// minLength, minimum, pattern, $ref within contracts/). Returns a list of problems.
import { readFileSync } from 'node:fs';

const files = new Map();
export function load(name) {
  if (!files.has(name)) files.set(name, JSON.parse(readFileSync(new URL('./' + name, import.meta.url), 'utf8')));
  return files.get(name);
}
export const spec = load('bridge.v1.json');

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}
const fits = (t, want) => t === want || (want === 'number' && t === 'integer');

export function check(value, schema, at = '$', root = spec) {
  const out = [];
  if (!schema || typeof schema !== 'object') return out;
  if (schema.$ref) {
    // "#/a/b" in this file, or "other.json#/a/b" beside it in contracts/
    const [file, frag = ''] = schema.$ref.split('#');
    const doc = file ? load(file) : root;
    const target = frag.replace(/^\//, '').split('/').filter(Boolean).reduce((o, k) => o && o[k], doc);
    if (!target) return [`${at}: unknown $ref ${schema.$ref}`];
    return check(value, target, at, doc);
  }
  const t = typeOf(value);
  if (schema.type) {
    const types = [].concat(schema.type);
    if (!types.some((w) => fits(t, w))) return [`${at}: expected ${types.join(' or ')}, got ${t}`];
  }
  if ('const' in schema && value !== schema.const) out.push(`${at}: expected ${JSON.stringify(schema.const)}, got ${JSON.stringify(value)}`);
  if (schema.enum && !schema.enum.includes(value)) out.push(`${at}: ${JSON.stringify(value)} not one of ${schema.enum.join(', ')}`);
  if (t === 'string') {
    if (schema.minLength != null && value.length < schema.minLength) out.push(`${at}: shorter than ${schema.minLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) out.push(`${at}: ${JSON.stringify(value)} doesn't match ${schema.pattern}`);
  }
  if ((t === 'number' || t === 'integer') && schema.minimum != null && value < schema.minimum) out.push(`${at}: below ${schema.minimum}`);
  if (t === 'object') {
    for (const k of schema.required || []) if (!(k in value)) out.push(`${at}: missing "${k}"`);
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties && k in schema.properties) out.push(...check(v, schema.properties[k], `${at}.${k}`, root));
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') out.push(...check(v, schema.additionalProperties, `${at}.${k}`, root));
      else if (schema.additionalProperties === false) out.push(`${at}: unexpected "${k}"`);
    }
  }
  if (t === 'array' && schema.items) value.forEach((v, i) => out.push(...check(v, schema.items, `${at}[${i}]`, root)));
  return out;
}

/** The response schema for a route, method and status, or null. */
export function responseSchema(path, method, status) {
  const op = spec.paths[path] && spec.paths[path][method.toLowerCase()];
  return op ? op.responses[String(status)] || null : null;
}
