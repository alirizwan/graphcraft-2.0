import { FieldIR, TypeRef, EnumIR } from "../../types/ast";
import { SqlType } from "../../types/migrations";
import { quoteIdent } from "../../diff-engine";

export function mapTypeToPg(field: FieldIR, enums: EnumIR[]): SqlType {
  const t = field.type;
  const map = (x: TypeRef): string => {
    if (x.kind === "nullable") return map(x.of!);
    if (x.kind === "array")    return `${map(x.of!)}[]`;
    if (x.kind === "enum")     return quoteIdent(x.name!); // create type earlier
    if (x.kind === "primitive") {
      switch (x.name) {
        case "string": return x.stringMeta?.length ? `varchar(${x.stringMeta.length})` : "varchar";
        case "text": return "text";
        case "tinyint": return "smallint";
        case "smallint": return "smallint";
        case "int": return "integer";
        case "bigint": return "bigint";
        case "float": return "real";
        case "double": return "double precision";
        case "decimal": return `numeric(${x.decimalMeta!.precision},${x.decimalMeta!.scale})`;
        case "boolean": return "boolean";
        case "date": return "date";
        case "time": return "time";
        case "datetime": return "timestamptz";
        case "uuid": return "uuid";
        case "json": return "jsonb";
        case "bytes": return "bytea";
        case "native": return x.nativeMeta?.type ?? "text";
        default: return "text";
      }
    }
    return "text";
  };
  return { text: map(t) };
}