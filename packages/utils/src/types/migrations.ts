import { OnAction, DefaultValueIR } from "./ast";

export interface SqlType {
  // already mapped to dialect-level type (Postgres here)
  text: string; // e.g. "varchar(120)", "timestamptz", "uuid", "jsonb"
}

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
  columns: string[];             // local column(s)
  refTable: string;
  refColumns: string[];
  onDelete?: OnAction;
  onUpdate?: OnAction;
}

export type MigrationOp =
  // enums
  | { kind: "CreateEnum"; name: string; values: string[] }
  | { kind: "DropEnum"; name: string }
  | { kind: "AlterEnumAddValue"; name: string; value: string }
  // tables
  | { kind: "CreateTable"; table: string; columns: ColumnSpec[]; pk?: string[]; comment?: string }
  | { kind: "DropTable"; table: string }
  | { kind: "RenameTable"; from: string; to: string }
  // columns
  | { kind: "AddColumn"; table: string; column: ColumnSpec }
  | { kind: "DropColumn"; table: string; column: string }
  | { kind: "RenameColumn"; table: string; from: string; to: string }
  | { kind: "AlterColumnType"; table: string; column: string; from: SqlType; to: SqlType }
  | { kind: "AlterColumnNullability"; table: string; column: string; nullable: boolean }
  | { kind: "AlterColumnDefault"; table: string; column: string; defaultValue?: DefaultValueIR }
  | { kind: "AlterColumnGenerated"; table: string; column: string; generated?: { sql: string; stored: boolean } }
  | { kind: "CommentOnTable"; table: string; comment?: string }
  | { kind: "CommentOnColumn"; table: string; column: string; comment?: string }
  // indexes
  | { kind: "CreateIndex"; table: string; spec: IndexSpec }
  | { kind: "DropIndex"; table: string; name: string }
  // foreign keys
  | { kind: "AddForeignKey"; table: string; spec: ForeignKeySpec }
  | { kind: "DropForeignKey"; table: string; name: string }
  // primary key
  | { kind: "SetPrimaryKey"; table: string; columns: string[] }
  | { kind: "DropPrimaryKey"; table: string };