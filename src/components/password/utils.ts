export type PasswordIssue = 'confirm' | 'minimum' | 'maximum' | 'semicolon';

export const checkPwdPolicy = (aNew: string, aConf: string): PasswordIssue | undefined => {
    if (aNew.toUpperCase() !== aConf.toUpperCase()) return 'confirm';
    if (aNew.length < 1) return 'minimum';
    if (aNew.length > 256) return 'maximum';
    if (aNew.includes(';')) return 'semicolon';
    return undefined;
};

export const parsePwd = (aPwd: string) => {
    return aPwd.replaceAll('\\', '\\\\').replaceAll("'", `\\'`);
};
