---
name: add-migration
description: Generate a Drizzle migration after schema changes, review the SQL, and fix enum issues
---

# Add Migration

Generate and review a Drizzle migration for recent schema changes.

## Steps

1. Ask the user for a description of the schema change if not clear from context.

2. Edit the relevant `*.schema.ts` file to make the schema change.

3. Run the migration generator from the backend directory with a descriptive name:
   ```bash
   cd backend && npx drizzle-kit generate --name <short-descriptive-name>
   ```

4. Read the generated `.sql` file in `backend/drizzle/`.

5. **Check for destructive enum SQL.** If the migration contains `DROP TYPE` or `CREATE TYPE` for an existing enum, warn the user and replace with:
   ```sql
   ALTER TYPE "enum_name" ADD VALUE IF NOT EXISTS 'new_value'
   ```

6. Show the user the final migration SQL and ask if it looks correct.
