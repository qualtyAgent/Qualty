#!/bin/bash
# Wrapper for lint-staged — runs eslint + prettier from the extension directory.
# We cd into the package so both tools resolve their config and plugins
# (prettier-plugin-tailwindcss, prettier-plugin-classnames, prettier-plugin-merge)
# from extension/node_modules.
#
# Steps:
# 1. eslint --fix — auto-fix what it can (import sorting, etc.)
# 2. prettier --write — format the code
# 3. eslint (no --fix) — catch remaining errors and block the commit
cd "$(dirname "$0")/../extension"
npx eslint --fix "$@"
npx prettier --write "$@"
npx eslint "$@"
