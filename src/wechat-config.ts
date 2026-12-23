import fs from "node:fs/promises";
import path from "node:path";
import { configDir } from "@wenyan-md/core/wrapper";

export interface WechatAccount {
    appId: string;
    appSecret: string;
    alias?: string;
}

export interface WenyanConfig {
    filePath?: string;
    port?: number;
    server?: string;
    apiKey?: string;
    apiKeyFile?: string;
    accounts: WechatAccount[];
}

export const defaultCredentialFile = path.join(configDir, "credential.json");

const SERVER_CONFIG_KEYS = ["port", "server", "apiKey", "apiKeyFile"] as const;

export async function loadWenyanConfig(filePath: string): Promise<WenyanConfig> {
    const absolutePath = path.resolve(filePath);
    let content: string;
    try {
        content = await fs.readFile(absolutePath, "utf8");
    } catch (error) {
        throw new Error(`无法读取配置文件 '${absolutePath}': ${errorMessage(error)}`, { cause: error });
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(content);
    } catch (error) {
        throw new Error(`配置文件 '${absolutePath}' 不是有效的 JSON: ${errorMessage(error)}`, { cause: error });
    }

    const config = parseWenyanConfig(parsed, absolutePath);
    config.filePath = absolutePath;
    return config;
}

export function parseWenyanConfig(raw: unknown, source = "<config>"): WenyanConfig {
    if (Array.isArray(raw)) {
        return { accounts: parseAccountsCollection(raw, source) };
    }

    if (!isRecord(raw)) {
        throw new Error(`配置文件 '${source}' 必须是 JSON 对象或数组`);
    }

    const config: WenyanConfig = { accounts: [] };

    if (raw.port !== undefined) {
        if (typeof raw.port !== "number" || !Number.isInteger(raw.port) || raw.port < 1 || raw.port > 65535) {
            throw new Error(`配置文件 '${source}' 中的 port 必须是 1-65535 的整数`);
        }
        config.port = raw.port;
    }

    if (raw.server !== undefined) {
        config.server = requireNonEmptyString(raw.server, "server", source);
    }

    if (raw.apiKey !== undefined) {
        config.apiKey = requireNonEmptyString(raw.apiKey, "apiKey", source);
    }

    if (raw.apiKeyFile !== undefined) {
        const apiKeyFile = requireNonEmptyString(raw.apiKeyFile, "apiKeyFile", source);
        config.apiKeyFile = path.isAbsolute(apiKeyFile)
            ? apiKeyFile
            : path.resolve(path.dirname(source), apiKeyFile);
    }

    if (raw.accounts !== undefined) {
        config.accounts = parseAccountsCollection(raw.accounts, source);
    } else if (raw.wechat !== undefined) {
        config.accounts = parseAccountsCollection(raw.wechat, source);
    } else if (getAccountField(raw, ["appId", "appid", "app_id"]) !== undefined) {
        config.accounts = [parseAccountObject(raw, source)];
    } else {
        const accountEntries: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(raw)) {
            if ((SERVER_CONFIG_KEYS as readonly string[]).includes(key)) continue;
            accountEntries[key] = value;
        }
        config.accounts = parseAccountsCollection(accountEntries, source);
    }

    validateAccounts(config.accounts, source);
    return config;
}

export async function loadWechatAccounts(configFile?: string): Promise<WechatAccount[]> {
    if (configFile) {
        const config = await loadWenyanConfig(configFile);
        if (config.accounts.length > 0) {
            return config.accounts;
        }
    }

    const accounts = await loadDefaultWechatAccounts();
    const envAccount = readEnvWechatAccount();
    if (envAccount) {
        const existingIndex = accounts.findIndex((account) => account.appId === envAccount.appId);
        if (existingIndex >= 0) {
            accounts[existingIndex] = { ...accounts[existingIndex], ...envAccount };
        } else {
            accounts.push(envAccount);
        }
    }
    return accounts;
}

export async function loadDefaultWechatAccounts(): Promise<WechatAccount[]> {
    try {
        const config = await loadWenyanConfig(defaultCredentialFile);
        return config.accounts;
    } catch (error) {
        if (isFileNotFoundError(error)) {
            return [];
        }
        throw error;
    }
}

export function readEnvWechatAccount(): WechatAccount | undefined {
    const appId = process.env.WECHAT_APP_ID?.trim();
    const appSecret = process.env.WECHAT_APP_SECRET?.trim();
    if (!appId || !appSecret) {
        return undefined;
    }
    return { appId, appSecret };
}

export function resolveWechatAccount(accounts: WechatAccount[], appIdOrAlias?: string): WechatAccount {
    if (accounts.length === 0) {
        throw new Error("未找到公众号凭据：请通过 --config 配置文件、环境变量或 wenyan credential 提供 AppID 和 AppSecret。");
    }

    const selector = appIdOrAlias?.trim();
    if (selector) {
        const byAppId = accounts.find((account) => account.appId === selector);
        if (byAppId) {
            return byAppId;
        }

        const byAlias = accounts.find((account) => account.alias === selector);
        if (byAlias) {
            return byAlias;
        }

        throw new Error(`未能找到 AppID 或别名为 "${selector}" 的公众号凭据，请检查配置文件。`);
    }

    if (accounts.length === 1) {
        return accounts[0];
    }

    const available = accounts
        .map((account) => (account.alias ? `${account.appId} (别名: ${account.alias})` : account.appId))
        .join(", ");
    throw new Error(
        `存在多个公众号凭据，请通过 --app-id 或请求参数 appId 指定要使用的公众号。可用账号: ${available}`,
    );
}

export async function saveWechatAccountToFile(
    filePath: string,
    appId: string,
    appSecret: string,
    alias?: string | null,
): Promise<void> {
    const absolutePath = path.resolve(filePath);
    const raw = await readRawConfigObject(absolutePath);
    const config = raw ? parseWenyanConfig(raw, absolutePath) : { accounts: [] };
    const normalizedAppId = requireNonEmptyString(appId, "appId", absolutePath);
    const normalizedSecret = requireNonEmptyString(appSecret, "appSecret", absolutePath);
    const normalizedAlias = alias?.trim() || undefined;

    const accounts = config.accounts.filter((account) => account.appId !== normalizedAppId);
    accounts.push({
        appId: normalizedAppId,
        appSecret: normalizedSecret,
        ...(normalizedAlias ? { alias: normalizedAlias } : {}),
    });

    validateAccounts(accounts, absolutePath);
    await writeConfigFile(absolutePath, buildConfigOutput(raw, accounts));
}

export async function removeWechatAccountFromFile(
    filePath: string,
    appIdOrAlias: string,
): Promise<WechatAccount> {
    const absolutePath = path.resolve(filePath);
    const raw = await readRawConfigObject(absolutePath);
    if (!raw) {
        throw new Error(`配置文件 '${absolutePath}' 不存在`);
    }

    const config = parseWenyanConfig(raw, absolutePath);
    const target = resolveWechatAccount(config.accounts, appIdOrAlias);
    const accounts = config.accounts.filter((account) => account.appId !== target.appId);
    await writeConfigFile(absolutePath, buildConfigOutput(raw, accounts));
    return target;
}

function parseAccountsCollection(value: unknown, source: string): WechatAccount[] {
    const accounts: WechatAccount[] = [];

    if (Array.isArray(value)) {
        for (const item of value) {
            accounts.push(parseAccountObject(item, source));
        }
        return accounts;
    }

    if (!isRecord(value)) {
        throw new Error(`配置文件 '${source}' 中的 wechat/accounts 必须是对象或数组`);
    }

    for (const [key, item] of Object.entries(value)) {
        if (typeof item === "string") {
            accounts.push({
                appId: requireNonEmptyString(key, "appId", source),
                appSecret: requireNonEmptyString(item, "appSecret", source),
            });
            continue;
        }

        if (!isRecord(item)) {
            throw new Error(`配置文件 '${source}' 中账号 "${key}" 的配置必须是字符串或对象`);
        }

        if (getAccountField(item, ["appId", "appid", "app_id"]) !== undefined) {
            const appId = requireNonEmptyString(
                getAccountField(item, ["appId", "appid", "app_id"]),
                `账号 "${key}" 的 appId`,
                source,
            );
            const appSecret = requireNonEmptyString(
                getAccountField(item, ["appSecret", "secret", "app_secret"]),
                `账号 "${key}" 的 appSecret`,
                source,
            );
            const alias =
                item.alias !== undefined
                    ? requireNonEmptyString(item.alias, `账号 "${key}" 的 alias`, source)
                    : key === appId
                      ? undefined
                      : key;
            accounts.push({ appId, appSecret, ...(alias ? { alias } : {}) });
        } else {
            const appSecret = requireNonEmptyString(
                getAccountField(item, ["appSecret", "secret", "app_secret"]),
                `账号 "${key}" 的 appSecret`,
                source,
            );
            const alias =
                item.alias !== undefined
                    ? requireNonEmptyString(item.alias, `账号 "${key}" 的 alias`, source)
                    : undefined;
            accounts.push({ appId: key, appSecret, ...(alias ? { alias } : {}) });
        }
    }

    return accounts;
}

function parseAccountObject(item: unknown, source: string): WechatAccount {
    if (!isRecord(item)) {
        throw new Error(`配置文件 '${source}' 中的账号配置必须是对象`);
    }

    const appId = requireNonEmptyString(
        getAccountField(item, ["appId", "appid", "app_id"]),
        "appId",
        source,
    );
    const appSecret = requireNonEmptyString(
        getAccountField(item, ["appSecret", "secret", "app_secret"]),
        "appSecret",
        source,
    );
    const alias = item.alias !== undefined ? requireNonEmptyString(item.alias, "alias", source) : undefined;
    return { appId, appSecret, ...(alias ? { alias } : {}) };
}

function validateAccounts(accounts: WechatAccount[], source: string): void {
    const appIds = new Set<string>();
    const aliases = new Set<string>();

    for (const account of accounts) {
        if (appIds.has(account.appId)) {
            throw new Error(`配置文件 '${source}' 中存在重复的 AppID: ${account.appId}`);
        }
        appIds.add(account.appId);

        if (account.alias) {
            if (aliases.has(account.alias)) {
                throw new Error(`配置文件 '${source}' 中存在重复的别名: ${account.alias}`);
            }
            aliases.add(account.alias);
        }
    }

    for (const alias of aliases) {
        if (appIds.has(alias)) {
            throw new Error(`配置文件 '${source}' 中的别名 "${alias}" 不能与 AppID 相同`);
        }
    }
}

async function readRawConfigObject(filePath: string): Promise<Record<string, unknown> | undefined> {
    let content: string;
    try {
        content = await fs.readFile(filePath, "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return undefined;
        }
        throw new Error(`无法读取配置文件 '${filePath}': ${errorMessage(error)}`, { cause: error });
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(content);
    } catch (error) {
        throw new Error(`配置文件 '${filePath}' 不是有效的 JSON: ${errorMessage(error)}`, { cause: error });
    }

    if (Array.isArray(parsed)) {
        return { accounts: parsed };
    }

    if (!isRecord(parsed)) {
        throw new Error(`配置文件 '${filePath}' 必须是 JSON 对象`);
    }
    return parsed;
}

function buildConfigOutput(
    raw: Record<string, unknown> | undefined,
    accounts: WechatAccount[],
): Record<string, unknown> {
    const output: Record<string, unknown> = {};
    if (raw) {
        for (const key of SERVER_CONFIG_KEYS) {
            if (raw[key] !== undefined) {
                output[key] = raw[key];
            }
        }
    }

    output.wechat = Object.fromEntries(
        accounts.map((account) => [
            account.appId,
            {
                appSecret: account.appSecret,
                ...(account.alias ? { alias: account.alias } : {}),
            },
        ]),
    );
    return output;
}

async function writeConfigFile(filePath: string, data: Record<string, unknown>): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.tmp`;
    await fs.writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmpPath, filePath);
    try {
        await fs.chmod(filePath, 0o600);
    } catch {
        // Windows 等平台可能不支持 chmod，忽略即可
    }
}

function requireNonEmptyString(value: unknown, field: string, source: string): string {
    if (typeof value !== "string" || value.trim().length === 0) {
        throw new Error(`配置文件 '${source}' 中的 ${field} 必须是非空字符串`);
    }
    return value.trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getAccountField(record: Record<string, unknown>, keys: string[]): unknown {
    for (const key of keys) {
        if (record[key] !== undefined) {
            return record[key];
        }
    }
    return undefined;
}

function isFileNotFoundError(error: unknown): boolean {
    if (!error || typeof error !== "object") {
        return false;
    }
    const cause = (error as { cause?: unknown }).cause;
    return (cause as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
