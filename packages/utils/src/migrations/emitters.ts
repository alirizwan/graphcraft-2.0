import {
  DefaultValueIR
} from "../types/ast";
import { MigrationOp, ForeignKeySpec, ColumnSpec } from "../types/migrations";
import { fkActions } from "../diff-engine";

function defaultExpr(d: DefaultValueIR): string {
  if (d.kind === "literal") {
    if (typeof d.value === "string") return qv(d.value);
    if (d.value === null) return "NULL";
    return String(d.value);
  }
  const name = String(d.value);
  if (name === "uuidv7" || name === "uuid4" || name === "now") return `${name}()`;
  if (name === "identity") return "DEFAULT"; // placeholder; typically handled at column creation
  return `${name}()`;
}

function sqlDefault(d?: DefaultValueIR): string {
  if (!d) return "";
  const exp = defaultExpr(d);
  return exp === "DEFAULT" ? "" : ` DEFAULT ${exp}`;
}

function sqlGenerated(c: ColumnSpec): string {
  if (!c.generated) return "";
  return ` GENERATED ALWAYS AS (${c.generated.sql}) STORED`;
}

export function emitPg(op: MigrationOp): string[] {
  const qi = (s: string) => `\`${s.replace(/`/g, "``")}\``;
  const qv = (v: string) => `'${String(v).replace(/'/g, "''")}'`;
  const out: string[] = [];
    for (const op of ops) {
      switch (op.kind) {
        case "CreateEnum":
          out.push(`CREATE TYPE ${qi(op.name)} AS ENUM (${op.values.map(qv).join(", ")});`);
          break;
        case "DropEnum":
          out.push(`DROP TYPE ${qi(op.name)};`);
          break;
        case "AlterEnumAddValue":
          out.push(`ALTER TYPE ${qi(op.name)} ADD VALUE IF NOT EXISTS ${qv(op.value)};`);
          break;
  
        case "CreateTable": {
          const cols = op.columns.map(c =>
            `${qi(c.name)} ${c.sqlType.text}${c.nullable ? "" : " NOT NULL"}${sqlDefault(c.defaultValue)}${sqlGenerated(c)}`
          );
          const pk = op.pk?.length ? `, PRIMARY KEY (${op.pk.map(qi).join(", ")})` : "";
          out.push(`CREATE TABLE ${qi(op.table)} (\n  ${cols.join(",\n  ")}${pk}\n);`);
          if (op.comment) out.push(`COMMENT ON TABLE ${qi(op.table)} IS ${qv(op.comment)};`);
          for (const c of op.columns) {
            if (c.comment) out.push(`COMMENT ON COLUMN ${qi(op.table)}.${qi(c.name)} IS ${qv(c.comment)};`);
          }
          break;
        }
        case "DropTable":
          out.push(`DROP TABLE ${qi(op.table)};`);
          break;
        case "RenameTable":
          out.push(`ALTER TABLE ${qi(op.from)} RENAME TO ${qi(op.to)};`);
          break;
  
        case "AddColumn":
          out.push(`ALTER TABLE ${qi(op.table)} ADD COLUMN ${qi(op.column.name)} ${op.column.sqlType.text}${op.column.nullable ? "" : " NOT NULL"}${sqlDefault(op.column.defaultValue)}${sqlGenerated(op.column)};`);
          if (op.column.comment) out.push(`COMMENT ON COLUMN ${qi(op.table)}.${qi(op.column.name)} IS ${qv(op.column.comment)};`);
          break;
        case "DropColumn":
          out.push(`ALTER TABLE ${qi(op.table)} DROP COLUMN ${qi(op.column)};`);
          break;
        case "RenameColumn":
          out.push(`ALTER TABLE ${qi(op.table)} RENAME COLUMN ${qi(op.from)} TO ${qi(op.to)};`);
          break;
        case "AlterColumnType":
          out.push(`ALTER TABLE ${qi(op.table)} ALTER COLUMN ${qi(op.column)} TYPE ${op.to.text};`);
          break;
        case "AlterColumnNullability":
          out.push(`ALTER TABLE ${qi(op.table)} ALTER COLUMN ${qi(op.column)} ${op.nullable ? "DROP NOT NULL" : "SET NOT NULL"};`);
          break;
        case "AlterColumnDefault":
          out.push(`ALTER TABLE ${qi(op.table)} ALTER COLUMN ${qi(op.column)} ${op.defaultValue ? "SET DEFAULT " + defaultExpr(op.defaultValue) : "DROP DEFAULT"};`);
          break;
        case "AlterColumnGenerated":
          if (!op.generated) out.push(`ALTER TABLE ${qi(op.table)} ALTER COLUMN ${qi(op.column)} DROP EXPRESSION;`);
          else out.push(`ALTER TABLE ${qi(op.table)} ALTER COLUMN ${qi(op.column)} SET GENERATED ALWAYS AS (${op.generated.sql}) STORED;`);
          break;
  
        case "CommentOnTable":
          out.push(`COMMENT ON TABLE ${qi(op.table)} IS ${op.comment ? qv(op.comment) : "NULL"};`);
          break;
        case "CommentOnColumn":
          out.push(`COMMENT ON COLUMN ${qi(op.table)}.${qi(op.column)} IS ${op.comment ? qv(op.comment) : "NULL"};`);
          break;
  
        case "CreateIndex": {
          const u = op.spec.unique ? "UNIQUE " : "";
          const method = op.spec.method ? ` USING ${op.spec.method}` : "";
          const cols = op.spec.columns.map(c => c.expr + (c.order ? ` ${c.order.toUpperCase()}` : "")).join(", ");
          const where = op.spec.where ? ` WHERE ${op.spec.where}` : "";
          out.push(`CREATE ${u}INDEX ${qi(op.spec.name)} ON ${qi(op.table)}${method} (${cols})${where};`);
          break;
        }
        case "DropIndex":
          out.push(`DROP INDEX ${qi(op.name)};`);
          break;
  
        case "AddForeignKey": {
          const act = fkActions(op.spec);
          out.push(
            `ALTER TABLE ${qi(op.table)} ADD CONSTRAINT ${qi(op.spec.name)} FOREIGN KEY (${op.spec.columns.map(qi).join(", ")}) REFERENCES ${qi(op.spec.refTable)} (${op.spec.refColumns.map(qi).join(", ")})${act};`
          );
          break;
        }
        case "DropForeignKey":
          out.push(`ALTER TABLE ${qi(op.table)} DROP CONSTRAINT ${qi(op.name)};`);
          break;
  
        case "SetPrimaryKey":
          out.push(`ALTER TABLE ${qi(op.table)} ADD PRIMARY KEY (${op.columns.map(qi).join(", ")});`);
          break;
        case "DropPrimaryKey":
          out.push(`ALTER TABLE ${qi(op.table)} DROP CONSTRAINT ${qi(op.table)}_pkey;`);
          break;
      }
    }
    return out;
}

export function emitMySql(op: MigrationOp): string[] {
  const qi = (s: string) => `\`${s.replace(/`/g, "``")}\``;
  const qv = (v: string) => `'${String(v).replace(/'/g, "''")}'`;
  const out: string[] = [];
  switch (op.kind) {
    case "CreateEnum":
      // Emulate enums via CHECK or separate lookup; simplest: CHECK
      out.push(`-- MySQL: emulate enum ${qi(op.name)} via CHECK or use native ENUM if desired`);
      break;
    case "DropEnum":
      out.push(`-- MySQL: drop enum emulation for ${qi(op.name)} (no-op)`);
      break;
    case "AlterEnumAddValue":
      out.push(`-- MySQL: add enum value ${qv(op.value)} to ${qi(op.name)} (no-op if using CHECK)`);
      break;
    case "CreateTable": {
      const cols = op.columns.map(c =>
        `${qi(c.name)} ${c.sqlType.text}${c.nullable ? "" : " NOT NULL"}${mysqlDefault(c.defaultValue)}${mysqlGenerated(c)}`
      );
      if (op.pk?.length) cols.push(`PRIMARY KEY (${op.pk.map(qi).join(", ")})`);
      out.push(`CREATE TABLE ${qi(op.table)} (\n  ${cols.join(",\n  ")}\n) ENGINE=InnoDB;`);
      // MySQL has COMMENT syntax on columns and tables at creation; for brevity:
      if (op.comment) out.push(`ALTER TABLE ${qi(op.table)} COMMENT = ${qv(op.comment)};`);
      for (const c of op.columns) if (c.comment) out.push(`ALTER TABLE ${qi(op.table)} MODIFY ${qi(c.name)} ${c.sqlType.text} COMMENT ${qv(c.comment)};`);
      break;
    }
    case "DropTable":
      out.push(`DROP TABLE ${qi(op.table)};`); break;
    case "RenameTable":
      out.push(`RENAME TABLE ${qi(op.from)} TO ${qi(op.to)};`); break;
    case "AddColumn":
      out.push(`ALTER TABLE ${qi(op.table)} ADD COLUMN ${qi(op.column.name)} ${op.column.sqlType.text}${op.column.nullable ? "" : " NOT NULL"}${mysqlDefault(op.column.defaultValue)}${mysqlGenerated(op.column)};`);
      if (op.column.comment) out.push(`ALTER TABLE ${qi(op.table)} MODIFY ${qi(op.column.name)} ${op.column.sqlType.text} COMMENT ${qv(op.column.comment)};`);
      break;
    case "DropColumn":
      out.push(`ALTER TABLE ${qi(op.table)} DROP COLUMN ${qi(op.column)};`); break;
    case "RenameColumn":
      out.push(`ALTER TABLE ${qi(op.table)} RENAME COLUMN ${qi(op.from)} TO ${qi(op.to)};`); break;
    case "AlterColumnType":
      out.push(`ALTER TABLE ${qi(op.table)} MODIFY ${qi(op.column)} ${op.to.text};`); break;
    case "AlterColumnNullability":
      out.push(`ALTER TABLE ${qi(op.table)} MODIFY ${qi(op.column)} ${op.nullable ? "NULL" : "NOT NULL"};`);
      break;
    case "AlterColumnDefault":
      out.push(`ALTER TABLE ${qi(op.table)} ALTER ${qi(op.column)} ${op.defaultValue ? "SET DEFAULT " + defaultExpr(op.defaultValue) : "DROP DEFAULT"};`);
      break;
    case "AlterColumnGenerated":
      out.push(`-- MySQL generated column change for ${qi(op.table)}.${qi(op.column)} not implemented here`);
      break;
    case "CommentOnTable":
      out.push(`ALTER TABLE ${qi(op.table)} COMMENT = ${op.comment ? qv(op.comment) : "NULL"};`); break;
    case "CommentOnColumn":
      out.push(`ALTER TABLE ${qi(op.table)} MODIFY ${qi(op.column)} -- re-specify type here to set comment`); break;
    case "CreateIndex": {
      const u = op.spec.unique ? "UNIQUE " : "";
      const cols = op.spec.columns.map(c => c.expr).join(", ");
      out.push(`CREATE ${u}INDEX ${qi(op.spec.name)} ON ${qi(op.table)} (${cols});`);
      break;
    }
    case "DropIndex":
      out.push(`DROP INDEX ${qi(op.name)} ON ${qi(op.table)};`); break;
    case "AddForeignKey": {
      const act = mysqlFkActions(op.spec);
      out.push(
        `ALTER TABLE ${qi(op.table)} ADD CONSTRAINT ${qi(op.spec.name)} FOREIGN KEY (${op.spec.columns.map(qi).join(", ")}) REFERENCES ${qi(op.spec.refTable)} (${op.spec.refColumns.map(qi).join(", ")})${act};`
      );
      break;
    }
    case "DropForeignKey":
      out.push(`ALTER TABLE ${qi(op.table)} DROP FOREIGN KEY ${qi(op.name)};`); break;
    case "SetPrimaryKey":
      out.push(`ALTER TABLE ${qi(op.table)} ADD PRIMARY KEY (${op.columns.map(qi).join(", ")});`); break;
    case "DropPrimaryKey":
      out.push(`ALTER TABLE ${qi(op.table)} DROP PRIMARY KEY;`); break;
  }
  return out;
}

export function emitSqlite(op: MigrationOp): string[] {
  const qi = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const qv = (v: string) => `'${String(v).replace(/'/g, "''")}'`;
  const out: string[] = [];
  switch (op.kind) {
    case "CreateEnum":
    case "DropEnum":
    case "AlterEnumAddValue":
      out.push(`-- SQLite: enums are not native; treat as TEXT with CHECK at create time`); break;
    case "CreateTable": {
      const cols = op.columns.map(c =>
        `${qi(c.name)} ${c.sqlType.text}${c.nullable ? "" : " NOT NULL"}${sqliteDefault(c.defaultValue)}`
      );
      if (op.pk?.length === 1) {
        // put PK inline if possible (best for SQLite)
        // (left as-is; composite PK -> table constraint)
      }
      const pk = op.pk?.length ? `, PRIMARY KEY (${op.pk.map(qi).join(", ")})` : "";
      out.push(`CREATE TABLE ${qi(op.table)} (\n  ${cols.join(",\n  ")}${pk}\n);`);
      break;
    }
    case "DropTable": out.push(`DROP TABLE ${qi(op.table)};`); break;
    // SQLite lacks many ALTER forms; you may need table rebuilds for some ops.
    default:
      out.push(`-- SQLite: operation '${op.kind}' may require table rebuild (not emitted here)`);
  }
  return out;
}

/* Dialect-default helpers */
function mysqlDefault(d?: DefaultValueIR): string { return d ? ` DEFAULT ${defaultExpr(d)}` : ""; }
function mysqlGenerated(c: ColumnSpec): string { return ""; } // keep simple now
function sqliteDefault(d?: DefaultValueIR): string { return d ? ` DEFAULT ${defaultExpr(d)}` : ""; }
function mysqlFkActions(fk: ForeignKeySpec): string {
  const parts: string[] = [];
  if (fk.onDelete && fk.onDelete !== "NO_ACTION") parts.push(`ON DELETE ${fk.onDelete.replace("_", " ")}`);
  if (fk.onUpdate && fk.onUpdate !== "NO_ACTION") parts.push(`ON UPDATE ${fk.onUpdate.replace("_", " ")}`);
  return parts.length ? " " + parts.join(" ") : "";
}
