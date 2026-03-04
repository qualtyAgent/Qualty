#!/bin/bash
# Wrapper for lint-staged — runs prettier from the frontend directory.
# We cd into the package so prettier resolves its plugins (tailwindcss,
# classnames) from frontend/node_modules. lint-staged can't track file
# changes from `cd dir && command` chains, so this script is needed.
cd "$(dirname "$0")/../frontend" && prettier --write "$@"
