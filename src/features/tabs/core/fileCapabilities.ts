export const EDITABLE_TEXT_EXTENSIONS = [
    'sql', 'tql', 'json', 'csv', 'md', 'txt', 'html', 'css', 'js',
] as const;
export const STRUCTURED_FILE_EXTENSIONS = ['wrk', 'dsh', 'taz'] as const;
export const EDITABLE_FILE_EXTENSIONS = [
    ...EDITABLE_TEXT_EXTENSIONS, ...STRUCTURED_FILE_EXTENSIONS,
] as const;

export type EditableTextKind = (typeof EDITABLE_TEXT_EXTENSIONS)[number];
type EditableExtension = (typeof EDITABLE_FILE_EXTENSIONS)[number];

// Keep the local picker order independent of the editor language order.
export const LOCAL_UPLOAD_EXTENSIONS = [
    '.wrk', '.taz', '.dsh', '.sql', '.tql', '.json', '.csv', '.md', '.txt',
] as const satisfies readonly `.${EditableExtension}`[];

export const SERVER_SUPPORTED_EXTENSIONS = [
    'sql', 'tql', 'taz', 'wrk', 'dsh', 'json', 'csv', 'md', 'markdown', 'txt', 'html', 'htm', 'css', 'js', 'mjs',
    'png', 'apng', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'avif', 'bmp', 'ico', 'tiff', 'sh', 'py', 'ipynb',
] as const;
type ServerExtension = (typeof SERVER_SUPPORTED_EXTENSIONS)[number];

export const DISPLAY_IMAGE_EXTENSIONS = [
    'jpg', 'jpeg', 'png', 'gif', 'svg', 'webp', 'bmp', 'ico',
] as const satisfies readonly ServerExtension[];
export type ImageExtension = (typeof DISPLAY_IMAGE_EXTENSIONS)[number];

// SVG is displayed as an image but downloaded as text.
export const URL_BINARY_EXTENSIONS = [
    'png', 'apng', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'tiff',
] as const satisfies readonly ServerExtension[];
export const URL_JSON_EXTENSIONS = [
    'dsh', 'taz', 'wrk', 'json', 'ipynb',
] as const satisfies readonly ServerExtension[];

export function kindFromFileName(name: string): EditableExtension | 'image' | 'unknown' {
    const dot = name.lastIndexOf('.');
    if (dot === -1) return 'unknown';
    const extension = name.slice(dot + 1).toLowerCase();
    const editable = EDITABLE_FILE_EXTENSIONS.find(kind => kind === extension);
    if (editable) return editable;
    return DISPLAY_IMAGE_EXTENSIONS.some(kind => kind === extension) ? 'image' : 'unknown';
}
