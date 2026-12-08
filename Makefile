.PHONY: build test lint hygiene setup-git demo clean typecheck

build:
	pnpm run build

test:
	pnpm run test

lint:
	pnpm run lint

hygiene:
	pnpm run check:hygiene

setup-git:
	pnpm run setup:git

typecheck:
	pnpm run typecheck

demo:
	pnpm run build
	node packages/cli/dist/cli.js --view fixtures/sample-session.jsonl

clean:
	rm -rf packages/*/dist packages/*/*.tsbuildinfo
