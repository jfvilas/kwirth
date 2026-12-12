// The public SPA, embedded as text by spa.mjs (build, watch and tests). See spa.mjs.
declare module 'wordmaster-spa:js' {
    const source: string
    export default source
}

declare module 'wordmaster-spa:css' {
    const source: string
    export default source
}

// The landing artwork (the user's SVG), as text: loader '.svg' → 'text'.
declare module '*.svg' {
    const source: string
    export default source
}
