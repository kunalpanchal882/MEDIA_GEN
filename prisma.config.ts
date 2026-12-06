import { defineConfig } from 'prisma/config';

// Prisma 7 does not read .env on its own.
try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the real environment.
}

/**
 * The catalog tables live in Supabase Postgres. Migrations use the direct
 * (session) connection; the app itself connects through the pooler
 * (SUPABASE_DATABASE_URL, see src/prisma/prisma.service.ts).
 */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    // Placeholder keeps `prisma generate` working before Supabase is configured;
    // `prisma migrate` fails against it until SUPABASE_DIRECT_URL is set.
    url:
      process.env.SUPABASE_DIRECT_URL ||
      'postgresql://set-SUPABASE_DIRECT_URL-in-env@localhost:1/unset',
  },
});
