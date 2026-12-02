# Contributing

Thanks for helping. Issues and pull requests are welcome.

- **Before a pull request:** run `pnpm check` (lint, types and every test). If you change the
  starter game, an example or a signature, run `pnpm docs:sdk` so the guides show the code as it is.
- **Games stay pure:** use `ctx.now` and `ctx.rng`, never `Date.now()`, `Math.random()` or I/O.
  The rules every game follows are in [docs/sdk/rules.md](docs/sdk/rules.md).
- **Licence:** by contributing you agree that your contribution is licensed under this repository's
  [MIT licence](LICENSE).
