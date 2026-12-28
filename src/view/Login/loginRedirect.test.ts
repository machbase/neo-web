import { consumeViewPath, readViewPath } from './loginRedirect';

// F-48: a broken stored 'view' threw inside sign-in, leaving the login form on screen.
describe('readViewPath', () => {
    it('reads the path the app writes', () => {
        expect(readViewPath(JSON.stringify({ path: '/view/a/b.dsh' }))).toBe('/view/a/b.dsh');
    });
    it.each([null, '{bad json', 'null', '{}', '{"path":1}', '{"path":""}', '"x"'])('nothing to follow for %p', (aStored) => {
        expect(readViewPath(aStored)).toBeNull();
    });
});

it.each([true, false])('consumes the per-tab redirect before the legacy fallback, once (%p)', perTab => {
    localStorage.setItem('view', JSON.stringify({ path: '/view/old' }));
    if (perTab) sessionStorage.setItem('view', JSON.stringify({ path: '/view/x%252Fy?x#y' }));
    expect(consumeViewPath()).toBe(perTab ? '/view/x%252Fy?x#y' : '/view/old');
    expect(consumeViewPath()).toBeNull();
});
