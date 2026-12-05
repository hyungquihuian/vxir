# Representative Fixture Corpus

This directory holds generated fixture artifacts for the integration and snapshot suites.
`node scripts/build-corpus.mjs tests/fixtures/corpus-sample --count=60 --with-invalid` refreshes
the root-level sources; `node tests/integration/helpers.mjs` provides isolated temporary
copies so the repository's own `manifest.json` is never modified by tests.
