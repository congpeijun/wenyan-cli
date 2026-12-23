# 文颜 Server 模式文档

Server 模式是文颜专为「多公众号管理、无固定 IP 环境、自动化发布」设计的服务端部署方案，核心解决以下痛点：

- 本地设备无固定公网 IP，无需频繁添加微信公众号 API 白名单
- 统一管理多个公众号账号，避免多端重复配置
- 支持自动化、 CI/CD、AI 自动发文等规模化发布场景

## 核心架构

文颜 Server 作为中间层承接客户端请求，统一处理与微信公众号 API 的交互，架构流程如下：

```mermaid
sequenceDiagram
    autonumber
    participant Client as Wenyan CLI/MCP (客户端)
    participant Server as Wenyan Server (服务端)
    participant Wechat as 微信公众号 API

    Note over Client: 用户/自动化程序触发发布指令
    Client->>Client: 解析 Markdown/提取图片/读取元数据
    Client->>Server: POST /upload (上传图片)
    Server-->>Client: 返回 fileId (asset://)
    Client->>Server: POST /upload (上传渲染后的 JSON)
    Server-->>Client: 返回 fileId
    Client->>Server: POST /publish (触发发布)
    Note over Server: 1. 验证 API Key 合法性
    Note over Server: 2. 处理图片资源（上传至微信素材库）
    Server->>Wechat: POST /media/upload (上传图片)
    Wechat-->>Server: 返回 media_id + 图片永久 URL
    Note over Server: 3. 替换图片链接/渲染 HTML
    Server->>Wechat: POST /draft/add (创建公众号草稿)
    Wechat-->>Server: 返回 draft_id (草稿箱 ID)
    Server-->>Client: 返回发布结果（success + draft_id / error 详情）
```

文颜 Server 部署后暴露标准 HTTP 接口，支持 Wenyan CLI、Wenyan MCP 等客户端调用，适配自动化发布、批量发文、AI 生成后直接发布等场景。

Server 同时支持 **图文文章** 和 **图片消息（小绿书）** 两种发布类型，客户端无需区分，Server 会根据内容自动路由。

## 快速部署

在一台有固定 IP 的服务器或云服务器上，先执行安装命令：

```bash
# 全局安装 Wenyan CLI（包含 Server 功能）
npm install -g @wenyan-md/cli

# 验证安装成功
wenyan --version
```

启动服务：

```bash
# 基础启动（默认端口 3000，无 API 鉴权）
wenyan serve

# 自定义端口 + 开启 API 鉴权（推荐生产环境）
wenyan serve --port 8080 --api-key your-secret-api-key-123456

# 生产环境建议从文件读取密钥，避免密钥出现在进程命令行中
wenyan serve --port 8080 --api-key-file /run/secrets/wenyan-api-key
```

### 启动参数说明
| 参数           | 简写 | 说明                                                                  | 必填 | 默认值 |
| ---------------- | ---- | --------------------------------------------------------------------- | ---- | ------ |
| --port           | -    | 指定服务端口                                                          | 否   | 3000   |
| --config         | -    | 指定 JSON 配置文件路径（可配置多个公众号、端口、API Key 等）              | 否   | -      |
| --app-id         | -    | 默认公众号 AppID 或别名；当 `/publish` 请求未传 `appId` 时使用           | 否   | -      |
| --api-key        | -    | 直接设置全局 API 密钥（开启鉴权），客户端请求需携带 `x-api-key` 头         | 否   | -      |
| --api-key-file   | -    | 从文件读取全局 API 密钥；生产环境推荐使用                              | 否   | -      |

`--api-key` 和 `--api-key-file` 不能同时使用。使用 `--api-key-file` 时，文件内容会去除首尾空白；文件不可读或内容为空时，Server 将拒绝启动，不会退化为无鉴权模式。

`--config` 指定的配置文件也可以使用环境变量 `WENYAN_CONFIG` 设置：

```bash
WENYAN_CONFIG=/etc/wenyan/config.json wenyan serve
```

## 环境变量设置

如果你只使用一个公众号进行发布，可以在服务器环境中添加以下环境变量：

```bash
export WECHAT_APP_ID=xxx
export WECHAT_APP_SECRET=xxx
```

这样在调用 `publish` 接口时就无需传递 `appId` 参数。多公众号场景请参考下面的“多公众号配置（进阶）”。

## API 接口设计

所有的内容接口采用流式上传（支持 10MB），安全且高效。如果设置了鉴权，请在 Header 中携带 `x-api-key: your-api-key`。

### 1. 健康检查

```bash
curl http://localhost:3000/health
```

### 2. 文件/图片上传接口

支持上传图片和 Markdown 文件。上传后，文件将被安全地存储在服务器临时目录（10分钟后自动回收），并返回供下一步使用的 `fileId`。

```bash
# 上传 Markdown 或 图片
curl -X POST http://localhost:3000/upload \
  -H "x-api-key: my-secret-key" \
  -F "file=@/path/to/article.md"
```

响应示例：

```json
{
  "success": true,
  "data": {
    "fileId": "550e8400-e29b-41d4-a716-446655440000.md",
    "originalFilename": "article.md",
    "mimetype": "text/markdown",
    "size": 1024
  }
}
```

### 3. 远程发布接口

使用上传阶段获得的 `fileId` 触发服务端的排版渲染和微信发布流程。服务端会自动读取暂存的文件内容并发布。

```bash
curl -X POST http://localhost:3000/publish \
  -H "x-api-key: my-secret-key" \
  -H "Content-Type: application/json" \
  -d '{
    "fileId": "550e8400-e29b-41d4-a716-446655440000.md",
    "theme": "default",
    "highlight": "solarized-light",
    "macStyle": true,
    "appId": "main"
  }'
```

### 小绿书（图片消息）Server 模式说明

Server 模式完全支持图片消息（小绿书）发布。发布流程如下：

**客户端处理：**

1. 读取 Markdown 并解析 frontmatter
2. 如果设置 `type: image`，自动从正文提取图片路径
3. 将 `image_list` 中的本地图片通过 `/upload` 接口上传到 Server，路径替换为 `asset://fileId`
4. 将渲染后的内容（JSON 格式）通过 `/upload` 接口上传

**服务端处理：**

1. 读取 JSON 内容，检测是否包含 `image_list`
2. 替换 `image_list` 中的 `asset://` 路径为服务器本地路径
3. 调用 `publishImageTextToWechatDraft` 发布图片消息到草稿箱

客户端无需手动区分发布类型，CLI 会根据 `image_list` 是否存在自动选择发布路径。

## API 接口认证

当服务启动时指定 `--api-key` 或 `--api-key-file` 参数，所有接口（除 `/health`）均需通过 API Key 认证：

- 客户端在请求 Header 中添加 `x-api-key`: 你的服务端密钥
- 服务端验证 Header 中的密钥与启动时设置的密钥是否一致
- 验证失败则返回 `401 Unauthorized`，验证通过才处理请求

## 多公众号配置（进阶）

Server 模式支持同时管理多个公众号。推荐使用 JSON 配置文件：

```json
{
  "port": 3000,
  "apiKey": "your-server-api-key",
  "wechat": {
    "wx1111111111111111": {
      "appSecret": "your-app-secret-1",
      "alias": "main"
    },
    "wx2222222222222222": {
      "appSecret": "your-app-secret-2",
      "alias": "dev"
    }
  }
}
```

启动 Server：

```bash
wenyan serve --config /etc/wenyan/config.json
```

### 配置优先级

- 命令行参数（`--port`、`--api-key`、`--api-key-file`）优先于配置文件中的同名字段。
- 配置文件中的 `wechat`（或 `accounts`）包含公众号凭据时，Server 使用配置文件中的账号；否则回退到环境变量 `WECHAT_APP_ID` / `WECHAT_APP_SECRET` 和默认的 `credential.json`。
- 配置文件中的 `apiKeyFile` 如果是相对路径，则相对于配置文件所在目录解析。
- 配置文件支持 `port`、`apiKey`、`apiKeyFile` 和 `wechat` 字段。`wechat` 可以是 `AppID -> { appSecret, alias }` 映射，也可以是 `accounts` 数组，具体格式参考 [credential 文档](credential.md)。
- 修改配置文件后需要重启 Server 使新配置生效。

### 通过 appId 选择公众号

调用 `/publish` 时，在请求体中传入 `appId` 即可选择对应公众号。`appId` 可以是 AppID，也可以是配置中的别名：

```bash
curl -X POST http://localhost:3000/publish \
  -H "x-api-key: your-server-api-key" \
  -H "Content-Type: application/json" \
  -d '{
    "fileId": "550e8400-e29b-41d4-a716-446655440000.json",
    "appId": "main"
  }'
```

- 只配置了一个公众号时，可以省略 `appId`。
- 配置了多个公众号但请求中未提供 `appId`，且未设置 `--app-id` 默认账号时，接口返回 `400`，并提示可用的 AppID/别名。
- 如果启动 Server 时指定了 `--app-id`，请求中未提供 `appId` 时会使用该默认账号；请求中的 `appId` 优先。
- 请求中的 `appId` 不存在时，接口返回 `400`。
- 为兼容旧调用，也支持 `app_id` 和 `wechat_app_id` 字段，但推荐统一使用 `appId`。
- AppSecret 只保存在 Server 端配置中，客户端请求不需要也不应该传递 AppSecret。

客户端 CLI 只需传入 `--app-id`，Server 会自动完成映射：

```bash
wenyan publish -f article.md \
  --server https://api.example.com \
  --api-key-file ~/.config/wenyan/server-api-key \
  --app-id main
```
