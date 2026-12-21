declare module 'virtual:language-packs' {
    export const baseUrl: string;
    export const manifest: Readonly<Record<string, { version: string; bytes: number; path: string }>>;
}
