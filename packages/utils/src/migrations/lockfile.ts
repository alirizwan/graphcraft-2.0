// migrations/lockfile.ts
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { SchemaIR } from '../types/ast';
import { diffSchemas, emitSql } from "../diff-engine";
import { MigrationOp } from "../types/migrations";

export interface GraphcraftLock {
  version: 1;
  dialect: "postgres" | "mysql" | "sqlite";
  schemaHash: string;
  schema: SchemaIR;              // canonical snapshot
  generatedAt: string;
  lastMigrationId?: string;
}

export interface GeneratedMigration {
  id: string;
  sql: string;
  ops: MigrationOp[];
  checksum: string;
}

export interface GenerateOptions {
  dialect: "postgres" | "mysql" | "sqlite";
  migrationsDir: string;
  allowDangerous?: boolean;
  name?: string;
  /** When no lockfile exists: create an initial migration before seeding the lock? (default true) */
  createInitial?: boolean;
}

export function readLockfile(root = process.cwd()): GraphcraftLock | null {
  const file = path.join(root, ".graphcraft-lock.json");
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, "utf8")) as GraphcraftLock;
}

export function writeLockfile(lock: GraphcraftLock, root = process.cwd()): void {
  const file = path.join(root, ".graphcraft-lock.json");
  fs.writeFileSync(file, JSON.stringify(lock, null, 2) + "\n", "utf8");
}

/** First run: seed the lockfile, and optionally write an initial migration. */
export function seedLockfile(
  nextSchema: SchemaIR,
  opts: GenerateOptions
): GeneratedMigration | null {
  const canonical = canonicalizeSchema(nextSchema);
  const hash = sha256(JSON.stringify(canonical));
  const createInitial = opts.createInitial !== false;

  let initial: GeneratedMigration | null = null;

  if (createInitial) {
    const ops = diffSchemas(emptySchema(nextSchema), nextSchema);
    const sqlBody = emitSql(ops, opts.dialect);
    const sql = wrapInTransaction(sqlBody, opts.dialect);
    const id = makeMigrationId("init");
    const checksum = sha256(sql);
    ensureDir(opts.migrationsDir);
    fs.writeFileSync(path.join(opts.migrationsDir, `${id}.sql`), sql, "utf8");
    initial = { id, sql, ops, checksum };
  }

  const lock: GraphcraftLock = {
    version: 1,
    dialect: opts.dialect,
    schemaHash: hash,
    schema: canonical,
    generatedAt: new Date().toISOString(),
    lastMigrationId: initial?.id,
  };
  writeLockfile(lock);
  return initial;
}

/** Normal path: compare against lock; if changed, emit migration and update lock. */
export function generateMigration(
  previousLock: GraphcraftLock | null,
  nextSchema: SchemaIR,
  opts: GenerateOptions
): GeneratedMigration | null {
  // Seed if missing
  if (!previousLock) {
    return seedLockfile(nextSchema, opts); // returns initial migration (or null) and writes lock
  }

  const canonical = canonicalizeSchema(nextSchema);
  const nextHash = sha256(JSON.stringify(canonical));
  if (previousLock.schemaHash === nextHash) return null; // no changes

  const oldSchema = previousLock.schema;
  const ops = diffSchemas(oldSchema, nextSchema);

  const issues = analyzeDanger(ops);
  if (issues.dangerous.length && !opts.allowDangerous) {
    const bullets = issues.dangerous.map(x => ` - ${x}`).join("\n");
    throw new Error(
      `Refusing to generate dangerous migration. Re-run with --allow-dangerous if intentional.\n${bullets}`
    );
  }
  if (issues.warnings.length) {
    // Optional: print warnings here (your CLI can intercept console.warn)
    console.warn(issues.warnings.map(x => `⚠️  ${x}`).join("\n"));
  }

  const sqlBody = emitSql(ops, opts.dialect);
  const sql = wrapInTransaction(sqlBody, opts.dialect);
  const id = makeMigrationId(opts.name);
  const checksum = sha256(sql);

  ensureDir(opts.migrationsDir);
  fs.writeFileSync(path.join(opts.migrationsDir, `${id}.sql`), sql, "utf8");

  // Update lock
  const newLock: GraphcraftLock = {
    version: 1,
    dialect: opts.dialect,
    schemaHash: nextHash,
    schema: canonical,
    generatedAt: new Date().toISOString(),
    lastMigrationId: id,
  };
  writeLockfile(newLock);

  return { id, sql, ops, checksum };
}

/* ---------------- helpers (null-safe + stable) ---------------- */

function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}
function sha256(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex");
}
function wrapInTransaction(sql: string, dialect: GenerateOptions["dialect"]): string {
  if (!sql.trim()) return sql;
  switch (dialect) {
    case "postgres": return `BEGIN;\n${sql}\nCOMMIT;`;
    case "mysql":    return `START TRANSACTION;\n${sql}\nCOMMIT;`;
    case "sqlite":   return `BEGIN TRANSACTION;\n${sql}\nCOMMIT;`;
  }
}
function makeMigrationId(name?: string): string {
  const iso = new Date().toISOString().replace(/[:.]/g, "-");
  const slug = name ? `_${name.replace(/[^a-z0-9_-]/gi, "_")}` : "";
  return `${iso}${slug}`;
}
function canonicalizeSchema(schema: SchemaIR): SchemaIR {
  // Produce a stable snapshot (sort everything deterministically)
  const copy: SchemaIR = {
    version: schema.version,
    config: schema.config,
    enums: [...(schema.enums ?? [])],
    models: [...(schema.models ?? [])],
  };

  copy.enums.sort((a, b) => a.name.localeCompare(b.name));
  copy.enums.forEach(e => { e.values = [...(e.values ?? [])].sort(); });

  copy.models.sort((a, b) => a.tableName.localeCompare(b.tableName));
  for (const m of copy.models) {
    m.fields  = [...(m.fields  ?? [])].sort((a, b) => a.name.localeCompare(b.name));
    // tolerate legacy string[] indexes during transition
    m.indexes = [...(m.indexes ?? [])].sort((a: any, b: any) => {
      const an = typeof a === "string" ? a : a.name ?? "";
      const bn = typeof b === "string" ? b : b.name ?? "";
      return an.localeCompare(bn);
    });
    (m as any).relations = []; // drop transient bits
  }
  return copy;
}
function emptySchema(template: SchemaIR): SchemaIR {
  return { version: template.version, config: template.config, enums: [], models: [] };
}
type Danger = { dangerous: string[]; warnings: string[] };
function analyzeDanger(ops: MigrationOp[]): Danger {
  const out: Danger = { dangerous: [], warnings: [] };
  for (const op of ops) {
    switch (op.kind) {
      case "DropTable":
      case "DropColumn":
      case "DropEnum":
        out.dangerous.push(`${op.kind}(${("table" in op && op.table) || ("name" in op && op.name)})`);
        break;
      case "AlterColumnType":
        out.warnings.push(`AlterColumnType ${op.table}.${op.column}: ${op.from.text} -> ${op.to.text}`);
        break;
      case "AlterColumnNullability":
        if (op.nullable === false) out.warnings.push(`Set NOT NULL on ${op.table}.${op.column}`);
        break;
      case "DropPrimaryKey":
      case "DropForeignKey":
      case "DropIndex":
        out.warnings.push(`${op.kind}(${("table" in op && op.table) || ("name" in op && op.name)})`);
        break;
    }
  }
  return out;
}
