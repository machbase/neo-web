import { useTranslation } from 'react-i18next';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
    giveStage,
    hasStage,
    listAccounts,
    listStageGrants,
    listStages,
    renameStage,
    revokeStage,
    setStageMode,
    type Stage,
    type StageChange,
    type StageGrant,
    type StagePermission,
} from '@/api/repository/stages';
import { Alert, Button, Checkbox, Dropdown, Input, Toast } from '@/design-system/components';
import { showTranslatedToast } from '@/i18n/LiveText';
import { TaggedText } from '@/i18n/TaggedText';
import { DocumentDialog } from '../library/DocumentDialog';
import dialog from '../shared/Dialog.module.scss';
import { DropStageModal } from './DropStageModal';
import { failureText, stageLabel } from './stageModel';
import { useStages } from './useStages';
import styles from './StageDialogs.module.scss';

// What is done to a stage (#1610), drawn as the mockup (neo-web-1610-시안소스/v3, stg.js: MD.sgrn, sgmd, sggv, sgrv).

/** What a dialog needs to know of its stage: it stays as it was when it was opened, whatever the list becomes under it. */
export type AskedStage = Pick<Stage, 'stage' | 'owner' | 'name' | 'folder' | 'isWritable'>;
export type StageAsk =
    | { kind: 'rename' | 'mode' | 'give' | 'drop'; stage: AskedStage }
    | { kind: 'revoke'; stage: AskedStage; grant: StageGrant; /** The account was given the other one too. */ keepsOther: boolean };

const PERMISSIONS = {
    READ: { label: 'workspace.stages.permission.read.label', hint: 'workspace.stages.give.read.hint' },
    WRITE: { label: 'workspace.stages.permission.write.label', hint: 'workspace.stages.give.write.hint' },
} as const;
export const permissionKey = (aPermission: StagePermission) => PERMISSIONS[aPermission].label;
export const modeKey = (aIsWritable: boolean) => (aIsWritable ? 'workspace.shared.stage.write.label' : 'workspace.shared.stage.read.label');

/** `isGone`: the list of stages has it no longer, by this name. */
type Failure = Extract<StageChange, { ok: false }> & { isGone?: boolean };

/** Carries a change out once at a time, and keeps why it was refused. */
const useChange = (aStage: string, aOnDone: () => void) => {
    const { recheck } = useStages();
    const [sFailure, setFailure] = useState<Failure>();
    const [sIsBusy, setIsBusy] = useState(false);
    const run = async (aWork: () => Promise<StageChange | undefined>) => {
        if (sIsBusy) return;
        setIsBusy(true);
        setFailure(undefined);
        // cancelled with its session: nothing to say
        const sResult = await aWork().catch(() => undefined);
        // whether it was dropped or renamed meanwhile is asked of the list, not read from the error's words
        const sLeft = sResult && !sResult.ok && sResult.cause === 'refused' ? await listStages().catch(() => undefined) : undefined;
        setIsBusy(false);
        if (sResult?.ok) aOnDone();
        else setFailure(sResult && { ...sResult, isGone: !!sLeft?.ok && !sLeft.data.some(({ stage }) => stage === aStage) });
    };
    /** Only as the dialog closes: the screen it is over goes with the stage. */
    const settle = () => {
        if (sFailure?.isGone) void recheck({ stage: aStage, path: '' });
    };
    return { run, failure: sFailure, isBusy: sIsBusy, settle, name: stageLabel(aStage), forget: () => setFailure(undefined) };
};

interface FrameProps {
    title: string;
    confirm: string;
    /** Nothing to carry out yet. */
    isIdle?: boolean;
    isDanger?: boolean;
    change: ReturnType<typeof useChange>;
    /** What did not happen. */
    failed: string;
    /** What to do when something else has the stage, where there is more to say than to try again. */
    busyText?: string;
    onConfirm: () => void;
    onClose: () => void;
    children: ReactNode;
    'data-testid': string;
}

const Frame = ({ title, confirm, isIdle, isDanger, change, failed, busyText, onConfirm, onClose: aOnClose, children, 'data-testid': testId }: FrameProps) => {
    const { t } = useTranslation();
    const { failure, isBusy, settle, name } = change;
    const sIsGone = !!failure?.isGone;
    const onClose = () => {
        aOnClose();
        settle();
    };
    return (
        <DocumentDialog
            title={title}
            isBusy={isBusy}
            onClose={onClose}
            className={dialog.ground}
            data-testid={testId}
            footer={
                <>
                    <Button variant="secondary" autoFocus={isDanger} className={dialog.plain} disabled={isBusy} onClick={onClose}>
                        {t('common.cancel.label')}
                    </Button>
                    {/* it lost the focus while it waited: refused, it takes it again */}
                    <Button
                        key={String(!!failure)}
                        autoFocus={!!failure && !sIsGone}
                        variant={isDanger ? 'danger' : 'primary'}
                        disabled={isIdle || sIsGone}
                        loading={isBusy}
                        onClick={onConfirm}
                        data-testid={`${testId}-confirm`}
                    >
                        {confirm}
                    </Button>
                </>
            }
        >
            {children}
            {failure ? (
                <div role="alert">
                    <Alert
                        title={failed}
                        message={
                            sIsGone
                                ? t('workspace.stages.gone.change.message', { stage: name })
                                : failure.cause === 'no-response'
                                ? t('workspace.stages.no-answer.hint')
                                : failure.cause === 'in-use'
                                  ? (busyText ?? t('workspace.stages.busy.message'))
                                  : failure.reason
                        }
                    />
                </div>
            ) : null}
        </DocumentDialog>
    );
};

interface DialogProps {
    stage: AskedStage;
    onClose: () => void;
}

const RenameModal = ({ stage: { stage, owner, name }, onClose }: DialogProps) => {
    const { t } = useTranslation();
    const { rename } = useStages();
    const [sName, setName] = useState(name);
    const [sError, setError] = useState('');
    const sField = useRef<HTMLInputElement>(null);
    useEffect(() => sField.current?.select(), []);
    const sNew = sName.trim().toUpperCase();
    const change = useChange(stage, () => {
        showTranslatedToast(Toast.success, (aT) => aT('workspace.stages.rename.success', { name: sNew }), { id: 'stage-change' });
        onClose();
        rename(stage, `${owner}.${sNew}`);
    });
    const save = () => {
        if (sNew === name) return;
        const sReason = !sNew ? 'workspace.library.name.error' : /^[A-Z]\w*$/.test(sNew) ? '' : 'workspace.shared.stage.name-format.error';
        setError(sReason);
        if (sReason) return change.forget();
        void change.run(async () => {
            // asked of the server first: what it answers to a name that is taken is only words
            const sTaken = await hasStage(sNew, owner);
            if (!sTaken.ok) return { ok: false, cause: sTaken.unanswered ? 'no-response' : 'refused', reason: sTaken.reason };
            if (!sTaken.data) return renameStage(stage, sNew);
            setError('workspace.shared.stage.name-taken.error');
        });
    };
    return (
        <Frame
            title={t('workspace.stages.rename.title')}
            confirm={t('workspace.stages.mode.change.label')}
            isIdle={sNew === name}
            change={change}
            failed={t('workspace.stages.rename.error')}
            busyText={t('workspace.stages.drop.in-use.message')}
            onConfirm={save}
            onClose={onClose}
            data-testid="stage-rename-modal"
        >
            <Input
                ref={sField}
                className={styles.field}
                label={t('common.name.label')}
                fullWidth
                autoFocus
                autoComplete="off"
                spellCheck={false}
                maxLength={40}
                value={sName}
                error={sError ? t(sError) : undefined}
                onChange={(aEvent) => {
                    setName(aEvent.target.value);
                    setError('');
                }}
                onKeyDown={(aEvent) => aEvent.key === 'Enter' && !aEvent.nativeEvent.isComposing && save()}
                data-testid="stage-rename-name"
            />
            <p>
                <TaggedText
                    i18nKey="workspace.stages.rename.address.body"
                    values={{ old: `@${stage}/`, new: `@${owner}.${sNew && sNew !== name ? sNew : t('workspace.stages.rename.new-name.placeholder')}/` }}
                    components={{ old: <code />, new: <code />, b: <b /> }}
                />
            </p>
            <p>{t('workspace.stages.rename.stays.body')}</p>
        </Frame>
    );
};

/** What was given on the stage as the dialog opens; undefined while it is read, or when it could not be. */
const useGrants = (aStage: string) => {
    const [sGrants, setGrants] = useState<readonly StageGrant[]>();
    useEffect(() => {
        let sIsLive = true;
        void listStageGrants(aStage)
            .then((aResult) => sIsLive && aResult.ok && setGrants(aResult.data))
            .catch(() => undefined);
        return () => {
            sIsLive = false;
        };
    }, [aStage]);
    return sGrants;
};

const MODES = [
    { isWritable: false, hint: 'workspace.stages.mode.read.hint' },
    { isWritable: true, hint: 'workspace.stages.mode.write.hint' },
];

const ModeModal = ({ stage: { stage, isWritable }, onClose }: DialogProps) => {
    const { t } = useTranslation();
    const { reload } = useStages();
    const sId = useId();
    const [sPicked, setPicked] = useState(isWritable);
    const sWriters = useGrants(stage)?.filter(({ permission }) => permission === 'WRITE').length;
    const change = useChange(stage, () => {
        showTranslatedToast(Toast.success, (aT) => aT('workspace.stages.mode.success', { mode: aT(modeKey(sPicked)) }), { id: 'stage-change' });
        onClose();
        void reload();
    });
    return (
        <Frame
            title={t('workspace.stages.mode.title')}
            confirm={t('workspace.stages.mode.change.label')}
            isIdle={sPicked === isWritable}
            change={change}
            failed={t('workspace.stages.mode.error')}
            onConfirm={() => void change.run(() => setStageMode(stage, sPicked))}
            onClose={onClose}
            data-testid="stage-mode-modal"
        >
            <p>
                <b>{stageLabel(stage)}</b>
            </p>
            <div className={styles.choices} role="radiogroup" aria-label={t('workspace.stages.info.mode.label')}>
                {MODES.map(({ isWritable: aIsWritable, hint }) => (
                    <label key={hint} className={styles.choice}>
                        <input
                            type="radio"
                            name={`${sId}-mode`}
                            autoFocus={aIsWritable === isWritable}
                            checked={sPicked === aIsWritable}
                            onChange={() => {
                                setPicked(aIsWritable);
                                change.forget();
                            }}
                            data-testid={`stage-mode-${aIsWritable ? 'write' : 'read'}`}
                        />
                        <span>
                            <b>
                                {t(modeKey(aIsWritable))}
                                {aIsWritable === isWritable ? <small>{t('workspace.stages.mode.current.label')}</small> : null}
                            </b>
                            <em>{t(hint)}</em>
                        </span>
                    </label>
                ))}
            </div>
            {sWriters && sPicked !== isWritable ? <p>{t(sPicked ? 'workspace.stages.mode.back.body' : 'workspace.stages.mode.kept.body', { count: sWriters })}</p> : null}
        </Frame>
    );
};

const GiveModal = ({ stage: { stage, owner, isWritable }, onClose }: DialogProps) => {
    const { t } = useTranslation();
    const { regrant } = useStages();
    const sId = useId();
    const sGrants = useGrants(stage);
    const [sAccounts, setAccounts] = useState<Awaited<ReturnType<typeof listAccounts>>>();
    const [sAccount, setAccount] = useState('');
    const [sPicked, setPicked] = useState<readonly StagePermission[]>([]);
    useEffect(() => {
        let sIsLive = true;
        void listAccounts()
            .then((aResult) => sIsLive && setAccounts(aResult))
            .catch(() => undefined);
        return () => {
            sIsLive = false;
        };
    }, []);
    const isGiven = (aPermission: StagePermission) => !!sGrants?.some(({ grantee, permission }) => grantee === sAccount && permission === aPermission);
    const isBarred = (aPermission: StagePermission) => aPermission === 'WRITE' && !isWritable;
    const sGiving = sPicked.filter((aOne) => !isGiven(aOne) && !isBarred(aOne));
    const change = useChange(stage, () => {
        showTranslatedToast(
            Toast.success,
            (aT) => aT('workspace.stages.give.success', { account: sAccount, permissions: sGiving.map((aOne) => aT(permissionKey(aOne))).join(', ') }),
            { id: 'stage-change' },
        );
        onClose();
        regrant(stage);
    });
    return (
        <Frame
            title={t('workspace.stages.give.label')}
            confirm={t('workspace.stages.give.label')}
            isIdle={!sAccount || !sGiving.length}
            change={change}
            failed={t('workspace.stages.give.error')}
            onConfirm={() => void change.run(() => giveStage(stage, sAccount, sGiving))}
            onClose={onClose}
            data-testid="stage-give-modal"
        >
            <p>
                <TaggedText i18nKey="workspace.stages.give.scope.body" values={{ stage: stageLabel(stage) }} components={{ name: <b /> }} />
            </p>
            {/* SYS and the owner need none */}
            <Dropdown.Root
                className={styles.field}
                label={t('workspace.stages.grants.account.label')}
                fullWidth
                placeholder={t('workspace.stages.give.account.placeholder')}
                options={sAccounts?.ok ? sAccounts.data.filter((aName) => aName !== 'SYS' && aName !== owner).map((aName) => ({ value: aName, label: aName })) : []}
                value={sAccount}
                onChange={(aName) => {
                    setAccount(aName);
                    change.forget();
                }}
            >
                <Dropdown.Trigger data-testid="stage-give-account" />
                <Dropdown.Menu>
                    <Dropdown.List />
                </Dropdown.Menu>
            </Dropdown.Root>
            {sAccounts && !sAccounts.ok ? (
                <div role="alert">
                    <Alert title={t('workspace.stages.give.accounts.error')} message={failureText(sAccounts, t)} />
                </div>
            ) : null}
            <div className={styles.choices} role="group" aria-label={t('workspace.stages.give.group.aria-label')}>
                {(['READ', 'WRITE'] as const).map((aOne) => {
                    const sIsGiven = isGiven(aOne);
                    const sIsBarred = !sIsGiven && isBarred(aOne);
                    return (
                        <Checkbox
                            key={aOne}
                            id={`${sId}-${aOne}`}
                            className={`${styles.choice} ${styles.check}`}
                            disabled={sIsGiven || sIsBarred}
                            checked={sIsGiven || sGiving.includes(aOne)}
                            onChange={(aEvent) => {
                                const sIsOn = aEvent.target.checked;
                                setPicked((aPicked) => (['READ', 'WRITE'] as const).filter((aEach) => (aEach === aOne ? sIsOn : aPicked.includes(aEach))));
                                change.forget();
                            }}
                            data-testid={`stage-give-${aOne.toLowerCase()}`}
                            label={
                                <span>
                                    <b>
                                        {t(permissionKey(aOne))}
                                        {sIsGiven ? <small>{t('workspace.stages.give.already.label')}</small> : null}
                                    </b>
                                    <em>{t(sIsBarred ? 'workspace.stages.give.read-only.hint' : PERMISSIONS[aOne].hint)}</em>
                                </span>
                            }
                        />
                    );
                })}
            </div>
        </Frame>
    );
};

const RevokeModal = ({ stage: { stage }, grant: { grantee, permission }, keepsOther, onClose }: DialogProps & { grant: StageGrant; keepsOther: boolean }) => {
    const { t } = useTranslation();
    const { regrant } = useStages();
    const sIsRead = permission === 'READ';
    const change = useChange(stage, () => {
        showTranslatedToast(Toast.success, (aT) => aT('workspace.stages.revoke.success', { account: grantee, permission: aT(permissionKey(permission)) }), {
            id: 'stage-change',
        });
        onClose();
        regrant(stage);
    });
    const sLeft = !keepsOther
        ? 'workspace.stages.revoke.none-left.body'
        : sIsRead
          ? 'workspace.stages.revoke.write-stays.body'
          : 'workspace.stages.revoke.read-stays.body';
    return (
        <Frame
            title={t(sIsRead ? 'workspace.stages.revoke.read.title' : 'workspace.stages.revoke.write.title')}
            confirm={t('workspace.stages.revoke.label')}
            isDanger
            change={change}
            failed={t('workspace.stages.revoke.error')}
            onConfirm={() => void change.run(() => revokeStage(stage, grantee, permission))}
            onClose={onClose}
            data-testid="stage-revoke-modal"
        >
            <p>
                <TaggedText
                    i18nKey={sIsRead ? 'workspace.stages.revoke.read.body' : 'workspace.stages.revoke.write.body'}
                    values={{ account: grantee, stage: stageLabel(stage) }}
                    components={{ account: <b />, name: <b /> }}
                />
            </p>
            <p>
                {t(sIsRead ? 'workspace.stages.revoke.read-effect.body' : 'workspace.stages.revoke.write-effect.body')} {t(sLeft)}
            </p>
        </Frame>
    );
};

export const StageDialog = ({ ask, onClose }: { ask: StageAsk; onClose: () => void }) => {
    const { kind, stage } = ask;
    if (kind === 'rename') return <RenameModal stage={stage} onClose={onClose} />;
    if (kind === 'mode') return <ModeModal stage={stage} onClose={onClose} />;
    if (kind === 'give') return <GiveModal stage={stage} onClose={onClose} />;
    if (kind === 'revoke') return <RevokeModal stage={stage} grant={ask.grant} keepsOther={ask.keepsOther} onClose={onClose} />;
    return <DropStageModal pStage={stage} pOnClose={onClose} />;
};
