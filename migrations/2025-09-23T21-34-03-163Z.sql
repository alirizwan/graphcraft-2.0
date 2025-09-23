BEGIN;
ALTER TABLE "organizations" ADD COLUMN "new" varchar NOT NULL;
COMMIT;