#!/bin/sh
# Makes the coordinator's types from its openapi.json, a file or an address.
# openapi-typescript needs TypeScript 5, so it runs apart and is not a dependency.
set -eu
[ $# -eq 1 ] || { echo "usage: npm run api -- <openapi.json or its address>" >&2; exit 1; }
npx --yes -p typescript@5.9 -p openapi-typescript@7.13.0 openapi-typescript "$1" -o src/services/coordinator/api.d.ts
