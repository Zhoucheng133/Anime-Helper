# Anime Helper

<img src="assets/icon.svg" width=100></img>

![License](https://img.shields.io/badge/License-MIT-dark_green)
![Docker Pulls](https://img.shields.io/docker/pulls/zhouc1230/anime-helper)

这个项目由ElysiaJS和Vue开发  
前端页面的仓库[在这里](https://github.com/Zhoucheng133/Anime-Helper-UI)

> [!NOTE]
> 如果无法直接访问 Bangumi API，可以使用我的 Cloudflare 镜像服务，每日限 10 万次请求。
> 本人不确保镜像的速度和稳定性

## 目录
- [功能](#功能)
- [截图](#截图)
- [快速开始](#快速开始)
  - [部署](#部署)
  - [更新](#更新)
- [手动部署](#手动部署)
- [下载器配置](#下载器配置)
- [一些API](#一些api)
- [赞助](#赞助)

## 功能

点击右上角的齿轮打开「设置」。外观支持跟随系统、浅色和深色，选择保存在当前浏览器。登录后还可以配置下载器和 BGM 镜像。

### 列表
- 手动添加已完结的番剧，并且可以编辑观看进度
- 手动添加更新中的番剧，你需要添加更新周和已更新的集数，自动计算已经更新的集数
- 通过 Bangumi 搜索查看番剧简介、评分、放送日期和制作信息
- 在添加弹窗中选择手动添加，或从 Bangumi 搜索并导入番剧信息
- 你也可以从`每日放送`页面中自动添加更新中的番剧
- 筛选番剧列表，分类方式有`所有`, `进行中`(没看完的), `更新中`, `已完结`, `已看完`, `搜索`和`更新周`

### 每日放送
- 通过Bangumi API获取每周更新的番剧
- 点击番剧可以查看番剧信息和自动添加到`列表`中

### 最近更新
- 显示最近更新的番剧（你可以选择来源是`蜜柑计划`或者`Kisssub`）
- 复制磁力链接或者种子链接
- 自动添加到`下载器`的番剧列表中
- 直接下载 **(需要配置下载器)**

### 搜索
- 搜索番剧 (受限于Kisssub的RSS限制，显示的结果不一定完整)
- 和`最近更新`一样，你可以复制磁力链接或者种子链接、添加到`下载器`的番剧列表中或者直接下载

### 下载器
- 将正在更新的番剧添加到番剧列表中（需要你填写字幕组和番剧名称），监听`蜜柑计划`或`Kisssub`的RSS列表，匹配的会自动下载
- 在「设置 → 下载器」中配置 `Aria2`、`qBittorrent` 或 `Transmission`，可先检验连接再保存
- 未配置时，在「搜索」或「最近更新」确认下载会自动打开下载器设置。保存后再次点击下载即可
- 支持自定义更新频率（为保护RSS服务，最低频率为10分钟）
- 支持添加排除关键字（比如遇到`720P`关键词不会下载）

### BGM 镜像

在「设置 → BGM 镜像」中填写 HTTP 或 HTTPS 镜像的基础地址。如果同一个镜像同时支持两种请求，可以在两栏填写相同的地址。

| 设置项 | 替换的官方地址 | 用途 | Docker 环境变量 |
| - | - | - | - |
| API 镜像地址 | `https://api.bgm.tv` | 服务器获取每日放送、Bangumi 搜索结果、条目详情和剧集信息 | `bgmAPI` |
| 图片镜像地址 | `https://lain.bgm.tv` | 浏览器加载番剧封面 | `bgmLain` |

开启「不使用任何镜像」并保存后，API 和图片都将直连官方地址，即使 Docker 设置了环境变量也不会使用镜像。开关状态和镜像地址保存在数据库中，重启后仍然有效。

开关默认关闭。关闭时，两项独立生效，优先使用设置中保存的地址，其次使用对应的环境变量，最后使用官方地址。清空任意一栏并保存即可取消该项覆盖，无需重启服务。

## 截图

以下截图使用示例数据，番剧资料和封面来自 [Bangumi](https://bgm.tv/)。

### 列表

![追番列表、筛选与观看进度](./screenshots/list1.png)

![在添加番剧弹窗中从 Bangumi 搜索](./screenshots/list2.png)

### 每日放送

![按星期浏览番剧与已添加标记](./screenshots/calendar1.png)

![番剧详情、评分、剧情简介和制作信息](./screenshots/calendar2.png)

### 最近更新

![最近更新的资源、字幕组和视频规格](./screenshots/recent1.png)

### 搜索

![按番剧名称搜索资源](./screenshots/search1.png)

### 下载器

![自动下载列表与排除关键字](./screenshots/downloader1.png)

![下载器连接和 RSS 更新设置](./screenshots/downloader2.png)

## 快速开始

### 部署

本项目需要使用 Docker 进行配置。

> [!NOTE]
> 你需要修改下面命令中带有尖括号的内容（包括尖括号本身）。如果打算登录后再配置镜像，或不需要镜像，可以省略 `bgmAPI` 和 `bgmLain` 两行。

```bash
sudo docker run -d \
--restart always \
--name anime-helper \
-e TZ=<时区> \
-e bgmAPI=<bangumi api镜像> \
-e bgmLain=<bangumi lain镜像> \
-p <主机端口>:3000 \
-v <主机上存储数据库的位置*>:/app/db \
zhouc1230/anime-helper:latest
```

| 参数 | 内容说明 |
| - | - |
| `TZ` | 时区，例如 `Asia/Shanghai` |
| `bgmAPI` | 可选，API 镜像的备用地址 |
| `bgmLain` | 可选，图片镜像的备用地址 |
| `<主机端口>` | 映射到宿主机的端口，例如 `3000` |
| `<主机上存储数据库的位置>` | 主机上存储数据库的绝对路径，保证存在并且可以读写的目录即可 |

> [!TIP]
> **部署示例**：
> 如果你的网络环境无法直接访问 Bangumi，使用我的镜像服务，且希望将容器端口映射为 `5000`，数据库存放在 `/opt/anime-helper/db`，时区设为中国上海，可以使用以下命令：
> ```bash
> sudo docker run -d \
> --restart always \
> --name anime-helper \
> -e TZ=Asia/Shanghai \
> -e bgmAPI=https://bangumi-6dg.pages.dev \
> -e bgmLain=https://bangumi-6dg.pages.dev \
> -p 5000:3000 \
> -v /opt/anime-helper/db:/app/db \
> zhouc1230/anime-helper:latest
> ```

> [!IMPORTANT]
> 如果你使用 Kisssub 作为 RSS 源，会自动将获取到的列表翻译成简体中文，因此请以`最近更新`或者`搜索`页面的结果为准。  
> 默认使用的Bridge网络，因此配置下载器的时候注意使用局域网地址，比如`192.168.1.2:8181`，不要使用`127.0.0.1`或者`localhost`

### 更新

你可以通过以下命令更新到最新版本（以部署示例中的配置为例）：

```bash
# 1. 拉取最新镜像
docker pull zhouc1230/anime-helper:latest

# 2. 停止旧容器
docker stop anime-helper

# 3. 删除旧容器
docker rm anime-helper

# 4. 使用原有配置启动新容器（请根据你的实际部署参数调整）
sudo docker run -d \
--restart always \
--name anime-helper \
-e TZ=Asia/Shanghai \
-e bgmAPI=https://bangumi-6dg.pages.dev \
-e bgmLain=https://bangumi-6dg.pages.dev \
-p 5000:3000 \
-v /opt/anime-helper/db:/app/db \
zhouc1230/anime-helper:latest
```

## 下载器配置

### 在Docker上部署Aria服务

你需要在搭建设备局域网内（或者就在该设备上）有Aria2服务，详细你可以[查看这里](https://github.com/P3TERX/Aria2-Pro-Docker)。如果你通过该文档安装了Aria2，那么默认的Aria2地址为`http://<ip>:16800/jsonrpc`，密码在你通过Docker安装的时候作为参数写入

### 在Docker上部署qBitorrent服务
你可以在Docker上部署qBitorrent服务，详细你可以[查看这里](https://hub.docker.com/r/linuxserver/qbittorrent)

### 使用Motrix下载器 (不推荐)
你也可以通过[Motrix](https://motrix.app/zh-CN)作为Aria下载器，其下载端口和密码在该软件的设置中

## 重置用户

如果你忘记了用户名密码，可以这样重置登录用户

### 在你的设备上操作
1. 停止容器 `sudo docker stop anime-helper`
2. 下载数据库文件`<存储数据库的位置>/database.db`，建议先备份数据库
3. 使用支持sqlite3的工具，删除user表的数据
4. 将修改好的数据库文件复制回`<存储数据库的位置>/database.db`，替代原有的文件
5. 启动容器 `sudo docker start anime-helper`

### 直接在服务器上操作
1. 停止容器 `sudo docker stop anime-helper`
2. 在`存储数据库的位置`上，建议先备份数据库
   ```bash
   cp database.db database.db.bak
   ```
3. 使用这个命令删除user表:
   ```bash
   sqlite3 data.db
   DELETE FROM user;
   .quit
   ```
4. 重新启动容器 `sudo docker start anime-helper`

## 一些API

[Bangumi API](https://bangumi.github.io/api/)

[Mikan RSS](https://mikanime.tv/RSS/Classic)

[Kisssub RSS](https://kisssub.org/rss.xml)

## 赞助

如果有帮助到了你，欢迎[给我投喂](https://blog.z-server.top/sponsor/)谢谢 🙏  