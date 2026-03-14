---
name: add-migration
description: Generate a TypeORM migration after entity changes, review the SQL, and fix enum issues
---

# Add Migration

Generate and review a TypeORM migration for recent entity changes.

## Steps

1. Ask the user for a migration name if not provided as an argument (e.g. `add-status-column`).

2. Run the migration generator from the backend directory:
   ```bash
   cd backend && npx ts-node -r tsconfig-paths/register ./node_modules/typeorm/cli.js migration:generate src/infrastructure/persistence/migrations/$ARGUMENTS -d src/infrastructure/persistence/data-source.ts
   ```

3. Read the generated migration file.

4. **Check for destructive enum SQL.** If the migration contains `DROP TYPE` or `CREATE TYPE` for an existing enum, warn the user and replace with:
   ```sql
   ALTER TYPE "enum_name" ADD VALUE IF NOT EXISTS 'new_value'
   ```
   Reference `1772500000000-add-broken-status.ts` for the pattern.

5. Verify the migration timestamp is after any migration it depends on (e.g. a migration adding an enum value must come after the migration that creates that enum).

6. Show the user the final migration SQL and ask if it looks correct before they run it.
