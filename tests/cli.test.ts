import { describe, it, mock, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createProgram } from "../src/cli.js";

describe("CLI Argument Parsing", () => {
    let program: ReturnType<typeof createProgram>;

    beforeEach(async () => {
        mock.restoreAll();
        program = createProgram("1.0.0");
        // 关键：防止 commander 在测试失败或调用 help 时直接退出进程
        program.exitOverride();
        // 重写 outputHelp 以避免输出
        mock.method(program, "outputHelp", mock.fn());
    });

    afterEach(() => {
        mock.restoreAll();
    });

    it("should verify version flag", () => {
        assert.equal(program.version(), "1.0.0");
    });

    it("should have publish command", () => {
        const commands = program.commands.map((cmd) => cmd.name());
        assert.ok(commands.includes("publish"));
    });

    it("should have render command", () => {
        const commands = program.commands.map((cmd) => cmd.name());
        assert.ok(commands.includes("render"));
    });

    it("should have theme command", () => {
        const commands = program.commands.map((cmd) => cmd.name());
        assert.ok(commands.includes("theme"));
    });

    it("should have serve command", () => {
        const commands = program.commands.map((cmd) => cmd.name());
        assert.ok(commands.includes("serve"));
    });

    it("should expose the serve API key file option", () => {
        const serveCommand = program.commands.find((cmd) => cmd.name() === "serve");

        assert.ok(serveCommand?.options.some((option) => option.long === "--api-key-file"));
    });

    it("should expose the publish API key file option", () => {
        const publishCommand = program.commands.find((cmd) => cmd.name() === "publish");

        assert.ok(publishCommand?.options.some((option) => option.long === "--api-key-file"));
    });

    it("should expose the config file option on publish and serve", () => {
        const publishCommand = program.commands.find((cmd) => cmd.name() === "publish");
        const serveCommand = program.commands.find((cmd) => cmd.name() === "serve");

        assert.ok(publishCommand?.options.some((option) => option.long === "--config"));
        assert.ok(serveCommand?.options.some((option) => option.long === "--config"));
        assert.ok(serveCommand?.options.some((option) => option.long === "--app-id"));
    });

    it("should expose multi-account credential management options", () => {
        const credentialCommand = program.commands.find((cmd) => cmd.name() === "credential");

        assert.ok(credentialCommand?.options.some((option) => option.long === "--list"));
        assert.ok(credentialCommand?.options.some((option) => option.long === "--rm"));
        assert.ok(credentialCommand?.options.some((option) => option.long === "--config"));
    });

    it("should have credential command", () => {
        const commands = program.commands.map((cmd) => cmd.name());
        assert.ok(commands.includes("credential"));
    });

    it("should display help when no command is provided", async () => {
        const args = ["node", "wenyan"];

        // 不应该抛出异常
        await program.parseAsync(args);
    });

    it("should parse theme list command", async () => {
        const consoleLogMock = mock.fn();
        mock.method(console, "log", consoleLogMock);

        const args = ["node", "wenyan", "theme", "--list"];

        await program.parseAsync(args);

        // 验证输出了主题列表
        const hasOutput = consoleLogMock.mock.calls.some((call) => {
            const args = call.arguments;
            return args.some((arg: any) => typeof arg === "string" && arg.includes("内置主题"));
        });
        assert.ok(hasOutput);
    });

    it("should list accounts from a JSON config without exposing secrets", async () => {
        const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "wenyan-cli-config-"));
        const configFile = path.join(tempDir, "wenyan.json");
        await fs.writeFile(
            configFile,
            JSON.stringify({
                wechat: {
                    "wx-app-1": { appSecret: "top-secret-1", alias: "main" },
                    "wx-app-2": { appSecret: "top-secret-2" },
                },
            }),
            "utf8",
        );

        try {
            const consoleLogMock = mock.fn();
            mock.method(console, "log", consoleLogMock);

            await program.parseAsync(["node", "wenyan", "credential", "--list", "--config", configFile]);

            const output = consoleLogMock.mock.calls
                .flatMap((call) => call.arguments)
                .filter((arg): arg is string => typeof arg === "string")
                .join("\n");
            assert.ok(output.includes("wx-app-1"));
            assert.ok(output.includes("main"));
            assert.ok(output.includes("wx-app-2"));
            assert.ok(!output.includes("top-secret-1"));
            assert.ok(!output.includes("top-secret-2"));
        } finally {
            await fs.rm(tempDir, { recursive: true, force: true });
        }
    });
});
