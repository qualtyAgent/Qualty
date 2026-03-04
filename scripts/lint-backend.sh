#!/bin/bash
# Wrapper for lint-staged — runs prettier from the backend directory.
# We cd into the package so prettier resolves its plugins from
# backend/node_modules. lint-staged can't track file changes from
# `cd dir && command` chains, so this script is needed.
cd "$(dirname "$0")/../backend" && prettier --write "$@"
