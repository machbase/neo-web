import { act, fireEvent, render, screen } from '@testing-library/react';
import { createStage, hasStage } from '@/api/repository/stages';
import { StageModal } from './StageModal';

jest.mock('@/api/repository/stages', () => ({ createStage: jest.fn(), hasStage: jest.fn() }));
const mockCreate = createStage as jest.Mock;

const register = async () => {
    render(<StageModal pOnClose={jest.fn()} pOnDone={jest.fn()} />);
    fireEvent.change(screen.getByTestId('stage-register-name'), { target: { value: 'nope' } });
    fireEvent.change(screen.getByTestId('stage-register-folder'), { target: { value: '/data/nope' } });
    await act(async () => void fireEvent.click(screen.getByTestId('stage-register-confirm')));
};
beforeEach(() => (hasStage as jest.Mock).mockResolvedValue({ ok: true, data: false }));

it('tells what to check when a stage was refused, over what the server said', async () => {
    mockCreate.mockResolvedValue({ ok: false, reason: 'MACHCLI-ERR-2848, ACCESS_DENIED' });
    await register();
    expect(screen.getByRole('alert')).toHaveTextContent(/The stage was not registered\.Check that the server has the \/data\/nope folder .*register stages\.MACHCLI-ERR-2848, ACCESS_DENIED$/);
    expect(screen.getByText('MACHCLI-ERR-2848, ACCESS_DENIED').tagName).toBe('SMALL');
});

it('does not send anyone to the folder when the server did not answer', async () => {
    mockCreate.mockResolvedValue({ ok: false, reason: 'The server did not answer.', unanswered: true });
    await register();
    expect(screen.getByRole('alert')).toHaveTextContent(/The stage was not registered\.The server is not answering\. Check the connection, then try again\.$/);
});

it('asks for a name no stage of the account has, and registers it in capitals, read only', async () => {
    const onDone = jest.fn();
    const press = () => act(async () => void fireEvent.click(screen.getByTestId('stage-register-confirm')));
    mockCreate.mockReset().mockResolvedValue({ ok: true, data: undefined });
    (hasStage as jest.Mock).mockResolvedValueOnce({ ok: true, data: true });
    render(<StageModal pOnClose={jest.fn()} pOnDone={onDone} />);
    await press();
    expect(screen.getByText('Enter a name.')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('stage-register-name'), { target: { value: 'lab' } });
    fireEvent.change(screen.getByTestId('stage-register-folder'), { target: { value: '/data/lab' } });
    await press();
    expect(screen.getByText('There is a stage with this name.')).toBeInTheDocument();
    expect(mockCreate).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('stage-register-comment'), { target: { value: ' Lab runs ' } });
    await press();
    expect(mockCreate).toHaveBeenCalledWith('LAB', '/data/lab', false, 'Lab runs');
    expect(onDone).toHaveBeenCalled();
});
