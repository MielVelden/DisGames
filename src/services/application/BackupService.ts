import { spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { pipeline } from "stream/promises";
import { createGzip } from "zlib";
import { EnvConfigEnum } from "../../interfaces/enums/application/EnvConfigEnum";
import { getConfigValue } from "../../utils/application/Config";
import Logger from "../../utils/application/Logger";
import { Service } from "../../interfaces/application/Service";
import { registerService } from "../../utils/container/Container";

const MARKER_FILE = '.backup-target';
const FILE_PREFIX = 'disgames-';
const FILE_SUFFIX = '.sql.gz';
const RETENTION_COUNT = 14;
const MAX_BACKUP_AGE_HOURS = 26;
const BACKUP_FILE_PATTERN = /^disgames-[\d-]+T[\d-]+Z\.sql\.gz$/;

export class BackupService extends Service {
    private isRunning = false;

    public async initAsync(): Promise<void> {}

    public async createBackupAsync(): Promise<string | null> {
        if (this.isRunning)
            return null;

        this.isRunning = true;
        try {
            const directory = path.resolve(getConfigValue(EnvConfigEnum.BACKUP_DIR));
            this.assertBackupTarget(directory);

            const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
            const filePath = path.join(directory, `${FILE_PREFIX}${timestamp}${FILE_SUFFIX}`);
            const partialPath = `${filePath}.partial`;

            try {
                await this.dumpToFileAsync(partialPath);
                await fs.promises.rename(partialPath, filePath);
            } catch (error) {
                await fs.promises.rm(partialPath, { force: true });
                throw error;
            }

            await this.removeOldBackupsAsync(directory);
            return filePath;
        } finally {
            this.isRunning = false;
        }
    }

    public async assertRecentBackupAsync(): Promise<void> {
        const directory = path.resolve(getConfigValue(EnvConfigEnum.BACKUP_DIR));
        this.assertBackupTarget(directory);

        const latest = (await this.getBackupFilesAsync(directory)).pop();
        const modifiedAt = latest ? (await fs.promises.stat(path.join(directory, latest))).mtimeMs : 0;
        if (Date.now() - modifiedAt > MAX_BACKUP_AGE_HOURS * 60 * 60 * 1000)
            throw new Error(`No database backup in the last ${MAX_BACKUP_AGE_HOURS} hours in '${directory}'.`);
    }

    // Oldest first, because the timestamps in the names sort chronologically
    private async getBackupFilesAsync(directory: string): Promise<string[]> {
        const files = await fs.promises.readdir(directory);
        return files.filter(file => BACKUP_FILE_PATTERN.test(file)).sort();
    }

    // Without this check an unmounted drive would silently fill the disk underneath the mount point
    private assertBackupTarget(directory: string): void {
        if (!fs.existsSync(path.join(directory, MARKER_FILE)))
            throw new Error(`Backup target '${directory}' has no '${MARKER_FILE}' file. Check that the drive is mounted, then create the file in the backup folder.`);
    }

    private async dumpToFileAsync(filePath: string): Promise<void> {
        const url = new URL(getConfigValue(EnvConfigEnum.DATABASE_URL));

        const dump = spawn('mariadb-dump', [
            `--host=${url.hostname}`,
            `--port=${url.port || '3306'}`,
            `--user=${decodeURIComponent(url.username)}`,
            '--protocol=tcp',
            // A consistent InnoDB snapshot, so reads and writes continue during the dump
            '--single-transaction',
            '--skip-lock-tables',
            '--quick',
            '--routines',
            '--triggers',
            '--events',
            '--hex-blob',
            '--default-character-set=utf8mb4',
            url.pathname.slice(1),
        ], {
            // Passed through the environment so it does not show up in the process list
            env: { ...process.env, MYSQL_PWD: decodeURIComponent(url.password) },
            stdio: ['ignore', 'pipe', 'pipe'],
        });

        let errorOutput = '';
        dump.stderr.on('data', (chunk: Buffer) => errorOutput = (errorOutput + chunk.toString()).slice(-2000));

        const exited = new Promise<number | null>((resolve, reject) => {
            dump.on('error', reject);
            dump.on('close', resolve);
        });

        const [exitCode] = await Promise.all([
            exited,
            pipeline(dump.stdout, createGzip(), fs.createWriteStream(filePath, { mode: 0o600 })),
        ]).catch(error => {
            dump.kill();
            throw error;
        });

        if (exitCode !== 0)
            throw new Error(`mariadb-dump exited with code ${exitCode}: ${errorOutput.trim()}`);
    }

    private async removeOldBackupsAsync(directory: string): Promise<void> {
        const expired = (await this.getBackupFilesAsync(directory)).slice(0, -RETENTION_COUNT);

        for (const file of expired) {
            await fs.promises.rm(path.join(directory, file), { force: true });
            Logger.logDebug(`Deleted old backup: ${file}`);
        }
    }
}

const backupService = new BackupService();
registerService(backupService);
export default backupService;
