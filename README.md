# Elsewhere

## MySQL 数据库共享（小组使用）

组员安装 **MySQL Server 8.4**，默认端口 **3306**。项目保留 Spring Boot + MySQL 架构。

### 首次拉取和导入

1. 安装 Java 21 或更新版本、Maven、Node.js 和 MySQL Server 8.4，然后 `git pull`。
2. 执行 `mysql -u root -p`，在 MySQL 提示符运行下面的 SQL，将密码占位值替换为自己的本机密码。

```sql
CREATE DATABASE IF NOT EXISTS elsewhere CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'elsewhere'@'localhost' IDENTIFIED BY '替换为自己的本机密码';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, REFERENCES, INDEX ON elsewhere.* TO 'elsewhere'@'localhost';
EXIT;
```

已有用户的密码由本机管理员管理，`CREATE USER IF NOT EXISTS` 会保留原密码。

3. 从项目根目录复制配置示例。已有 `backend/.env` 时直接编辑该文件，保留自己的其他配置。

```powershell
Copy-Item backend/.env.example backend/.env
```

在 `backend/.env` 填写自己的连接参数。

```properties
DB_URL=jdbc:mysql://127.0.0.1:3306/elsewhere?characterEncoding=UTF-8&connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true
DB_USERNAME=elsewhere
DB_PASSWORD=填写自己的本机密码
```

4. 从项目根目录运行导入工具。首次会由 Maven 准备项目 JDBC 依赖。

```powershell
./backend/tools/share-db.ps1 -Action Import
```

这会导入 `database/shared.sql` 中 15 张表的结构。随后启动后端和前端，在页面注册自己的账号。默认后端 8080，前端 5173。

```powershell
cd backend
mvn spring-boot:run
```

另开终端，从项目根目录运行 `npm ci` 和 `npm run dev`。注册后，可以将共享开发初始数据关联到本机账号。

```powershell
./backend/tools/share-db.ps1 -Action Import -OwnerUsername your_username
```

把 `your_username` 换成本机已注册的用户名。工具按用户名查找本机用户 ID，跳过已有同 ID 记录。首次打开足迹也会自动生成原有 34 张内置照片，已经生成时导入会保留它们及本机编辑。

### 导出并通过 GitHub 共享

`database/shared.sql` 包含数据库表定义和开发初始数据。初始数据来自 `database/dev-seeds.json`，当前为 34 张项目内置省份照片，城市、日期、备注和主题为空。需要共享其他开发文案时，先编辑 JSON 并确认内容可公开，再执行导出。

```powershell
./backend/tools/share-db.ps1 -Action Export
git diff -- database/shared.sql database/dev-seeds.json
git add database/shared.sql database/dev-seeds.json
git commit -m "chore: update shared development database SQL"
git push
```

工具只从当前 MySQL 读取表结构，真实表记录的导出数量固定为 0。真实账号、密码摘要、会话令牌、OAuth 绑定/state/PKCE、私人照片二进制及私人备注均留在本机。共享图片只引用仓库 `public/images/carousel/` 中的公开资源。表结构变更时同步维护 Spring Boot 的 `backend/src/main/resources/schema.sql`。

队友拉取后运行下面的命令。

```powershell
git pull
./backend/tools/share-db.ps1 -Action Import -OwnerUsername your_username
```

导入会建立缺失表并增量添加初始数据，重复执行不会重复新增或覆盖本机记录。SQL 使用 `CREATE TABLE IF NOT EXISTS`，已有表的字段变更需要单独审核的增量迁移。已有足迹的内容更新由组员在页面确认修改。

也可使用 MySQL Command Line Client 导入，将 `SOURCE` 路径改为项目的绝对路径。

```sql
USE elsewhere;
SET @shared_owner_username = 'your_username';
SOURCE C:/path/to/Elsewhere/database/shared.sql;
```

首次只建表时把 `@shared_owner_username` 设为 `NULL`。导入初始数据前须注册对应账号。优先使用项目工具，它会检查账号并报告新增记录数。

### 检查并启动本机 MySQL

在 Windows 中，先用 `Get-Service *mysql*` 检查安装时注册的 MySQL 服务。若服务已停止，在「服务」应用中启动该实例，或在管理员 PowerShell 运行 `Start-Service -Name <实际服务名>`。服务名以本机安装时的配置为准。[MySQL Windows 服务文档](https://dev.mysql.com/doc/refman/8.4/en/windows-start-service.html)

本机独立 MySQL 8.4 实例使用它自己的端口。Windows 上如果已配置 `Elsewhere Local MySQL` 计划任务，且 `DB_URL` 指向 `127.0.0.1:13306/elsewhere`，可在本机 `backend/.env` 加入 `ELSEWHERE_START_LOCAL_MYSQL=true`。IDEA 启动后端时会自动启动这个任务，最多等 40 秒接收 MySQL 握手，再按原流程验证账号及库表。需要单独启动数据库时可运行 `Start-ScheduledTask -TaskName 'Elsewhere Local MySQL'`。默认安装的 MySQL 服务一般使用 **3306**，同一台电脑上可能同时运行两套数据库。

在 PowerShell 检查 `DB_URL` 中的端口，再用项目账号验证目标库。以下命令以 3306 为例，另一实例按实际端口替换。

```powershell
Test-NetConnection -ComputerName 127.0.0.1 -Port 3306
mysql --protocol=TCP -h 127.0.0.1 -P 3306 -u elsewhere -p -D elsewhere -e "SELECT VERSION(), @@port, DATABASE();"
```

若 `TcpTestSucceeded` 为 `False`，先确认目标实例已启动。若端口可达但 MySQL 拒绝登录，检查账号、密码及服务端的账号主机和授权。若报未知数据库，先确认连接的是存放原数据的实例。仅首次搭建新库时执行建库和导入步骤。

仓库里的 `backend/compose.yaml` 是旧环境配置。本机启动流程使用直接运行的 MySQL 8.4。

### 敏感数据与 Git

数据库密码及 OAuth 凭据填写在被忽略的 `backend/.env` 中。Spring Boot 从项目根目录或 `backend/` 启动时都会读取该文件。进程环境变量优先于文件。从项目根目录启动时，`backend/.env` 的同名项优先于根目录 `.env`。`backend/.env.example` 仅包含占位值。

Git 已忽略 `.env`、H2 `.mv.db`/`.trace.db`、`backend/data/` 和 `database/private/`。旧 `data/elsewhere.mv.db` 已取消 Git 跟踪，本机文件保留。私人完整备份放在 `database/private/`。提交前检查 `git diff --cached`。

历史提交中已出现的 OAuth Secret 和数据库文件仍可能存在于 Git 历史。取消跟踪影响后续提交，已分享的旧 Secret 应在提供方控制台轮换，历史清理由小组另行协调。

A travel authentication demo with signup/login, a timed destination carousel, and a liquid airplane-runway transition. A small Spring Boot service now handles real accounts and sessions.

## Run locally

```bash
npm install
npm run dev
```

Start the backend first (see below), then open the URL printed by Vite. The login page is always shown first when the app opens.

## Backend (IntelliJ IDEA)

在 IDEA 中打开仓库并导入 `backend/pom.xml`，使用 Java 21 或更新版本。在运行配置中选择 `com.elsewhere.ElsewhereApplication` 和 `elsewhere-backend` 模块，工作目录设为项目根目录或其 `backend/`。先确认目标 MySQL 端口可连接，再运行 `ElsewhereApplication` 和 Vite。Vite 默认把 `/api` 转发给 `http://localhost:8080`。

数据库默认地址为 `127.0.0.1:3306/elsewhere`，默认账号为 `elsewhere`。按实际实例填写 `backend/.env` 中的 `DB_URL`、`DB_USERNAME`、`DB_PASSWORD`。若通过 Windows 用户环境设置变量，完全退出再打开 IDEA，使新的运行进程继承它们。

启动时 HikariCP 会验证首次连接。MySQL JDBC 默认 TCP 连接超时为 3 秒，连接池等待连接的上限为 5 秒。已有的 `schema.sql` 只用 `CREATE TABLE IF NOT EXISTS` 建立缺失表。任何初始化 SQL 错误会终止启动。H2 仅用于自动测试和历史迁移工具。

Passwords are stored as BCrypt hashes, with an HttpOnly session cookie after registration or login. Sessions last seven days and their SHA-256 token hashes remain in the local database.

For a classroom demo, set `ELSEWHERE_DEMO_USERS=true` and `ELSEWHERE_DEMO_PASSWORD` to a password of at least eight characters before starting the backend. This creates four users once: `traveler`, `atlas`, `rivers`, and `skyline`. Demo users are disabled by default.

Run `mvn test` from `backend/` to verify the API. `POST /api/auth/register` accepts `username`, `password`, and `agreementAccepted`. New passwords must be 8–72 characters and contain an uppercase letter (A–Z), a lowercase letter (a–z), a digit (0–9), and a punctuation mark or symbol. BCrypt also limits the UTF-8 representation to 72 bytes. Existing accounts keep their current BCrypt hashes and may log in with their existing passwords.

`POST /api/auth/login` accepts username and password. A missing account and a wrong password both return the same 401. Within a ten-minute window, five failures for the same username and IP, or 30 failures for one IP across usernames, temporarily block further attempts in that window with 429. The counters are in memory and apply per backend process. The IP comes from the servlet request. For multiple clients behind a reverse proxy, configure the servlet container to trust only your proxy and have the proxy replace client-supplied forwarding headers.

`GET /api/auth/me` checks the session. Successful authentication replaces the session token carried by the request, and `POST /api/auth/logout` revokes the current token. Cookies use `HttpOnly` and `SameSite=Lax`, with `Secure` on HTTPS. Set `ELSEWHERE_SECURE_COOKIES=true` when serving HTTPS behind a TLS terminator that leaves the backend connection on HTTP.

Same-origin API writes require `X-Elsewhere-Request: 1`, including login, signup, logout, OAuth start and footprint writes. Browser clients use the Vite proxy locally. Keep API CORS restricted to trusted origins for this CSRF protection. OAuth callbacks continue to use one-time state and PKCE.

## GitHub and Google login

The GitHub and Google buttons use the backend OAuth authorization-code flow. Configure `CLIENT_ID_GITHUB`, `CLIENT_SECRET_GITHUB`, `CLIENT_ID_GOOGLE`, and `CLIENT_SECRET_GOOGLE` in the ignored `backend/.env` or backend process environment. The current local credentials have been retained in that file. Restart the backend after changing them.

Register these exact callback URLs in a GitHub OAuth App and a Google OAuth **Web application** client:

| Provider | Local callback URL | Optional override |
| --- | --- | --- |
| GitHub | `http://127.0.0.1:5173/api/auth/oauth/github/callback` | `GITHUB_REDIRECT_URI` |
| Google | `http://127.0.0.1:5173/api/auth/oauth/google/callback` | `GOOGLE_REDIRECT_URI` |

Open the app at `http://127.0.0.1:5173/` when using those defaults. `localhost` and `127.0.0.1` have different browser cookies: if you choose `localhost`, set both redirect URI overrides to the matching `localhost` URL and register those URLs with the providers. Production callbacks must use the site's HTTPS origin, with `/api/` routed to the backend. GitHub's callback registration and Google's authorized redirect URI must match the URLs used by the backend.

The frontend calls `POST /api/auth/oauth/{github|google}/start`, receives a provider authorization URL, then navigates there. The callback at `GET /api/auth/oauth/{github|google}/callback` verifies a one-use browser-bound `state` and PKCE code verifier, exchanges the code on the backend, retrieves the provider's stable user ID, and issues the existing HttpOnly session cookie. The provider access token and client secret are never sent to the frontend or stored in MySQL. The `oauth_identities` table maps a GitHub user ID or Google `sub` to a local user. It does not automatically merge with an existing password account; that would require a separate account-linking flow with ownership checks.

## Quality checks

Footprints use authenticated MySQL-backed APIs for listing, adding, editing, deleting, and photo retrieval. New private albums start empty. An untouched bundled template is hidden from the album without deleting it. Edited template records and user uploads are still shown. Existing browser records are imported on opening the journal with source-ID deduplication. See [the backend completion report](docs/backend-completion.md) for the schema, API contract, H2 migration, startup details, and verification results. To preview on another backend port, set `BACKEND_URL` before running Vite.

```bash
npm test -- --run
npm run typecheck
npm run build
```

## Footprints

After logging in, choose **Footprints** in the primary navigation. Every account starts with one photo for each of the 34 destinations in `travelSlides`. Edits, additions, deletions, and uploaded photographs are saved by the authenticated MySQL-backed APIs. Photo and province are required. City, date, note and theme are optional. Filters match the labels saved on each photo.

### 新增足迹 · 照片分帧上传

浏览器沿用原有压缩流程，最长边为 1120px，上传上限为 4 MiB。每帧最大 256 KiB。浏览器收到服务器确认后显示进度并发送下一帧。网络失败时自动查询服务器确认过的帧，最多重试两次。若仍失败，保持编辑窗口打开，恢复网络后点击 **Retry upload**。

| 请求 | 用途 |
| --- | --- |
| `POST /api/footprints/uploads` | 提交总字节数、图片类型、整图 SHA-256，取得上传 ID |
| `PUT /api/footprints/uploads/{id}/frames/{index}` | 上传二进制帧，编号从 0 开始。头字段 `X-Frame-Offset`、`X-Frame-Length`、`X-Upload-Size` 和 `X-Frame-SHA256` 分别标明偏移、长度、整图大小和帧校验值 |
| `GET /api/footprints/uploads/{id}` | 查看已确认帧及上传状态 |
| `POST /api/footprints` | 使用 `uploadId` 和原有足迹字段组装图片、校验整图并保存 |
| `DELETE /api/footprints/uploads/{id}` | 取消尚未完成的上传 |

上传会话和帧存入 MySQL，后端重启后可以继续。没有新帧的会话会在 24 小时后过期。保存成功后立即清除临时帧，并保留会话 24 小时，以便重试保存时返回同一条足迹。

演示时以 HTTPS 或 `localhost` 打开网站，选一张压缩后仍超过 256 KiB 的照片。在浏览器开发者工具的 Network 面板选择慢速网络，保存时观察 `frames/0`、`frames/1` 等请求。收到一帧确认后临时选择 Offline，保持编辑窗口打开，恢复联网后查看 `GET /uploads/{id}` 和后续帧请求。

## 攻略与社区

登录后可保存攻略草稿、发布攻略、撰写社区帖子，或把本人已发布的攻略和已有足迹分享到社区。攻略工作区按账号隔离，社区首页展示会员已发布内容与精选帖。帖子中的分享内容为发布时的副本，原始足迹和上传图片仍由所属账号访问。

Spring Boot 启动时为 MySQL 补建精选帖相关表，从 `backend/src/main/resources/community/` 只导入缺失的精选帖和作者。重复启动保留原有数据。首页、关键词搜索、AI 搜索、详情及作者页都读取 MySQL。精选帖保存正文、地点、作者、排序、图片地址、替代文字和头像地址，公开图片文件继续由 `public/images/` 提供。

注册会员使用 `users` 表保存账号和 BCrypt 密码哈希。启动时，`community_editorial_author_accounts` 把每位精选作者关联到独立的系统作者账号，保留原帖 ID 和精选来源。系统作者账号只用于内容归属，禁用密码登录、OAuth 登录及 Session。已有会员按原方式注册和登录。

精选帖的点赞、评论、关注和私人笔记均按账号存储。首次在原浏览器打开社区时会迁移该账号的精选帖互动。原本仅保存在浏览器里的评论仅本人可见，精选作者页上的笔记也是私人记录。共享 SQL 仅包含表定义和原有公开足迹初始数据。

Guides 的 AI Travel Planner 会把对话、当前行程、可撤销的行程版本和地图路线自动保存到当前账号的 MySQL 工作区。提交后可以返回 Guides 或刷新页面，后端继续执行，重新打开工作区即可查看进度或结果。选择 New Plan 会清空当前工作区。已通过 Save to Guides 保存的攻略可在 Guides 中继续编辑。工作区内容不会进入共享 SQL。

| 操作 | 接口 |
| --- | --- |
| 读取本人攻略，保存草稿或已发布攻略 | `GET /api/guides`、`PUT /api/guides/{id}` |
| 读取社区列表、关键词搜索及游标翻页 | `GET /api/community/posts`，参数 `section`、`q`、`after`、`limit` |
| 保存本人帖子草稿，发布帖子 | `GET /api/community/drafts`、`PUT /api/community/drafts/{id}`、`PUT /api/community/posts/{id}` |
| 读帖、点赞或取消、读取及提交评论 | `/api/community/posts/{id}` 及其 `/like`、`/comments` 子路径 |
| 读取、设置和取消关注 | `GET /api/community/following`、`PUT` 或 `DELETE /api/community/following/{id}` |
| 读取精选作者的帖子 | `GET /api/community/editorial/authors/{id}/posts` |
| 迁移本人旧互动，保存精选作者的私人笔记 | `POST /api/community/editorial/browser-import`、`GET /api/community/editorial/messages`、`POST /api/community/editorial/messages/{id}` |
| 确认图片分帧上传并读取本人图片 | `POST`、`GET /api/travel-media/{id}`。已分享图片通过对应帖子读取 |

演示时让两个账号连接同一套后端和 MySQL。A 在 Guides 保存并发布攻略，再从 Community 的分享菜单发布。B 刷新社区后搜索该攻略并评论，A 重新打开帖子即可读到评论。也可以由 A 分享一条带私有照片的足迹，B 能看到帖内照片，A 的原始足迹仍由 A 的账号访问。跨设备挑选并上传图片时，通过 HTTPS 打开前端。

### Community 真人私信与在线状态

登录后可以从真人作者页的 **Message** 进入一对一文字聊天，也可以在 **Messages → Chats** 打开已有会话。私信和服务端 UTC 时间保存在 MySQL，前端按本地时区显示。已有精选作者的私人笔记在 **Private notes** 中。

- 像平常一样在 IDEA 运行 `ElsewhereApplication`，前端运行 `npm run dev`。Spring Boot 启动时会建缺失的私信表。
- 在线状态默认连接 `127.0.0.1:6379`。可在 IDEA 运行配置的环境变量或本机 `backend/.env` 设置 `REDIS_HOST`、`REDIS_PORT`，按需设置 `REDIS_PASSWORD`。可以使用已有 Redis，或从安装了 Redis 的 WSL Linux 环境启动服务。
- 在线状态每条 WebSocket 连接独立续期。浏览器约每 25 秒发送一次心跳，异常断线的在线标记在约 90 秒后过期。Redis 未配置或不可用时显示「状态未知」，聊天和历史仍走 MySQL。

Use the wheel, drag the photos, or press the arrow keys to browse an endless loop of photos matching the current filters. Selecting a photo scrolls the reel to bring it to the right and opens its details.

The gallery uses derived WebP thumbnails stored in `public/images/footprint-thumbs`. If the login carousel assets change, run `node scripts/generate-footprint-thumbnails.mjs` from this directory with FFmpeg installed and verify the one-to-one asset pairing. This command does not replace the login carousel files.

In local development, set `FOOTPRINTS_LOCAL_DIRECTORY` and `FOOTPRINTS_LOCAL_OWNER_ID` in `.env.local` to use a private folder of province-named JPGs for one account. Sign in as the owner and read its numeric `id` from `/api/auth/me` when migrating a previous `FOOTPRINTS_LOCAL_USERNAME` setting. The dev server checks the session's account ID before serving the directory listing or an image. The files stay outside the production bundle.

Generate private thumbnails with `node scripts/generate-footprint-thumbnails.mjs <photo-folder> <thumbnail-folder>` and set `FOOTPRINTS_LOCAL_THUMBNAILS` to the destination in `.env.local`. Use a destination outside the project and rerun the command when its source photos change.

`FootprintsPage` uses the server repository and account-scoped APIs described in the backend report. `Footprint.suggestedThemes` reserves a theme and a confidence ratio (0–1) for future suggestions. Filtering uses the user's saved `themes`.

## Guides AI 与 Community AI

在启动 Spring Boot 的环境中设置以下变量。用 IDEA 启动时，设置后重启 IDEA，使运行配置读到新值。

| 变量 | 用途 |
| --- | --- |
| `DEEPSEEK_ELSE_API_KEY` | 对应私有模型 URL 留空时使用的 DeepSeek 凭据 |
| `ELSEWHERE_DEEPSEEK_MODEL` | 可选，默认为 `deepseek-flash` |
| `ELSEWHERE_PLANNER_MODEL_URL` | 可选的 Guides 规划模型地址，填写完整的 `/v1/chat/completions` URL。留空使用 DeepSeek |
| `ELSEWHERE_PLANNER_MODEL_KEY` | 私有规划模型的 Bearer 密钥，由后端读取 |
| `ELSEWHERE_PLANNER_MODEL_ID` | 私有规划模型 ID，默认为 `qwen3-14b-guidance-geo-v2` |
| `ELSEWHERE_SEARCH_MODEL_URL` | 可选的 AI Search 问答模型地址，填写完整的 `/v1/chat/completions` URL |
| `ELSEWHERE_SEARCH_MODEL_KEY` | 可选的 AI Search 专用 Bearer 密钥 |
| `ELSEWHERE_SEARCH_MODEL_ID` | AI Search 模型 ID，默认为 `qwen3-14b-elsewhere-search` |
| `ELSEWHERE_PRIVATE_AI_KEY` | 两个私有端点使用同一个密钥时，后端可在此配置一次 |
| `ELSEWHERE_WEB_SEARCH_API_KEY` | 可选，Tavily 搜索凭据。也可使用 `TAVILY_API_KEY` |
| `AMAP_JS_KEY` | 高德 Web 端（JS API）Key，供 Guides 的 AI Travel Planner 地图加载 SDK |
| `AMAP_SECURITY_JS_CODE` | 与该 Key 对应的安全密钥，由后端地图代理读取 |
| `AMAP_WEB_KEY` | 高德 Web 服务 Key，用于识别行程地点和查询实际道路线路，由 Spring Boot 读取 |

Guides 初次打开时没有行程，提出包含目的地与天数的规划需求后生成行程卡片，可继续修改或保存为攻略草稿。路线图按每日停靠顺序显示景点标记和高德实际道路线路，可切换查看单日或全部日期。中国大陆覆盖范围内，直线距离不超过 3 公里的路段尝试步行路线，更远的路段使用驾车路线。未确认地点或路段时页面会提示。高德 JS Key 白名单须包含实际访问前端的主机名。

生成行程时，后端按用户提到的地名检索行政区划与本地景点参考，再将相关资料交给模型。高德按确认后的行政区代码查询地点，后端复核返回的地点代码。地点全部未定位时，地图可用高德返回的城市中心显示大致范围。数据覆盖、来源和更新依据见[地理数据说明](backend/src/main/resources/geography/SOURCES.md)。

Community 的 Search AI 查询 MySQL 已发布帖子及首页共用的编辑精选目录。回复开头与推荐卡片使用同一批搜索结果，简单的找帖请求直接展示结果。需要解读帖子或网页内容时，问题和检索到的公开片段会发给模型。需要公开最新信息时，使用 Tavily 搜索并单独列出网页来源。模型不可用时，已检索的原帖和网页仍可打开。缺少 Tavily 凭据时，站内检索可用，联网区会提示未配置。

使用 836 时，Guides 走地理增强 LoRA，AI Search 走关闭思考模式的基础 Qwen3-14B。后端分别使用 `http://127.0.0.1:18182/v1/chat/completions` 和 `http://127.0.0.1:18183/v1/chat/completions`。SSH 转发把本机端口接到 836 的回环端口 18082 和 18083。密钥放在忽略提交的 `backend/.env`，或由部署环境注入。

私有模型暂时无法连接时，两处页面均提示重试。Guides 会保留已有行程及未成功发送的请求，AI Search 会继续显示已经检索到的来源。清除对应的私有模型 URL 并重启后端可切回 DeepSeek。

Vite 已将 `/_AMapService` 转发到 Spring Boot。部署静态前端时，在同一站点将 `/api/` 和 `/_AMapService/` 转发到 Spring Boot，保留原请求路径。

## Project scope

- React + TypeScript + Vite
- A small Spring Boot login/register backend with MySQL
- Signup and login mode changes stay entirely in the left panel
- The destination carousel uses a 2.5-second color reveal, 3-second hold, and 1.2-second horizontal slide
- Successful server authentication triggers the liquid runway and airplane transition into a placeholder home view
- Reduced-motion preferences are respected

Travel image entries and location labels are defined in [`src/features/carousel/carouselData.ts`](src/features/carousel/carouselData.ts). Replace the imported local images there to update the carousel.
