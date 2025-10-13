import {
  PrimitiveType,
  TypeRef,
  Attribute,
  SchemaAST,
  FieldDecl,
  ModelDecl,
  TopLevelDecl,
  ConfigDecl,
  EnumDecl,
  IndexDecl
} from './types/ast';
import { Token, TokenType } from './types/lexer';

import { GslError } from './error';
import { didYouMean, PRIMITIVES } from './suggestor';
import { makeCodeFrame, lex, KNOWN_FIELD_ATTRS } from './lexer';
import { exampleFor, isPrimitiveName } from './utils';
import { buildIR } from './intermediate-rep';

export default class SchemaParser {
  private tokens: Token[];
  private sourceInput: string;
  private tokenIndex = 0;

  constructor(input: string) {
    this.tokens = lex(input);
    this.sourceInput = input;
  }

  private current(ahead: number = 0) {
    return this.tokens[this.tokenIndex + ahead];
  }

  private moveAhead() {
    this.tokenIndex++;
  }

  private consume(type?: TokenType, value?: string, what?: string): Token {
    const tok = this.current();
    if (type && tok.type !== type) {
      throw new GslError(
        `Expected ${what ?? type}, found ${tok.type}`,
        tok.line,
        tok.column,
        undefined,
        makeCodeFrame(this.sourceInput, tok.line, tok.column)
      );
    }
    if (value && tok.value !== value) {
      throw new GslError(
        `Expected ${what ?? JSON.stringify(value)}, found ${JSON.stringify(tok.value)}`,
        tok.line,
        tok.column,
        undefined,
        makeCodeFrame(this.sourceInput, tok.line, tok.column)
      );
    }
    this.moveAhead();
    return tok;
  }

  private match(type: TokenType, value?: string) {
    return this.current().type === type && (!value || this.current().value === value);
  }

  // ---- helpers ----

  private parseConfigBlock(): ConfigDecl {
    this.consume('ident', 'config');
    this.consume('lbrace');
    const raw: Record<string, unknown> = {};
    while (!this.match('rbrace')) {
      const key = this.consume('ident').value!;
      this.consume('colon');
      raw[key] = this.parseConfigValue();
    }
    this.consume('rbrace');
    return { kind: 'config', raw };
  }

  private parseConfigValue(): unknown {
    if (this.match('string')) return this.consume('string').value!;
    if (this.match('number')) return Number(this.consume('number').value!);
    if (this.match('ident')) {
      const word = this.consume('ident').value!;
      if (word === 'true') return true;
      if (word === 'false') return false;
      return word;
    }
    if (this.match('lbrace')) return this.parseConfigObject();
    if (this.match('lbrack')) return this.parseStringArray();
    throw new GslError('Unsupported config value', this.current().line, this.current().column);
  }

  private parseConfigObject(): Record<string, unknown> {
    this.consume('lbrace');
    const object: Record<string, unknown> = {};
    while (!this.match('rbrace')) {
      const key = this.consume('ident').value!;
      if (this.match('colon')) {
        this.consume('colon');
        object[key] = this.parseConfigValue();
      } else if (this.match('lbrace')) {
        object[key] = this.parseConfigObject();
      } else {
        throw new GslError(
          "Expected ':' or '{' after object key",
          this.current().line,
          this.current().column
        );
      }
      if (this.match('comma')) this.consume('comma');
    }
    this.consume('rbrace');
    return object;
  }

  private parseStringArray(): string[] {
    this.consume('lbrack');
    const values: string[] = [];
    while (!this.match('rbrack')) {
      if (this.match('string')) values.push(this.consume('string').value!);
      else if (this.match('ident')) values.push(this.consume('ident').value!);
      else
        throw new GslError(
          'Array expects strings/idents',
          this.current().line,
          this.current().column
        );
      if (this.match('comma')) this.consume('comma');
    }
    this.consume('rbrack');
    return values;
  }

  private parseModelIndexDirective(): IndexDecl {
    this.consume("atat"); // '@@'
    const kwTok = this.consume("ident", undefined, "model directive");
    const kw = kwTok.value!;

    const isUnique = kw === "unique";
    if (kw !== "index" && kw !== "unique") {
      throw new GslError(
        `Unknown model directive '@@${kw}'.`,
        kwTok.line, kwTok.column,
        "Use @@index(...) or @@unique(...).",
        makeCodeFrame(this.sourceInput, kwTok.line, kwTok.column)
      );
    }

    // Require '('
    if (!this.match("lparen")) {
      const t = this.current();
      throw new GslError(
        `@@${kw} expects parentheses.`,
        t.line, t.column,
        isUnique ? "Examples: @@unique((email)), @@unique(name: \"users_email_key\", columns: (email))"
                : "Examples: @@index((email)), @@index(name: \"users_email_idx\", columns: (email, createdAt desc))",
        makeCodeFrame(this.sourceInput, t.line, t.column)
      );
    }
    this.consume("lparen");

    // Two forms:
    // 1) Shorthand: @@index((col1, col2 desc))
    // 2) Object   : @@index(name: "...", method: gin, columns: (col1, col2), where: "...")

    let out: IndexDecl = { unique: isUnique, columns: [] };

    if (this.match("lparen")) {
      // shorthand: columns list must come first, and be the only item
      out.columns = this.parseIndexColumnsTuple();
      this.consume("rparen"); // close @@index(...)
      return out;
    }

    // object form: key: value pairs
    let sawColumns = false;
    while (!this.match("rparen")) {
      const keyTok = this.consume("ident", undefined, "index option key");
      const key = keyTok.value!;
      this.consume("colon");

      if (key === "name") {
        const nameTok = this.consume("string", undefined, "index name string");
        out.name = nameTok.value!;
      } else if (key === "method") {
        const mTok = this.consume("ident", undefined, "index method (btree|gin|gist|hash)");
        const method = mTok.value!;
        if (!["btree","gin","gist","hash"].includes(method)) {
          throw new GslError(
            `Unknown index method '${method}'.`,
            mTok.line, mTok.column,
            "Allowed: btree, gin, gist, hash",
            makeCodeFrame(this.sourceInput, mTok.line, mTok.column)
          );
        }
        out.method = method as any;
      } else if (key === "columns") {
        if (!this.match("lparen")) {
          const t = this.current();
          throw new GslError(
            "columns expects a parenthesized list, e.g. columns: (email, createdAt desc)",
            t.line, t.column,
            "Write: columns: (col1, col2 desc)",
            makeCodeFrame(this.sourceInput, t.line, t.column)
          );
        }
        out.columns = this.parseIndexColumnsTuple();
        sawColumns = true;
      } else if (key === "where") {
        const wTok = this.consume("string", undefined, "SQL predicate string");
        out.where = wTok.value!;
      } else if (key === "unique") {
        const vTok = this.consume("ident", undefined, "true|false");
        const v = vTok.value!;
        out.unique = v === "true";
      } else {
        throw new GslError(
          `Unknown index option '${key}'.`,
          keyTok.line, keyTok.column,
          "Valid keys: name, method, columns, where, unique",
          makeCodeFrame(this.sourceInput, keyTok.line, keyTok.column)
        );
      }

      if (this.match("comma")) this.consume("comma");
    }

    this.consume("rparen");

    // columns are mandatory in the object form
    if (!sawColumns || out.columns.length === 0) {
      throw new GslError(
        `@@${kw} requires a 'columns' list.`,
        kwTok.line, kwTok.column,
        "Example: @@index(columns: (email, createdAt desc))",
        makeCodeFrame(this.sourceInput, kwTok.line, kwTok.column)
      );
    }

    return out;
  }

  private parseIndexColumnsTuple(): Array<{ expr: string; order?: "asc" | "desc" }> {
    this.consume("lparen"); // open tuple

    const cols: Array<{ expr: string; order?: "asc" | "desc" }> = [];

    while (!this.match("rparen")) {
      // For now we accept identifiers (optionally dotted: table.column) and ASC/DESC
      // If you support expressions, you can extend this to parse raw until comma/rparen.
      const first = this.consume("ident", undefined, "column name").value!;
      let expr = first;

      // Support dotted identifiers (rare in model-level indexes, but harmless)
      while (this.match("dot")) {
        this.consume("dot");
        const seg = this.consume("ident", undefined, "identifier after '.'").value!;
        expr += "." + seg;
      }

      let order: "asc" | "desc" | undefined;
      if (this.match("ident") && /^(asc|desc)$/i.test(this.current().value!)) {
        order = this.consume("ident").value!.toLowerCase() as "asc" | "desc";
      }

      cols.push({ expr, order });

      if (this.match("comma")) this.consume("comma");
    }

    this.consume("rparen"); // close tuple
    if (cols.length === 0) {
      const t = this.current();
      throw new GslError(
        "Index columns list cannot be empty.",
        t.line, t.column,
        "Provide at least one column, e.g. (email)",
        makeCodeFrame(this.sourceInput, t.line, t.column)
      );
    }
    return cols;
  }



  private parseEnumDecl(): EnumDecl {
    this.consume('ident', 'enum');
    const name = this.consume('ident').value!;
    this.consume('lbrace');
    const values: string[] = [];
    while (!this.match('rbrace')) {
      values.push(this.consume('ident').value!);
    }
    this.consume('rbrace');
    return { kind: 'enum', name, values };
  }

  private parseModelDecl(): ModelDecl {
    this.consume('ident', 'model');
    const name = this.consume('ident').value!;
    let tableName: string | undefined;

    if (this.match('at')) {
      this.consume('at');
      const attrName = this.consume('ident').value!;
      if (attrName !== 'table')
        throw new GslError(
          `Unknown model attribute @${attrName}`,
          this.current().line,
          this.current().column
        );
      this.consume('lparen');
      tableName = this.consume('string').value!;
      this.consume('rparen');
    }

    this.consume('lbrace');
    const fields: FieldDecl[] = [];
    const indexes: IndexDecl[] = [];

    while (!this.match('rbrace')) {
      if (this.match('atat')) {
        const rawIndex = this.parseModelIndexDirective();
        indexes.push(rawIndex);
        continue;
      }
      fields.push(this.parseFieldDecl());
    }
    this.consume('rbrace');

    return { kind: 'model', name, tableName, fields, indexes };
  }

  private parseFieldDecl(): FieldDecl {
    const name = this.consume('ident').value!;
    const type = this.parseTypeRef();
    const attributes: Attribute[] = [];

    let resultType = type;
    if (this.match('question')) {
      this.consume('question');
      resultType = { kind: 'nullable', of: resultType };
    }

    while (this.match('at')) {
      attributes.push(this.parseAttribute());
    }

    return { name, type: resultType, attributes };
  }

  private parseOptionalArraySuffix(inner: TypeRef): TypeRef {
    if (this.match('lbrack')) {
      this.consume('lbrack');
      if (!this.match('rbrack')) {
        throw new GslError(
          "Expected ']' to close array type, e.g. string[]",
          this.current().line,
          this.current().column,
          'Write arrays as: string[]',
          makeCodeFrame(this.sourceInput, this.current().line, this.current().column)
        );
      }
      this.consume('rbrack');
      return { kind: 'array', of: inner };
    }
    return inner;
  }

  private requireParenOpen(attrName: string) {
    if (!this.match('lparen')) {
      const t = this.current();
      throw new GslError(
        `@${attrName} expects parentheses.`,
        t.line,
        t.column,
        exampleFor(attrName),
        makeCodeFrame(this.sourceInput, t.line, t.column)
      );
    }
    this.consume('lparen');
  }

  private parseTypeRef(): TypeRef {
    // Base identifier of the type
    const baseToken = this.consume('ident', undefined, 'type name');
    const base = baseToken.value!;

    // Helper to build primitive
    const primitive = (name: PrimitiveType): TypeRef => ({ kind: 'primitive', name });

    // ---- decimal(p, s) ----
    if (base === 'decimal') {
      if (!this.match('lparen')) {
        throw new GslError(
          'decimal requires precision and scale, e.g. decimal(12, 2).',
          this.current().line,
          this.current().column,
          'Write it like: decimal(12, 2)',
          makeCodeFrame(this.sourceInput, baseToken.line, baseToken.column)
        );
      }
      this.consume('lparen');

      if (!this.match('number')) {
        throw new GslError(
          'decimal expects a numeric precision, e.g. decimal(12, 2).',
          this.current().line,
          this.current().column,
          'Put the precision first, then a comma, then the scale.',
          makeCodeFrame(this.sourceInput, this.current().line, this.current().column)
        );
      }
      const precision = Number(this.consume('number').value!);

      if (!this.match('comma')) {
        throw new GslError(
          'decimal expects a comma between precision and scale, e.g. decimal(12, 2).',
          this.current().line,
          this.current().column,
          'Example: decimal(12, 2)',
          makeCodeFrame(this.sourceInput, this.current().line, this.current().column)
        );
      }
      this.consume('comma');

      if (!this.match('number')) {
        throw new GslError(
          'decimal expects a numeric scale after the comma, e.g. decimal(12, 2).',
          this.current().line,
          this.current().column,
          'Scale is the digits after the decimal point.',
          makeCodeFrame(this.sourceInput, this.current().line, this.current().column)
        );
      }
      const scale = Number(this.consume('number').value!);

      this.consume('rparen');
      return { kind: 'primitive', name: 'decimal', decimalMeta: { precision, scale } };
    }

    // ---- string(n) / bytes(n) ----
    if (base === 'string' || base === 'bytes') {
      let type: TypeRef = primitive(base as PrimitiveType);

      if (this.match('lparen')) {
        this.consume('lparen');
        if (!this.match('number')) {
          throw new GslError(
            `${base} expects a numeric length inside parentheses, e.g. ${base}(120).`,
            this.current().line,
            this.current().column,
            `Write it like: ${base}(120)`,
            makeCodeFrame(this.sourceInput, this.current().line, this.current().column)
          );
        }
        const length = Number(this.consume('number').value!);
        this.consume('rparen');

        if (base === 'string') {
          (type as any).stringMeta = { length };
        } else {
          (type as any).bytesMeta = { length };
        }
      }

      // optional array suffix
      type = this.parseOptionalArraySuffix(type);
      return type;
    }

    // ---- datetime (no params here) ----
    if (base === 'datetime') {
      let type: TypeRef = primitive('datetime');
      type = this.parseOptionalArraySuffix(type);
      return type;
    }

    // ---- other primitives ----
    if (isPrimitiveName(base as PrimitiveType)) {
      let type: TypeRef = primitive(base as PrimitiveType);
      type = this.parseOptionalArraySuffix(type);
      return type;
    }

    // ---- native("dialect","type(args)") ----
    if (base === 'native') {
      if (!this.match('lparen')) {
        throw new GslError(
          `native expects two strings: dialect and type, e.g. native("postgres", "citext").`,
          this.current().line,
          this.current().column,
          `Example: native("mysql", "varchar(191)")`,
          makeCodeFrame(this.sourceInput, baseToken.line, baseToken.column)
        );
      }
      this.consume('lparen');

      if (!this.match('string')) {
        throw new GslError(
          `native expects the dialect as a string, e.g. "postgres".`,
          this.current().line,
          this.current().column,
          `Example: native("postgres", "citext")`,
          makeCodeFrame(this.sourceInput, this.current().line, this.current().column)
        );
      }
      const dialect = this.consume('string').value!;

      if (!this.match('comma')) {
        throw new GslError(
          `native expects a comma between dialect and type.`,
          this.current().line,
          this.current().column,
          `Example: native("postgres", "citext")`,
          makeCodeFrame(this.sourceInput, this.current().line, this.current().column)
        );
      }
      this.consume('comma');

      if (!this.match('string')) {
        throw new GslError(
          `native expects the database type as a string, e.g. "citext".`,
          this.current().line,
          this.current().column,
          `Example: native("mysql", "varchar(191)")`,
          makeCodeFrame(this.sourceInput, this.current().line, this.current().column)
        );
      }
      const nativeType = this.consume('string').value!;

      this.consume('rparen');

      let type: TypeRef = {
        kind: 'primitive',
        name: 'native',
        nativeMeta: { dialect, type: nativeType },
      };
      type = this.parseOptionalArraySuffix(type);
      return type;
    }

    // ---- enum (unknown ident) ----
    // If an unknown identifier is followed by '(', that’s probably a mistake (enums don't take params).
    if (this.match('lparen')) {
      const suggestion = didYouMean(base, PRIMITIVES);
      throw new GslError(
        `Type '${base}' is not a known primitive. If it's an enum, do not use parentheses.`,
        this.current().line,
        this.current().column,
        suggestion
          ? `Did you mean '${suggestion}(...)'? If '${base}' is an enum, remove the parentheses: status ${base}`
          : `If '${base}' is an enum, write it without parentheses: status ${base}`,
        makeCodeFrame(this.sourceInput, baseToken.line, baseToken.column)
      );
    }

    // Treat as enum reference
    let enumType: TypeRef = { kind: 'enum', name: base };
    enumType = this.parseOptionalArraySuffix(enumType);
    return enumType;
  }

  private parseAttribute(): Attribute {
    const atTok = this.consume('at', undefined, '@');
    const nameTok = this.consume('ident', undefined, 'attribute name');
    const attrName = nameTok.value!;

    if (!KNOWN_FIELD_ATTRS.includes(attrName as any)) {
      const suggestion = didYouMean(attrName, KNOWN_FIELD_ATTRS as unknown as string[]);
      throw new GslError(
        `Unknown attribute '@${attrName}'.`,
        nameTok.line,
        nameTok.column,
        suggestion ? `Did you mean '@${suggestion}'?` : `Valid: ${KNOWN_FIELD_ATTRS.join(', ')}`,
        makeCodeFrame(this.sourceInput, nameTok.line, nameTok.column)
      );
    }

    switch (attrName) {
      case 'pk':
      case 'unique':
      case 'index':
        // no-arg attributes: @pk @unique @index
        return { name: attrName };

      case 'length': {
        this.requireParenOpen(attrName);
        if (!this.match('number')) {
          const t = this.current();
          throw new GslError(
            'length expects two numbers separated by a comma, e.g. @length(1, 180).',
            t.line,
            t.column,
            'Write it like: @length(1, 180)',
            makeCodeFrame(this.sourceInput, t.line, t.column)
          );
        }
        const min = Number(this.consume('number').value!);
        if (!this.match('comma')) {
          const t = this.current();
          throw new GslError(
            'length expects a comma between min and max.',
            t.line,
            t.column,
            'Example: @length(1, 180)',
            makeCodeFrame(this.sourceInput, t.line, t.column)
          );
        }
        this.consume('comma');
        if (!this.match('number')) {
          const t = this.current();
          throw new GslError(
            'length expects a maximum number after the comma.',
            t.line,
            t.column,
            'Example: @length(1, 180)',
            makeCodeFrame(this.sourceInput, t.line, t.column)
          );
        }
        const max = Number(this.consume('number').value!);
        this.consume('rparen');
        return { name: 'length', args: { min, max } as const };
      }

      case 'default': {
        this.requireParenOpen(attrName);
        if (this.match('ident')) {
          const first = this.consume('ident').value!;
          if (this.match('lparen')) {
            // function form: uuidv7(), uuid4(), now(), identity(), cuid2()
            this.consume('lparen');
            if (!this.match('rparen')) {
              const t = this.current();
              throw new GslError(
                'default functions take no arguments.',
                t.line,
                t.column,
                'Use @default(uuidv7()) or @default(now())',
                makeCodeFrame(this.sourceInput, t.line, t.column)
              );
            }
            this.consume('rparen');
            this.consume('rparen');
            const allowed = ['uuidv7', 'uuid4', 'now', 'identity', 'cuid2'];
            if (!allowed.includes(first)) {
              const hint = didYouMean(first, allowed);
              throw new GslError(
                `Unknown default function '${first}()'.`,
                nameTok.line,
                nameTok.column,
                hint ? `Did you mean '${hint}()'?` : `Allowed: ${allowed.join(', ')}`,
                makeCodeFrame(this.sourceInput, nameTok.line, nameTok.column)
              );
            }
            return { name: 'default', args: { kind: 'func', name: first } as const };
          } else {
            // enum/bare literal e.g. @default(Viewer)
            this.consume('rparen');
            return { name: 'default', args: { kind: 'literal', value: first } as const };
          }
        }
        if (this.match('string')) {
          const val = this.consume('string').value!;
          this.consume('rparen');
          return { name: 'default', args: { kind: 'literal', value: val } as const };
        }
        if (this.match('number')) {
          const val = Number(this.consume('number').value!);
          this.consume('rparen');
          return { name: 'default', args: { kind: 'literal', value: val } as const };
        }
        // booleans
        if (
          this.match('ident') &&
          (this.current().value === 'true' || this.current().value === 'false')
        ) {
          const word = this.consume('ident').value!;
          this.consume('rparen');
          return { name: 'default', args: { kind: 'literal', value: word === 'true' } as const };
        }
        // fallback
        const t = this.current();
        throw new GslError(
          'default expects a literal (Viewer, 42, "hi", true) or a zero-arg function (uuidv7()).',
          t.line,
          t.column,
          'Examples: @default(Viewer), @default(42), @default("hi"), @default(true), @default(uuidv7())',
          makeCodeFrame(this.sourceInput, t.line, t.column)
        );
      }

      /*case 'ref': {
        this.requireParenOpen(attrName);
        if (!this.match('ident')) {
          const t = this.current();
          throw new GslError(
            'ref expects a model name followed by a field, e.g. @ref(User.id).',
            t.line,
            t.column,
            'Write: @ref(Model.field)',
            makeCodeFrame(this.sourceInput, t.line, t.column)
          );
        }
        const modelToken = this.consume('ident');
        if (!this.match('dot')) {
          const t = this.current();
          throw new GslError(
            "Missing '.' between model and field in @ref.",
            t.line,
            t.column,
            `Use @ref(${modelToken.value}.id)`,
            makeCodeFrame(this.sourceInput, t.line, t.column)
          );
        }
        this.consume('dot');
        if (!this.match('ident')) {
          const t = this.current();
          throw new GslError(
            "ref expects a field name after '.', e.g. @ref(User.id).",
            t.line,
            t.column,
            'Put the target field after the dot.',
            makeCodeFrame(this.sourceInput, t.line, t.column)
          );
        }
        const fieldToken = this.consume('ident');
        this.consume('rparen');
        return {
          name: 'ref',
          args: { model: modelToken.value!, field: fieldToken.value! } as const,
        };
      }*/

      case "ref": {
        this.consume("lparen");
        if (this.match("ident") && this.current(1)?.type === "dot") {
          const model = this.consume("ident").value!;
          this.consume("dot");
          const field = this.consume("ident").value!;
          this.consume("rparen");
          return { name: "ref", args: { model, field } as const };
        } else {
          const field = this.consume("ident", undefined, "target field").value!;
          this.consume("rparen");
          return { name: "ref", args: { field } as const }; // model omitted ⇒ use relation.targetModel later
        }
      }

      case "via":
      case "thru": {                         // alias "thru" -> same meaning
        this.consume("lparen");
        const join = this.consume("ident").value!;
        this.consume("rparen");
        return { name: "via", args: { name: join } as const };
      }

      case "as": {
        this.consume("lparen");
        const alias = this.match("string") ? this.consume("string").value! : this.consume("ident").value!;
        this.consume("rparen");
        return { name: "as", args: { name: alias } as const };
      }

      case "onDelete":
      case "onUpdate": {
        const which = attrName as "onDelete" | "onUpdate";
        this.consume("lparen");
        const val = this.consume("ident", undefined, "action").value!.toUpperCase();
        this.consume("rparen");
        const ALLOWED = ["NO_ACTION","RESTRICT","CASCADE","SET_NULL","SET_DEFAULT"];
        if (!ALLOWED.includes(val)) {
          throw new GslError(
            `Invalid ${which} action '${val}'.`,
            this.current().line, this.current().column,
            `Allowed: ${ALLOWED.join(", ")}`, makeCodeFrame(this.sourceInput, this.current().line, this.current().column)
          );
        }
        return { name: which, args: { action: val } as const };
      }

      case 'generated': {
        this.requireParenOpen(attrName);
        // minimal capture: "SQL", stored: true|false
        if (!this.match('string')) {
          const t = this.current();
          throw new GslError(
            'generated expects SQL string as first argument, e.g. @generated("a + b", stored: true).',
            t.line,
            t.column,
            'Wrap the SQL in double quotes.',
            makeCodeFrame(this.sourceInput, t.line, t.column)
          );
        }
        const sql = this.consume('string').value!;
        let stored = false;
        if (this.match('comma')) {
          this.consume('comma');
          const key = this.consume('ident', undefined, 'stored').value!;
          if (key !== 'stored') {
            const hint = didYouMean(key, ['stored']);
            throw new GslError(
              `Unknown option '${key}' in @generated.`,
              this.current().line,
              this.current().column,
              hint ? `Did you mean '${hint}: true' ?` : "Only 'stored: true|false' is supported.",
              makeCodeFrame(this.sourceInput, this.current().line, this.current().column)
            );
          }
          this.consume('colon');
          const val = this.consume('ident', undefined, 'true|false').value!;
          stored = val === 'true';
        }
        this.consume('rparen');
        return { name: 'generated', args: { sql, stored } as const };
      }

      case 'comment': {
        this.requireParenOpen(attrName);
        if (!this.match('string')) {
          const t = this.current();
          throw new GslError(
            'comment expects a string, e.g. @comment("login email").',
            t.line,
            t.column,
            'Wrap text in double quotes.',
            makeCodeFrame(this.sourceInput, t.line, t.column)
          );
        }
        const text = this.consume('string').value!;
        this.consume('rparen');
        return { name: 'comment', args: { text } as const };
      }
    }

    // should not reach
    throw new GslError('Internal parser error: unhandled attribute.', nameTok.line, nameTok.column);
  }

  private parseModelIndexRaw(): string {
    this.consume('atat');
    const kind = this.consume('ident').value!;
    if (!['index', 'unique'].includes(kind))
      throw new GslError(`Unknown @@${kind}`, this.current().line, this.current().column);
    this.consume('lparen');
    const parts: string[] = [];
    let depth = 1;
    const start = this.current();
    while (depth > 0) {
      const tok = this.current();
      if (tok.type === 'lparen') depth++;
      if (tok.type === 'rparen') depth--;
      if (depth === 0) break;
      parts.push(tok.value ?? tok.type);
      this.moveAhead();
    }
    this.consume('rparen');
    return `@@${kind}(${parts.join(' ')})`;
  }

  public parse(): SchemaAST {
    const declarations: TopLevelDecl[] = [];

    while (!this.match('eof')) {
      if (this.match('ident', 'config')) {
        declarations.push(this.parseConfigBlock());
        continue;
      }
      if (this.match('ident', 'enum')) {
        declarations.push(this.parseEnumDecl());
        continue;
      }
      if (this.match('ident', 'model')) {
        declarations.push(this.parseModelDecl());
        continue;
      }
      const tok = this.current();
      throw new GslError(`Unexpected token '${tok.type}'`, tok.line, tok.column);
    }

    return { declarations };
  }

  public buildIR(ast: SchemaAST) {
    return buildIR(ast);
  }

  public debugTokens(): void {
    for (const t of this.tokens) {
      console.log(
        `${String(t.line).padStart(3)}:${String(t.column).padEnd(3)} | ${t.type}${t.value ? ` (${t.value})` : ''}`
      );
    }
  }
}
