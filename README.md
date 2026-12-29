# Masthead

A team plans, writes, approves and publishes posts in one place, with AI help, on Powerhouse. Posts go to the publication's own blog and to other places, such as Mastodon, WordPress or a webhook. It is a Powerhouse package: two document models, a drive app, two subgraphs, a processor and the pieces that send.

Masthead is a development version (`1.0.0-dev.1`). No channel has been tried with a real account yet.

## Install

For a Switchboard and a Connect that you run: [docs/install.md](docs/install.md). Also read [who can read drafts](docs/who-can-read-drafts.md) before you install it, and [running Masthead](docs/operations.md) for backups.

## Develop

```bash
pnpm install
pnpm vetra
```

See [docs/development.md](docs/development.md) for the settings and tests. Powerhouse's docs for this version are in `node_modules/@powerhousedao/ph-cli/dist/docs/README.md`.

```bash
pnpm tsc
pnpm lint
pnpm test
pnpm build
```

`pnpm build` also checks what the package holds and imports.

## For other sites

[docs/blog-api.md](docs/blog-api.md): read a publication's blog from another site.

[docs/bots.md](docs/bots.md): what the bots of Power Chat can read and change here.

## License

AGPL-3.0-only.
