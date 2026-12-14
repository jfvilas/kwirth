/*
    The public mobile SPA (src/public): built on its own to build/spa/, and EMBEDDED in back.js as text, because the
    back is loaded from a temporary folder and cannot read files of its own. The back imports it as
    'wordmaster-spa:js' and 'wordmaster-spa:css' (src/back/spa/assets.d.ts); the landing SVG is imported as text.
    Shared by build.mjs, watch.mjs and tests/run.mjs, so that the three see the same thing.
*/
import fs from 'fs'
import path from 'path'

export const SPA_OUT = 'build/spa'

// The SPA itself: vanilla TypeScript and one stylesheet, small enough for a phone on a bad network.
export const spaBuildOptions = {
    entryPoints: ['src/public/main.ts', 'src/public/styles.css'],
    bundle: true,
    format: 'iife',
    outdir: SPA_OUT,
    outbase: 'src/public',
    // es2019 covers every phone browser of the last years. ⛔ Not 'safari13' on top: esbuild then refuses to emit
    // destructuring at all ("not supported yet"), and the whole build fails.
    target: 'es2019',
    minify: true,
    loader: { '.ts': 'ts' },
}

const ASSET_FILES = {
    'wordmaster-spa:js': `${SPA_OUT}/main.js`,
    'wordmaster-spa:css': `${SPA_OUT}/styles.css`,
}

// The back's view of the SPA: each asset as a string. watchFiles makes the back's watch rebuild when the SPA does.
export const spaAssetsPlugin = {
    name: 'wordmaster-spa',
    setup(build) {
        build.onResolve({ filter: /^wordmaster-spa:(js|css)$/ }, (args) => ({ path: args.path, namespace: 'wordmaster-spa' }))
        build.onLoad({ filter: /.*/, namespace: 'wordmaster-spa' }, (args) => {
            const file = path.resolve(ASSET_FILES[args.path])
            if (!fs.existsSync(file)) throw new Error(`${ASSET_FILES[args.path]} is missing: the SPA must be built before the back`)
            return { contents: fs.readFileSync(file, 'utf-8'), loader: 'text', watchFiles: [file] }
        })
    },
}
