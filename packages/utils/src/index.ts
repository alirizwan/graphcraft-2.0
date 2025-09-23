import SchemaParser from './parser-class';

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

  @@index((handle))
  @@index(name: "users_active_idx", columns: (isActive))
}

model Profile @table("profiles") {
  id       uuid    @pk @default(uuidv7())
  userId   uuid    @ref(User.id) @unique     // enforce 1:1 (unique FK)
  phone    string? @length(7, 32)
  birthday date?

  @@index((userId))
}

model Post @table("posts") {
  id          uuid      @pk @default(uuidv7())
  authorId    uuid      @ref(User.id) @index
  title       string    @length(1, 180)
  slug        string    @unique
  body        text
  status      PostStatus @default(Draft)
  tags        string[]
  metadata    json
  publishedAt datetime?

  // stored generated slug (parser will capture attribute raw; useful for testing)
  slugGen     string @generated("lower(regexp_replace(title, '\\W+', '-', 'g'))", stored: true)

  @@index((authorId, status))
  @@index(name: "posts_search_gin", method: gin, columns: (metadata))
}

model Comment @table("comments") {
  id        uuid      @pk @default(uuidv7())
  postId    uuid      @ref(Post.id) @index
  authorId  uuid      @ref(User.id) @index
  body      text
  isEdited  boolean   @default(false)

  @@index((postId, authorId))
}

/* ---------- tags (M:N with posts via join table) ---------- */

model Tag @table("tags") {
  id    uuid   @pk @default(uuidv7())
  name  string @unique @length(1, 64)
}

model PostTag @table("post_tags") {
  postId uuid @ref(Post.id)
  tagId  uuid @ref(Tag.id)

  @@unique((postId, tagId))
  @@index((tagId))
}

/* ---------- organizations & memberships (M:N with extra fields) ---------- */

model Organization @table("organizations") {
  id          uuid   @pk @default(uuidv7())
  name        string @unique @length(2, 120)
  domain      string? @length(3, 120)
  plan        string  @default("free")
  isVerified  boolean @default(false)

  @@index((domain))
}

model Membership @table("memberships") {
  id        uuid    @pk @default(uuidv7())
  userId    uuid    @ref(User.id)
  orgId     uuid    @ref(Organization.id)
  role      OrgRole @default(Member)
  invitedBy uuid?   @ref(User.id)

  @@unique((userId, orgId))
  @@index((orgId, role))
}

/* ---------- shop: products, orders, order items (1:M chains) ---------- */

model Product @table("products") {
  id          uuid        @pk @default(uuidv7())
  sku         string      @unique @length(3, 64)
  title       string      @length(1, 160)
  description text?
  price       decimal(12,2)
  currency    Currency    @default(USD)
  attributes  json
  tags        string[]

  @@index((title))
  @@index(name: "products_price_idx", columns: (currency, price))
}

model Order @table("orders") {
  id          uuid        @pk @default(uuidv7())
  userId      uuid        @ref(User.id) @index
  status      OrderStatus @default(Pending)
  subtotal    decimal(12,2)
  tax         decimal(8,2)
  total       decimal(12,2)
  notes       text?

  @@index((userId, status))
}

model OrderItem @table("order_items") {
  id         uuid     @pk @default(uuidv7())
  orderId    uuid     @ref(Order.id) @index
  productId  uuid     @ref(Product.id) @index
  quantity   int
  unitPrice  decimal(12,2)
  lineTotal  decimal(12,2)

  @@unique((orderId, productId))
}

/* ---------- addresses (1:M), with composite-ish indexing ---------- */

model Address @table("addresses") {
  id        uuid    @pk @default(uuidv7())
  userId    uuid    @ref(User.id) @index
  label     string? @length(1, 40)    // "Home", "Work"
  line1     string  @length(1, 120)
  line2     string? @length(0, 120)
  city      string  @length(1, 80)
  region    string? @length(0, 80)
  postal    string  @length(1, 20)
  country   string  @length(2, 2)
  isDefault boolean @default(false)

  @@index(name: "addresses_user_default_idx", columns: (userId, isDefault))
}

`;
const parser = new SchemaParser(source);
const ast = parser.parse();
const ir = parser.buildIR(ast);
//const ast = parseSchema(source);
//const ir = buildIR(ast);
console.log(JSON.stringify(ir, null, 2));
