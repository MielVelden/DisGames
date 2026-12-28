import { JobModule } from "../interfaces/application/Job";
import { EnvConfigEnum } from "../interfaces/enums/application/EnvConfigEnum";
import BackupService from "../services/application/BackupService";
import { getConfigValue } from "../utils/application/Config";

export default {
    id: 'check-backup',
    name: 'Check Backup',
    description: 'Warns when there is no recent database backup',
    isEnabled: true,
    // Three hours after the backup, so one missed night is already older than the limit
    cronExpression: '0 0 6 * * *',

    handler: async (progress): Promise<void> => {
        if (getConfigValue(EnvConfigEnum.BACKUP_DIR))
            await BackupService.assertRecentBackupAsync();

        progress(1, 1, 'Backup check completed');
    }
} as JobModule;
