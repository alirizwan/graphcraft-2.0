import { TypeRef } from '../../types/ast';

export interface DialectCapabilities {
  arrays: boolean;
  json: boolean;
  uuid: boolean;
  timestamptz: boolean;
}

export interface DialectMapper {
  name: 'postgres' | 'mysql' | 'sqlite';
  caps: DialectCapabilities;
  mapType: (t: TypeRef) => { sqlType: string; warnings: string[] };
}

export const PostgresMapper: DialectMapper = {
  name: 'postgres',
  caps: { arrays: true, json: true, uuid: true, timestamptz: true },
  mapType(t) {
    const warn: string[] = [];
    if (t.kind === 'enum') return { sqlType: t.name, warnings: [] };
    if (t.kind === 'array') {
      const inner = this.mapType(t.of);
      if (!this.caps.arrays) warn.push('Arrays not supported; consider join table or JSON.');
      return { sqlType: `${inner.sqlType}[]`, warnings: warn.concat(inner.warnings) };
    }
    if (t.kind === 'nullable') return this.mapType(t.of);

    if (t.name === 'string') {
      const n = t.stringMeta?.length;
      return { sqlType: n ? `varchar(${n})` : 'varchar', warnings: [] };
    }
    if (t.name === 'text') return { sqlType: 'text', warnings: [] };
    if (t.name === 'tinyint')
      return { sqlType: 'smallint', warnings: ['No tinyint in PG; using smallint.'] };
    if (t.name === 'smallint') return { sqlType: 'smallint', warnings: [] };
    if (t.name === 'int') return { sqlType: 'integer', warnings: [] };
    if (t.name === 'bigint') return { sqlType: 'bigint', warnings: [] };
    if (t.name === 'float') return { sqlType: 'real', warnings: [] };
    if (t.name === 'double') return { sqlType: 'double precision', warnings: [] };
    if (t.name === 'decimal')
      return {
        sqlType: `numeric(${t.decimalMeta!.precision},${t.decimalMeta!.scale})`,
        warnings: [],
      };
    if (t.name === 'boolean') return { sqlType: 'boolean', warnings: [] };
    if (t.name === 'date') return { sqlType: 'date', warnings: [] };
    if (t.name === 'time') return { sqlType: 'time', warnings: [] };
    if (t.name === 'datetime') return { sqlType: 'timestamptz', warnings: [] };
    if (t.name === 'uuid') return { sqlType: 'uuid', warnings: [] };
    if (t.name === 'json') return { sqlType: 'jsonb', warnings: [] };
    if (t.name === 'bytes') return { sqlType: 'bytea', warnings: [] };
    if (t.name === 'native') return { sqlType: t.nativeMeta!.type, warnings: [] };
    return { sqlType: 'text', warnings: [`Unmapped type ${t.name}; defaulting to text.`] };
  },
};

// Implement MySQLMapper, SqliteMapper similarly…
