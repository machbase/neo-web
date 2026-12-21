import { useCallback } from 'react';
import { useRecoilTransaction_UNSTABLE, type TransactionInterface_UNSTABLE } from 'recoil';

type Atoms = Pick<TransactionInterface_UNSTABLE, 'get' | 'set'>;

// Recoil 0.7은 트랜잭션의 반환값을 버리므로 같은 호출 안에서 결과를 받는다.
export function useAtomTransaction() {
    const transact = useRecoilTransaction_UNSTABLE(atoms => (run: (atoms: Atoms) => void) => run(atoms), []);
    return useCallback(<T>(command: (atoms: Atoms) => T): T => {
        let result!: T;
        transact(atoms => { result = command(atoms); });
        return result;
    }, [transact]);
}
