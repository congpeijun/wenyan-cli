import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { publishWithAccount } from "../src/publish.js";
import { getInputContent } from "../src/utils.js";

afterEach(() => {
    mock.restoreAll();
});

describe("publishWithAccount", () => {
    it("should pass the selected account credentials to the WeChat publisher", async () => {
        const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "wenyan-publish-"));
        const coverPath = path.join(tempDir, "cover.png");
        await fs.writeFile(coverPath, Buffer.from("fake-image-content"));

        try {
            const markdown = [
                "---",
                "title: 多账号发布测试",
                `cover: ${coverPath}`,
                "---",
                "",
                "正文内容",
            ].join("\n");

            const publishModule = await import("@wenyan-md/core/publish");
            const tokenMock = mock.method(
                publishModule.WechatPublisher.prototype,
                "getAccessTokenWithCache",
                async () => "mock-access-token",
            );
            mock.method(publishModule.WechatPublisher.prototype, "uploadImage", async () => ({
                media_id: "mock-thumb-media-id",
                url: "https://mmbiz.qpic.cn/mock-uploaded-image",
            }));
            const draftMock = mock.method(
                publishModule.WechatPublisher.prototype,
                "publishToDraft",
                async () => ({ media_id: "mock-media-id-123" }),
            );

            const mediaId = await publishWithAccount(
                markdown,
                {
                    theme: "default",
                    highlight: "solarized-light",
                    macStyle: true,
                    footnote: true,
                },
                getInputContent,
                { appId: "wx-app-1", appSecret: "secret-1", alias: "main" },
            );

            assert.equal(mediaId, "mock-media-id-123");
            assert.deepEqual(tokenMock.mock.calls[0].arguments, ["wx-app-1", "secret-1"]);
            assert.equal(draftMock.mock.callCount(), 1);
            assert.equal(draftMock.mock.calls[0].arguments[1].thumb_media_id, "mock-thumb-media-id");
        } finally {
            await fs.rm(tempDir, { recursive: true, force: true });
        }
    });
});
