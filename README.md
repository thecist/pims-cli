# PIMS CLI

The CLI manages signed type packages and prepares an offline installation for a PIMS host. The collection supplies source, public identities, pins and registry settings. The host owns the runtime and checks compatibility before activation. Use trusted checkouts for both.

## Build

Use Node.js 24 or newer. Run the following from this checkout. The tests use temporary identities and files. They make no registry requests.

```sh
npm ci --ignore-scripts
npm test
npm run pims -- --help
```

After `npm run build`, invoke `node dist/cli.js` directly or use `npm run pims --`. A project command defaults to the current directory. `--project DIR` sets the root for all subsequent paths. Examples below use sibling checkouts of [pims-types](https://github.com/thecist/pims-types) and [PIMS](https://github.com/thecist/PIMS).

## Install on a host

The two example bundles must already be downloaded. Install the host's locked dependencies first. Pass the host checkout, the destination, then one or more independent pin and bundle pairs.

```sh
npm --prefix ../PIMS ci --ignore-scripts
npm run pims -- types:install ../PIMS ../PIMS/.pims/types ../pims-types/pins/duration/1.0.0.json ../pims-types/downloads/duration/1.0.0 ../pims-types/pins/tag-set/1.0.0.json ../pims-types/downloads/tag-set/1.0.0
npm run pims -- types:verify ../PIMS ../PIMS/.pims/types
```

The installer authenticates every input, keeps existing versions and stages a sorted lock. It calls the host’s [local tooling API](https://github.com/thecist/PIMS/blob/main/host/README.md#local-type-tooling-api-1) to check the candidate using the actual runtime. A successful preflight allows an atomic rename. An invalid bundle, incompatible package or competing writer leaves the active lock unchanged. Unreferenced files have no effect. If an interrupted writer leaves `types.lock.json.pending`, confirm the writer has stopped before removing that one file.

Compare the receipt with your trusted pins. Preserve the approved fingerprint separately in deployment configuration. Supply it as the last argument to `types:verify` when checking a restore. The host guide covers activation. Installing leaves the running host and existing table fields unchanged.

## Release workflow

A collection defines `names`, `scope` and CodeArtifact settings in `pims-types.json`. Build the collection with `npm test` in its own directory. The commands below use public identities and pins from that collection. The CLI keeps all release artifacts in the selected project.

```sh
npm run pims -- --project ../pims-types verify 1.0.0 downloads
npm run pims -- --project ../pims-types exercise 1.0.0 downloads
```

`verify` checks identity history, manifest and archive digests, version and detached signature without running package code. `exercise` additionally runs the selected package and the collection's compiled checks in Node with the invoking user's permissions. The signed API version selects `dist/test/checks.js` for 1.0.0 or `dist/test/checks-v2.js` for 2.0.0. Use it only for trusted code and pins. It requires `tar`.

To retrieve the original bundles, use `npm run pims -- --project ../pims-types fetch:aws 1.0.0`. Registry commands require AWS CLI v2 and a signed-in profile from the collection config. Fetch uses one exact published revision and verifies all three assets before saving them under `downloads/`. The CLI never installs a new version automatically.

### Authoring and publishing

The package version and signed interface version are independent. The default remains API 1.0.0 with the existing `dist/types` layout. For a collection targeting API 2, the release syntax is `release VERSION [NAME] --api 2.0.0`. Prepare a flat, self-contained ESM directory at `dist/api2/NAME` containing `index.js`, `index.d.ts` and any sibling JavaScript and declaration files. The host must support the selected interface. Keep prior versions and pins available. Signing writes a release to the collection and publication remains a separate step.

The Windows signing provider uses user-scoped DPAPI under `%LOCALAPPDATA%\PIMS\keys`. Keep separate recovery backups. `identity init` creates missing public identities and keys. `identity rotate NAME` and `identity recover NAME` change signing authority for future releases. Invoke each as a project command only when intended.

For a new version, first prepare and inspect the package. The npm wrapper supplies the pack command. The example version is illustrative.

```sh
npm run pims -- --project ../pims-types release 1.0.1 duration
npm run pims -- --project ../pims-types exercise 1.0.1 releases duration
```

When approved, publish that exact version with `npm run pims -- --project ../pims-types publish:aws 1.0.1 duration`. Omitting the name selects every configured package. Publishing compares existing hashes, resumes matching unfinished uploads and finalizes the checked revision. The [example repository policy](author/repository-policy.json) denies destructive changes and copying. Independent pins remain necessary because an administrator can change policy.
