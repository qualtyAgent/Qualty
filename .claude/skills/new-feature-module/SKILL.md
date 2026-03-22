---
name: new-feature-module
description: Scaffold a new NestJS feature module with schema, converters, repository, service, and barrel export
---

# New Feature Module

Scaffold a new NestJS feature module following the project's conventions.

## Steps

1. Ask the user for the module name if not provided as an argument (e.g. `reward`).

2. Create the folder `backend/src/{name}/` with these files:

   - **`{name}.schema.ts`** — Drizzle `pgTable()` definition with columns. Use `casing: 'snake_case'` convention (camelCase props → snake_case columns). Include FK references via `.references(() => otherTable.column)`.
   - **`{name}.converters.ts`** — Row type alias (`typeof table.$inferSelect`) + `to{Name}()` conversion function mapping nullable DB columns to clean optional interfaces.
   - **`{name}.repository.ts`** — Repository class. Constructor takes `@InjectDrizzle() private readonly db: DrizzleDB`. Include basic `findById()` and `save()` methods using Drizzle query API.
   - **`{name}.service.ts`** — Service class with `private readonly logger = new Logger({Name}Service.name)`. Constructor takes the repository. Add stub methods based on what the user describes.
   - **`{name}.module.ts`** — NestJS module that provides `{Name}Repository` and `{Name}Service`, exports `{Name}Service`. No per-module registration needed — PersistenceModule is @Global.
   - **`index.ts`** — Barrel export: re-exports the module class and any types consumers need.

3. Register the new module in `backend/src/app.module.ts` (add to imports array).

4. Add the schema table + relations to `backend/src/infrastructure/persistence/schema.ts` barrel file.

5. Remind the user to run `/add-migration` to generate the database migration.

## Conventions

- Use arrow functions for standalone helpers, regular method syntax for class methods.
- Proportional comments (JSDoc for exports, brief inline for non-obvious logic). Don't over-comment.
- Use NestJS Logger, not console.log.
- Before making columns nullable, consider if a default value fits. Only omit `.notNull()` when "absent" is a genuinely distinct state.
- Converter functions: `?? undefined` for nullable → optional, `?? []` for nullable arrays.
