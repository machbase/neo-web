// Check if a value is a displayable number (not undefined, null, empty string, or NaN)
// Also handles locale-formatted numbers with commas (e.g. "5,295")
export const isNumericValue = (value: any): boolean => {
    if (value === undefined || value === null || value === '') return false;
    if (typeof value === 'number') return isFinite(value);
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed === '') return false;
        // Strip commas for locale-formatted numbers (e.g. "1,234,567.89")
        const stripped = trimmed.replace(/,/g, '');
        return stripped !== '' && isFinite(Number(stripped));
    }
    return false;
};
