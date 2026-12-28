import { E_TQL_MAP } from '@/utils/TqlGenerator/MAP/types';

const POPVALUE = (idx: number | number[]) => {
    return `${E_TQL_MAP.POPVALUE}(${idx})`;
};

export default POPVALUE;
