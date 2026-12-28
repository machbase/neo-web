import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { RecoilRoot } from 'recoil';
import { gCatalogAll, gCatalogStatus, gServerVersion } from '@/recoil/appStore';
import { computeEligibility, pkgVersionId, type PkgVersionInfo } from '@/utils/version/utils';
import i18n from '@/i18n';
import { planPackageChange, planStateFromCatalog } from './pkgPlan';
import { PkgVersionMenu } from './PkgVersionMenu';

const renderMenu = (versions: PkgVersionInfo[]) => {
    const server = '8.5.1';
    const card = {
        name: 'neo-pkg-example',
        latest_version: versions[0].version,
        published_at: '',
        github: {
            organization: 'machbase', repo: 'example', full_name: 'machbase/example', description: '',
            default_branch: 'main', forks_count: 0, language: '', stargazers_count: 0, license: null,
        },
        versions,
    };
    const onPick = jest.fn();
    render(
        <RecoilRoot initializeState={({ set }) => {
            set(gCatalogAll, [card]);
            set(gServerVersion, server);
            set(gCatalogStatus, { mode: 'online' });
        }}>
            <PkgVersionMenu isOpen position={{ x: 0, y: 0 }} mode="install" serverVersion={server}
                card={card} rows={computeEligibility(card.versions, server).rows} onPick={onPick} onClose={jest.fn()} />
        </RecoilRoot>
    );
    return { card, onPick };
};

it('translates the selected version and sends its original tag and plan only after confirmation', async () => {
    const ref = 'v1.0.6-dev';
    const version = pkgVersionId(ref);
    const { card, onPick } = renderMenu([{ version, minServer: '8.5.0', origin: { from: 'local', ref } }]);
    fireEvent.click(screen.getByRole('button', { name: /^1\.0\.6-dev/ }));
    expect(onPick).not.toHaveBeenCalled();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('기본')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '1.0.6-dev 설치' }));
        expect(onPick).toHaveBeenCalledWith({ kind: 'install', name: card.name, version });
        const plan = planPackageChange(planStateFromCatalog([card], '8.5.1', 'online'), onPick.mock.calls[0][0]);
        expect(plan.steps[0]).toMatchObject({ to: version, origin: { from: 'local', ref } });
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('translates the development badge without touching the version tag', async () => {
    localStorage.setItem('experimentMode', 'true');
    try {
        const { onPick } = renderMenu([{ version: '1.0.0-dev', origin: { from: 'hub', ref: 'v1.0.0-dev' }, minServer: '8.0.0' }]);
        for (const [lang, badge] of Object.entries({ en: 'DEV', ko: '개발', ja: '開発', zh: '开发' })) {
            await act(async () => { await i18n.changeLanguage(lang); });
            expect(screen.getByText(badge)).toBeInTheDocument();
            expect(document.querySelector('.pkg-version-menu-ver')).toHaveTextContent(/^1\.0\.0-dev$/);
        }
        expect(onPick).not.toHaveBeenCalled();
    } finally {
        localStorage.removeItem('experimentMode');
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('announces the version checks in the active language without changing the selected plan', async () => {
    const { onPick } = renderMenu([
        { version: '1.2.0', origin: { from: 'hub', ref: 'v1.2.0' }, minServer: '9.0.0' },
        { version: '1.1.0', origin: { from: 'hub', ref: 'v1.1.0' }, minServer: '8.0.0', neoDependencies: { 'neo-pkg-missing': '^1.2.0' } },
        { version: '1.0.0', origin: { from: 'hub', ref: 'v1.0.0' }, minServer: '8.0.0' },
    ]);
    const rows = [/^1\.2\.0/, /^1\.1\.0/, /^1\.0\.0/].map(name => screen.getByRole('button', { name }));
    try {
        for (const [lang, labels] of Object.entries({
            ko: ['설치 조건 미충족', '의존성 문제', '설치 조건 충족'],
            ja: ['インストール要件を満たしていません', '依存関係に問題があります', 'インストール要件を満たしています'],
            zh: ['不满足安装条件', '依赖关系异常', '满足安装条件'],
            en: ['Requirements not met', 'Dependency issue', 'Requirements met'],
        })) {
            await act(async () => { await i18n.changeLanguage(lang); });
            rows.forEach((row, index) => expect(row).toHaveAccessibleName(new RegExp(labels[index] + '$')));
        }
        expect(onPick).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Install 1.0.0' }));
        expect(onPick).toHaveBeenCalledWith({ kind: 'install', name: 'neo-pkg-example', version: '1.0.0' });
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
