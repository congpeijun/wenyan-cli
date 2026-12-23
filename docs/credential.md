## credential：凭据管理

管理微信公众号的开发者凭据（AppID 和 AppSecret），支持多个公众号、JSON 配置文件、查看存储路径及交互式设置。

### 多公众号凭据

文颜支持同时配置多个公众号。推荐使用 JSON 配置文件：

```json
{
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

- `wechat` 的键是公众号 AppID，值包含 `appSecret` 和可选的 `alias`。
- `alias` 是可选别名，发布时可以使用别名代替 AppID。
- 本地发布通过 `--app-id` 指定 AppID 或别名；Server 模式通过请求体中的 `appId` 指定。
- 如果只配置了一个公众号，发布时可以省略该参数。

除了上面的标准格式，也支持以下写法：

```json
{
  "accounts": [
    { "appId": "wx1111111111111111", "appSecret": "your-app-secret-1", "alias": "main" },
    { "appId": "wx2222222222222222", "appSecret": "your-app-secret-2" }
  ]
}
```

```json
{
  "wx1111111111111111": "your-app-secret-1",
  "wx2222222222222222": "your-app-secret-2"
}
```

使用 `--config <path>` 指定配置文件，也可以通过环境变量 `WENYAN_CONFIG` 指定默认配置文件：

```bash
wenyan credential --list --config ./wenyan.json
wenyan publish -f article.md --config ./wenyan.json --app-id main
wenyan serve --config ./wenyan.json
```

当 `--config` 文件中包含公众号凭据时，以配置文件为准；如果配置文件中没有公众号凭据，则回退到环境变量 `WECHAT_APP_ID` / `WECHAT_APP_SECRET` 和默认的 `credential.json`。

### 默认凭据文件

不指定 `--config` 时，凭据保存在默认的 `credential.json` 中，格式与上面的 `wechat` 对象一致：

```json
{
  "wechat": {
    "wx1111111111111111": {
      "appSecret": "your-app-secret-1",
      "alias": "main"
    }
  }
}
```

**查看凭据存储位置：**

```bash
wenyan credential -l
```

**交互式配置凭据：**

执行该命令后，程序将引导你安全地输入凭据信息。重复执行可以添加多个公众号；再次输入相同 AppID 会更新对应凭据。

```bash
wenyan credential -s
```

配合 `--config` 可以将凭据写入指定的 JSON 配置文件：

```bash
wenyan credential -s --config ./wenyan.json
```

**查看已配置的公众号：**

```bash
wenyan credential --list
wenyan credential --list --config ./wenyan.json
```

列表只显示 AppID 和别名，不会显示 AppSecret。

**删除公众号凭据：**

```bash
wenyan credential --rm <appIdOrAlias>
wenyan credential --rm <appIdOrAlias> --config ./wenyan.json
```

**关于“别名 (Alias)”：**
在配置过程中，你可以为复杂的 AppID（如 `wx1234567890abcdef`）设置一个简单的别名（如 `my-mp` 或 `dev`）。
* **作用**：在后续执行发布命令时，你可以直接使用别名代替 AppID，极大地提高输入效率。
* **可选性**：别名是可选的。如果跳过，后续命令需直接输入 AppID。

### 参数说明

| 参数 | 简写 | 说明 | 必填 |
| :--- | :--- | :--- | :--- |
| `--location` | `-l` | 获取本地配置凭据的实际存储路径（默认 `credential.json`；配合 `--config` 输出指定配置文件路径） | 否 |
| `--set` | `-s` | 触发交互式设置流程，保存或更新微信公众号凭据 (AppID & AppSecret) | 否 |
| `--list` | - | 列出已配置的公众号（不显示 AppSecret） | 否 |
| `--rm` | - | 按 AppID 或别名删除公众号凭据 | 否 |
| `--config` | - | 指定 JSON 配置文件路径；也可通过 `WENYAN_CONFIG` 环境变量设置 | 否 |
