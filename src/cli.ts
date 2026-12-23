#!/usr/bin/env node
import { Command } from "commander";
import pkg from "../package.json" with { type: "json" };
import {
    addTheme,
    ClientPublishOptions,
    listThemes,
    prepareRenderContext,
    removeTheme,
    renderAndPublish,
    renderAndPublishToServer,
    RenderOptions,
    ThemeOptions,
    configDir,
    credentialStore,
    wechatPublisher,
} from "@wenyan-md/core/wrapper";
import { getInputContent } from "./utils.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import input from "@inquirer/input";
import password from "@inquirer/password";
import { loadEnvFile } from "node:process";
import { resolveApiKey } from "./api-key.js";
import { publishWithAccount } from "./publish.js";
import {
    defaultCredentialFile,
    loadDefaultWechatAccounts,
    loadWenyanConfig,
    removeWechatAccountFromFile,
    resolveWechatAccount,
    saveWechatAccountToFile,
} from "./wechat-config.js";

interface CLIPublishOptions extends ClientPublishOptions {
    apiKeyFile?: string;
    proxy?: string;
    envFile?: string;
    config?: string;
}

export function createProgram(version: string = pkg.version): Command {
    const program = new Command();

    program
        .name("wenyan")
        .description("CLI for WenYan - A Markdown render and publisher tool.")
        .version(version, "-v, --version", "output the current version")
        .action(() => {
            program.outputHelp();
        });

    const addCommonOptions = (cmd: Command) => {
        return cmd
            .argument("[input-content]", "markdown content (string input)")
            .option("-f, --file <path>", "read markdown content from local file or web URL")
            .option("-t, --theme <theme-id>", "ID of the theme to use", "default")
            .option("-h, --highlight <highlight-theme-id>", "ID of the code highlight theme to use", "solarized-light")
            .option("-c, --custom-theme <path>", "path to custom theme CSS file")
            .option("--mac-style", "display codeblock with mac style", true)
            .option("--no-mac-style", "disable mac style")
            .option("--footnote", "convert link to footnote", true)
            .option("--no-footnote", "disable footnote");
    };

    const pubCmd = program
        .command("publish")
        .description("Render a markdown file to styled HTML and publish to wechat MP platform");

    // 先添加公共选项，再追加 publish 专属选项
    addCommonOptions(pubCmd)
        .option("--app-id <appId>", "AppID for the WeChat MP platform")
        .option("--config <path>", "Path to a JSON configuration file (supports multiple WeChat accounts)")
        .option("--server <url>", "Server URL to publish through (e.g. https://api.yourdomain.com)")
        .option("--api-key <apiKey>", "API key for the remote server")
        .option("--api-key-file <path>", "Read the remote server API key from a file")
        .option("--env-file <file>", "Path to a .env file to load environment variables from")
        .option("--proxy <url>", "Proxy URL to use for requests, ex: http://127.0.0.1:1080")
        .action(async (inputContent: string | undefined, options: CLIPublishOptions) => {
            await runCommandWrapper(async () => {
                // 读取环境变量文件（如果提供了 --env-file 选项）
                if (options.envFile) {
                    loadEnvFile(options.envFile);
                }

                // 设置代理（如果提供了 --proxy 选项）
                await setupProxy(options.proxy);

                const configFile = options.config ?? process.env.WENYAN_CONFIG;
                const config = configFile ? await loadWenyanConfig(configFile) : undefined;
                const server = options.server ?? config?.server;

                // 如果传入了 --server，则走客户端（远程）模式
                if (server) {
                    const apiKeyOptions =
                        options.apiKey !== undefined || options.apiKeyFile !== undefined
                            ? { apiKey: options.apiKey, apiKeyFile: options.apiKeyFile }
                            : { apiKey: config?.apiKey, apiKeyFile: config?.apiKeyFile };
                    options.apiKey = await resolveApiKey(apiKeyOptions);
                    delete options.apiKeyFile;
                    options.server = server;
                    options.clientVersion = version; // 将 CLI 版本传递给服务器，便于调试和兼容性处理
                    const mediaId = await renderAndPublishToServer(inputContent, options, getInputContent);
                    console.log(`发布成功，Media ID: ${mediaId}`);
                } else {
                    // 本地直接发布：从配置文件、环境变量或默认凭据中解析对应公众号
                    const mediaId =
                        config && config.accounts.length > 0
                            ? await publishWithAccount(
                                  inputContent,
                                  options,
                                  getInputContent,
                                  resolveWechatAccount(config.accounts, options.appId),
                              )
                            : await renderAndPublish(inputContent, options, getInputContent);
                    console.log(`发布成功，Media ID: ${mediaId}`);
                }
            });
        });

    const renderCmd = program.command("render").description("Render a markdown file to styled HTML");

    addCommonOptions(renderCmd).action(async (inputContent: string | undefined, options: RenderOptions) => {
        await runCommandWrapper(async () => {
            const { gzhContent } = await prepareRenderContext(inputContent, options, getInputContent);
            console.log(gzhContent.content);
        });
    });

    program
        .command("theme")
        .description("Manage themes")
        .option("-l, --list", "List all available themes")
        .option("--add", "Add a new custom theme")
        .option("--name <name>", "Name of the new custom theme")
        .option("--path <path>", "Path to the new custom theme CSS file")
        .option("--rm <name>", "Name of the custom theme to remove")
        .action(async (options: ThemeOptions) => {
            if (Object.keys(options).length === 0) {
                program.commands.find((c) => c.name() === "theme")?.outputHelp();
                return;
            }
            await runCommandWrapper(async () => {
                const { list, add, name, path, rm } = options;
                if (list) {
                    const themes = await listThemes();
                    console.log("内置主题：");
                    themes
                        .filter((theme) => theme.isBuiltin)
                        .forEach((theme) => {
                            console.log(`- ${theme.id}: ${theme.description ?? ""}`);
                        });
                    const customThemes = themes.filter((theme) => !theme.isBuiltin);
                    if (customThemes.length > 0) {
                        console.log("\n自定义主题：");
                        customThemes.forEach((theme) => {
                            console.log(`- ${theme.id}: ${theme.description ?? ""}`);
                        });
                    }
                    return;
                }
                if (add) {
                    await addTheme(name, path);
                    console.log(`主题 "${name}" 已添加`);
                    return;
                }
                if (rm) {
                    await removeTheme(rm);
                    console.log(`主题 "${rm}" 已删除`);
                }
            });
        });

    program
        .command("serve")
        .description("Start a server to provide HTTP API for rendering and publishing")
        .option("-p, --port <port>", "Port to listen on (default: 3000)")
        .option("--config <path>", "Path to a JSON configuration file")
        .option("--app-id <appId>", "Default AppID or alias when /publish omits appId")
        .option("--api-key <apiKey>", "API key for authentication")
        .option("--api-key-file <path>", "Read the API key for authentication from a file")
        .option("--env-file <file>", "Path to a .env file to load environment variables from")
        .action(
            async (options: {
                port?: string;
                config?: string;
                appId?: string;
                apiKey?: string;
                apiKeyFile?: string;
                envFile?: string;
            }) => {
                try {
                    // 读取环境变量文件（如果提供了 --env-file 选项）
                    if (options.envFile) {
                        loadEnvFile(options.envFile);
                    }
                    const { serveCommand } = await import("./commands/serve.js");
                    const port = options.port !== undefined ? Number(options.port) : undefined;
                    if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
                        throw new Error("端口必须是 1-65535 的整数");
                    }
                    await serveCommand({
                        port,
                        version,
                        appId: options.appId,
                        apiKey: options.apiKey,
                        apiKeyFile: options.apiKeyFile,
                        configFile: options.config ?? process.env.WENYAN_CONFIG,
                    });
                } catch (error: any) {
                    console.error(error.message);
                    process.exit(1);
                }
            },
        );

    program
        .command("credential")
        .description("Manage wechat credentials (e.g. AppID and AppSecret)")
        .option("-l, --location", "Get the storage location of configuration credentials")
        .option("-s, --set", "Interactively set the wechat credentials (AppID & AppSecret)")
        .option("--list", "List configured WeChat accounts")
        .option("--rm <appIdOrAlias>", "Remove a WeChat account by AppID or alias")
        .option("--config <path>", "Path to a JSON configuration file")
        .action(
            async (options: {
                location?: boolean;
                set?: boolean;
                list?: boolean;
                rm?: string;
                config?: string;
            }) => {
                if (!options.location && !options.set && !options.list && !options.rm) {
                    program.commands.find((c) => c.name() === "credential")?.outputHelp();
                    return;
                }
                await runCommandWrapper(async () => {
                    const configFile = options.config ?? process.env.WENYAN_CONFIG;

                    if (options.location) {
                        console.log(configFile ? path.resolve(configFile) : defaultCredentialFile);
                        return;
                    }
                    if (options.list) {
                        const accounts = configFile
                            ? (await loadWenyanConfig(configFile)).accounts
                            : await loadDefaultWechatAccounts();
                        if (accounts.length === 0) {
                            console.log("尚未配置任何公众号凭据。");
                            return;
                        }
                        console.log(
                            `已配置的公众号凭据（${configFile ? path.resolve(configFile) : defaultCredentialFile}）：`,
                        );
                        for (const account of accounts) {
                            const alias = account.alias ? ` (别名: ${account.alias})` : "";
                            console.log(`- ${account.appId}${alias}: AppSecret 已隐藏`);
                        }
                        return;
                    }
                    if (options.set) {
                        console.log("请输入微信公众号的开发者凭据：");
                        const appId = await input({
                            message: "AppID:",
                            validate: (value) => value.trim().length > 0 || "AppID 不能为空",
                        });

                        const appSecret = await password({
                            message: "AppSecret:",
                            mask: true,
                            validate: (value) => value.trim().length > 0 || "AppSecret 不能为空",
                        });

                        const alias = await input({
                            message: "别名 (用于简化 AppID ，按回车跳过):",
                            validate: (value) => true, // Alias is optional, so always return true
                        });

                        if (configFile) {
                            await saveWechatAccountToFile(
                                configFile,
                                appId.trim(),
                                appSecret.trim(),
                                alias.trim() || null,
                            );
                            console.log(`微信凭据已保存到 ${path.resolve(configFile)}！`);
                        } else {
                            await credentialStore.saveWechatCredential(
                                appId.trim(),
                                appSecret.trim(),
                                alias.trim() || null,
                            );
                            console.log("微信凭据已安全保存！");
                        }
                        return;
                    }
                    if (options.rm) {
                        if (configFile) {
                            await removeWechatAccountFromFile(configFile, options.rm);
                        } else {
                            const target = await credentialStore.getWechatCredential(options.rm);
                            if (!target) {
                                throw new Error(`未能找到 AppID 或别名为 "${options.rm}" 的公众号凭据`);
                            }
                            await credentialStore.deleteWechatCredential(target.appId);
                        }
                        console.log(`公众号凭据 "${options.rm}" 已删除`);
                    }
                });
            },
        );

    program
        .command("token")
        .description("Manage wechat accessToken")
        .option("-l, --location", "Get the storage location of access token")
        .option("-i, --import", "Import an external access token (disables auto-refresh)")
        .option("--app-id <appId>", "WeChat AppID")
        .option("--token <token>", "External Access Token")
        .action(async (options: { location?: boolean; import?: boolean; appId?: string; token?: string }) => {
            if (Object.keys(options).length === 0) {
                program.commands.find((c) => c.name() === "token")?.outputHelp();
                return;
            }
            await runCommandWrapper(async () => {
                if (options.location) {
                    console.log(path.join(configDir, "token.json"));
                    return;
                }
                if (options.import) {
                    const { appId, token } = options;

                    // 参数必填校验
                    if (!appId || !token) {
                        console.error("导入 Token 时必须同时提供 --app-id 和 --token 参数。");
                        process.exit(1);
                    }


                    await wechatPublisher.setExternalToken(appId, token);

                    console.log(`成功导入 AppID [${appId}] 的外部 Token。`);
                    console.log("提示: 该 Token 的 expireAt 已设为 -1，Wenyan 将不再管理其生命周期。");
                }
            });
        });

    return program;
}

// --- 统一的错误处理包装器 ---
async function runCommandWrapper(action: () => Promise<void>) {
    try {
        await action();
    } catch (error) {
        if (error instanceof Error) {
            console.error(error.message);
        } else {
            console.error("An unexpected error occurred:", error);
        }
        process.exit(1);
    }
}

async function setupProxy(proxyUrl?: string) {
    const url =
        proxyUrl ||
        process.env.HTTPS_PROXY ||
        process.env.https_proxy ||
        process.env.HTTP_PROXY ||
        process.env.http_proxy ||
        process.env.ALL_PROXY;
    if (!url) return;
    const { ProxyAgent, setGlobalDispatcher, install } = await import("undici");
    const cleanUrl = url.trim();
    const agent = new ProxyAgent(cleanUrl);
    setGlobalDispatcher(agent);
    install();
    console.error(`[Proxy] Global fetch proxy enabled: ${cleanUrl}`);
}

export const program = createProgram();

// 仅在作为主模块运行时执行 parse，防止测试文件 import 时意外触发
// import.meta.main 在 Node.js >= 22.18.0 中可用，旧版本通过路径比较回退检测
function isMainModule(): boolean {
    if (import.meta.main !== undefined) return import.meta.main;
    if (!process.argv[1]) return false;
    try {
        return fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
    } catch {
        return false;
    }
}

if (isMainModule()) {
    program.parse(process.argv);
}
