import { EffectiveConfig } from './config';

export type PrimitiveType =
  | 'string'
  | 'text'
  | 'tinyint'
  | 'smallint'
  | 'int'
  | 'bigint'
  | 'float'
  | 'double'
  | 'decimal'
  | 'boolean'
  | 'date'
  | 'time'
  | 'datetime'
  | 'uuid'
  | 'json'
  | 'bytes'
  | 'native';

export type SemanticKind =
  | 'email'
  | 'url'
  | 'slug'
  | 'currency'
  | 'countryCode'
  | 'iban'
  | 'bic'
  | 'phone'
  | 'ipv4'
  | 'ipv6'
  | 'ulid'
  | 'cuid2';

export type TypeRef =
  | {
      kind: 'primitive';
      name: PrimitiveType;
      stringMeta?: { length?: number; collation?: string };
      decimalMeta?: { precision: number; scale: number };
      timeMeta?: { tz?: boolean };
      bytesMeta?: { length?: number };
      nativeMeta?: { dialect: string; type: string };
      of?: TypeRef;
    }
  | { kind: 'enum'; name: string }
  | { kind: 'array'; of: TypeRef }
  | { kind: "model"; name: string }
  | { kind: 'nullable'; of: TypeRef };

type DefaultArg = { kind: 'func'; name: string } | { kind: 'literal'; value: unknown };
type RefArg = { model: string; field: string };
type LengthArg = { min: number; max: number };
type GeneratedArg = { sql: string; stored: boolean };
//type AsArg = { kind: SemanticKind };
type CommentArg = { text: string };
type RawArg = { raw: string };
type ViaArg = { name: string };
type AsArg = { name: string };
type ActionArg = { action: OnAction };

export interface Attribute {
  name: 'pk' | 'unique' | 'index' | 'default' | 'ref' | 'length' | "via" | "thru" | "as" | "onDelete" | "onUpdate" | string; // e.g. "pk", "unique", "default", "ref"
  args?: DefaultArg | RefArg | LengthArg | RawArg | CommentArg | GeneratedArg | AsArg | ActionArg | ViaArg;
}

export type OnAction = "NO_ACTION" | "RESTRICT" | "CASCADE" | "SET_NULL" | "SET_DEFAULT";
export type IndexMethod = "btree" | "gin" | "gist" | "hash";
export type Order = 'asc' | 'desc';

export interface FieldDecl {
  name: string;
  type: TypeRef;
  attributes: Attribute[];
}

export interface ModelDecl {
  kind: 'model';
  name: string;
  tableName?: string; // from @table("..")
  fields: FieldDecl[];
  indexes: IndexDecl[]; // keep simple for now; store raw @@index text
}

export interface EnumDecl {
  kind: 'enum';
  name: string;
  values: string[];
}

export interface IndexDecl {
  name?: string;
  unique?: boolean;
  method?: "btree" | "gin" | "gist" | "hash";
  columns: Array<{ expr: string; order?: "asc" | "desc" }>; // ALWAYS an array
  where?: string;
}

export interface ConfigDecl {
  kind: 'config';
  raw: Record<string, unknown>;
}

export type TopLevelDecl = ModelDecl | EnumDecl | ConfigDecl;

export interface SchemaAST {
  declarations: TopLevelDecl[];
}

export interface EnumIR {
  name: string;
  values: string[];
  comment?: string;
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
  onUpdate?: OnAction;
}

export type DefaultValueIR = { kind: 'func'; value: string } | { kind: 'literal'; value: unknown };

export interface FieldIR {
  name: string;
  type: TypeRef;
  isPrimaryKey: boolean;
  isUnique: boolean;
  isIndexed: boolean;
  defaultValue?: DefaultValueIR;
  reference?: { model: string; field: string, onDelete?: OnAction; onUpdate?: OnAction };
  length?: { min?: number; max?: number };
  generatedSql?: { sql: string; stored: boolean };
  comment?: string;
  isSystemField?: boolean;
  nullable?: boolean;
  renameFrom?: string;
  relation?: {
    targetModel: string;              // e.g. "User"
    alias?: string;                   // from @as
    via?: string;                     // join model name for M:N
    targetField?: string;             // from @ref(id)
    onDelete?: OnAction;
    onUpdate?: OnAction;
    oneToOne?: boolean;               // inferred by @unique on FK
  };
}

export interface IndexIR {
  name?: string;
  unique?: boolean;
  method?: IndexMethod;
  columns: Array<{ expr: string; order?: Order }>;
  where?: string;
}

export interface ModelIR {
  name: string;
  tableName: string;
  fields: FieldIR[];
  indexes: IndexIR[];
  relations: RelationIR[];
  comment?: string;
  renameFrom?: string;
  systemFields?: { id?: boolean; createdAt?: boolean; updatedAt?: boolean; deletedAt?: boolean };
}

export interface SchemaIR {
  enums: EnumIR[];
  models: ModelIR[];
  config: EffectiveConfig;
  version?: number;
}
