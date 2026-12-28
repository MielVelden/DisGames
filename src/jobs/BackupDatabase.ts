import { JobModule } from "../interfaces/application/Job";
import { EnvConfigEnum } from "../interfaces/enums/application/EnvConfigEnum";
import BackupService from "../services/application/BackupService";
import { getConfigValue } from "../utils/application/Config";
import Logger from "../utils/application/Logger";

export default {
    id: 'backup-database',
    name: 'Backup Database',
    description: 'Writes a compressed database dump to the backup folder',
    isEnabled: true,
    cronExpression: '0 0 3 * * *',

    handler: async (progress): Promise<void> => {
        if (!getConfigValue(EnvConfigEnum.BACKUP_DIR)) {
            progress(1, 1, 'Backups are disabled');
            return;
        }

        const filePath = await BackupService.createBackupAsync();
        if (filePath)
            Logger.logInfo(`Database backup written to ${filePath}`, {
                sendToDiscord: true
            });

        progress(1, 1, filePath ? 'Backup completed' : 'Backup already running');
    }
} as JobModule;
