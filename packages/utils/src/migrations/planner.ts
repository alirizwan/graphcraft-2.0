import {
  SchemaIR, ModelIR, FieldIR, EnumIR, DefaultValueIR, TypeRef, OnAction
} from "../types/ast";
import { emitMySql, emitPg, emitSqlite } from "./emitters";
import { sameFk, arraysEqual } from '../diff-engine';

/* -------- Migration op model (dialect-agnostic, emitted by emitSql) -------- */

export type MigrationOp =
  // Enums
  | { kind: "CreateEnum"; name: string; values: string[] }
  | { kind: "DropEnum"; name: string }
  | { kind: "AlterEnumAddValue"; name: string; value: string }

  // Tables
  | { kind: "CreateTable"; table: string; columns: ColumnSpec[]; pk?: string[]; comment?: string }
  | { kind: "DropTable"; table: string }
  | { kind: "RenameTable"; from: string; to: string }

  // Columns
  | { kind: "AddColumn"; table: string; column: ColumnSpec }
  | { kind: "DropColumn"; table: string; column: string }
  | { kind: "RenameColumn"; table: string; from: string; to: string }
  | { kind: "AlterColumnType"; table: string; column: string; from: SqlType; to: SqlType }
  | { kind: "AlterColumnNullability"; table: string; column: string; nullable: boolean }
  | { kind: "AlterColumnDefault"; table: string; column: string; defaultValue?: DefaultValueIR }
  | { kind: "AlterColumnGenerated"; table: string; column: string; generated?: { sql: string; stored: boolean } }
  | { kind: "CommentOnTable"; table: string; comment?: string }
  | { kind: "CommentOnColumn"; table: string; column: string; comment?: string }

  // Indexes
  | { kind: "CreateIndex"; table: string; spec: IndexSpec }
  | { kind: "DropIndex"; table: string; name: string }

  // Foreign Keys
  | { kind: "AddForeignKey"; table: string; spec: ForeignKeySpec }
  | { kind: "DropForeignKey"; table: string; name: string }

  // Primary key
  | { kind: "SetPrimaryKey"; table: string; columns: string[] }
  | { kind: "DropPrimaryKey"; table: string };

export interface SqlType { text: string }
export interface ColumnSpec {
  name: string;
  sqlType: SqlType;
  nullable: boolean;
  defaultValue?: DefaultValueIR;
  generated?: { sql: string; stored: boolean };
  unique?: boolean;
  comment?: string;
}
export interface IndexSpec {
  name: string;
  unique?: boolean;
  method?: "btree" | "gin" | "gist" | "hash";
  columns: Array<{ expr: string; order?: "asc" | "desc" }>;
  where?: string;
}
export interface ForeignKeySpec {
  name: string;
  columns: string[];
  refTable: string;
  refColumns: string[];
  onDelete?: OnAction;
  onUpdate?: OnAction;
}

function createTableOps(model: ModelIR, enums: EnumIR[]): MigrationOp {
  const columns = (model.fields ?? []).map(f => toColumnSpec(model, f, enums));
  const pkCols = primaryKeyColumns(model);
  return { kind: "CreateTable", table: model.tableName, columns, pk: pkCols.length ? pkCols : undefined, comment: model.comment };
}

/* --------------------------- Diff (schema → ops) --------------------------- */

export function diffSchemas(oldSchema: SchemaIR, newSchema: SchemaIR): MigrationOp[] {
  const ops: MigrationOp[] = [];

  // Enums
  const oldEnums = mapBy(oldSchema.enums, e => e.name);
  const newEnums = mapBy(newSchema.enums, e => e.name);

  for (const [name, en] of Object.entries(newEnums)) {
    if (!oldEnums[name]) ops.push({ kind: "CreateEnum", name, values: en.values });
    else {
      const have = new Set(oldEnums[name].values);
      for (const v of en.values) if (!have.has(v)) ops.push({ kind: "AlterEnumAddValue", name, value: v });
    }
  }
  for (const name of Object.keys(oldEnums)) {
    if (!newEnums[name]) ops.push({ kind: "DropEnum", name });
  }

  // Tables (by physical names; if you support renameFrom, apply it before mapBy)
  const oldTables = mapBy(oldSchema.models, m => m.tableName);
  const newTables = mapBy(newSchema.models, m => m.tableName);

  // Creates
  for (const [table, model] of Object.entries(newTables)) {
    if (!oldTables[table]) {
      ops.push(createTableOps(model, newSchema.enums));
    }
  }

  // Drops
  for (const [table] of Object.entries(oldTables)) {
    if (!newTables[table]) ops.push({ kind: "DropTable", table });
  }

  // Alters
  for (const [table, newModel] of Object.entries(newTables)) {
    const oldModel = oldTables[table];
    if (!oldModel) continue;

    // Comments
    if ((oldModel.comment ?? "") !== (newModel.comment ?? "")) {
      ops.push({ kind: "CommentOnTable", table, comment: newModel.comment });
    }

    // Columns
    const oldCols = mapBy(oldModel.fields, f => f.name);
    const newCols = mapBy(newModel.fields, f => f.name);

    const pendingRenames: Array<{ from: string; to: string }> = [];
    for (const [colName, nf] of Object.entries(newCols)) {
      if (nf.renameFrom && oldCols[nf.renameFrom] && !oldCols[colName]) {
        pendingRenames.push({ from: nf.renameFrom, to: colName });
      }
    }
    for (const r of pendingRenames) {
      // apply rename to our local view so later comparisons work on the new name
      ops.push({ kind: "RenameColumn", table, from: r.from, to: r.to });
      oldCols[r.to] = oldCols[r.from];
      delete oldCols[r.from];
    }

    for (const [col, nf] of Object.entries(newCols)) {
      const of = oldCols[col];
      if (!of) {
        ops.push({ kind: "AddColumn", table, column: toColumnSpec(newModel, nf, newSchema.enums) });
        continue;
      }
      // Type
      const os = mapTypeToPg(of, newSchema.enums).text;
      const ns = mapTypeToPg(nf, newSchema.enums).text;
      if (os !== ns) ops.push({ kind: "AlterColumnType", table, column: col, from: { text: os }, to: { text: ns } });
      // Nullability
      const onull = inferNullable(of);
      const nnull = inferNullable(nf);
      if (onull !== nnull) ops.push({ kind: "AlterColumnNullability", table, column: col, nullable: nnull });
      // Default
      if (!equalDefaults(of.defaultValue, nf.defaultValue)) {
        ops.push({ kind: "AlterColumnDefault", table, column: col, defaultValue: nf.defaultValue });
      }
      // Generated
      const og = of.generatedSql?.sql ?? null;
      const ng = nf.generatedSql?.sql ?? null;
      const osd = of.generatedSql?.stored ?? false;
      const nsd = nf.generatedSql?.stored ?? false;
      if (og !== ng || osd !== nsd) {
        ops.push({ kind: "AlterColumnGenerated", table, column: col, generated: ng ? { sql: ng, stored: nsd } : undefined });
      }
      // Column comment
      if ((of.comment ?? "") !== (nf.comment ?? "")) {
        ops.push({ kind: "CommentOnColumn", table, column: col, comment: nf.comment });
      }
    }
    for (const col of Object.keys(oldCols)) {
      if (!newCols[col]) ops.push({ kind: "DropColumn", table, column: col });
    }

    // PK
    const opk = primaryKeyColumns(oldModel);
    const npk = primaryKeyColumns(newModel);
    if (!arraysEqual(opk, npk)) {
      if (opk.length) ops.push({ kind: "DropPrimaryKey", table });
      if (npk.length) ops.push({ kind: "SetPrimaryKey", table, columns: npk });
    }

    // Indexes
    const oi = indexMap(oldModel);
    const ni = indexMap(newModel);
    for (const [name, spec] of Object.entries(ni)) {
      if (!oi[name]) ops.push({ kind: "CreateIndex", table, spec });
      else if (!sameIndex(oi[name], spec)) {
        ops.push({ kind: "DropIndex", table, name });
        ops.push({ kind: "CreateIndex", table, spec });
      }
    }
    for (const name of Object.keys(oi)) {
      if (!ni[name]) ops.push({ kind: "DropIndex", table, name });
    }

    // FKs
    const ofk = fkMap(oldModel);
    const nfk = fkMap(newModel);
    for (const [name, spec] of Object.entries(nfk)) {
      if (!ofk[name]) ops.push({ kind: "AddForeignKey", table, spec });
      else if (!sameFk(ofk[name], spec)) {
        ops.push({ kind: "DropForeignKey", table, name });
        ops.push({ kind: "AddForeignKey", table, spec });
      }
    }
    for (const name of Object.keys(ofk)) {
      if (!nfk[name]) ops.push({ kind: "DropForeignKey", table, name });
    }
  }

  return ops;
}

/* --------------------------- SQL (Postgres) --------------------------- */

export function emitSql(ops: MigrationOp[], dialect: "postgres" | "mysql" | "sqlite" = "postgres"): string {
  const out: string[] = [];
  for (const op of ops) {
    switch (dialect) {
      case "postgres": out.push(...emitPg(op)); break;
      case "mysql":    out.push(...emitMySql(op)); break;
      case "sqlite":   out.push(...emitSqlite(op)); break;
    }
  }
  return out.join("\n");
}

/* --------------------------- PG type mapping --------------------------- */

export function mapTypeToPg(field: FieldIR, enums: EnumIR[]): { text: string } {
  const t = field.type;
  const map = (x: TypeRef): string => {
    if (x.kind === "nullable") return map(x.of!);
    if (x.kind === "array") return `${map(x.of!)}[]`;
    if (x.kind === "enum") return qi(x.name!);
    if (x.kind === "primitive") {
      switch (x.name) {
        case "string": return x.stringMeta?.length ? `varchar(${x.stringMeta.length})` : "varchar";
        case "text": return "text";
        case "tinyint": return "smallint";
        case "smallint": return "smallint";
        case "int": return "integer";
        case "bigint": return "bigint";
        case "float": return "real";
        case "double": return "double precision";
        case "decimal": return `numeric(${x.decimalMeta!.precision},${x.decimalMeta!.scale})`;
        case "boolean": return "boolean";
        case "date": return "date";
        case "time": return "time";
        case "datetime": return "timestamptz";
        case "uuid": return "uuid";
        case "json": return "jsonb";
        case "bytes": return "bytea";
        case "native": return x.nativeMeta?.type ?? "text";
        default: return "text";
      }
    }
    return "text";
  };
  return { text: map(t) };
}

/* ------------------------------ utilities ------------------------------ */

function mapBy<T, K extends string | number>(arr: T[] | undefined | null, key: (x: T) => K): Record<string, T> {
  const out: Record<string, T> = {};
  if (!Array.isArray(arr)) return out;
  for (const it of arr) out[String(key(it))] = it;
  return out;
}

function primaryKeyColumns(model: ModelIR): string[] {
  return model.fields.filter(f => f.isPrimaryKey).map(f => f.name);
}

function toColumnSpec(model: ModelIR, field: FieldIR, enums: EnumIR[]): ColumnSpec {
  return {
    name: field.name,
    sqlType: mapTypeToPg(field, enums),
    nullable: inferNullable(field),
    defaultValue: field.defaultValue,
    generated: field.generatedSql,
    unique: field.isUnique,
    comment: field.comment,
  };
}

function unwrapNullable(t: TypeRef): { type: TypeRef; nullable: boolean } {
  switch (t.kind) {
    case "nullable": {
      const inner = unwrapNullable(t.of);
      return { type: inner.type, nullable: true };
    }
    case "array": {
      const inner = unwrapNullable(t.of);
      return { type: { kind: "array", of: inner.type }, nullable: inner.nullable };
    }
    default:
      return { type: t, nullable: false };
  }
}

function inferNullable(field: FieldIR): boolean {
  if (typeof field.nullable === "boolean") return field.nullable;
  return unwrapNullable(field.type).nullable;
}

function equalDefaults(a?: DefaultValueIR, b?: DefaultValueIR): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (a.kind !== b.kind) return false;
  return JSON.stringify(a.value) === JSON.stringify(b.value);
}

function qi(id: string): string {
  return `"${id.replace(/"/g, '""')}"`;
}
function qv(v: string): string {
  return `'${String(v).replace(/'/g, "''")}'`;
}

function indexMap(model: ModelIR): Record<string, IndexSpec> {
  const out: Record<string, IndexSpec> = {};
  let auto = 0;

  // model-level indexes
  for (const idx of model.indexes) {
    const name = idx.name ?? `${model.tableName}_idx_${++auto}`;
    out[name] = {
      name,
      unique: (idx as any).unique,
      method: idx.method,
      columns: idx.columns.map(c => ({ expr: c.expr, order: c.order })),
      where: idx.where,
    };
  }

  // field-level
  for (const f of model.fields) {
    if (f.isUnique) out[`${model.tableName}_${f.name}_key`] = { name: `${model.tableName}_${f.name}_key`, unique: true, columns: [{ expr: qi(f.name) }] };
    else if (f.isIndexed) out[`${model.tableName}_${f.name}_idx`] = { name: `${model.tableName}_${f.name}_idx`, columns: [{ expr: qi(f.name) }] };
  }
  return out;
}

function sameIndex(a: IndexSpec, b: IndexSpec): boolean {
  return a.unique === b.unique
    && a.method === b.method
    && (a.where ?? "") === (b.where ?? "")
    && JSON.stringify(a.columns) === JSON.stringify(b.columns);
}

function fkName(table: string, columns: string[], refTable: string, refCols: string[]) {
  return `${table}_${columns.join("_")}_${refTable}_${refCols.join("_")}_fk`;
}

function fkActions(fk: ForeignKeySpec): string {
  const parts: string[] = [];
  if (fk.onDelete && fk.onDelete !== "NO_ACTION") parts.push(`ON DELETE ${fk.onDelete.replace("_", " ")}`);
  if (fk.onUpdate && fk.onUpdate !== "NO_ACTION") parts.push(`ON UPDATE ${fk.onUpdate.replace("_", " ")}`);
  return parts.length ? " " + parts.join(" ") : "";
}

function fkMap(model: ModelIR): Record<string, ForeignKeySpec> {
  const out: Record<string, ForeignKeySpec> = {};
  for (const f of model.fields) {
    if (!f.reference) continue;
    const name = fkName(model.tableName, [f.name], f.reference.model, [f.reference.field]);
    out[name] = {
      name,
      columns: [f.name],
      refTable: f.reference.model,     // If you keep tableName mapping, swap here
      refColumns: [f.reference.field],
      onDelete: f.reference.onDelete,
      onUpdate: f.reference.onUpdate,
    };
  }
  return out;
}