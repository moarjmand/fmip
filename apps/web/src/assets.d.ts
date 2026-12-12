/**
 * A woff2 file imported with `turbopackModuleType: 'asset'` is the URL Next
 * serves it at (`lib/founder-faces.ts`, T-2112).
 */
declare module '*.woff2' {
  const url: string;
  export default url;
}
