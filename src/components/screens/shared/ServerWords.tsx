import styles from './Shared.module.scss';

/** What the server itself said, small under the sentence that tells what can be done about it. */
export const ServerWords = ({ children }: { children?: string }) => (children ? <small className={styles.serverWords}>{children}</small> : null);
