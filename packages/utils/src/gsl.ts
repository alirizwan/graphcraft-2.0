import {
  PrimitiveType,
  TypeRef,
  Attribute,
  EnumIR,
  DefaultValueIR,
  SchemaAST,
  FieldDecl,
  ModelDecl,
  FieldIR,
  SchemaIR,
} from './types/ast';
import { EffectiveConfig, IdStrategy } from './types/config';
import { Token, TokenType } from './types/lexer';
import { GslError } from './error';

// Minimal GSL: config | enum | model { fields + @@index }, with auto system fields.
// Goals: readable names, no 1-letter vars, concise but production-grade structure.

///////////////////////////
// 1) AST & IR types
///////////////////////////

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

///////////////////////////
// 2) Config & presets
///////////////////////////

export const PRESETS: Record<string, Partial<EffectiveConfig>> = {
  default: {
    id: { enabled: true, name: 'id', strategy: 'uuidv7', primaryKey: true },
    timestamps: {
      createdAt: { enabled: true, name: 'createdAt', type: 'datetime' },
      updatedAt: { enabled: true, name: 'updatedAt', type: 'datetime' },
    },
    softDelete: { enabled: false, name: 'deletedAt' },
  },
  'sql-bigint-softdelete': {
    id: { enabled: true, name: 'id', strategy: 'bigint_identity', primaryKey: true },
    timestamps: {
      createdAt: { enabled: true, name: 'createdAt', type: 'datetime' },
      updatedAt: { enabled: true, name: 'updatedAt', type: 'datetime' },
    },
    softDelete: { enabled: true, name: 'deletedAt' },
  },
};

export function defaultConfig(): EffectiveConfig {
  const preset = PRESETS.default!;
  return {
    presetName: 'default',
    id: { enabled: true, name: 'id', strategy: 'uuidv7', primaryKey: true },
    timestamps: {
      createdAt: { enabled: true, name: 'createdAt', type: 'datetime' },
      updatedAt: { enabled: true, name: 'updatedAt', type: 'datetime' },
    },
    softDelete: { enabled: false, name: 'deletedAt' },
    enums: {},
    ...preset,
  } as EffectiveConfig;
}

function deepMergeConfig(
  base: EffectiveConfig,
  override: Partial<EffectiveConfig>
): EffectiveConfig {
  const merged: EffectiveConfig = JSON.parse(JSON.stringify(base));
  for (const key of Object.keys(override) as (keyof EffectiveConfig)[]) {
    const value = override[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      merged[key] = { ...(merged as any)[key], ...(value as any) } as any;
    } else if (value !== undefined) {
      (merged as any)[key] = value;
    }
  }
  return merged;
}

///////////////////////////
// 3) Lexer
///////////////////////////



///////////////////////////
// 4) Parser (config, enum, model, fields, attributes)
///////////////////////////

export function parseSchema(input: string): SchemaAST {
  const tokens = lex(input);
  const sourceInput = input;
  let tokenIndex = 0;

  const current = () => tokens[tokenIndex];
  const consume = (type?: TokenType, value?: string, what?: string): Token => {
    const tok = current();
    if (type && tok.type !== type) {
      throw new GslError(
        `Expected ${what ?? type}, found ${tok.type}`,
        tok.line,
        tok.column,
        undefined,
        makeCodeFrame(sourceInput, tok.line, tok.column)
      );
    }
    if (value && tok.value !== value) {
      throw new GslError(
        `Expected ${what ?? JSON.stringify(value)}, found ${JSON.stringify(tok.value)}`,
        tok.line,
        tok.column,
        undefined,
        makeCodeFrame(sourceInput, tok.line, tok.column)
      );
    }
    tokenIndex++;
    return tok;
  };
  const match = (type: TokenType, value?: string) =>
    current().type === type && (!value || current().value === value);

  const declarations: TopLevelDecl[] = [];

  while (!match('eof')) {
    if (match('ident', 'config')) {
      declarations.push(parseConfigBlock());
      continue;
    }
    if (match('ident', 'enum')) {
      declarations.push(parseEnumDecl());
      continue;
    }
    if (match('ident', 'model')) {
      declarations.push(parseModelDecl());
      continue;
    }
    const tok = current();
    throw new GslError(`Unexpected token '${tok.type}'`, tok.line, tok.column);
  }

  return { declarations };

  // ---- helpers ----

  function parseConfigBlock(): ConfigDecl {
    consume('ident', 'config');
    consume('lbrace');
    const raw: Record<string, unknown> = {};
    while (!match('rbrace')) {
      const key = consume('ident').value!;
      consume('colon'); // keep colon at top-level entries
      raw[key] = parseConfigValue(); // delegate to value parser
    }
    consume('rbrace');
    return { kind: 'config', raw };
  }

  function parseConfigValue(): unknown {
    if (match('string')) return consume('string').value!;
    if (match('number')) return Number(consume('number').value!);
    if (match('ident')) {
      const word = consume('ident').value!;
      if (word === 'true') return true;
      if (word === 'false') return false;
      // allow bare identifiers as strings (e.g., strategy names)
      return word;
    }
    if (match('lbrace')) return parseConfigObject();
    if (match('lbrack')) return parseStringArray();
    throw new GslError('Unsupported config value', current().line, current().column);
  }

  function parseConfigObject(): Record<string, unknown> {
    consume('lbrace');
    const object: Record<string, unknown> = {};
    while (!match('rbrace')) {
      const key = consume('ident').value!;
      if (match('colon')) {
        // supports: key: <value>   (value can be string/number/bool/array/object)
        consume('colon');
        object[key] = parseConfigValue();
      } else if (match('lbrace')) {
        // supports: key { ... }    (nested object without colon)
        object[key] = parseConfigObject();
      } else {
        throw new GslError(
          "Expected ':' or '{' after object key",
          current().line,
          current().column
        );
      }
      if (match('comma')) consume('comma');
    }
    consume('rbrace');
    return object;
  }

  function parseStringArray(): string[] {
    consume('lbrack');
    const values: string[] = [];
    while (!match('rbrack')) {
      if (match('string')) values.push(consume('string').value!);
      else if (match('ident')) values.push(consume('ident').value!);
      else throw new GslError('Array expects strings/idents', current().line, current().column);
      if (match('comma')) consume('comma');
    }
    consume('rbrack');
    return values;
  }

  function parseSimpleValue(): unknown {
    if (match('string')) return consume('string').value!;
    if (match('number')) return Number(consume('number').value!);
    if (match('ident')) {
      const v = consume('ident').value!;
      if (v === 'true') return true;
      if (v === 'false') return false;
      return v;
    }
    throw new GslError('Expected simple value', current().line, current().column);
  }

  function parseEnumDecl(): EnumDecl {
    consume('ident', 'enum');
    const name = consume('ident').value!;
    consume('lbrace');
    const values: string[] = [];
    while (!match('rbrace')) {
      values.push(consume('ident').value!);
    }
    consume('rbrace');
    return { kind: 'enum', name, values };
  }

  function parseModelDecl(): ModelDecl {
    consume('ident', 'model');
    const name = consume('ident').value!;
    let tableName: string | undefined;

    if (match('at')) {
      // @table("name") placed right after model name (optional sugar)
      consume('at');
      const attrName = consume('ident').value!;
      if (attrName !== 'table')
        throw new GslError(
          `Unknown model attribute @${attrName}`,
          current().line,
          current().column
        );
      consume('lparen');
      tableName = consume('string').value!;
      consume('rparen');
    }

    consume('lbrace');
    const fields: FieldDecl[] = [];
    const indexes: string[] = [];

    while (!match('rbrace')) {
      if (match('atat')) {
        // @@index(...)
        const rawIndex = parseModelIndexRaw();
        indexes.push(rawIndex);
        continue;
      }
      fields.push(parseFieldDecl());
    }
    consume('rbrace');

    return { kind: 'model', name, tableName, fields, indexes };
  }

  function parseFieldDecl(): FieldDecl {
    const name = consume('ident').value!;
    const type = parseTypeRef();
    const attributes: Attribute[] = [];

    // nullable shorthand
    let resultType = type;
    if (match('question')) {
      consume('question');
      resultType = { kind: 'nullable', of: resultType };
    }

    // attributes (zero or more)
    while (match('at')) {
      attributes.push(parseAttribute());
    }

    return { name, type: resultType, attributes };
  }

  function parseTypeRef(): TypeRef {
    // Base identifier of the type
    const baseToken = consume('ident', undefined, 'type name');
    const base = baseToken.value!;

    // Helper to build primitive
    const primitive = (name: PrimitiveType): TypeRef => ({ kind: 'primitive', name });

    // ---- decimal(p, s) ----
    if (base === 'decimal') {
      if (!match('lparen')) {
        throw new GslError(
          'decimal requires precision and scale, e.g. decimal(12, 2).',
          current().line,
          current().column,
          'Write it like: decimal(12, 2)',
          makeCodeFrame(sourceInput, baseToken.line, baseToken.column)
        );
      }
      consume('lparen');

      if (!match('number')) {
        throw new GslError(
          'decimal expects a numeric precision, e.g. decimal(12, 2).',
          current().line,
          current().column,
          'Put the precision first, then a comma, then the scale.',
          makeCodeFrame(sourceInput, current().line, current().column)
        );
      }
      const precision = Number(consume('number').value!);

      if (!match('comma')) {
        throw new GslError(
          'decimal expects a comma between precision and scale, e.g. decimal(12, 2).',
          current().line,
          current().column,
          'Example: decimal(12, 2)',
          makeCodeFrame(sourceInput, current().line, current().column)
        );
      }
      consume('comma');

      if (!match('number')) {
        throw new GslError(
          'decimal expects a numeric scale after the comma, e.g. decimal(12, 2).',
          current().line,
          current().column,
          'Scale is the digits after the decimal point.',
          makeCodeFrame(sourceInput, current().line, current().column)
        );
      }
      const scale = Number(consume('number').value!);

      consume('rparen');
      return { kind: 'primitive', name: 'decimal', decimalMeta: { precision, scale } };
    }

    // ---- string(n) / bytes(n) ----
    if (base === 'string' || base === 'bytes') {
      let type: TypeRef = primitive(base as PrimitiveType);

      if (match('lparen')) {
        consume('lparen');
        if (!match('number')) {
          throw new GslError(
            `${base} expects a numeric length inside parentheses, e.g. ${base}(120).`,
            current().line,
            current().column,
            `Write it like: ${base}(120)`,
            makeCodeFrame(sourceInput, current().line, current().column)
          );
        }
        const length = Number(consume('number').value!);
        consume('rparen');

        if (base === 'string') {
          (type as any).stringMeta = { length };
        } else {
          (type as any).bytesMeta = { length };
        }
      }

      // optional array suffix
      type = parseOptionalArraySuffix(type);
      return type;
    }

    // ---- datetime (no params here) ----
    if (base === 'datetime') {
      let type: TypeRef = primitive('datetime');
      type = parseOptionalArraySuffix(type);
      return type;
    }

    // ---- other primitives ----
    if (isPrimitiveName(base)) {
      let type: TypeRef = primitive(base as PrimitiveType);
      type = parseOptionalArraySuffix(type);
      return type;
    }

    // ---- native("dialect","type(args)") ----
    if (base === 'native') {
      if (!match('lparen')) {
        throw new GslError(
          `native expects two strings: dialect and type, e.g. native("postgres", "citext").`,
          current().line,
          current().column,
          `Example: native("mysql", "varchar(191)")`,
          makeCodeFrame(sourceInput, baseToken.line, baseToken.column)
        );
      }
      consume('lparen');

      if (!match('string')) {
        throw new GslError(
          `native expects the dialect as a string, e.g. "postgres".`,
          current().line,
          current().column,
          `Example: native("postgres", "citext")`,
          makeCodeFrame(sourceInput, current().line, current().column)
        );
      }
      const dialect = consume('string').value!;

      if (!match('comma')) {
        throw new GslError(
          `native expects a comma between dialect and type.`,
          current().line,
          current().column,
          `Example: native("postgres", "citext")`,
          makeCodeFrame(sourceInput, current().line, current().column)
        );
      }
      consume('comma');

      if (!match('string')) {
        throw new GslError(
          `native expects the database type as a string, e.g. "citext".`,
          current().line,
          current().column,
          `Example: native("mysql", "varchar(191)")`,
          makeCodeFrame(sourceInput, current().line, current().column)
        );
      }
      const nativeType = consume('string').value!;

      consume('rparen');

      let type: TypeRef = {
        kind: 'primitive',
        name: 'native',
        nativeMeta: { dialect, type: nativeType },
      };
      type = parseOptionalArraySuffix(type);
      return type;
    }

    // ---- enum (unknown ident) ----
    // If an unknown identifier is followed by '(', that’s probably a mistake (enums don't take params).
    if (match('lparen')) {
      throw new GslError(
        `Type '${base}' is not a known primitive. If it's an enum, do not use parentheses.`,
        current().line,
        current().column,
        `Write enum fields as: status Status  (no parameters)`,
        makeCodeFrame(sourceInput, baseToken.line, baseToken.column)
      );
    }

    // Treat as enum reference
    let enumType: TypeRef = { kind: 'enum', name: base };
    enumType = parseOptionalArraySuffix(enumType);
    return enumType;

    // ---- helpers ----
    function parseOptionalArraySuffix(inner: TypeRef): TypeRef {
      if (match('lbrack')) {
        consume('lbrack');
        if (!match('rbrack')) {
          throw new GslError(
            "Expected ']' to close array type, e.g. string[]",
            current().line,
            current().column,
            'Write arrays as: string[]',
            makeCodeFrame(sourceInput, current().line, current().column)
          );
        }
        consume('rbrack');
        return { kind: 'array', of: inner };
      }
      return inner;
    }

    function isPrimitiveName(n: string): boolean {
      return [
        'string',
        'text',
        'tinyint',
        'smallint',
        'int',
        'bigint',
        'float',
        'double',
        'decimal',
        'boolean',
        'date',
        'time',
        'datetime',
        'uuid',
        'json',
        'bytes',
      ].includes(n);
    }
  }

  function parseAttribute(): Attribute {
    // enter
    const atTok = consume('at', undefined, '@');
    const nameTok = consume('ident', undefined, 'attribute name');
    const attrName = nameTok.value!;

    if (!KNOWN_FIELD_ATTRS.includes(attrName as any)) {
      const suggestion = didYouMean(attrName, KNOWN_FIELD_ATTRS as unknown as string[]);
      throw new GslError(
        `Unknown attribute '@${attrName}'.`,
        nameTok.line,
        nameTok.column,
        suggestion ? `Did you mean '@${suggestion}'?` : `Valid: ${KNOWN_FIELD_ATTRS.join(', ')}`,
        makeCodeFrame(sourceInput, nameTok.line, nameTok.column)
      );
    }

    // helpers
    const requireParenOpen = () => {
      if (!match('lparen')) {
        const t = current();
        throw new GslError(
          `@${attrName} expects parentheses.`,
          t.line,
          t.column,
          exampleFor(attrName),
          makeCodeFrame(sourceInput, t.line, t.column)
        );
      }
      consume('lparen');
    };

    switch (attrName) {
      case 'pk':
      case 'unique':
      case 'index':
        // no-arg attributes: @pk @unique @index
        return { name: attrName };

      case 'length': {
        requireParenOpen();
        if (!match('number')) {
          const t = current();
          throw new GslError(
            'length expects two numbers separated by a comma, e.g. @length(1, 180).',
            t.line,
            t.column,
            'Write it like: @length(1, 180)',
            makeCodeFrame(sourceInput, t.line, t.column)
          );
        }
        const min = Number(consume('number').value!);
        if (!match('comma')) {
          const t = current();
          throw new GslError(
            'length expects a comma between min and max.',
            t.line,
            t.column,
            'Example: @length(1, 180)',
            makeCodeFrame(sourceInput, t.line, t.column)
          );
        }
        consume('comma');
        if (!match('number')) {
          const t = current();
          throw new GslError(
            'length expects a maximum number after the comma.',
            t.line,
            t.column,
            'Example: @length(1, 180)',
            makeCodeFrame(sourceInput, t.line, t.column)
          );
        }
        const max = Number(consume('number').value!);
        consume('rparen');
        return { name: 'length', args: { min, max } as const };
      }

      case 'default': {
        requireParenOpen();
        if (match('ident')) {
          const first = consume('ident').value!;
          if (match('lparen')) {
            // function form: uuidv7(), uuid4(), now(), identity(), cuid2()
            consume('lparen');
            if (!match('rparen')) {
              const t = current();
              throw new GslError(
                'default functions take no arguments.',
                t.line,
                t.column,
                'Use @default(uuidv7()) or @default(now())',
                makeCodeFrame(sourceInput, t.line, t.column)
              );
            }
            consume('rparen');
            consume('rparen');
            const allowed = ['uuidv7', 'uuid4', 'now', 'identity', 'cuid2'];
            if (!allowed.includes(first)) {
              const hint = didYouMean(first, allowed);
              throw new GslError(
                `Unknown default function '${first}()'.`,
                nameTok.line,
                nameTok.column,
                hint ? `Did you mean '${hint}()'?` : `Allowed: ${allowed.join(', ')}`,
                makeCodeFrame(sourceInput, nameTok.line, nameTok.column)
              );
            }
            return { name: 'default', args: { kind: 'func', name: first } as const };
          } else {
            // enum/bare literal e.g. @default(Viewer)
            consume('rparen');
            return { name: 'default', args: { kind: 'literal', value: first } as const };
          }
        }
        if (match('string')) {
          const val = consume('string').value!;
          consume('rparen');
          return { name: 'default', args: { kind: 'literal', value: val } as const };
        }
        if (match('number')) {
          const val = Number(consume('number').value!);
          consume('rparen');
          return { name: 'default', args: { kind: 'literal', value: val } as const };
        }
        // booleans
        if (match('ident') && (current().value === 'true' || current().value === 'false')) {
          const word = consume('ident').value!;
          consume('rparen');
          return { name: 'default', args: { kind: 'literal', value: word === 'true' } as const };
        }
        // fallback
        const t = current();
        throw new GslError(
          'default expects a literal (Viewer, 42, "hi", true) or a zero-arg function (uuidv7()).',
          t.line,
          t.column,
          'Examples: @default(Viewer), @default(42), @default("hi"), @default(true), @default(uuidv7())',
          makeCodeFrame(sourceInput, t.line, t.column)
        );
      }

      case 'ref': {
        requireParenOpen();
        if (!match('ident')) {
          const t = current();
          throw new GslError(
            'ref expects a model name followed by a field, e.g. @ref(User.id).',
            t.line,
            t.column,
            'Write: @ref(Model.field)',
            makeCodeFrame(sourceInput, t.line, t.column)
          );
        }
        const modelToken = consume('ident');
        if (!match('dot')) {
          const t = current();
          throw new GslError(
            "Missing '.' between model and field in @ref.",
            t.line,
            t.column,
            `Use @ref(${modelToken.value}.id)`,
            makeCodeFrame(sourceInput, t.line, t.column)
          );
        }
        consume('dot');
        if (!match('ident')) {
          const t = current();
          throw new GslError(
            "ref expects a field name after '.', e.g. @ref(User.id).",
            t.line,
            t.column,
            'Put the target field after the dot.',
            makeCodeFrame(sourceInput, t.line, t.column)
          );
        }
        const fieldToken = consume('ident');
        consume('rparen');
        return {
          name: 'ref',
          args: { model: modelToken.value!, field: fieldToken.value! } as const,
        };
      }

      case 'generated': {
        requireParenOpen();
        // minimal capture: "SQL", stored: true|false
        if (!match('string')) {
          const t = current();
          throw new GslError(
            'generated expects SQL string as first argument, e.g. @generated("a + b", stored: true).',
            t.line,
            t.column,
            'Wrap the SQL in double quotes.',
            makeCodeFrame(sourceInput, t.line, t.column)
          );
        }
        const sql = consume('string').value!;
        let stored = false;
        if (match('comma')) {
          consume('comma');
          const key = consume('ident', undefined, 'stored').value!;
          if (key !== 'stored') {
            const hint = didYouMean(key, ['stored']);
            throw new GslError(
              `Unknown option '${key}' in @generated.`,
              current().line,
              current().column,
              hint ? `Did you mean '${hint}: true' ?` : "Only 'stored: true|false' is supported.",
              makeCodeFrame(sourceInput, current().line, current().column)
            );
          }
          consume('colon');
          const val = consume('ident', undefined, 'true|false').value!;
          stored = val === 'true';
        }
        consume('rparen');
        return { name: 'generated', args: { sql, stored } as const };
      }

      case 'comment': {
        requireParenOpen();
        if (!match('string')) {
          const t = current();
          throw new GslError(
            'comment expects a string, e.g. @comment("login email").',
            t.line,
            t.column,
            'Wrap text in double quotes.',
            makeCodeFrame(sourceInput, t.line, t.column)
          );
        }
        const text = consume('string').value!;
        consume('rparen');
        return { name: 'comment', args: { text } as const };
      }
    }

    // should not reach
    throw new GslError('Internal parser error: unhandled attribute.', nameTok.line, nameTok.column);
  }

  function exampleFor(attr: string): string | undefined {
    switch (attr) {
      case 'length':
        return 'Example: @length(1, 180)';
      case 'default':
        return 'Example: @default(uuidv7()) or @default(Viewer)';
      case 'ref':
        return 'Example: @ref(User.id)';
      case 'generated':
        return 'Example: @generated("a + b", stored: true)';
      default:
        return undefined;
    }
  }

  function parseModelIndexRaw(): string {
    consume('atat');
    const kind = consume('ident').value!; // index | unique
    if (!['index', 'unique'].includes(kind))
      throw new GslError(`Unknown @@${kind}`, current().line, current().column);
    consume('lparen');
    const parts: string[] = [];
    let depth = 1;
    const start = current();
    // collect raw inside parentheses
    while (depth > 0) {
      const tok = current();
      if (tok.type === 'lparen') depth++;
      if (tok.type === 'rparen') depth--;
      if (depth === 0) break;
      parts.push(tok.value ?? tok.type);
      tokenIndex++;
    }
    consume('rparen');
    return `@@${kind}(${parts.join(' ')})`;
  }

  function isPrimitive(name: string): name is PrimitiveType {
    return [
      'string',
      'text',
      'int',
      'bigint',
      'float',
      'double',
      'decimal',
      'boolean',
      'date',
      'time',
      'datetime',
      'uuid',
      'json',
      'bytes',
    ].includes(name);
  }
}

///////////////////////////
// 5) AST -> IR + Config application + system field injection
///////////////////////////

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
    models.push({ name: decl.name, tableName, fields: fieldIrs, indexes: decl.indexes });
  }

  return { enums, models, config: effective };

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

  function toSnakeCasePlural(modelName: string): string {
    const snake = modelName
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
      .toLowerCase();
    // naive plural: add 's' (you can swap for a tiny inflector later)
    return snake.endsWith('s') ? snake : `${snake}s`;
  }
}

export function debugTokens(input: string): void {
  const tokens = lex(input);
  for (const t of tokens) {
    console.log(
      `${String(t.line).padStart(3)}:${String(t.column).padEnd(3)} | ${t.type}${t.value ? ` (${t.value})` : ''}`
    );
  }
}

///////////////////////////
// 6) Example usage
///////////////////////////

// const source = `
// config {
//   preset: "default"
//   enums { Role { values: ["Admin","Editor","Viewer"] } }
// }
// enum Status { Draft Published Archived }
// model User {
//   email string @unique
//   role  Role   @default(Viewer)
// }
// `;
// const ast = parseSchema(source);
// const ir = buildIR(ast);
// console.log(JSON.stringify(ir, null, 2));
