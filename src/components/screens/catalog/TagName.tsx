import styles from './Catalog.module.scss';

/** A tag's name behind the colour of its line. */
export const TagName = ({ name, color }: { name: string; color: string }) => (
    <span className={styles.tagName} title={name}>
        <i style={{ background: color }} />
        <span>{name}</span>
    </span>
);
