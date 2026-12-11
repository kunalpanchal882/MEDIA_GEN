-- A creation's purpose (the studio module it is for), and posters without a person photo.
ALTER TABLE "catalog"."creations" ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE "catalog"."creations" ALTER COLUMN "character_path" DROP NOT NULL;
