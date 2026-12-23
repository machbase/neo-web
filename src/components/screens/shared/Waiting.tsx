import styles from './Waiting.module.scss';

/** The lines of a content on its way (#1610). `className` keeps them off the edges of what they stand in. */
export const Waiting = ({ label, className }: { label: string; className?: string }) => (
    <div className={className ? `${styles.waiting} ${className}` : styles.waiting} role="status" aria-label={label}>
        {[38, 62, 30, 54, 46, 26].map((aWidth) => (
            <i key={aWidth} style={{ width: `${aWidth}%` }} />
        ))}
    </div>
);
