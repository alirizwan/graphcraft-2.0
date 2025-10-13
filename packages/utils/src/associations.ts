import { SchemaIR, FieldIR, TypeRef, ModelIR, RelationIR, OnAction } from "./types/ast";

export function expandAssociations(schema: SchemaIR): SchemaIR {
  // Build quick lookup for target PK field + type
  const pkOf: Record<string, { field: FieldIR; type: TypeRef }> = {};
  for (const m of schema.models) {
    const pk = m.fields.find(f => f.isPrimaryKey);
    if (!pk) continue;
    pkOf[m.name] = { field: pk, type: pk.type };
  }

  const newModels: ModelIR[] = [];

  for (const model of schema.models) {
    const addedFields: FieldIR[] = [];
    const addedRelations: RelationIR[] = [];

    // Track multiple relations to same target for validation
    const relCount: Record<string, number> = {};

    for (const field of model.fields) {
      // walk through array/nullable wrappers to see if it’s a model reference
      const info = unwrap(field.type);
      if (info.base.kind !== "model") continue; // not an association shorthand

      const target = info.base.name;
      relCount[target] = (relCount[target] ?? 0) + 1;

      const attrs = collectRelationAttrs(field); // see below
      // default alias = field.name
      const alias = attrs.alias ?? field.name;

      if (!pkOf[target]) {
        throw new Error(`Model '${model.name}.${field.name}': target model '${target}' has no primary key.`);
      }
      const targetPk = pkOf[target];

      if (info.isArray) {
        
        if (attrs.via){

          const joinName = attrs.via;
          const joinTable = camelToSnake(joinName);
        
        }
        // MANY-TO-MANY shorthand
        const joinName = attrs.via ?? `${model.name}${target}`; // simple auto name
        const joinTable = camelToSnake(joinName);

        // Create or upsert a join model ONCE (avoid duplicates)
        let join = newModels.find(mm => mm.name === joinName);
        if (!join) {
          join = {
            name: joinName,
            tableName: joinTable,
            fields: [
              makeJoinFk(`${camel(model.name)}Id`, model.name, pkOf[model.name].field, pkOf[model.name].type, attrs),
              makeJoinFk(`${camel(target)}Id`, target, targetPk.field, targetPk.type, attrs),
            ],
            indexes: [
              { name: `${joinTable}_uniq`, unique: true, columns: [{ expr: `"${camel(model.name)}Id"` }, { expr: `"${camel(target)}Id"` }] }
            ],
            relations: [],
            comment: `Auto-generated join for ${model.name}↔${target}`,
          } as ModelIR;
          newModels.push(join);
        }

        // relation records (optional use)
        addedRelations.push({
          name: alias,
          kind: "manyToMany",
          sourceModel: model.name,
          targetModel: target,
          through: joinName,
        });
      } else {
        // BELONGS TO (many-to-one on current model)
        // Validation: multiple associations to same target → must specify @as AND @ref
        if (relCount[target] > 1) {
          if (!attrs.alias || !attrs.refField) {
            throw new Error(
              `Model '${model.name}': multiple associations to '${target}' detected.\n` +
              `Please specify @as("alias") and @ref(<targetField>) on each association (e.g., ${field.name} ${target} @as("parent") @ref(id)).`
            );
          }
        }

        const fkColName = `${field.name}Id`;
        // Synthesize FK column (primitive type of target PK)
        const fkField: FieldIR = {
          name: fkColName,
          type: cloneType(targetPk.type),
          isPrimaryKey: false,
          isUnique: !!field.isUnique, // keep explicit uniqueness → 1:1
          isIndexed: true,
          nullable: field.nullable ?? info.nullable,
          defaultValue: undefined,
          generatedSql: undefined,
          reference: {
            model: modelNameToTable(target) /* or target model name if you resolve later */,
            field: attrs.refField ?? targetPk.field.name,
            onDelete: attrs.onDelete,
            onUpdate: attrs.onUpdate,
          },
          relation: {
            targetModel: target,
            alias,
            targetField: attrs.refField ?? targetPk.field.name,
            oneToOne: !!field.isUnique,
            onDelete: attrs.onDelete,
            onUpdate: attrs.onUpdate,
          },
          comment: field.comment,
        };
        addedFields.push(fkField);

        // Optional relation record
        addedRelations.push({
          name: alias,
          kind: field.isUnique ? "hasOne" : "belongsTo",
          sourceModel: model.name,
          targetModel: target,
          foreignKey: fkColName,
        });
      }

      // Optionally: you can drop the original association-typed field,
      // or keep it as a virtual (non-column) marker. Easiest is to DROP it:
      field.isSystemField = true; // or mark for removal
    }

    // Remove the original association fields (they weren’t real columns)
    model.fields = model.fields.filter(f => !(unwrap(f.type).base.kind === "model"));
    model.relations = model.relations || [];
    // Add synthesized FKs
    model.fields.push(...addedFields);
    model.relations.push(...addedRelations);

    newModels.push(model);
  }

  schema.models = coalesceJoinModels(schema.models, newModels);
  return schema;

  /* ---- helpers ---- */

  function unwrap(t: TypeRef): { base: TypeRef; isArray: boolean; nullable: boolean } {
    let base = t, isArray = false, nullable = false;
    while (base.kind === "array" || base.kind === "nullable") {
      if (base.kind === "array") { isArray = true; base = base.of; }
      else { nullable = true; base = base.of; }
    }
    return { base, isArray, nullable };
  }

  function collectRelationAttrs(f: FieldIR) {
    const out: { alias?: string; via?: string; refField?: string; onDelete?: OnAction; onUpdate?: OnAction } = {};
    for (const a of (f as any).attributes ?? []) {
      if (a.name === "as" && a.args) out.alias = (a.args as any).name;
      if ((a.name === "via" || a.name === "thru") && a.args) out.via = (a.args as any).name;
      if (a.name === "ref" && a.args) out.refField = (a.args as any).field; // model-less ref
      if (a.name === "onDelete" && a.args) out.onDelete = (a.args as any).action;
      if (a.name === "onUpdate" && a.args) out.onUpdate = (a.args as any).action;
      // NOTE: if a.ref carried model+field, prefer field (we already know target model)
    }
    return out;
  }

  function makeJoinFk(name: string, targetModel: string, targetPkField: FieldIR, targetPkType: TypeRef, attrs: ReturnType<typeof collectRelationAttrs>): FieldIR {
    return {
      name,
      type: cloneType(targetPkType),
      isPrimaryKey: false,
      isUnique: false,
      isIndexed: true,
      reference: {
        model: modelNameToTable(targetModel),
        field: targetPkField.name,
        onDelete: attrs.onDelete,
        onUpdate: attrs.onUpdate,
      },
    } as FieldIR;
  }

  function modelNameToTable(n: string) { return n; } // adapt if you store tableName elsewhere
  function camel(s: string) { return s.charAt(0).toLowerCase() + s.slice(1); }
  function camelToSnake(s: string) { return s.replace(/[A-Z]/g, m => `_${m.toLowerCase()}`).replace(/^_/, ""); }
  function cloneType(t: TypeRef): TypeRef { return JSON.parse(JSON.stringify(t)); }

  function coalesceJoinModels(existing: ModelIR[], produced: ModelIR[]): ModelIR[] {
    const byName: Record<string, ModelIR> = {};
    for (const m of existing) byName[m.name] = m;
    for (const m of produced) byName[m.name] = m;
    return Object.values(byName);
  }
}
