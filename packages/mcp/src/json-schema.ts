import { z } from 'zod';

// Minimal zod -> JSON Schema shim. The MCP `tools/list` response advertises each
// tool's `inputSchema` as a JSON Schema object; the SDK does NOT convert zod for
// us at the low-level Server layer, so we walk the small subset of zod our tool
// configSchemas actually use: object / string / number / boolean / enum, plus
// `.optional()`, `.default()`, `.nullable()`, and arrays of the above. Anything
// unrecognised degrades to an open `{}` (accepts-anything) rather than throwing —
// the tool's own configSchema.parse() in the handler is the real gate.

/** A JSON Schema fragment (object subset). */
export interface JsonSchema {
  type?: string | string[];
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: readonly (string | number | boolean)[];
  minimum?: number;
  minLength?: number;
  additionalProperties?: boolean;
}

/** Unwrap optional/default/nullable/effects wrappers down to the inner type, tracking optionality. */
function unwrap(schema: z.ZodTypeAny): { inner: z.ZodTypeAny; optional: boolean; nullable: boolean } {
  let inner = schema;
  let optional = false;
  let nullable = false;
  // Peel layered wrappers (e.g. z.string().optional().default(...)).
  for (;;) {
    const def = inner._def as { typeName?: string; innerType?: z.ZodTypeAny; schema?: z.ZodTypeAny };
    if (def.typeName === z.ZodFirstPartyTypeKind.ZodOptional && def.innerType) {
      optional = true;
      inner = def.innerType;
    } else if (def.typeName === z.ZodFirstPartyTypeKind.ZodDefault && def.innerType) {
      optional = true; // a default means the caller may omit it
      inner = def.innerType;
    } else if (def.typeName === z.ZodFirstPartyTypeKind.ZodNullable && def.innerType) {
      nullable = true;
      inner = def.innerType;
    } else if (def.typeName === z.ZodFirstPartyTypeKind.ZodEffects && def.schema) {
      inner = def.schema; // .refine()/.transform() wrap the base schema
    } else {
      break;
    }
  }
  return { inner, optional, nullable };
}

/** Convert a single (already-unwrapped) zod type to a JSON Schema fragment. */
function leafToJsonSchema(schema: z.ZodTypeAny): JsonSchema {
  const def = schema._def as { typeName?: string; values?: readonly string[]; type?: z.ZodTypeAny; checks?: { kind: string; value?: number }[] };
  const description = schema.description;
  const withDesc = (s: JsonSchema): JsonSchema => (description ? { ...s, description } : s);

  switch (def.typeName) {
    case z.ZodFirstPartyTypeKind.ZodString: {
      const out: JsonSchema = { type: 'string' };
      const min = def.checks?.find((c) => c.kind === 'min');
      if (min?.value !== undefined) out.minLength = min.value;
      return withDesc(out);
    }
    case z.ZodFirstPartyTypeKind.ZodNumber: {
      const out: JsonSchema = { type: 'number' };
      const min = def.checks?.find((c) => c.kind === 'min');
      if (min?.value !== undefined) out.minimum = min.value;
      return withDesc(out);
    }
    case z.ZodFirstPartyTypeKind.ZodBoolean:
      return withDesc({ type: 'boolean' });
    case z.ZodFirstPartyTypeKind.ZodEnum:
      return withDesc({ type: 'string', enum: def.values ?? [] });
    case z.ZodFirstPartyTypeKind.ZodArray:
      return withDesc({ type: 'array', items: def.type ? zodTypeToJsonSchema(def.type) : {} });
    case z.ZodFirstPartyTypeKind.ZodObject:
      return withDesc(objectToJsonSchema(schema as z.ZodObject<z.ZodRawShape>));
    default:
      // Unknown leaf — accept anything; the real configSchema validates at call time.
      return withDesc({});
  }
}

/** Convert any zod type (handling optional/default/nullable wrappers) to a fragment. */
function zodTypeToJsonSchema(schema: z.ZodTypeAny): JsonSchema {
  const { inner, nullable } = unwrap(schema);
  const base = leafToJsonSchema(inner);
  if (nullable && typeof base.type === 'string') {
    return { ...base, type: [base.type, 'null'] };
  }
  return base;
}

/** Convert a ZodObject to a JSON Schema object with `properties` + `required`. */
function objectToJsonSchema(schema: z.ZodObject<z.ZodRawShape>): JsonSchema {
  const shape = schema.shape;
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  for (const key of Object.keys(shape)) {
    const field = shape[key];
    if (!field) continue;
    properties[key] = zodTypeToJsonSchema(field);
    if (!unwrap(field).optional) required.push(key);
  }
  const out: JsonSchema = { type: 'object', properties, additionalProperties: false };
  if (required.length > 0) out.required = required;
  return out;
}

/**
 * Public entry: turn a tool's `configSchema` into the JSON Schema object MCP
 * advertises as `inputSchema`. Non-object schemas (unexpected) yield an empty
 * permissive object so the tool still lists rather than crashing the server.
 */
export function configSchemaToJsonSchema(configSchema: z.ZodTypeAny): JsonSchema {
  const { inner } = unwrap(configSchema);
  if ((inner._def as { typeName?: string }).typeName === z.ZodFirstPartyTypeKind.ZodObject) {
    return objectToJsonSchema(inner as z.ZodObject<z.ZodRawShape>);
  }
  return { type: 'object', properties: {}, additionalProperties: true };
}
