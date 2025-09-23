import {
  SchemaAST,
  SchemaIR,
  ModelIR,
  FieldIR,
  FieldDecl,
  EnumIR,
  TypeRef,
  DefaultValueIR,
  IndexDecl,
  IndexIR
} from './types/ast';
import { EffectiveConfig, IdStrategy } from './types/config';
import { defaultConfig, PRESETS, deepMergeConfig } from './config-presets';
import { toSnakeCasePlural } from './utils';

function funcDefault(name: 'uuidv7' | 'uuid4' | 'cuid2' | 'identity' | 'now'): DefaultValueIR {
  return { kind: 'func', value: name };
}

function idDefaultName(strategy: IdStrategy): 'uuidv7' | 'uuid4' | 'cuid2' | 'identity' {
  switch (strategy) {
    case 'uuidv7':
      return 'uuidv7';
    case 'uuid4':
      return 'uuid4';
    case 'cuid2':
      return 'cuid2';
    default:
      return 'identity';
  }
}

function toIndexIR(modelName: string, decl: IndexDecl): IndexIR {
  return {
    name: decl.name,                 // or leave undefined; code later will auto-name
    unique: !!decl.unique,
    method: decl.method,
    columns: decl.columns.map(c => ({ expr: c.expr, order: c.order })),
    where: decl.where,
  };
}

function toFieldIR(field: FieldDecl): FieldIR {
  const base: FieldIR = {
    name: field.name,
    type: field.type,
    isPrimaryKey: false,
    isUnique: false,
    isIndexed: false,
  };

  for (const attribute of field.attributes) {
    if (attribute.name === 'pk') base.isPrimaryKey = true;
    if (attribute.name === 'unique') base.isUnique = true;
    if (attribute.name === 'index') base.isIndexed = true;
    if (attribute.name === 'default' && typeof attribute.args === 'object' && attribute.args) {
      const arg = attribute.args as any;
      if (arg.kind === 'func') base.defaultValue = { kind: 'func', value: arg.name };
      if (arg.kind === 'literal') base.defaultValue = { kind: 'literal', value: arg.value };
    }
    if (attribute.name === 'ref' && typeof attribute.args === 'object' && attribute.args) {
      const arg = attribute.args as any;
      base.reference = { model: arg.model, field: arg.field };
    }
    if (attribute.name === 'length' && typeof attribute.args === 'object' && attribute.args) {
      const { min, max } = attribute.args as any;
      base.length = { min, max };
    }
  }

  return base;
}

function injectSystemFields(fields: FieldIR[], config: EffectiveConfig) {
  const hasPrimaryKey = fields.some((f) => f.isPrimaryKey);
  if (config.id.enabled && !hasPrimaryKey) {
    const idType: TypeRef =
      config.id.strategy === 'bigint_identity' || config.id.strategy === 'int_identity'
        ? { kind: 'primitive', name: config.id.strategy === 'bigint_identity' ? 'bigint' : 'int' }
        : { kind: 'primitive', name: 'uuid' };

    /*const idDefault =
      config.id.strategy === "uuidv7" ? { kind: "func", value: "uuidv7" } :
      config.id.strategy === "uuid4" ? { kind: "func", value: "uuid4" } :
      (config.id.strategy === "cuid2" ? { kind: "func", value: "cuid2" } :
      { kind: "func", value: "identity" });*/

    const idDefault: DefaultValueIR = funcDefault(idDefaultName(config.id.strategy));

    fields.unshift({
      name: config.id.name,
      type: idType,
      isPrimaryKey: config.id.primaryKey,
      isUnique: !config.id.primaryKey, // pk implies unique anyway
      isIndexed: false,
      defaultValue: idDefault,
      isSystemField: true,
    });
  }

  if (
    config.timestamps.createdAt.enabled &&
    !fields.find((f) => f.name === config.timestamps.createdAt.name)
  ) {
    fields.push({
      name: config.timestamps.createdAt.name,
      type: { kind: 'primitive', name: config.timestamps.createdAt.type },
      isPrimaryKey: false,
      isUnique: false,
      isIndexed: false,
      defaultValue: funcDefault('now'),
      isSystemField: true,
    });
  }

  if (
    config.timestamps.updatedAt.enabled &&
    !fields.find((f) => f.name === config.timestamps.updatedAt.name)
  ) {
    fields.push({
      name: config.timestamps.updatedAt.name,
      type: { kind: 'primitive', name: config.timestamps.updatedAt.type },
      isPrimaryKey: false,
      isUnique: false,
      isIndexed: false,
      // runtime-managed; no DB default
      isSystemField: true,
    });
  }

  if (config.softDelete.enabled && !fields.find((f) => f.name === config.softDelete.name)) {
    fields.push({
      name: config.softDelete.name,
      type: { kind: 'nullable', of: { kind: 'primitive', name: 'datetime' } },
      isPrimaryKey: false,
      isUnique: false,
      isIndexed: true,
      isSystemField: true,
    });
  }
}

export function buildIR(ast: SchemaAST): SchemaIR {
  // 1) config (preset + inline enums)
  let effective = defaultConfig();
  const inlineEnums: Record<string, string[]> = {};
  for (const decl of ast.declarations) {
    if (decl.kind === 'config') {
      const presetName = (decl.raw.preset as string) ?? effective.presetName;
      if (presetName && PRESETS[presetName]) {
        effective = deepMergeConfig(effective, { ...PRESETS[presetName], presetName });
      }
      // config.enums { Name: ["A","B"] }
      if (typeof decl.raw.enums === 'object' && decl.raw.enums) {
        for (const [enumName, values] of Object.entries(
          decl.raw.enums as Record<string, string[]>
        )) {
          inlineEnums[enumName] = values;
        }
      }
      // allow overrides: id{}, timestamps{}, softDelete{}
      for (const key of ['id', 'timestamps', 'softDelete'] as const) {
        if (decl.raw[key]) {
          effective = deepMergeConfig(effective, { [key]: decl.raw[key] as any });
        }
      }
    }
  }
  effective.enums = { ...effective.enums, ...inlineEnums };

  // 2) enums
  const enums: EnumIR[] = [];
  for (const decl of ast.declarations) {
    if (decl.kind === 'enum') enums.push({ name: decl.name, values: decl.values });
  }
  for (const [name, values] of Object.entries(effective.enums)) {
    if (!enums.find((e) => e.name === name)) enums.push({ name, values });
  }

  // 3) models
  const models: ModelIR[] = [];
  for (const decl of ast.declarations) {
    if (decl.kind !== 'model') continue;

    const fieldIrs: FieldIR[] = decl.fields.map(toFieldIR);
    // inject system fields
    injectSystemFields(fieldIrs, effective);

    const tableName = decl.tableName ?? toSnakeCasePlural(decl.name);
    const modelIr = { name: decl.name, tableName, fields: fieldIrs } as ModelIR;

    modelIr.indexes = decl.indexes.map(d => toIndexIR(tableName, d as IndexDecl));
    models.push(modelIr);
  }

  return { enums, models, config: effective };
}
