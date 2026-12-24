/** unpdf ships as an ES module, which this package's "node" module resolution can't find types for. Only what we use. */
declare module 'unpdf' {
    export function getDocumentProxy(data: Uint8Array): Promise<any>;
}
