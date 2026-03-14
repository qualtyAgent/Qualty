---
name: new-feature-module
description: Scaffold a new NestJS feature module with entity, repository, service, and barrel export
---

# New Feature Module

Scaffold a new NestJS feature module following the project's conventions.

## Steps

1. Ask the user for the module name if not provided as an argument (e.g. `reward`).

2. Create the folder `backend/src/{name}/` with these files:

   - **`{name}.entity.ts`** — TypeORM entity with `@Entity('{name}s')` (pluralized table name), SnakeNamingStrategy-compatible properties, and a `to{Name}()` conversion method.
   - **`{name}.repository.ts`** — Repository class wrapping TypeORM operations. Constructor takes `@InjectRepository({Name}Entity)`. Include basic `findById()` and `save()` methods.
   - **`{name}.service.ts`** — Service class with `private readonly logger = new Logger({Name}Service.name)`. Constructor takes the repository. Add stub methods based on what the user describes.
   - **`{name}.module.ts`** — NestJS module that:
     - Registers the entity with `TypeORM.forFeature([{Name}Entity])`
     - Provides `{Name}Repository` and `{Name}Service`
     - Exports `{Name}Service`
   - **`index.ts`** — Barrel export: re-exports the module class and any types consumers need.

3. Register the new module in `backend/src/app.module.ts` (add to imports array).

4. Add the entity import to `backend/src/infrastructure/persistence/typeorm.config.ts`.

5. Remind the user to run `/add-migration` to generate the database migration.

## Conventions

- Use arrow functions for standalone helpers, regular method syntax for class methods.
- Proportional comments (JSDoc for exports, brief inline for non-obvious logic). Don't over-comment.
- Use NestJS Logger, not console.log.
- Before making columns nullable, consider if a default value fits. Only use `nullable: true` when "absent" is a genuinely distinct state.
- Conversion methods: `?? undefined` for nullable → optional, `?? []` for nullable arrays.
