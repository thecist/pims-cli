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

## Install from GitHub Releases

Duration and TagSet are available in the [public 2.0.0 release](https://github.com/thecist/pims-types/releases/tag/v2.0.0). No AWS profile, GitHub token or type compilation is required. Start in the built CLI checkout. If you already have trusted host and collection checkouts, skip the clones.

```sh
git clone https://github.com/thecist/PIMS.git ../PIMS
git clone --branch v2.0.0 --depth 1 https://github.com/thecist/pims-types.git ../pims-types
npm --prefix ../PIMS ci --ignore-scripts
npm run pims -- --project ../pims-types install ../PIMS duration@2.0.0 tag-set@2.0.0
npm run pims -- types:verify ../PIMS ../PIMS/.pims/types
```

Review the collection and its [exact pins](https://github.com/thecist/pims-types/tree/v2.0.0/pins) before installing. Keep a trusted copy separately. Anyone able to replace both a pin and the corresponding download can substitute a different signed identity.

`install HOST_DIR NAME@VERSION ...` accepts one or more exact versions. Paths are relative to the project directory. The CLI downloads the signed assets, verifies the package name, identity, version, API, signature and both digests, then saves each verified bundle in the collection's `downloads/`. The host checks the complete installation before the CLI activates the lock in `HOST_DIR/.pims/types`. If another download fails, earlier verified bundles may remain in the cache. The active lock stays unchanged.

For a different installation directory or to prepare an offline machine, download first and use `types:install` below. The optional name limits the download to one type. For example, to fetch only Duration, append `duration` to this command.

```sh
npm run pims -- --project ../pims-types fetch:github 2.0.0
```

## Install from local files

Only manifests signed for data type API 2.0.0 are accepted. The commands below assume the verified Duration and TagSet 2.0.0 downloads are present. Keep test builds under separate pins even when the package versions match. Use a fresh installation directory and retain any previous installation separately. Install the host's locked dependencies first. Pass the host checkout, the destination, then one or more independent pin and bundle pairs.

```sh
npm --prefix ../PIMS ci --ignore-scripts
npm run pims -- types:install ../PIMS ../PIMS/.pims/types ../pims-types/pins/duration/2.0.0.json ../pims-types/downloads/duration/2.0.0 ../pims-types/pins/tag-set/2.0.0.json ../pims-types/downloads/tag-set/2.0.0
npm run pims -- types:verify ../PIMS ../PIMS/.pims/types
```

The installer authenticates every input, keeps existing versions and stages a sorted lock. It calls the host’s [local tooling API](https://github.com/thecist/PIMS/blob/main/host/README.md#local-type-tooling-api-1) to check the candidate using the actual runtime. A successful preflight allows an atomic rename. An invalid bundle, incompatible package or competing writer leaves the active lock unchanged. Unreferenced files have no effect. If an interrupted writer leaves `types.lock.json.pending`, confirm the writer has stopped before removing that one file.

Compare the receipt with your trusted pins. Preserve the approved fingerprint separately in deployment configuration. Supply it as the last argument to `types:verify` when checking a restore. The host guide covers activation. Installing leaves the running host and existing table fields unchanged.

## Portable input standards

Use `node dist/cli.js` in place of `pims` below when running directly from a built checkout. Supply a trusted host checkout with standards support. All file arguments are local paths. None of these commands contacts a registry.

1. Obtain the signed bundle from a publisher, mirror, or installed release. Review the digest through a trusted channel. The digest covers the canonical JSON content. A digest copied from an untrusted download offers no independent approval.
2. Write a request such as `{"standards":["pims.text.edit@1"]}` in `request.json`. Select an individual operation by replacing the group ID with its exact ID, for example `pims.text.replace@1`.
3. Use the commands below. Replace uppercase placeholders with the actual reviewed digests and paths. Additional imports are pairs of local files and approved bundle digests. `standards:lock` prints the resulting bundle digest. Keep that value for the next steps. Output files must be new.

```text
pims standards:verify HOST text.json SOURCE_DIGEST
pims standards:lock HOST request.json chosen.json text.json SOURCE_DIGEST
pims standards:check HOST chosen.json CHOSEN_DIGEST INSTALLATION PIN_JSON [SETTINGS_JSON]
pims standards:embed HOST chosen.json CHOSEN_DIGEST STAGED_PACKAGE_JSON OUTPUT_PACKAGE_JSON [SETTINGS_JSON]
pims standards:export HOST INSTALLATION PIN_JSON recovered.json
```

The optional final argument to `check` and `embed` names a local file containing one JSON object such as `{"maxLength":200}`. Use the same file for both commands. The entire suite runs with that configuration, including every member of a group and all rejection examples. `check` prints it once as `settings`. Without a file it uses the installed package’s `pimsStandardSettings`, falling back to `{}`. `embed` stores the object in the new type package, leaving the signed definitions unchanged. An operation case with its own settings is invalid. Put tests of individual field configurations in the type’s own suite.

`check` uses the host sandbox to exercise a candidate against an exact installed type without changing its claim. `embed` writes a new metadata file with the verified definitions. Use that file as the staged `package.json` when packing a **new version**, then sign that exact archive and verify it before activation. The legacy `release` command builds fresh metadata from `dist/api2` and would omit these opt-ins. `export` reads the claim already present in a verified release, so an operator can recover it after the original location disappears.

A standard publisher can separately run `pims standards:sign HOST PUBLIC_KEY_JSON SOURCE_JSON OUTPUT_JSON [BUNDLE DIGEST ...]` with an already provisioned Windows-protected signing key and its public `{"publicKey":"<SPKI in base64>"}` file. No signing key is required to consume standards. The source has `standards`, `operations` and `groups`. Each group names exact operations directly in `members`. Imported envelopes keep the original publisher's signature. The host validates every imported bundle and the output. Signing and publication are separate operator actions.


## Release workflow

A collection defines `names` and `scope` in `pims-types.json`. The GitHub commands read `"github": "owner/repository"`. For version `X.Y.Z`, attach `NAME-X.Y.Z.tgz`, `NAME-X.Y.Z.manifest.json` and `NAME-X.Y.Z.manifest.sig` to the public `vX.Y.Z` release. Copy the exact bytes of `package.tgz`, `manifest.json` and `manifest.sig` respectively. Keep trusted pins at `pins/NAME/X.Y.Z.json` in the collection. The CLI never adopts a pin from a release asset.

Build the collection with `npm test` in its own directory to run `exercise`. The commands below use public identities and pins from that collection.

```sh
npm run pims -- --project ../pims-types verify 2.0.0 downloads
npm run pims -- --project ../pims-types exercise 2.0.0 downloads
```

`verify` checks identity history, manifest and archive digests, version and detached signature without running package code. `exercise` additionally runs the selected package and the collection's compiled checks in Node with the invoking user's permissions. The collection provides `dist/test/checks.js` for the API 2 contract. Use it only for trusted code and pins. It requires `tar`.

CodeArtifact remains available through `npm run pims -- --project ../pims-types fetch:aws 2.0.0`. Only `fetch:aws` and `publish:aws` require AWS CLI v2 and a signed-in profile from the collection's `registry` settings. The AWS fetch selects one exact published revision and verifies all three assets before saving them under `downloads/`. The CLI never installs a new version automatically.

### Authoring and publishing

The package version and signed interface version are independent. The CLI signs only API 2.0.0. Use `release VERSION [NAME]`. Prepare a flat, self-contained ESM directory at `dist/api2/NAME` containing `index.js`, `index.d.ts` and any sibling JavaScript and declaration files. The host must verify the same signed interface version. Keep prior versions and pins available. Signing writes a release to the collection and publication remains a separate step.

The Windows signing provider uses user-scoped DPAPI under `%LOCALAPPDATA%\PIMS\keys`. Keep separate recovery backups. `identity init` creates missing public identities and keys. `identity rotate NAME` and `identity recover NAME` change signing authority for future releases. Invoke each as a project command only when intended.

For a new version, first prepare and inspect the package. The npm wrapper supplies the pack command. The example version is illustrative.

```sh
npm run pims -- --project ../pims-types release 2.0.1 duration
npm run pims -- --project ../pims-types exercise 2.0.1 releases duration
```

When approved, publish that exact version with `npm run pims -- --project ../pims-types publish:aws 2.0.1 duration`. Omitting the name selects every configured package. Publishing compares existing hashes, resumes matching unfinished uploads and finalizes the checked revision. The [example repository policy](author/repository-policy.json) denies destructive changes and copying. Independent pins remain necessary because an administrator can change policy.
