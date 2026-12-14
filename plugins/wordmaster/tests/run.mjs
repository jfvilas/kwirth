// Test runner for the wordmaster plugin (Specula's).
//
// Bundles each tests/**/*.test.ts with esbuild (TS→ESM, the kwirth packages, express, knex and pg external) to
// tests/.out/ and runs them with the native `node --test` runner: node:test + node:assert/strict, nothing else.
//
//   npm test                          → the whole suite
//   KWIRTH_SQL_PORT=5433 npm test     → on the Linux machine: the test Postgres (k3d), not the dev one
//   COVERAGE=1 npm test               → with c8 coverage, mapped back to src/

import esbuild from 'esbuild'
import { readdirSync, mkdirSync, rmSync } from 'fs'
import { execFileSync } from 'child_process'
import path from 'path'
import { spaAssetsPlugin, spaBuildOptions } from '../spa.mjs'

const TEST_DIR = 'tests'
const OUT_DIR = 'tests/.out'

const entries = readdirSync(TEST_DIR, { recursive: true })
    .map(String)
    .filter(f => f.endsWith('.test.ts'))
    .map(f => path.join(TEST_DIR, f))

if (entries.length === 0) {
    console.log('No tests (tests/**/*.test.ts).')
    process.exit(0)
}

rmSync(OUT_DIR, { recursive: true, force: true })
mkdirSync(OUT_DIR, { recursive: true })

// The router embeds the SPA: it is built first, as build.mjs does.
await esbuild.build(spaBuildOptions)

await esbuild.build({
    entryPoints: entries,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    outdir: OUT_DIR,
    outbase: TEST_DIR,
    outExtension: { '.js': '.mjs' },
    sourcemap: process.env.COVERAGE ? 'inline' : false,
    external: [
        'express', 'knex', 'pg',
        '@kwirthmagnify/kwirth-common-sql', '@kwirthmagnify/kwirth-common-sql/back',
        '@kwirthmagnify/kwirth-common-back',
        '@kwirthmagnify/kwirth-common'
    ],
    define: { __WORDMASTER_VERSION__: JSON.stringify('test') },
    // COVERAGE=1 → no tree-shaking: a function no test imports must stay in the bundle to count as uncovered
    treeShaking: !process.env.COVERAGE,
    plugins: [spaAssetsPlugin],
    loader: { '.ts': 'ts', '.svg': 'text' },
})

const bundled = readdirSync(OUT_DIR, { recursive: true }).map(String).filter(f => f.endsWith('.mjs')).map(f => path.join(OUT_DIR, f))

const covArgs = process.env.COVERAGE
    ? ['node_modules/c8/bin/c8.js', '--reporter=text', '--exclude-after-remap', '--exclude=tests/**', '--exclude=**/node_modules/**', `--temp-directory=${OUT_DIR}/c8`, process.execPath]
    : []

try {
    execFileSync(process.execPath, [...covArgs, '--test', ...bundled], { stdio: 'inherit' })
}
catch {
    process.exit(1)
}
