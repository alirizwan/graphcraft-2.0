// Graphcraft IR (Intermediate Representation)
// Parser produces this. Generators (SQL/GraphQL/validators) consume this.

/* =========================
 *  Core primitives & types
 * =======================*/

export const PRIMITIVES = [
  "string", "text",
  "tinyint", "smallint", "int", "bigint",
  "float", "double", "decimal",
  "boolean",
  "date", "time", "datetime",
  "uuid", "json", "bytes",
  "native",
] as const;
export type PrimitiveTypeName = typeof PRIMITIVES[number];

export type TypeRef =
  | {
      kind: "primitive";
      name: PrimitiveTypeName;
      // Optional metadata for specific primitives (portable hints)
      stringMeta?: { length?: number; collation?: string };
      decimalMeta?: { precision: number; scale: number };
      timeMeta?: { tz?: boolean };
      bytesMeta?: { length?: number };
      nativeMeta?: { dialect: string; type: string };
    }
  | { kind: "enum"; name: string }
  | { kind: "array"; of: TypeRef }
  | { kind: "nullable"; of: TypeRef };

export type DefaultValueIR =
  | { kind: "func"; value: string }    // e.g. now, uuidv7, identity
  | { kind: "literal"; value: unknown };

export type OnAction = "NO_ACTION" | "RESTRICT" | "CASCADE" | "SET_NULL" | "SET_DEFAULT";

export interface ForeignKeyIR {
  model: string;              // target model
  field: string;              // target field
  onDelete?: OnAction;
  onUpdate?: OnAction;
}

/* =========================
 *  Semantics (refinements)
 * =======================*/

export type SemanticKind =
  | "email" | "url" | "slug"
  | "currency" | "countryCode" | "locale" | "timezone"
  | "iban" | "bic" | "phone"
  | "ipv4" | "ipv6"
  | "ulid" | "cuid2";

export interface SemanticIR {
  kind: SemanticKind;
}

/* =========================
 *  Field / Index / Relation
 * =======================*/

export interface FieldIR {
  name: string;
  type: TypeRef;

  // constraints / hints
  isPrimaryKey: boolean;
  isUnique: boolean;
  isIndexed: boolean;
  nullable?: boolean;               // convenience flag (also encoded in TypeRef via "nullable")
  length?: { min?: number; max?: number }; // value constraint (not column length)

  defaultValue?: DefaultValueIR;
  generatedSql?: { sql: string; stored: boolean };

  reference?: ForeignKeyIR;         // FK
  semantic?: SemanticIR;

  comment?: string;
  isSystemField?: boolean;          // id/createdAt/updatedAt/deletedAt
}

export type IndexMethod = "btree" | "gin" | "gist" | "hash";
export interface IndexIR {
  name?: string;
  unique?: boolean;
  method?: IndexMethod;
  columns: Array<{ expr: string; order?: "asc" | "desc" }>; // allow expressions
  where?: string;                 // partial index predicate
}

export type RelationKind = "belongsTo" | "hasOne" | "hasMany" | "manyToMany";
export interface RelationIR {
  name: string;
  kind: RelationKind;
  sourceModel: string;
  targetModel: string;
  through?: string;               // join model for manyToMany
  foreignKey?: string;            // FK on source (or on join for M2M)
  otherKey?: string;              // FK on join (M2M)
  onDelete?: OnAction;
}

/* =========================
 *  Model / Enum / Schema
 * =======================*/

export interface ModelIR {
  name: string;                    // PascalCase model name
  tableName: string;               // physical table name (snake_case default)
  comment?: string;

  fields: FieldIR[];
  indexes: IndexIR[];
  relations: RelationIR[];         // inferred + explicit (optional to fill at build step)

  renameFrom?: string;             // migration hint
  systemFields?: {
    id?: boolean;
    createdAt?: boolean;
    updatedAt?: boolean;
    deletedAt?: boolean;
  };
}

export interface EnumIR {
  name: string;
  values: string[];
  comment?: string;
}

/* =========================
 *  Config (effective)
 * =======================*/

export type IdStrategy =
  | "uuidv7" | "uuid4" | "identity" | "cuid2"
  | "bigint_identity" | "int_identity";

export interface SchemaConfigIR {
  presetName?: string;
  id: {
    enabled: boolean;
    name: string;
    strategy: IdStrategy;
    primaryKey: boolean;
  };
  timestamps: {
    createdAt: { enabled: boolean; name: string; type: "datetime" | "date" };
    updatedAt: { enabled: boolean; name: string; type: "datetime" | "date" };
  };
  softDelete: { enabled: boolean; name: string };

  naming: {
    tables: "snake_case" | "kebab-case" | "PascalCase" | "keep";
    columns: "snake_case" | "camelCase" | "keep";
  };

  // validation knobs (for runtime/DB checks)
  validation?: {
    dbChecks?: "none" | "safe" | "strict";
    runtime?: boolean;     // default true
    normalize?: boolean;   // default true
  };

  enums: Record<string, string[]>; // shared enums declared in config (merged with top-level enums)
}

export interface SchemaIR {
  version?: number;
  config: SchemaConfigIR;
  enums: EnumIR[];
  models: ModelIR[];
}

/* =========================
 *  Small helpers (optional)
 * =======================*/

export function makePrimitive(name: PrimitiveTypeName): TypeRef {
  return { kind: "primitive", name };
}
export function makeString(length?: number): TypeRef {
  return length ? { kind: "primitive", name: "string", stringMeta: { length } } : makePrimitive("string");
}
export function makeBytes(length?: number): TypeRef {
  return length ? { kind: "primitive", name: "bytes", bytesMeta: { length } } : makePrimitive("bytes");
}
export function makeDecimal(precision: number, scale: number): TypeRef {
  return { kind: "primitive", name: "decimal", decimalMeta: { precision, scale } };
}
export function makeArray(of: TypeRef): TypeRef {
  return { kind: "array", of };
}
export function makeNullable(of: TypeRef): TypeRef {
  return { kind: "nullable", of };
}

export function isPrimitiveTypeRef(t: TypeRef): t is Extract<TypeRef, { kind: "primitive" }> {
  return t.kind === "primitive";
}
export function isEnumTypeRef(t: TypeRef): t is Extract<TypeRef, { kind: "enum" }> {
  return t.kind === "enum";
}

export function defaultValueFunc(name: string): DefaultValueIR {
  return { kind: "func", value: name };
}
export function defaultValueLiteral(value: unknown): DefaultValueIR {
  return { kind: "literal", value };
}
