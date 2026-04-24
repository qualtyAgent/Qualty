#!/bin/bash
# Wrapper for lint-staged — runs eslint + prettier from the frontend directory.
# We cd into the package so both tools resolve their config and plugins
# from frontend/node_modules. lint-staged can't track file changes from
# `cd dir && command` chains, so this wrapper script is needed.
#
# Steps:
# 1. eslint --fix — auto-fix what it can (import sorting, etc.)
# 2. prettier --write — format the code
# 3. eslint (no --fix) — catch remaining errors and block the commit
cd "$(dirname "$0")/../frontend"
npx eslint --fix "$@"
npx prettier --write "$@"
npx eslint "$@"
