import SchemaParser from './parser-class';
import { resolveTypes } from './lexer';
import { expandAssociations } from './associations';

const source = `
config {
  preset: "default"   // auto: id uuidv7 pk, createdAt/updatedAt
  enums: {
    Currency: ["USD","EUR","GBP"]
    OrgRole:  ["Owner","Admin","Member","Viewer"]
    OrderStatus: ["Pending","Paid","Shipped","Cancelled","Refunded"]
  }
}

/* ---------- enums ---------- */
enum PostStatus { Draft Published Archived }

/* ---------- users & profile (1:1), posts (1:M), comments (M:1) ---------- */

model User @table("users") {
  // id, createdAt, updatedAt auto-injected by preset
  email     string   @unique @length(3, 254)
  name      string?  @length(1, 120)
  handle    string   @unique @length(3, 30)
  bio       text?
  avatar    bytes?
  settings  json
  isActive  boolean  @default(true)
  profiles Profile[]

  @@index((handle))
  @@index(name: "users_active_idx", columns: (isActive))
}

model Profile @table("profiles") {
  id       uuid    @pk @default(uuidv7())
  phone    string? @length(7, 32)
  birthday date?
  user User

  @@index((userId))
}


`;
const parser = new SchemaParser(source);
const ast = parser.parse();
const ir = parser.buildIR(ast);
resolveTypes(ir);
expandAssociations(ir);
//const ast = parseSchema(source);
//const ir = buildIR(ast);
console.log(JSON.stringify(ir, null, 2));
