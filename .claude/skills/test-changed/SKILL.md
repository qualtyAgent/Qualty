---
name: test-changed
description: Find changed source files and run only their corresponding tests with coverage
---

# Test Changed Files

Run targeted tests with coverage for files that have changed, instead of running the full test suite.

## Steps

1. Find changed files relative to the main branch:
   ```bash
   git diff --name-only main...HEAD -- backend/src/ frontend/src/
   ```
   Also check unstaged/staged changes:
   ```bash
   git diff --name-only -- backend/src/ frontend/src/
   ```

2. Map each changed source file to its test file:
   - Backend: `backend/src/{module}/{file}.ts` → `backend/tests/{module}/{file}.test.ts`
   - Frontend: `frontend/src/{path}/{file}.ts` → `frontend/tests/{path}/{file}.test.ts`

3. Filter to only test files that actually exist on disk.

4. If no test files found, tell the user and suggest which tests should be created.

5. Run the tests:
   - Backend tests: `cd backend && npx jest {test-files} --coverage`
   - Frontend tests: `cd frontend && npx vitest run {test-files} --coverage`

6. Report coverage for the changed source files. Flag any lines or branches below the project targets (100% line, ~99% branch).

## Important

- Never run the full test suite — it overwhelms the laptop.
- Run backend and frontend tests separately (Jest vs Vitest).
- If a source file has no corresponding test, mention it but don't fail.
