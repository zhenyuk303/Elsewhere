# Elsewhere Windows 使用与维护

## 安装和运行

适用于 Windows 10/11 x64。运行 `Elsewhere-Setup.exe`，选择安装位置，并从桌面或开始菜单启动 **Elsewhere**。免安装版解压到普通文件夹后运行 `Elsewhere.exe`。第一次启动会初始化本机 MySQL，时间通常比后续启动长。安装和免安装启动共用当前 Windows 用户的数据目录。

退出时关闭主窗口。系统设置中的「应用 → 已安装的应用 → Elsewhere → 卸载」会移除安装文件和快捷方式。升级时关闭 Elsewhere，再运行新版安装包，使用同一 Windows 用户启动。

账号、照片、攻略、社区记录和本机配置保存在 `%LOCALAPPDATA%\Elsewhere`。其中 `mysql-data` 是独立 MySQL 数据目录，`mysql-credentials.dpapi` 由当前 Windows 用户保护，`browser` 保存桌面浏览数据。卸载保留这些文件。备份时先退出应用。跨电脑迁移应通过 MySQL 逻辑导出和导入，因为 DPAPI 凭据绑定原 Windows 用户。

## 服务清单

| 服务 | 部署和用途 |
| --- | --- |
| Electron、React | 自带桌面运行时和静态资源 |
| Spring Boot、Java 21 | 自带运行时，自动启动并绑定回环地址 |
| MySQL 8.4 | 默认自带独立实例，启动时初始化，关闭应用时停止，数据在用户目录。默认账号和社区的可见范围属于同一个 MySQL 实例 |
| Redis | 可选独立服务。启用时配置 `REDIS_HOST` 和 `REDIS_PORT`。每套独立 MySQL 应使用独立 Redis 实例。未配置时，私信历史和 WebSocket 仍由应用处理，在线状态显示未知 |
| Google、GitHub | 可选外部账号服务。需分别注册 OAuth 客户端并配置回调 |
| AutoDL 836 或兼容模型网关、DeepSeek | 可选远程 AI。按业务分别配置规划模型与问答模型，可用 DeepSeek 作为留空时的后端默认供应商 |
| Tavily、高德地图 | 可选外部服务。分别用于联网搜索、地图展示、景点定位和道路路线 |
| Microsoft Visual C++ x64 DLL | 安装包随附 MySQL 使用的三个运行库 DLL。Windows 仍须提供受支持的系统运行环境 |

[微软 Visual C++ x64 运行库](https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist) · [MySQL Windows 安装要求](https://dev.mysql.com/doc/refman/8.4/en/windows-installation.html)

本机默认创建独立社区。跨设备使用同一套账号和社区需部署共同的 Spring Boot 服务与 MySQL。数据库凭据由部署服务器保管。

开发环境可选的本机照片目录由 Vite 开发服务器提供。浏览器里尚未迁移的本机记录，先在原浏览器登录原账号触发迁移，再从桌面连接该 MySQL 实例。

## 继续使用已有本机数据库

只有需要连接已有数据时才配置这一步。先做数据库备份，在 Elsewhere 数据目录中创建 `desktop.json`，填写已运行的回环 MySQL 端口、库名和账号。示例：

```json
{
  "port": 45173,
  "mysql": { "port": 13306, "database": "elsewhere", "username": "elsewhere" }
}
```

在同一目录把 `services.properties.example` 复制为 `services.properties`，加入 `DB_PASSWORD=本机数据库账号密码`。启动时沿用现有项目的幂等建表流程。已有 MySQL 实例独立运行。删除 `desktop.json` 中的 `mysql` 配置可切回独立实例，两套数据分别保留。

## 本机服务配置

每台电脑由当前 Windows 用户在 `%LOCALAPPDATA%\Elsewhere\services.properties` 配置服务，修改后重启 Elsewhere。首次启动会在同一目录放置模板 `services.properties.example`，可复制模板后填写所需项目。配置文件包含服务凭据，请保存在该用户的数据目录。

已有开发环境时，可从仓库根目录运行下面的命令，将当前 PowerShell 进程和原有开发配置中的模型、高德地图、联网搜索及 OAuth 配置导入当前用户的数据目录。

```powershell
pwsh -File .\desktop\import-services.ps1 -SourceEnvFile .\backend\.env -FromEnvironment
```

按实际配置来源保留 `-SourceEnvFile`、`-FromEnvironment` 或同时使用两项。使用了自定义 Elsewhere 数据目录时，用 `-DataDir` 指定同一个绝对路径。导入器保留已有非空配置，填补空白和缺失项。需要 Redis 时，根据下方说明填写独立服务的连接配置。

- Google Web 应用回调使用 `http://127.0.0.1:45173/api/auth/oauth/google/callback`。GitHub OAuth App 回调使用 `http://127.0.0.1:45173/api/auth/oauth/github/callback`。系统浏览器授权后回桌面窗口。修改 `desktop.json` 的 `port` 时，同步更新提供方回调。默认端口被占用时，应用会在备用端口启动并提示该次启动的 OAuth 状态。
- 继续使用已有数据库和原 OAuth 账号时，为原有 Google 或 GitHub 客户端登记桌面回调，并填写对应的 `CLIENT_ID_*`、`CLIENT_SECRET_*`。Elsewhere 按提供方、客户端 ID 和账号识别登录身份。
- 分别填写 `ELSEWHERE_PLANNER_MODEL_URL`、`ELSEWHERE_PLANNER_MODEL_ID`、`ELSEWHERE_SEARCH_MODEL_URL` 和 `ELSEWHERE_SEARCH_MODEL_ID`。URL 使用完整的 `/v1/chat/completions` 路径。配置对应的 Bearer Key，或使用共同的 `ELSEWHERE_PRIVATE_AI_KEY`。
- 如果模型只监听远程主机的回环地址，可由桌面版建立 SSH 转发。请先在本机用 OpenSSH 验证远程主机指纹，把允许登录的专用密钥留在当前 Windows 用户目录。将下方的 `aiSsh` 对象合并进数据目录的 `desktop.json`，填写远程端口。`searchPort` 可以省略，只启用 Guides AI 的转发。修改后重启 Elsewhere。
- 更新兼容 OpenAI Chat Completions 的模型时，替换服务侧模型或调整这里的 URL、ID 和 Key，重启 Elsewhere 即可。AI 不可达时按原有界面提示重试，浏览、账号和非 AI 的数据功能仍使用本机服务。
- DeepSeek 使用 `DEEPSEEK_ELSE_API_KEY`，可用 `ELSEWHERE_DEEPSEEK_MODEL` 指定模型。Tavily 使用 `ELSEWHERE_WEB_SEARCH_API_KEY`。高德地图读取 `AMAP_JS_KEY`、`AMAP_SECURITY_JS_CODE` 和 `AMAP_WEB_KEY`，分别用于加载地图、验证地图请求及调用路线服务。
- Redis 在线状态需要已运行的 Redis 实例。将 `REDIS_HOST` 和 `REDIS_PORT` 设为该实例的地址和端口，如需认证再填写 `REDIS_PASSWORD`。每套独立 MySQL 使用独立的 Redis 实例，或在同一个支持逻辑数据库的 Redis 实例中配置独立的 `REDIS_DATABASE`。

```json
{
  "aiSsh": {
    "host": "model.example.com",
    "user": "model-operator",
    "port": 22,
    "identityFile": "C:/Users/your-name/.ssh/elsewhere-model",
    "plannerPort": 18082,
    "searchPort": 18083
  }
}
```

配置 `aiSsh` 后，桌面会为所选模型使用空闲回环端口，并在连接断开后定期重连。该配置为所选模型提供 URL，模型 ID 和 API Key 仍从 `services.properties` 读取。自部署服务需提供 `/v1/models` 与 `/v1/chat/completions`，模型服务通过回环地址接入时，可以使用仅由 SSH 保护的无 API Key 部署。Guides AI 显示当前提供方和自部署服务连接状态。配置了自部署规划模型时，SSH 或模型服务不可用会显示提示，规划请求不会切换提供方。桌面版退出时会关闭它自己启动的 SSH 转发。

## 启用本机社区测试账号

社区预设作者可使用拼音账号登录。先退出当前 Elsewhere，在本机 PowerShell 把测试密码放入当前进程的 `ELSEWHERE_LOCAL_ACCOUNTS_PASSWORD` 环境变量，再用 `--provision-local-accounts` 启动安装版。作者继续关联原来的帖子、关注和私人笔记，作者主页的 **Message** 会进入实时私信。执行一次后，常规启动即可使用这些账号。安装文件本身不包含测试密码。

这个操作仅适用于桌面应用托管的 MySQL。`--reset-local-passwords` 会同时重设该数据目录中已有账号的密码并注销旧会话。执行前，应用把原用户名及密码哈希备份为同一数据目录下的 `account-credentials-*.dpapi`，由当前 Windows 用户保护。仅在有权限修改的本机测试数据库上使用共享测试密码。

## 构建与发布

在 Windows x64 构建机准备 Git、支持项目版本的 Node.js、Maven 和 JDK 21 或更高版本。从仓库根目录运行 `pwsh -File desktop/build.ps1 -BuildRoot D:\Elsewhere-Desktop-Release`。构建脚本会输出独立构建目录及 `Elsewhere-Setup.exe`、`Elsewhere-Portable.zip` 和校验值文件。`-SkipPortable` 可只构建安装版，两个 Skip 开关同时使用可只构建解包目录。修改受 Git 管理的前后端资源后重新运行脚本即可。新增前后端资源先纳入 Git 的文件清单。

发布前使用可用的 Windows 代码签名证书签署产物，并用代表用户环境的干净 Windows 验收。Electron 和 Java 的构建输入采用发布方摘要校验，MySQL ZIP 随 Oracle 公布的摘要校验。再分发组件时保留各运行时的原始许可，并按相应许可提供所需的对应源码。Electron、Chromium 和 Java 的许可随其运行时提供，MySQL 的许可随 `resources\elsewhere\mysql\LICENSE` 提供。

[Electron 45.6.1](https://github.com/electron/electron/releases/tag/v45.6.1) · [Temurin 21.0.13+9](https://github.com/adoptium/temurin21-binaries/releases/tag/jdk-21.0.13%2B9) · [MySQL 8.4 下载及源码](https://dev.mysql.com/downloads/mysql/8.4.html)
