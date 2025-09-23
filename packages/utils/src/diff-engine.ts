import { MigrationOp } from "./types/migrations";
import { SchemaIR, FieldIR, TypeRef, DefaultValueIR, ModelIR, EnumIR } from "./types/ast";
import { IndexSpec, ForeignKeySpec, ColumnSpec } from "./types/migrations";
import { mapTypeToPg } from './adaptors/pg/typeMapper';

export interface DiffOptions {
  // try to match renames using hints and heuristics
  honorRenameHints?: boolean; // default true
}

function mapBy<T, K extends string | number>(items: T[], key: (x: T) => K): Record<string, T> {
  const out: Record<string, T> = {};
  for (const it of items) out[String(key(it))] = it;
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
function inferNullable(field: FieldIR): boolean {
  if (typeof field.nullable === "boolean") return field.nullable;
  // derive from TypeRef if using { kind: "nullable" }
  const isNullable = (t: TypeRef): boolean => t.kind === "nullable" ? true : (t.of ? isNullable(t.of) : false);
  return isNullable(field.type);
}
export function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
}
function equalDefaults(a?: DefaultValueIR, b?: DefaultValueIR): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (a.kind !== b.kind) return false;
  return JSON.stringify(a.value) === JSON.stringify(b.value);
}
function normalizeIndexes(model: ModelIR): IndexSpec[] {
  const specs: IndexSpec[] = [];
  let autoCounter = 0;
  for (const idx of model.indexes) {
    const name = idx.name ?? `${model.tableName}_${++autoCounter}_idx`;
    const columns = idx.columns.map(c => ({ expr: c.expr, order: c.order }));
    specs.push({ name, unique: idx.unique, method: idx.method, columns, where: idx.where });
  }
  // field-level @unique/@index → indexes
  for (const f of model.fields) {
    if (f.isUnique) specs.push({ name: `${model.tableName}_${f.name}_key`, unique: true, columns: [{ expr: quoteIdent(f.name) }] });
    else if (f.isIndexed) specs.push({ name: `${model.tableName}_${f.name}_idx`, columns: [{ expr: quoteIdent(f.name) }] });
  }
  // de-dup by name
  const byName: Record<string, IndexSpec> = {};
  for (const s of specs) byName[s.name] = s;
  return Object.values(byName);
}
function indexMap(model: ModelIR): Record<string, IndexSpec> {
  const map: Record<string, IndexSpec> = {};
  for (const spec of normalizeIndexes(model)) map[spec.name] = spec;
  return map;
}
function sameIndex(a: IndexSpec, b: IndexSpec): boolean {
  return a.unique === b.unique
    && a.method === b.method
    && (a.where ?? "") === (b.where ?? "")
    && JSON.stringify(a.columns) === JSON.stringify(b.columns);
}
function fkName(table: string, cols: string[], refTable: string, refCols: string[]) {
  return `${table}_${cols.join("_")}_${refTable}_${refCols.join("_")}_fk`;
}
function collectForeignKeys(model: ModelIR): ForeignKeySpec[] {
  const fks: ForeignKeySpec[] = [];
  for (const f of model.fields) {
    if (!f.reference) continue;
    const name = fkName(model.tableName, [f.name], tableNameForModel(f.reference.model), [f.reference.field]);
    fks.push({
      name,
      columns: [f.name],
      refTable: tableNameForModel(f.reference.model),
      refColumns: [f.reference.field],
      onDelete: f.reference.onDelete,
      onUpdate: f.reference.onUpdate,
    });
  }
  return fks;
}
function fkMap(model: ModelIR): Record<string, ForeignKeySpec> {
  const map: Record<string, ForeignKeySpec> = {};
  for (const fk of collectForeignKeys(model)) map[fk.name] = fk;
  return map;
}
export function sameFk(a: ForeignKeySpec, b: ForeignKeySpec): boolean {
  return a.refTable === b.refTable
    && arraysEqual(a.columns, b.columns)
    && arraysEqual(a.refColumns, b.refColumns)
    && (a.onDelete ?? "NO_ACTION") === (b.onDelete ?? "NO_ACTION")
    && (a.onUpdate ?? "NO_ACTION") === (b.onUpdate ?? "NO_ACTION");
}
function tableNameForModel(modelName: string): string {
  // If your IR exposes tableName for referenced model, use that map instead.
  // Placeholder: assume referencing by physical name already.
  return modelName; 
}

export function quoteIdent(id: string): string {
  return `"${id.replace(/"/g, '""')}"`;
}
function qv(v: string): string { return `'${v.replace(/'/g, "''")}'`; }
function defaultExpr(d: DefaultValueIR): string {
  if (d.kind === "literal") {
    if (typeof d.value === "string") return qv(d.value);
    if (d.value === null) return "NULL";
    return String(d.value);
  }
  // func
  const name = String(d.value);
  if (name === "uuidv7" || name === "uuid4") return `${name}()`; // assume helper funcs exist; or gen_random_uuid()
  if (name === "now") return "now()";
  if (name === "identity") return "DEFAULT"; // handled by identity column in CREATE; here keep placeholder
  return `${name}()`;
}
function sqlDefault(d?: DefaultValueIR): string {
  if (!d) return "";
  return ` DEFAULT ${defaultExpr(d)}`;
}
function sqlGenerated(c: ColumnSpec): string {
  if (!c.generated) return "";
  // PG requires type in column definition; you already include type outside. Use GENERATED ALWAYS AS (...) STORED
  return ` GENERATED ALWAYS AS (${c.generated.sql}) STORED`;
}
export function fkActions(fk: ForeignKeySpec): string {
  const parts: string[] = [];
  if (fk.onDelete && fk.onDelete !== "NO_ACTION") parts.push(`ON DELETE ${fk.onDelete.replace("_", " ")}`);
  if (fk.onUpdate && fk.onUpdate !== "NO_ACTION") parts.push(`ON UPDATE ${fk.onUpdate.replace("_", " ")}`);
  return parts.length ? " " + parts.join(" ") : "";
}

export function diffSchemas(oldSchema: SchemaIR, newSchema: SchemaIR, opts: DiffOptions = {}): MigrationOp[] {
  const honorRenameHints = opts.honorRenameHints ?? true;
  const ops: MigrationOp[] = [];

  // --- enums ---
  const oldEnums = mapBy(oldSchema.enums, e => e.name);
  const newEnums = mapBy(newSchema.enums, e => e.name);

  for (const [name, e] of Object.entries(newEnums)) {
    if (!oldEnums[name]) ops.push({ kind: "CreateEnum", name, values: e.values });
    else {
      // add new values (Postgres allows ADD VALUE; no drop/reorder)
      const oldVals = new Set(oldEnums[name].values);
      for (const v of e.values) {
        if (!oldVals.has(v)) ops.push({ kind: "AlterEnumAddValue", name, value: v });
      }
    }
  }
  for (const name of Object.keys(oldEnums)) {
    if (!newEnums[name]) ops.push({ kind: "DropEnum", name });
  }

  // --- tables ---
  // Map by physical tableName (handle renameFrom hint)
  const oldTables = mapBy(oldSchema.models, m => m.tableName);
  const newTables = mapBy(newSchema.models, m => m.tableName);

  // handle renameFrom
  const renamePairs: Array<{ from: string; to: string }> = [];
  if (honorRenameHints) {
    for (const m of newSchema.models) {
      if (m.renameFrom && oldTables[m.renameFrom]) {
        renamePairs.push({ from: m.renameFrom, to: m.tableName });
      }
    }
  }
  for (const r of renamePairs) {
    ops.push({ kind: "RenameTable", from: r.from, to: r.to });
    // Move the old model mapping under new name for subsequent diffs
    oldTables[r.to] = oldTables[r.from];
    delete oldTables[r.from];
  }

  // creates
  for (const [table, model] of Object.entries(newTables)) {
    if (!oldTables[table]) {
      // brand new table
      const cols = model.fields.map(f => toColumnSpec(model, f, newSchema.enums));
      const pkCols = primaryKeyColumns(model);
      ops.push({ kind: "CreateTable", table, columns: cols, pk: pkCols.length ? pkCols : undefined, comment: model.comment });
      // indexes
      for (const idx of normalizeIndexes(model)) {
        ops.push({ kind: "CreateIndex", table, spec: idx });
      }
      // FKs
      for (const fk of collectForeignKeys(model)) {
        ops.push({ kind: "AddForeignKey", table, spec: fk });
      }
    }
  }

  // drops
  for (const [table] of Object.entries(oldTables)) {
    if (!newTables[table]) {
      ops.push({ kind: "DropTable", table });
    }
  }

  // alters
  for (const [table, newModel] of Object.entries(newTables)) {
    const oldModel = oldTables[table];
    if (!oldModel) continue;

    // comment
    if ((oldModel.comment ?? "") !== (newModel.comment ?? "")) {
      ops.push({ kind: "CommentOnTable", table, comment: newModel.comment });
    }

    // columns map
    const oldCols = mapBy(oldModel.fields, f => f.name);
    const newCols = mapBy(newModel.fields, f => f.name);

    // heuristic: rename by exact match via @renameFrom on fields (if you add it later)
    // (for now, only table-level rename)

    // add / alter columns
    for (const [colName, newField] of Object.entries(newCols)) {
      const oldField = oldCols[colName];
      if (!oldField) {
        ops.push({ kind: "AddColumn", table, column: toColumnSpec(newModel, newField, newSchema.enums) });
        continue;
      }
      // type change
      const oldSql = mapTypeToPg(oldField, newSchema.enums).text;
      const newSql = mapTypeToPg(newField, newSchema.enums).text;
      if (oldSql !== newSql) {
        ops.push({ kind: "AlterColumnType", table, column: colName, from: { text: oldSql }, to: { text: newSql } });
      }
      // nullability
      const oldNull = inferNullable(oldField);
      const newNull = inferNullable(newField);
      if (oldNull !== newNull) {
        ops.push({ kind: "AlterColumnNullability", table, column: colName, nullable: newNull });
      }
      // default
      if (!equalDefaults(oldField.defaultValue, newField.defaultValue)) {
        ops.push({ kind: "AlterColumnDefault", table, column: colName, defaultValue: newField.defaultValue });
      }
      // generated
      const og = oldField.generatedSql?.sql ?? null;
      const ng = newField.generatedSql?.sql ?? null;
      const os = oldField.generatedSql?.stored ?? false;
      const ns = newField.generatedSql?.stored ?? false;
      if (og !== ng || os !== ns) {
        ops.push({
          kind: "AlterColumnGenerated",
          table,
          column: colName,
          generated: ng ? { sql: ng, stored: ns } : undefined
        });
      }
      // column comment
      if ((oldField.comment ?? "") !== (newField.comment ?? "")) {
        ops.push({ kind: "CommentOnColumn", table, column: colName, comment: newField.comment });
      }
    }
    // drop columns
    for (const [colName] of Object.entries(oldCols)) {
      if (!newCols[colName]) ops.push({ kind: "DropColumn", table, column: colName });
    }

    // primary key (single-column for now)
    const oldPk = primaryKeyColumns(oldModel);
    const newPk = primaryKeyColumns(newModel);
    if (!arraysEqual(oldPk, newPk)) {
      if (oldPk.length) ops.push({ kind: "DropPrimaryKey", table });
      if (newPk.length) ops.push({ kind: "SetPrimaryKey", table, columns: newPk });
    }

    // indexes
    const oldIdx = indexMap(oldModel);
    const newIdx = indexMap(newModel);

    for (const [name, spec] of Object.entries(newIdx)) {
      if (!oldIdx[name]) ops.push({ kind: "CreateIndex", table, spec });
      else if (!sameIndex(oldIdx[name], spec)) {
        // simplest approach: drop + create
        ops.push({ kind: "DropIndex", table, name });
        ops.push({ kind: "CreateIndex", table, spec });
      }
    }
    for (const name of Object.keys(oldIdx)) {
      if (!newIdx[name]) ops.push({ kind: "DropIndex", table, name });
    }

    // FKs (derive from fields with .reference)
    const oldFks = fkMap(oldModel);
    const newFks = fkMap(newModel);

    for (const [name, spec] of Object.entries(newFks)) {
      if (!oldFks[name]) ops.push({ kind: "AddForeignKey", table, spec });
      else if (!sameFk(oldFks[name], spec)) {
        ops.push({ kind: "DropForeignKey", table, name });
        ops.push({ kind: "AddForeignKey", table, spec });
      }
    }
    for (const name of Object.keys(oldFks)) {
      if (!newFks[name]) ops.push({ kind: "DropForeignKey", table, name });
    }
  }

  return ops;
}

export function emitSql(ops: MigrationOp[], dialect: string = 'pg'): string {
  const out: string[] = [];
  for (const op of ops) {
    switch (op.kind) {
      case "CreateEnum":
        out.push(`CREATE TYPE ${quoteIdent(op.name)} AS ENUM (${op.values.map(qv).join(", ")});`);
        break;
      case "DropEnum":
        out.push(`DROP TYPE ${quoteIdent(op.name)};`);
        break;
      case "AlterEnumAddValue":
        out.push(`ALTER TYPE ${quoteIdent(op.name)} ADD VALUE IF NOT EXISTS ${qv(op.value)};`);
        break;

      case "CreateTable": {
        const cols = op.columns.map(c =>
          `${quoteIdent(c.name)} ${c.sqlType.text}${c.nullable ? "" : " NOT NULL"}${sqlDefault(c.defaultValue)}${sqlGenerated(c)}`
        );
        const pk = op.pk?.length ? `, PRIMARY KEY (${op.pk.map(quoteIdent).join(", ")})` : "";
        out.push(`CREATE TABLE ${quoteIdent(op.table)} (\n  ${cols.join(",\n  ")}${pk}\n);`);
        if (op.comment) out.push(`COMMENT ON TABLE ${quoteIdent(op.table)} IS ${qv(op.comment)};`);
        for (const c of op.columns) {
          if (c.comment) out.push(`COMMENT ON COLUMN ${quoteIdent(op.table)}.${quoteIdent(c.name)} IS ${qv(c.comment)};`);
        }
        break;
      }
      case "DropTable":
        out.push(`DROP TABLE ${quoteIdent(op.table)};`);
        break;
      case "RenameTable":
        out.push(`ALTER TABLE ${quoteIdent(op.from)} RENAME TO ${quoteIdent(op.to)};`);
        break;

      case "AddColumn":
        out.push(`ALTER TABLE ${quoteIdent(op.table)} ADD COLUMN ${quoteIdent(op.column.name)} ${op.column.sqlType.text}${op.column.nullable ? "" : " NOT NULL"}${sqlDefault(op.column.defaultValue)}${sqlGenerated(op.column)};`);
        if (op.column.comment) out.push(`COMMENT ON COLUMN ${quoteIdent(op.table)}.${quoteIdent(op.column.name)} IS ${qv(op.column.comment)};`);
        break;
      case "DropColumn":
        out.push(`ALTER TABLE ${quoteIdent(op.table)} DROP COLUMN ${quoteIdent(op.column)};`);
        break;
      case "RenameColumn":
        out.push(`ALTER TABLE ${quoteIdent(op.table)} RENAME COLUMN ${quoteIdent(op.from)} TO ${quoteIdent(op.to)};`);
        break;
      case "AlterColumnType":
        out.push(`ALTER TABLE ${quoteIdent(op.table)} ALTER COLUMN ${quoteIdent(op.column)} TYPE ${op.to.text};`);
        break;
      case "AlterColumnNullability":
        out.push(`ALTER TABLE ${quoteIdent(op.table)} ALTER COLUMN ${quoteIdent(op.column)} ${op.nullable ? "DROP NOT NULL" : "SET NOT NULL"};`);
        break;
      case "AlterColumnDefault":
        out.push(`ALTER TABLE ${quoteIdent(op.table)} ALTER COLUMN ${quoteIdent(op.column)} ${op.defaultValue ? "SET DEFAULT " + defaultExpr(op.defaultValue) : "DROP DEFAULT"};`);
        break;
      case "AlterColumnGenerated":
        // Postgres generated columns need DROP EXPRESSION then SET, but PG13+ supports GENERATED ALWAYS AS (...) STORED
        if (!op.generated) {
          out.push(`ALTER TABLE ${quoteIdent(op.table)} ALTER COLUMN ${quoteIdent(op.column)} DROP EXPRESSION;`);
        } else {
          out.push(`ALTER TABLE ${quoteIdent(op.table)} ALTER COLUMN ${quoteIdent(op.column)} SET DATA TYPE ${inferGeneratedTypePlaceholder()}; -- ensure type matches`);
          out.push(`ALTER TABLE ${quoteIdent(op.table)} ALTER COLUMN ${quoteIdent(op.column)} SET GENERATED ALWAYS AS (${op.generated.sql}) STORED;`);
        }
        break;

      case "CommentOnTable":
        out.push(`COMMENT ON TABLE ${quoteIdent(op.table)} IS ${op.comment ? qv(op.comment) : "NULL"};`);
        break;
      case "CommentOnColumn":
        out.push(`COMMENT ON COLUMN ${quoteIdent(op.table)}.${quoteIdent(op.column)} IS ${op.comment ? qv(op.comment) : "NULL"};`);
        break;

      case "CreateIndex": {
        const u = op.spec.unique ? "UNIQUE " : "";
        const method = op.spec.method ? ` USING ${op.spec.method}` : "";
        const cols = op.spec.columns.map(c => c.expr + (c.order ? ` ${c.order.toUpperCase()}` : "")).join(", ");
        const where = op.spec.where ? ` WHERE ${op.spec.where}` : "";
        out.push(`CREATE ${u}INDEX ${quoteIdent(op.spec.name)} ON ${quoteIdent(op.table)}${method} (${cols})${where};`);
        break;
      }
      case "DropIndex":
        out.push(`DROP INDEX ${quoteIdent(op.name)};`);
        break;

      case "AddForeignKey": {
        const act = fkActions(op.spec);
        out.push(
          `ALTER TABLE ${quoteIdent(op.table)} ADD CONSTRAINT ${quoteIdent(op.spec.name)} FOREIGN KEY (${op.spec.columns.map(quoteIdent).join(", ")}) REFERENCES ${quoteIdent(op.spec.refTable)} (${op.spec.refColumns.map(quoteIdent).join(", ")})${act};`
        );
        break;
      }
      case "DropForeignKey":
        out.push(`ALTER TABLE ${quoteIdent(op.table)} DROP CONSTRAINT ${quoteIdent(op.name)};`);
        break;

      case "SetPrimaryKey":
        out.push(`ALTER TABLE ${quoteIdent(op.table)} ADD PRIMARY KEY (${op.columns.map(quoteIdent).join(", ")});`);
        break;
      case "DropPrimaryKey":
        out.push(`ALTER TABLE ${quoteIdent(op.table)} DROP CONSTRAINT ${quoteIdent(op.table)}_pkey;`);
        break;
    }
  }
  return out.join("\n");
}