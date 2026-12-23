import {
    GetInputContentFn,
    RenderOptions,
    prepareRenderContext,
    publishImageTextToWechatDraft,
    publishToWechatDraft,
} from "@wenyan-md/core/wrapper";
import type { WechatAccount } from "./wechat-config.js";

export async function publishWithAccount(
    inputContent: string | undefined,
    options: RenderOptions,
    getInputContent: GetInputContentFn,
    account: WechatAccount,
): Promise<string> {
    const { gzhContent, absoluteDirPath } = await prepareRenderContext(inputContent, options, getInputContent);
    if (!gzhContent.title) {
        throw new Error("未能找到文章标题");
    }

    const publishOptions = {
        appId: account.appId,
        appSecret: account.appSecret,
        relativePath: absoluteDirPath,
    };

    const data =
        gzhContent.image_list && gzhContent.image_list.length > 0
            ? await publishImageTextToWechatDraft(
                  {
                      ...gzhContent,
                      title: gzhContent.title,
                      images: gzhContent.image_list,
                  },
                  publishOptions,
              )
            : await publishToWechatDraft(
                  {
                      ...gzhContent,
                      title: gzhContent.title,
                  },
                  publishOptions,
              );

    if (data.media_id) {
        return data.media_id;
    }
    throw new Error(`发布到微信公众号失败，\n${data}`);
}
