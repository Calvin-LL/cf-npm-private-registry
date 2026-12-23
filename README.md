# cf-npm-private-registry

A self-hosted npm and Cargo registry for private packages that runs entirely on Cloudflare Workers, with D1 for metadata and R2 for package archives.

**The goal: let you host scoped private npm packages without paying.** npm charges per user per month for private packages. This registry runs comfortably inside Cloudflare's free tier (Workers, D1, and R2 all have generous free quotas, and R2 has no egress fees), so a small team can publish and install private packages for free.

## What you get

- A real npm registry: `npm install`, `npm publish`, `npm view`, `npm deprecate`, `npm dist-tag`, and `npm unpublish` all work against it.
- An authenticated Cargo sparse registry: `cargo add`, `cargo build`, and `cargo publish` work with private crates.
- A password-protected web UI to create packages and manage tokens. The password check uses Cloudflare's built-in constant-time comparison (`crypto.subtle.timingSafeEqual`).
- Access tokens with three permission levels: read only (install), write only (publish), or read and write. A token can grant access to a single package or to several at once, and each package can have as many tokens as you like.
- Tokens are stored as SHA-256 hashes and shown exactly once at creation.
- No proxying of the public registry by default. Requests for packages you do not host return 404 unless you opt in (see [Proxying the public registry](#proxying-the-public-registry)).

## Screenshots

The UI follows your system's light or dark theme automatically, and so do these screenshots.

The dashboard lists your packages with their latest version, version count, and token count:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png" />
  <img alt="Dashboard listing the registry's packages" src="docs/screenshots/dashboard-light.png" />
</picture>

Each package page has ready-to-paste `.npmrc` and install snippets, token management (tokens are shown exactly once, right after creation), the published versions with their dist-tags, and a danger zone:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/package-dark.png" />
  <img alt="Package page with setup snippets, tokens, and versions" src="docs/screenshots/package-light.png" />
</picture>

The tokens page manages every token in one place, including tokens that span multiple packages:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/tokens-dark.png" />
  <img alt="Tokens page with a token spanning two packages" src="docs/screenshots/tokens-light.png" />
</picture>

The UI sits behind a single admin password:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/login-dark.png" />
  <img alt="Login page" src="docs/screenshots/login-light.png" />
</picture>

## How it works

npm package names must be scoped (`@yourscope/yourpackage`). That is what makes the "no proxy" npm setup work: your projects keep installing everything else from the public npm registry, and only requests for your scope go to this one. Cargo crates use normal lowercase crate names such as `my-private-crate` and are selected through Cargo's named registry configuration.

- **Workers** serve the npm protocol, Cargo sparse index and publish API, and the admin UI (an Astro + Vue app).
- **D1** stores packages, versions, Cargo index entries, dist-tags, and token hashes.
- **R2** stores npm tarballs and Cargo `.crate` archives.

## Deploy

You need a Cloudflare account (the free plan is fine) and `node >= 22.23.4`. You do **not** need to fork this repo: deploying pushes code to your Cloudflare account, not to GitHub, and there is nothing to edit because `cloudflare.config.ts` references the database and bucket by name and all per-deployment configuration lives in Cloudflare secrets.

```sh
git clone https://github.com/Calvin-LL/cf-npm-private-registry.git
cd cf-npm-private-registry
npm install
npx cf auth login
```

1. Create the D1 database and the R2 bucket:

   ```sh
   npx cf d1 create --name npm-registry
   npx cf r2 buckets create --name npm-registry-tarballs
   ```

2. Create the tables. This command takes the database's ID, not its name: use the `uuid` that `d1 create` printed (`npx cf d1 list --name npm-registry` shows it again).

   ```sh
   npx cf d1 migrations apply <DATABASE_ID>
   ```

3. Choose the admin password for the web UI. The first deploy uploads it as a secret from a file, so create `.secrets.json` (git ignores it) containing:

   ```json
   { "ADMIN_PASSWORD": "your-password" }
   ```

4. Build and deploy:

   ```sh
   npm run build
   npx cf deploy --prebuilt --secrets-file .secrets.json
   ```

   Then delete `.secrets.json`: later deploys keep the secret, so they do not need the file.

Open the printed `*.workers.dev` URL (or put a custom domain in front of it) and log in with your admin password.

To update later:

```sh
git pull
npm install
npx cf d1 migrations apply <DATABASE_ID>   # does nothing if there are no new migrations
npm run build
npx cf deploy --prebuilt
```

To change the admin password later (no redeploy needed):

```sh
npx cf workers secrets update ADMIN_PASSWORD --worker cf-npm-private-registry --type secret_text
```

### If you want your own copy of the repo

A GitHub fork of a public repo can never be made private, so do not fork this repo if you want a private copy. This repo is a GitHub **template**: click "Use this template" on the repo page and you get a fresh, detached copy under your account that can be private from day one. That is only needed if you want to customize the code or deploy from CI; for plain deployments the clone above is enough. If you connect your copy to Workers Builds, do the first deploy by hand with the steps above, then set the build command to `npm run build` and the deploy command to `npx cf deploy --prebuilt`.

### Where configuration lives

Nothing deployment-specific is stored in the repo, so pulling updates never conflicts and deploys never clobber your settings:

- `ADMIN_PASSWORD` is a Cloudflare secret (step 3).
- Optional settings like `PROXY_UPSTREAM` are also set as secrets (see below). Avoid setting them as plaintext variables in the Cloudflare dashboard: `cf deploy` replaces plaintext variables with whatever the config file declares, while secrets always survive deploys.
- The D1 database and R2 bucket are bound by name, so `cloudflare.config.ts` contains no account-specific ids.

## Usage

### 1. Create a package and a token in the UI

Log in, choose npm or Cargo, create a package such as `@yourscope/yourpackage` or `my-private-crate`, then generate tokens for it on the package page:

- a **read** token for machines that install it,
- a **write** token for CI that publishes it,
- or a **read and write** token for local development.

When generating a token you pick which packages it grants access to, so one token can cover your whole scope (handy for a developer machine or a CI job that installs several private packages). The tokens page shows every token across all packages. The token value itself is shown once; copy it immediately.

### npm

#### 2. Point npm at your registry for your scope

Add two lines to the `.npmrc` of any project that uses the package (next to its `package.json`, or in `~/.npmrc` for your whole machine):

```ini
@yourscope:registry=https://your-registry.workers.dev/
//your-registry.workers.dev/:_authToken=cfnpm_your_token_here
```

The first line tells npm to fetch everything under `@yourscope` from your registry; all other packages still come from the public npm registry. The second line attaches your token to every request npm makes to that host. The package page in the UI shows this snippet prefilled for you.

For CI, keep the token out of the repo by referencing an environment variable instead:

```ini
@yourscope:registry=https://your-registry.workers.dev/
//your-registry.workers.dev/:_authToken=${NPM_TOKEN}
```

#### 3. Install

```sh
npm install @yourscope/yourpackage
```

pnpm, yarn, and bun read the same `.npmrc` settings and work too.

#### 4. Publish

In the repo of the package itself, with a write token in its `.npmrc`:

```sh
npm publish
```

Note that the package must first be created in the UI: tokens grant access per package, so there is nothing to authenticate against before it exists. Version conflicts are rejected (you cannot overwrite an already-published version), and `npm publish --tag beta`, `npm deprecate`, `npm dist-tag`, and `npm unpublish` behave like they do on the public registry.

### Cargo

Create `.cargo/config.toml` in the crate or workspace that consumes the private registry:

```toml
[registries.calvin]
index = "sparse+https://your-registry.workers.dev/cargo/index/"
credential-provider = "cargo:token"
```

Store the token outside the repository. For local development, Cargo can save it through its configured credential provider:

```sh
cargo login --registry calvin
```

CI should supply the token through `CARGO_REGISTRIES_CALVIN_TOKEN`. A read token can install a private crate:

```sh
cargo add my-private-crate --registry calvin
```

A read and write token can publish a crate that was created in the registry UI. Cargo polls the authenticated sparse index after uploading, so write-only access is not sufficient:

```sh
cargo publish --registry calvin
```

Set `publish = ["calvin"]` in the crate's `Cargo.toml` to prevent an accidental publication to crates.io.

## Proxying the public registry

By default this registry only answers for the packages it hosts; anything else gets a 404. That is intentional, because the recommended per-scope `.npmrc` setup never sends other requests here anyway.

If you want to point npm at this registry for **everything** (a single `registry=` line instead of a scoped one), enable upstream proxying by setting the `PROXY_UPSTREAM` secret to `true`:

```sh
echo true | npx cf workers secrets update PROXY_UPSTREAM --worker cf-npm-private-registry --type secret_text
```

The upstream defaults to `https://registry.npmjs.org`; set an `UPSTREAM_REGISTRY` secret to override it. Both take effect immediately, need no redeploy, and survive future deploys (which is why they are secrets rather than plaintext variables).

With proxying on, a project's `.npmrc` needs just one `registry=` line instead of a scoped mapping, and every package (public or private) is requested through your registry:

```ini
registry=https://your-registry.workers.dev/
//your-registry.workers.dev/:_authToken=cfnpm_your_token_here
```

Requests for unknown packages (and npm audit calls) are then forwarded to `UPSTREAM_REGISTRY` without your credentials. Your private packages are still served locally and still require tokens; public packages need no permissions at all.

## For AI agents

The deployed registry serves [`/llms.txt`](public/llms.txt), a plain-text reference covering the whole HTTP API: how to log in with the admin password, create and delete packages, mint and revoke tokens (including multi-package tokens), and talk to the npm protocol endpoints directly. An agent that knows the registry URL and the admin password can manage everything from that file alone; point it at `https://your-registry.workers.dev/llms.txt`.

## Security notes

- UI sessions are signed HMAC cookies derived from the admin password. Changing the password invalidates all sessions.
- Registry tokens are random 256-bit values, stored only as SHA-256 hashes. The UI shows a short prefix so you can tell tokens apart later.
- A token only ever grants access to the packages you selected when creating it, limited to the read or write permissions you picked.
- Everything (packuments, sparse index entries, and package archives included) requires a token; nothing about your private packages is publicly readable.

## Local development

```sh
npm install
cp .dev.vars.example .dev.vars   # set ADMIN_PASSWORD
npx cf d1 raw DB-cf-npm-private-registry --local --sql="$(cat migrations/*.sql)"
npm run dev                      # UI + registry on http://localhost:4321
```

`DB-cf-npm-private-registry` is the ID the local database gets (binding name, then Worker name), since the config gives it no real one. `cf d1 migrations apply --local` only accepts real IDs, so the command above runs the migration files directly. Run it once, on an empty database; after that, run only new migration files.

`npm run build && npm run preview` runs the built worker in workerd, which is closest to production. Useful scripts: `npm run check` (typecheck), `npm run format` (prettier).

## License

MIT
