# Windows 封装实施计划

1. 在独立目录构建 Electron、Vite 产物、Spring Boot 发布 JAR、Java 21 和 MySQL 8.4，复用 Elsewhere 的图片、品牌和业务接口。
2. 用 Electron 管理回环 Web 网关、Java 后端和专用 MySQL 进程。应用退出时有序关闭进程。数据、配置和日志放在当前 Windows 用户目录。
3. 在系统浏览器完成 OAuth 授权，再把绑定了 state 的回调交给原桌面会话，继续使用后端的 HttpOnly cookie 和 PKCE 校验。
4. 用 NSIS 生成 Windows x64 安装包和免安装目录。使用独立测试数据安装并运行，验收应用及 API。记录外部服务配置和实测边界。
