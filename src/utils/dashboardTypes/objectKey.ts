export const CheckObjectKey = (data: object, key: string): boolean => {
    if (!data) return false;
    return Object.prototype.hasOwnProperty?.call(data, key);
};
