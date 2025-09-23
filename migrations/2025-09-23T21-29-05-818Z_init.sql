BEGIN;
CREATE TYPE "PostStatus" AS ENUM ('Archived', 'Draft', 'Published');
CREATE TYPE "Currency" AS ENUM ('EUR', 'GBP', 'USD');
CREATE TYPE "OrgRole" AS ENUM ('Admin', 'Member', 'Owner', 'Viewer');
CREATE TYPE "OrderStatus" AS ENUM ('Cancelled', 'Paid', 'Pending', 'Refunded', 'Shipped');
CREATE TABLE "users" (
  "avatar" bytea,
  "bio" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "email" varchar NOT NULL,
  "handle" varchar NOT NULL,
  "id" uuid NOT NULL DEFAULT uuidv7(),
  "isActive" boolean NOT NULL DEFAULT 'true',
  "name" varchar,
  "settings" jsonb NOT NULL,
  "updatedAt" timestamptz NOT NULL, PRIMARY KEY ("id")
);
CREATE INDEX "users_1_idx" ON "users" (handle);
CREATE INDEX "users_active_idx" ON "users" (isActive);
CREATE UNIQUE INDEX "users_email_key" ON "users" ("email");
CREATE UNIQUE INDEX "users_handle_key" ON "users" ("handle");
CREATE TABLE "profiles" (
  "birthday" date,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "id" uuid NOT NULL DEFAULT uuidv7(),
  "phone" varchar,
  "updatedAt" timestamptz NOT NULL,
  "userId" uuid NOT NULL, PRIMARY KEY ("id")
);
CREATE INDEX "profiles_1_idx" ON "profiles" (userId);
CREATE UNIQUE INDEX "profiles_userId_key" ON "profiles" ("userId");
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_userId_User_id_fk" FOREIGN KEY ("userId") REFERENCES "User" ("id");
CREATE TABLE "posts" (
  "authorId" uuid NOT NULL,
  "body" text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "id" uuid NOT NULL DEFAULT uuidv7(),
  "metadata" jsonb NOT NULL,
  "publishedAt" timestamptz,
  "slug" varchar NOT NULL,
  "slugGen" varchar NOT NULL,
  "status" "PostStatus" NOT NULL DEFAULT 'Draft',
  "tags" varchar[] NOT NULL,
  "title" varchar NOT NULL,
  "updatedAt" timestamptz NOT NULL, PRIMARY KEY ("id")
);
CREATE INDEX "posts_1_idx" ON "posts" (authorId, status);
CREATE INDEX "posts_search_gin" ON "posts" USING gin (metadata);
CREATE INDEX "posts_authorId_idx" ON "posts" ("authorId");
CREATE UNIQUE INDEX "posts_slug_key" ON "posts" ("slug");
ALTER TABLE "posts" ADD CONSTRAINT "posts_authorId_User_id_fk" FOREIGN KEY ("authorId") REFERENCES "User" ("id");
CREATE TABLE "comments" (
  "authorId" uuid NOT NULL,
  "body" text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "id" uuid NOT NULL DEFAULT uuidv7(),
  "isEdited" boolean NOT NULL DEFAULT 'false',
  "postId" uuid NOT NULL,
  "updatedAt" timestamptz NOT NULL, PRIMARY KEY ("id")
);
CREATE INDEX "comments_1_idx" ON "comments" (postId, authorId);
CREATE INDEX "comments_authorId_idx" ON "comments" ("authorId");
CREATE INDEX "comments_postId_idx" ON "comments" ("postId");
ALTER TABLE "comments" ADD CONSTRAINT "comments_authorId_User_id_fk" FOREIGN KEY ("authorId") REFERENCES "User" ("id");
ALTER TABLE "comments" ADD CONSTRAINT "comments_postId_Post_id_fk" FOREIGN KEY ("postId") REFERENCES "Post" ("id");
CREATE TABLE "tags" (
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "id" uuid NOT NULL DEFAULT uuidv7(),
  "name" varchar NOT NULL,
  "updatedAt" timestamptz NOT NULL, PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "tags_name_key" ON "tags" ("name");
CREATE TABLE "post_tags" (
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "id" uuid NOT NULL DEFAULT uuidv7(),
  "postId" uuid NOT NULL,
  "tagId" uuid NOT NULL,
  "updatedAt" timestamptz NOT NULL, PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "post_tags_1_idx" ON "post_tags" (postId, tagId);
CREATE INDEX "post_tags_2_idx" ON "post_tags" (tagId);
ALTER TABLE "post_tags" ADD CONSTRAINT "post_tags_postId_Post_id_fk" FOREIGN KEY ("postId") REFERENCES "Post" ("id");
ALTER TABLE "post_tags" ADD CONSTRAINT "post_tags_tagId_Tag_id_fk" FOREIGN KEY ("tagId") REFERENCES "Tag" ("id");
CREATE TABLE "organizations" (
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "domain" varchar,
  "id" uuid NOT NULL DEFAULT uuidv7(),
  "isVerified" boolean NOT NULL DEFAULT 'false',
  "name" varchar NOT NULL,
  "plan" varchar NOT NULL DEFAULT 'free',
  "updatedAt" timestamptz NOT NULL, PRIMARY KEY ("id")
);
CREATE INDEX "organizations_1_idx" ON "organizations" (domain);
CREATE UNIQUE INDEX "organizations_name_key" ON "organizations" ("name");
CREATE TABLE "memberships" (
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "id" uuid NOT NULL DEFAULT uuidv7(),
  "invitedBy" uuid,
  "orgId" uuid NOT NULL,
  "role" "OrgRole" NOT NULL DEFAULT 'Member',
  "updatedAt" timestamptz NOT NULL,
  "userId" uuid NOT NULL, PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "memberships_1_idx" ON "memberships" (userId, orgId);
CREATE INDEX "memberships_2_idx" ON "memberships" (orgId, role);
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_invitedBy_User_id_fk" FOREIGN KEY ("invitedBy") REFERENCES "User" ("id");
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_orgId_Organization_id_fk" FOREIGN KEY ("orgId") REFERENCES "Organization" ("id");
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_userId_User_id_fk" FOREIGN KEY ("userId") REFERENCES "User" ("id");
CREATE TABLE "products" (
  "attributes" jsonb NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "currency" "Currency" NOT NULL DEFAULT 'USD',
  "description" text,
  "id" uuid NOT NULL DEFAULT uuidv7(),
  "price" numeric(12,2) NOT NULL,
  "sku" varchar NOT NULL,
  "tags" varchar[] NOT NULL,
  "title" varchar NOT NULL,
  "updatedAt" timestamptz NOT NULL, PRIMARY KEY ("id")
);
CREATE INDEX "products_1_idx" ON "products" (title);
CREATE INDEX "products_price_idx" ON "products" (currency, price);
CREATE UNIQUE INDEX "products_sku_key" ON "products" ("sku");
CREATE TABLE "orders" (
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "id" uuid NOT NULL DEFAULT uuidv7(),
  "notes" text,
  "status" "OrderStatus" NOT NULL DEFAULT 'Pending',
  "subtotal" numeric(12,2) NOT NULL,
  "tax" numeric(8,2) NOT NULL,
  "total" numeric(12,2) NOT NULL,
  "updatedAt" timestamptz NOT NULL,
  "userId" uuid NOT NULL, PRIMARY KEY ("id")
);
CREATE INDEX "orders_1_idx" ON "orders" (userId, status);
CREATE INDEX "orders_userId_idx" ON "orders" ("userId");
ALTER TABLE "orders" ADD CONSTRAINT "orders_userId_User_id_fk" FOREIGN KEY ("userId") REFERENCES "User" ("id");
CREATE TABLE "order_items" (
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "id" uuid NOT NULL DEFAULT uuidv7(),
  "lineTotal" numeric(12,2) NOT NULL,
  "orderId" uuid NOT NULL,
  "productId" uuid NOT NULL,
  "quantity" integer NOT NULL,
  "unitPrice" numeric(12,2) NOT NULL,
  "updatedAt" timestamptz NOT NULL, PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "order_items_1_idx" ON "order_items" (orderId, productId);
CREATE INDEX "order_items_orderId_idx" ON "order_items" ("orderId");
CREATE INDEX "order_items_productId_idx" ON "order_items" ("productId");
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_orderId_Order_id_fk" FOREIGN KEY ("orderId") REFERENCES "Order" ("id");
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_productId_Product_id_fk" FOREIGN KEY ("productId") REFERENCES "Product" ("id");
CREATE TABLE "addresses" (
  "city" varchar NOT NULL,
  "country" varchar NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "id" uuid NOT NULL DEFAULT uuidv7(),
  "isDefault" boolean NOT NULL DEFAULT 'false',
  "label" varchar,
  "line1" varchar NOT NULL,
  "line2" varchar,
  "postal" varchar NOT NULL,
  "region" varchar,
  "updatedAt" timestamptz NOT NULL,
  "userId" uuid NOT NULL, PRIMARY KEY ("id")
);
CREATE INDEX "addresses_user_default_idx" ON "addresses" (userId, isDefault);
CREATE INDEX "addresses_userId_idx" ON "addresses" ("userId");
ALTER TABLE "addresses" ADD CONSTRAINT "addresses_userId_User_id_fk" FOREIGN KEY ("userId") REFERENCES "User" ("id");
COMMIT;