# Contributing

## Checks

CI runs these on every pull request:

```sh
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
./build.sh
```

Keep the program small: a new dependency needs a good reason. `build.sh` prints the size.

Never commit tokens, server addresses or messages. The folder `data/` is ignored by git.

## Commits and branches

- Branch from `master`, and open a pull request.
- Titles follow [Conventional Commits](https://www.conventionalcommits.org/): `feat: …`, `fix: …`, `docs: …`.
- Add every change that users notice to [CHANGELOG.md](CHANGELOG.md) under "Unreleased".
