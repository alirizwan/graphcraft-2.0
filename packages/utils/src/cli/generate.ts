// cli/generate.ts
import { readLockfile, generateMigration } from "../migrations/lockfile";
import { SchemaIR } from "../types/ast";
import SchemaParser from "../parser-class";
import { readFileSync } from "node:fs";

function emptySchema(template: SchemaIR): SchemaIR {
  return {
    version: template.version,    // carry forward if provided
    config: template.config,      // preserve user’s config preset
    enums: [],
    models: [],
  };
}

async function run() {
  const schemaText = readFileSync("graphcraft.gsl", "utf8");
  const parser = new SchemaParser(schemaText);
  const ast = parser.parse();
  const ir = parser.buildIR(ast);

  const lock = readLockfile();
  const result = generateMigration(lock, ir, {
  dialect: "postgres",
  migrationsDir: "./migrations",
  allowDangerous: process.argv.includes("--allow-dangerous"),
  createInitial: !process.argv.includes("--no-initial"), // default true
  name: process.argv[2], // optional slug
});

  if (!result) {
    console.log("No changes detected. Schema is up to date.");
    return;
  }

  console.log(`Created migration ${result.id}`);
  console.log(`Checksum: ${result.checksum}`);
}

run();
