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

export type TypeRef =
  | {
      kind: 'primitive';
      name: PrimitiveType;
      stringMeta?: { length?: number; collation?: string };
      decimalMeta?: { precision: number; scale: number };
      timeMeta?: { tz?: boolean };
      bytesMeta?: { length?: number };
      nativeMeta?: { dialect: string; type: string };
    }
  | { kind: 'enum'; name: string }
  | { kind: 'array'; of: TypeRef }
  | { kind: 'nullable'; of: TypeRef };

type DefaultArg = { kind: 'func'; name: string } | { kind: 'literal'; value: unknown };
type RefArg = { model: string; field: string };
type LengthArg = { min: number; max: number };
type RawArg = { raw: string };

export interface Attribute {
  name: 'pk' | 'unique' | 'index' | 'default' | 'ref' | 'length' | string; // e.g. "pk", "unique", "default", "ref"
  args?: DefaultArg | RefArg | LengthArg | RawArg;
}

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
  indexes: string[]; // keep simple for now; store raw @@index text
}

export interface EnumDecl {
  kind: 'enum';
  name: string;
  values: string[];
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
}

export type DefaultValueIR = { kind: 'func'; value: string } | { kind: 'literal'; value: unknown };

export interface FieldIR {
  name: string;
  type: TypeRef;
  isPrimaryKey: boolean;
  isUnique: boolean;
  isIndexed: boolean;
  defaultValue?: DefaultValueIR;
  reference?: { model: string; field: string };
  length?: { min?: number; max?: number };
  generatedSql?: { sql: string; stored: boolean };
  comment?: string;
  isSystemField?: boolean;
}
export interface ModelIR {
  name: string;
  tableName: string;
  fields: FieldIR[];
  indexes: string[];
}
export interface SchemaIR {
  enums: EnumIR[];
  models: ModelIR[];
  config: EffectiveConfig;
}
