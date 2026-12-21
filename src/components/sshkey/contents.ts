export const GEN_SSH_KEY = {
    no2_content_1: `ssh-keygen -t ecdsa -b 256 -C "<comment>"`,
    no2_content_2: 'ssh-keygen -t rsa -C "<comment>"',
    no3_content: `Generating public/private rsa key pair.\nEnter file in which to save the key (/home/user/.ssh/id_rsa):`,
    no5_content: 'Enter passphrase (empty for no passphrase):\nEnter same passphrase again:',
};

export const EXEC_SSH_KEY = {
    content: `ssh -p 5652 sys@127.0.0.1 'select * from example order by time desc limit 5'`,
    table: {
        columns: ['ROWNUM', 'NAME', 'TIME(UTC)', 'VALUE'],
        rows: [
            [1, 'wave.sin', '2024-06-12 11:46:46', '0.406479'],
            [2, 'wave.cos', '2024-06-12 11:46:46', '0.913660'],
            [3, 'wave.sin', '2024-06-12 11:46:45', '-0.000281'],
            [4, 'wave.cos', '2024-06-12 11:46:45', '1.000000'],
            [5, 'wave.cos', '2024-06-12 11:46:44', '0.913431'],
        ],
    },
};
