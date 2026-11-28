# Setup

At the start of every session, check `git config core.hooksPath`. If it isn’t `.githooks`, run `git config core.hooksPath .githooks`. This turns on the pre-commit hook that redraws the icons whenever `--theme-color` in index.html or `design/die.svg` changes. Git won’t turn on a repo’s hooks by itself, so each new clone needs this once.
