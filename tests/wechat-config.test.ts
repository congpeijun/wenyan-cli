import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
    loadWechatAccounts,
    loadWenyanConfig,
    parseWenyanConfig,
    readEnvWechatAccount,
    removeWechatAccountFromFile,
    resolveWechatAccount,
    saveWechatAccountToFile,
} from "../src/wechat-config.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
    await Promise.all(
        temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })),
    );
    delete process.env.WECHAT_APP_ID;
    delete process.env.WECHAT_APP_SECRET;
});

async function createTempDirectory(): Promise<string> {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "wenyan-config-"));
    temporaryDirectories.push(directory);
    return directory;
}

describe("Wenyan JSON 配置", () => {
    it("should parse the canonical wechat map format", () => {
        const config = parseWenyanConfig({
            wechat: {
                "wx-app-1": { appSecret: "secret-1", alias: "main" },
                "wx-app-2": { appSecret: "secret-2" },
            },
        });

        assert.deepEqual(config.accounts, [
            { appId: "wx-app-1", appSecret: "secret-1", alias: "main" },
            { appId: "wx-app-2", appSecret: "secret-2" },
        ]);
    });

    it("should parse a simple top-level appId to secret map", () => {
        const config = parseWenyanConfig({
            "wx-app-1": "secret-1",
            "wx-app-2": "secret-2",
        });

        assert.equal(config.accounts.length, 2);
        assert.deepEqual(config.accounts[0], { appId: "wx-app-1", appSecret: "secret-1" });
    });

    it("should parse accounts array and alias-keyed map formats", () => {
        const arrayConfig = parseWenyanConfig({
            accounts: [{ appId: "wx-app-1", appSecret: "secret-1", alias: "main" }],
        });
        assert.deepEqual(arrayConfig.accounts, [{ appId: "wx-app-1", appSecret: "secret-1", alias: "main" }]);

        const aliasMapConfig = parseWenyanConfig({
            wechat: {
                main: { appId: "wx-app-1", appSecret: "secret-1" },
            },
        });
        assert.deepEqual(aliasMapConfig.accounts, [{ appId: "wx-app-1", appSecret: "secret-1", alias: "main" }]);
    });

    it("should accept appid/secret aliases and a single top-level account object", () => {
        const singleConfig = parseWenyanConfig({
            appid: "wx-app-1",
            secret: "secret-1",
            alias: "main",
        });
        assert.deepEqual(singleConfig.accounts, [{ appId: "wx-app-1", appSecret: "secret-1", alias: "main" }]);

        const mapConfig = parseWenyanConfig({
            wechat: {
                "wx-app-1": { secret: "secret-1" },
            },
        });
        assert.deepEqual(mapConfig.accounts, [{ appId: "wx-app-1", appSecret: "secret-1" }]);
    });

    it("should parse server fields and resolve apiKeyFile relative to the config file", () => {
        const config = parseWenyanConfig(
            {
                port: 8080,
                server: "https://wenyan.example.com",
                apiKeyFile: "secrets/api-key",
                wechat: { "wx-app-1": "secret-1" },
            },
            "/etc/wenyan/config.json",
        );

        assert.equal(config.port, 8080);
        assert.equal(config.server, "https://wenyan.example.com");
        assert.equal(config.apiKeyFile, "/etc/wenyan/secrets/api-key");
    });

    it("should reject duplicate appIds, duplicate aliases and alias-appId collisions", () => {
        assert.throws(
            () =>
                parseWenyanConfig({
                    accounts: [
                        { appId: "wx-app-1", appSecret: "secret-1" },
                        { appId: "wx-app-1", appSecret: "secret-2" },
                    ],
                }),
            /重复的 AppID/,
        );

        assert.throws(
            () =>
                parseWenyanConfig({
                    accounts: [
                        { appId: "wx-app-1", appSecret: "secret-1", alias: "main" },
                        { appId: "wx-app-2", appSecret: "secret-2", alias: "main" },
                    ],
                }),
            /重复的别名/,
        );

        assert.throws(
            () =>
                parseWenyanConfig({
                    accounts: [
                        { appId: "wx-app-1", appSecret: "secret-1", alias: "main" },
                        { appId: "main", appSecret: "secret-2" },
                    ],
                }),
            /不能与 AppID 相同/,
        );
    });

    it("should reject invalid JSON files with a clear error", async () => {
        const directory = await createTempDirectory();
        const configFile = path.join(directory, "config.json");
        await fs.writeFile(configFile, "{ invalid json", "utf8");

        await assert.rejects(loadWenyanConfig(configFile), /不是有效的 JSON/);
    });

    it("should resolve accounts by appId or alias and require a selector when multiple exist", () => {
        const accounts = [
            { appId: "wx-app-1", appSecret: "secret-1", alias: "main" },
            { appId: "wx-app-2", appSecret: "secret-2", alias: "dev" },
        ];

        assert.equal(resolveWechatAccount(accounts, "wx-app-2").appId, "wx-app-2");
        assert.equal(resolveWechatAccount(accounts, "main").appId, "wx-app-1");
        assert.equal(resolveWechatAccount([accounts[0]]).appId, "wx-app-1");
        assert.throws(() => resolveWechatAccount(accounts), /存在多个公众号凭据/);
        assert.throws(() => resolveWechatAccount(accounts, "missing"), /未能找到 AppID 或别名/);
    });

    it("should load accounts from a custom config file instead of environment variables", async () => {
        const directory = await createTempDirectory();
        const configFile = path.join(directory, "config.json");
        await fs.writeFile(
            configFile,
            JSON.stringify({
                wechat: {
                    "file-app-1": { appSecret: "file-secret-1", alias: "file-main" },
                    "file-app-2": { appSecret: "file-secret-2" },
                },
            }),
            "utf8",
        );

        process.env.WECHAT_APP_ID = "env-app";
        process.env.WECHAT_APP_SECRET = "env-secret";

        const accounts = await loadWechatAccounts(configFile);
        assert.equal(accounts.length, 2);
        assert.equal(accounts[0].appId, "file-app-1");
        assert.equal(accounts[1].appId, "file-app-2");
    });

    it("should read a single account from environment variables", () => {
        process.env.WECHAT_APP_ID = " env-app ";
        process.env.WECHAT_APP_SECRET = " env-secret ";

        assert.deepEqual(readEnvWechatAccount(), { appId: "env-app", appSecret: "env-secret" });
    });

    it("should save and remove accounts while preserving server fields", async () => {
        const directory = await createTempDirectory();
        const configFile = path.join(directory, "config.json");
        await fs.writeFile(
            configFile,
            JSON.stringify({
                port: 8080,
                apiKey: "server-key",
                wechat: {
                    "wx-app-1": { appSecret: "secret-1", alias: "main" },
                },
            }),
            "utf8",
        );

        await saveWechatAccountToFile(configFile, "wx-app-2", "secret-2", "dev");

        const saved = JSON.parse(await fs.readFile(configFile, "utf8"));
        assert.equal(saved.port, 8080);
        assert.equal(saved.apiKey, "server-key");
        assert.deepEqual(saved.wechat, {
            "wx-app-1": { appSecret: "secret-1", alias: "main" },
            "wx-app-2": { appSecret: "secret-2", alias: "dev" },
        });

        const removed = await removeWechatAccountFromFile(configFile, "main");
        assert.equal(removed.appId, "wx-app-1");

        const afterRemoval = JSON.parse(await fs.readFile(configFile, "utf8"));
        assert.deepEqual(afterRemoval.wechat, {
            "wx-app-2": { appSecret: "secret-2", alias: "dev" },
        });
    });
});
