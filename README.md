![BioChef](img/BioChef.svg)

[![Downloads](https://img.shields.io/github/downloads/ieeta-pt/biochef-app/total)](https://github.com/ieeta-pt/biochef-app/releases)
[![License](https://img.shields.io/github/license/ieeta-pt/biochef-app)](LICENSE)
[![Version](https://img.shields.io/github/v/tag/ieeta-pt/biochef-app)](https://github.com/ieeta-pt/biochef-app/releases)

BioChef is a web application for building bioinformatics workflows and running them, in the browser on your own data, or in the nodes of a study on data that never leaves them. Its tools are compiled to WebAssembly and loaded from an OCI registry when they are used. This repository is the editor, built with React, TypeScript, Tailwind and Webpack.

The editor has three parts:

- **Explore** (`#/explore`): the tools, and the nodes with the datasets each one publishes. It needs no account.
- **Build** (`#/build`): the workflow, as steps on a canvas. Each workflow can be tested in the browser, on example data or on one file per node, and exported and imported as JSON, with what its runs gave when asked. The browser keeps each one, without its files, to open it again.
- **Studies** (`#/studies`): sign in with LS Login, make a study with other researchers and the nodes, sign it, share a workflow with it, run it in the nodes and open the results. Its members and its end can change later, with a new version that everyone signs and each node approves, and its history has what was signed, approved and run. It is there only when the settings name the studies registry, the coordinator and LS Login.

## Related repositories

| Repository | Role |
| --- | --- |
| biochef-app (this repository) | The editor. |
| [biochef-hub](https://github.com/ieeta-pt/biochef-hub) | Validates, builds, tests, signs and publishes recipes to the registry, and keeps the registry of studies and the list of nodes. |
| [biochef-recipes](https://github.com/ieeta-pt/biochef-recipes) | The recipes, one `biochef.yaml` per tool. |
| [biochef-agent](https://github.com/ieeta-pt/biochef-agent) | Runs the workflows of a study in a node, on its data, and decides with its manager what may leave. |
| [biochef-coordinator](https://github.com/ieeta-pt/biochef-coordinator) | Takes the runs of a study to the nodes and brings back the results. |
| [biochef-infra](https://github.com/ieeta-pt/biochef-infra) | Puts them all together, on one computer with `make up`. |

## How a tool is loaded

1. The editor reads the catalogue package the settings name, with the tag `latest`, from the registry.
2. It checks the catalogue's ES256 signature against the key in `src/services/registry/catalogTrust.ts`, and each entry.
3. When a tool is used, it downloads the tool's `bundle.json` and its files by digest, and checks the SHA-256 of each one (`src/services/registry/artifactIntegrity.ts`).
4. It runs the WebAssembly module in the browser with [Aioli](https://github.com/WildBunnie/aioli).

## Getting started

It needs Node.js 22.15 or later. The CI uses Node.js 24.

```bash
git clone https://github.com/ieeta-pt/biochef-app.git
cd biochef-app
npm ci
npm start
```

`npm start` serves the editor at `http://localhost:8082` and opens it in the browser, with the tools of the public registry. `npm run build` makes the bundle in `dist/`.

## Settings

The editor asks the server for `settings.json` when it opens, before it draws anything, so the same build serves every place. If the file is missing, or does not name a registry, the page says so and offers `Try again`.

| Variable | In `settings.json` | What it is |
|---|---|---|
| `REGISTRY_URL` | `registryUrl` | The registry the tools come from. Required |
| `BIOCHEF_CATALOG_PACKAGE` | `catalogPackage` | The package with the signed catalogue. `biochef-plugins-index` when empty |
| `SITE_LIST_REGISTRY_URL` | `siteListRegistryUrl` | The registry with the signed list of nodes. The tools' registry when empty |
| `SITE_LIST_PUBLIC_KEY` | `siteListPublicKey` | The key that list is checked with, as base64 of the SPKI |
| `STUDIES_URL`, `COORDINATOR_URL`, `LS_LOGIN_ISSUER`, `BIOCHEF_EDITOR_CLIENT_ID` | `studiesUrl`, `coordinatorUrl`, `loginIssuer`, `loginClientId` | The studies registry, the coordinator and LS Login. All four or none: without them there is no sign in and no studies, and the rest works the same |

An empty value counts as missing. Where the file comes from:

* **The editor's image** makes it from these variables when the container starts, so a change needs a restart and no new build. `REGISTRY_URL` and `BIOCHEF_CATALOG_PACKAGE` default to the public registry.
* **`npm start`** makes it from the same variables, read from the environment or from `.env` (see `.env.example`). Without `REGISTRY_URL` it serves `public/settings.json`.
* **GitHub Pages** serves `public/settings.json`, with the public registry and its catalogue.

The registry is read without credentials. `BIOCHEF_ALLOW_UNSIGNED_LOCAL_CATALOG=true` opens a catalogue nobody signed, only in `npm start` and only from a registry on this computer.

## Tests

The CI runs these four, in this order, and all of them have to pass.

```bash
npm ci
npm run typecheck
npm test
npm run build
```

`npm test` runs the tests with Vitest. Those of the pages run in happy-dom, and those of the studies use the signed and encrypted documents in `src/core/signed`.

## The folders of `src`

| Folder | What is in it |
| --- | --- |
| `features/explore`, `features/build`, `features/studies`, `features/account` | One part of the editor each, with its pages |
| `app` | The bar, the routes and what is always on screen |
| `core` | The rules, without screens: workflows, studies, runs, results and data types |
| `services` | Everything that talks to the outside: the registries, LS Login, the studies registry, the coordinator, the browser's storage and WebAssembly |
| `ui` | The shared components and the theme |

A feature imports from `core`, `services` and `ui`, and never from another feature. `core` imports only from `core`, and nothing of React. `ui` and `services` import only from themselves and `core`. `app` imports from all four. `src/architecture.test.ts` checks every file.

## Try a recipe with a local registry

`infra/docker/compose.yaml` runs the editor with live reload and a local registry, so a recipe can be tried before it is published. It needs Docker.

The editor is at `http://localhost:8082`, and the registry at `localhost:5000`:

```bash
docker compose -f infra/docker/compose.yaml up
```

In another terminal, build a recipe from a checkout of biochef-recipes and publish it to the local registry:

```bash
./scripts/publish-local-recipe.sh --recipe ../biochef-recipes/recipes/edlib/biochef.yaml
```

The script runs the hub in an image built from `infra/docker/dockerfile/hub-dev.Dockerfile`, the first time it is used, and publishes a catalogue nobody signed, `biochef-dev-plugins-index`, which only this stack opens. Reload the page to see the tool.

| Option | What it does |
| --- | --- |
| `--recipe PATH [PATH ...]` | One or more `biochef.yaml` files. |
| `--hub DIR` | A local clone of biochef-hub, in place of the one in the image. |
| `--rebuild` | Builds the image again. |

The registry is published on `127.0.0.1` only. On macOS, AirPlay Receiver also listens on port 5000 and can answer `localhost:5000` over IPv6, and then the editor cannot read the catalogue and shows no tools.

## Try it with a study

The studies need the studies registry, the coordinator, the nodes and LS Login. `make up` in [biochef-infra](https://github.com/ieeta-pt/biochef-infra) runs them all on one computer, with this editor built from `infra/docker/dockerfile/editor.Dockerfile`, two nodes and their managers, people to sign in as, and a mailbox for the invitations. `make test` there runs a study from beginning to end.

## Contributing

We welcome contributions to BioChef! Whether it's bug reports, feature requests, or code contributions, please refer to our [Contributing Guidelines](CONTRIBUTING.md) for more information on how to get started.

## License

This project is licensed under the Apache License 2.0; see [LICENSE](LICENSE) and [NOTICE](NOTICE).
Code written before the change was released under the MIT License; its notice is kept in [LICENSE-MIT](LICENSE-MIT).

## Acknowledgments

- The GTO (Genomic Toolkit) suite developers
- The Emscripten team for enabling C-to-WebAssembly compilation
- All contributors and users of BioChef
