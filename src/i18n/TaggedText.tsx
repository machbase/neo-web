import { Fragment, cloneElement, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

type LiteralValue = string | number | null | undefined;

type SingleTagProps = {
    i18nKey: string;
    tag: string;
    value: LiteralValue;
    placeholder?: string;
    element: ReactElement;
    values?: never;
    components?: never;
};

type MultiTagProps = {
    i18nKey: string;
    values: Record<string, LiteralValue>;
    components: Record<string, ReactElement>;
    tag?: never;
    value?: never;
    placeholder?: never;
    element?: never;
};

export type TaggedTextProps = SingleTagProps | MultiTagProps;

const TOKEN_PATTERN = /\{\{[ \t]*([^{}\r\n]+?)[ \t]*\}\}/g;

function renderLiteralTokens(text: string, values: Record<string, LiteralValue>): ReactNode {
    const parts: ReactNode[] = [];
    let lastIndex = 0;
    let index = 0;
    for (const match of text.matchAll(TOKEN_PATTERN)) {
        const key = match[1];
        if (!Object.prototype.hasOwnProperty.call(values, key)) continue;
        const start = match.index ?? 0;
        if (start > lastIndex) parts.push(text.slice(lastIndex, start));
        const raw = values[key];
        parts.push(<Fragment key={`v-${index++}`}>{raw == null ? '' : String(raw)}</Fragment>);
        lastIndex = start + match[0].length;
    }
    if (lastIndex === 0) return text;
    if (lastIndex < text.length) parts.push(text.slice(lastIndex));
    return parts;
}

function escapeRegExp(value: string) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Renders a translated sentence containing tagged literal values (e.g. `<1>"{{name}}"</1>` or
 * `<name>{{name}}</name> at <version>{{version}}</version>`) without letting react-i18next `<Trans>`
 * re-interpolate `{{...}}` tokens inside user data. Supports optional whitespace inside template
 * placeholders (`{{ name }}`) matching schema.ts.
 */
export function TaggedText(props: TaggedTextProps) {
    const { t } = useTranslation();
    const raw = t(props.i18nKey, { skipInterpolation: true });
    const values: Record<string, LiteralValue> = props.values ?? { [props.placeholder ?? 'name']: props.value };
    const components: Record<string, ReactElement> = props.components ?? { [props.tag]: props.element };
    const tagNames = Object.keys(components);
    if (tagNames.length === 0) return <>{renderLiteralTokens(raw, values)}</>;

    const tagPattern = new RegExp(`<(${tagNames.map(escapeRegExp).join('|')})>([\\s\\S]*?)</\\1>`, 'g');
    const nodes: ReactNode[] = [];
    let lastIndex = 0;
    let partIndex = 0;
    for (const match of raw.matchAll(tagPattern)) {
        const start = match.index ?? 0;
        if (start > lastIndex) {
            nodes.push(<Fragment key={`t-${partIndex++}`}>{renderLiteralTokens(raw.slice(lastIndex, start), values)}</Fragment>);
        }
        const tag = match[1];
        const inner = match[2];
        nodes.push(cloneElement(components[tag], { key: `c-${partIndex++}` }, renderLiteralTokens(inner, values)));
        lastIndex = start + match[0].length;
    }
    if (lastIndex < raw.length) {
        nodes.push(<Fragment key={`t-${partIndex++}`}>{renderLiteralTokens(raw.slice(lastIndex), values)}</Fragment>);
    }
    return <>{nodes}</>;
}
