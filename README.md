# Universal Media Background for SillyTavern

SillyTavern 全格式动静态背景扩展（支持任意后缀图片、GIF/APNG 动图与 MP4/WebM/MOV/MKV/OGV 等视频免转码直放，并支持与 Antigravity 背景工作台一键双端同步）。

## 功能特性

- **全格式免转码直放**：直接通过 `<video>` 与 `<img>` 原生硬件解码渲染 `.mp4`、`.m4v`、`.webm`、`.mov`、`.mkv`、`.ogv`、`.ogg`、`.avi`、`.gif`、`.apng`、`.webp`、`.avif`、`.png`、`.jpg`、`.jpeg`、`.jfif`、`.bmp`、`.ico`、`.svg`、`.tiff`、`.jxl` 等格式，无需漫长的动态 WebP 转码。
- **IndexedDB 原生二进制存储 + 可选服务端共享**：本地大体积高清视频直接存入浏览器 IndexedDB（零 Base64 膨胀），同时支持勾选将 `<= 45 MB` 的素材同步写入酒馆 `user/files/` 目录供局域网手机或多设备共享。
- **三级作用域绑定**：支持全局默认背景、按角色自动切换背景（`绑定当前角色`）、按单条聊天记录锁定背景（`绑定当前聊天`）。
- **精细画面与播放控制**：支持调节不透明度、高斯模糊（自动边缘补偿防黑边）、暗化护眼遮罩、聊天框半透明毛玻璃联动、亮度/对比度/饱和度、铺满方式、水平/垂直焦点 `X/Y`、视频倍速、静音与音量、切出窗口自动暂停省电。
- **Antigravity 双端同步桥接**：支持一键读取或自动接收 Antigravity `media-background` 插件推送的背景与画面参数。
- **斜杠命令（STScript）**：
  - `/umb-url <URL>`：直接将指定图片/GIF/视频链接设为当前背景
  - `/umb-sync`：立即拉取反重力端推送的最新同步背景
  - `/umb-clear`：关闭扩展背景并无损恢复酒馆原生 `#bg1` 背景

## 在 SillyTavern 中安装

1. 打开 SillyTavern 顶部 **扩展（Extensions，积木图标）** → 点击 **安装扩展（Install Extension）**。
2. 粘贴本仓库的 GitHub URL，点击安装即可。
3. 在扩展面板展开 **「全格式媒体背景 (Universal Media Background)」** 即可拖拽导入任意图片、GIF 或视频。

## 兼容要求与安全边界

- 推荐客户端版本：`SillyTavern >= 1.18.0`（同时内置旧版无 `hooks` 幂等回退初始化，兼容 `1.14.0+`）。
- 纯浏览器端 UI Extension，无需开启 `enableServerPlugins`，不读取聊天密钥、不拦截生成提示词；禁用或卸载时自动释放视频解码器并还原原生 `#bg1` 图层。
