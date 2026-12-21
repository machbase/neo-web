import i18n from '@/i18n';
import { validateHierarchyDocument, type HierarchyDocument } from '@/api/repository/tagHierarchy';
import { localizeValidation } from './localizeValidation';

test('translates serialized issues with the original names even after the draft changes', async () => {
    const document: HierarchyDocument = { column: 'ASSET', schema: ['country', 'CITY', 'city'], tree: [{ key: 'country', value: 'Plant "A"', children: [] }, { key: 'country', value: 'Plant "A"', children: [] }] };
    const issues = validateHierarchyDocument(document);
    document.schema[2] = 'newName';
    document.tree.length = 0;
    try {
        await i18n.changeLanguage('ko');
        const messages = issues.map(issue => localizeValidation(JSON.parse(JSON.stringify(issue)), i18n.t));
        expect(messages).toContain('계층 키 "city"이(가) 중복되었습니다.');
        expect(messages).toContain('키 "country" 아래에 같은 단계의 노드 "Plant "A""이(가) 중복되었습니다.');
    } finally {
        await i18n.changeLanguage('en');
    }
});
