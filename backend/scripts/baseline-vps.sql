-- Run this on the VPS database ONCE before the first deploy after the TypeORM→Drizzle migration.
-- Marks the baseline Drizzle migration as already applied so it doesn't try to recreate existing tables.
-- Safe to delete this file after it's been run.

CREATE SCHEMA IF NOT EXISTS "drizzle";
CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations" (
  id serial PRIMARY KEY,
  hash text NOT NULL,
  created_at bigint
);
INSERT INTO "drizzle"."__drizzle_migrations" (hash, created_at)
VALUES ('cc5f2de6be276a6b42b0644c3aa4a6ce8beedd8ffd3d9a5506ed529e2580d2a7', 1774183895408);
