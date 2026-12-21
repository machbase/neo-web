export const backupSyntax = `# Full backup
BACKUP [ DATABASE | TABLE table_name ]  INTO [ DISK ] = 'path/backup_name';
time_duration = FROM start_time TO end_time

# Incremental backup
BACKUP [ DATABASE | TABLE table_name ] AFTER 'previous_backup_dir' INTO [ DISK ] = 'path/backup_name';

# Duration backup
BACKUP [ DATABASE | TABLE table_name ]  [ time_duration ] INTO [ DISK ] = 'path/backup_name';`;

export const exampleBackup = `-- Full backup backup
BACKUP DATABASE INTO DISK = 'backup_dir_name';

-- Incremental backup
BACKUP DATABASE AFTER 'previous_backup_dir' INTO DISK = 'path/backup_name';

-- Time range backup
BACKUP DATABASE FROM TO_DATE('2015-07-14 00:00:00','YYYY-MM-DD HH24:MI:SS')
                TO TO_DATE('2015-07-14 23:59:59','YYYY-MM-DD HH24:MI:SS')
                INTO DISK = '/home/machbase/backup_20150714'`;

export const explainRestoreCmd = 'Restore: machbase-neo restore --data <home> <backup_dir>';
