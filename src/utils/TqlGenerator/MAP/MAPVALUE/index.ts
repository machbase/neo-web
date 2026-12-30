import { E_TQL_MAP } from '@/utils/TqlGenerator/MAP/types';

const MAPVALUE = (idx: number, value: string) => {
    return `${E_TQL_MAP.MAPVALUE}(${idx}, ${value})`;
};

export default MAPVALUE;
