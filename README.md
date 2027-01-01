<p align="center">
  <img src="assets/readme/hero-zh.jpg" width="100%" alt="无限画布：一句需求进去，文案、图片、配音和审过的短片出来。右侧是视频生成节点和得分 86 的影片审核结果">
</p>

<p align="center">简体中文 · <a href="README.en.md">English</a></p>

无限画布是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（dsh）的插件。你在画布上摆节点、连线，按一次「运行工作流」，文字、图片、视频、语音模型就按顺序接力干活。视频做完还会抽帧、听声音、逐条打分，不合格就带着意见重做。

## 一张画布跑完一支短片

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/overview-dark-zh.jpg">
  <img src="assets/readme/overview-light-zh.jpg" width="100%" alt="咖啡店新品短片的完整画布：便签连到文本、决策和重排序节点，再分别产出视频、图片、旁白和贴文">
</picture>

这是一张真实跑过的画布。黄色便签上写着需求：给一家咖啡店做 8 秒新品短片。

1. 文本节点把需求写成视频提示词，视频节点生成短片，审核节点看过画面和声音后给出 86 分。
2. 决策节点判断该走「清爽夏日」还是「温暖疗愈」，只有选中的那张主视觉会生成。
3. 重排序节点从五句标语里挑出最贴题的一句，再写成旁白、合成语音，最后拼成贴文草稿。

## 视频做完先过审

<img src="assets/readme/review-zh.jpg" width="100%" alt="影片审核节点：左边是评分标准、声音检查和自动重做设置，右边是 8 张抽帧、响度数据和逐条评语">

审核标准一行写一条，`|` 后面是权重，`!` 开头的是必过项。节点从视频里抽出最多 24 帧，量响度和静音，把说话内容转成文字，再交给能看图的模型逐条打分。

没过线时可以自动重做，次数由你定（最多 5 次），审核意见会加进新的提示词。「通过」和「不通过」是两个独立的输出口，后面可以接不同的节点。

## 没选中的路不花钱

<img src="assets/readme/decision-zh.jpg" width="100%" alt="决策节点选中清爽夏日，上方图片节点生成成图；下方温暖疗愈的图片节点变灰并显示已跳过">

决策节点让模型在你写的选项里选一个，条件节点按规则走「真」或「假」。没走到的分支整条变灰，显示「已跳过」，不会去调用模型。

## 改哪里，重跑哪里

<img src="assets/readme/changes-zh.jpg" width="100%" alt="改了标语便签之后：运行按钮显示「运行变更 (1)」，重排序节点标着已过期，后面的文本和语音节点标着可能过期">

改一张便签或一个参数，受影响的节点会马上标出「已过期」，它们的下游标「可能过期」。按「运行变更」只跑这些；上游重跑后结果没变，下游就停在原处。上图改的是标语，视频那条线不会动。

对结果不满意，但输入没改，就按节点右上角的「换一个结果」。想从头再来，「全部重跑」在运行按钮旁边的小箭头里。

## 视频很贵，所以先问清楚

<img src="assets/readme/safety-zh.jpg" width="100%" alt="三个界面：运行前的确认框、审核回答读不懂时的人工按钮、停止后保留的视频任务">

- 运行前先报数：最多跑几个模型节点、新生成几支视频、审核最多再重做几支。只有会动到视频时才问，文字和图片直接跑。
- 模型答非所问时，不给分，也不触发重做。节点停在「待人工」，附上模型原话，由你决定。
- 请求视频前先把任务写进磁盘。刷新页面、按停止、重启 dsh 之后，点「继续查询」就能接着取同一支视频。

## 安装

需要 dsh 0.4 以上，以及一个 OpenAI 兼容的模型网关。影片审核还要用到 `ffmpeg` 和 `ffprobe`。

```bash
dsh plugin --profile web add github:punkcanyang/dsh-infinite-canvas
```

重启 `dsh web`，左侧栏会多出「无限画布」。

第一次可以这样试：双击空白处加一张便签，写一句需求；再加一个「文本生成」，把便签右边的圆点拖到它左边的「提示词」上，按「运行工作流」。

## 接上你的模型

默认连本机的 Magpie 网关 `http://127.0.0.1:3425`，密钥读环境变量 `MAGPIE_GATEWAY_KEY`。换成别的网关时，在 `~/.dsh/profiles/web/cordis.patch.yml` 里加一段，然后重启 dsh：

```yaml
- id: infinite-canvas
  name: '@local/infinite-canvas'
  config:
    baseURL: https://gateway.example.com
    apiKeyEnv: MY_GATEWAY_KEY
    limits:
      image: 3
```

`apiKeyEnv` 填的是环境变量的名字，密钥本身不要写进这个文件。

<details>
<summary>全部设置</summary>

| 设置 | 默认值 | 用途 |
| --- | --- | --- |
| `baseURL` | `http://127.0.0.1:3425` | 网关地址，不带 `/v1` |
| `apiKeyEnv` | 无 | 存放密钥的环境变量名。网关不在本机时必须自己指定，插件不会把 Magpie 的密钥发给别的地址 |
| `limits.text` | `4` | 同时运行的文字类请求数 |
| `limits.image` | `2` | 同时运行的图片请求数 |
| `limits.video` | `1` | 同时生成的视频数 |
| `mediaDir` / `boardsDir` / `jobsDir` | `~/.dsh/infinite-canvas/` 下的同名目录 | 素材、画布、视频任务的存放位置 |
| `ffmpeg` / `ffprobe` | 从 `PATH` 找 | 可执行文件路径 |

每项并发上限最高 16。

</details>

<details>
<summary>各节点用到的网关接口</summary>

| 节点 | 接口 |
| --- | --- |
| 模型列表 | `GET /v1/models?kind=…` |
| 文本生成、决策、影片审核、音频理解 | `POST /v1/chat/completions` |
| 图片生成 | `POST /v1/images/generations`，有参考图时用 `/v1/images/edits` |
| 视频生成 | `POST /v1/videos`、`GET /v1/videos/{id}`、`GET /v1/videos/{id}/content` |
| 语音合成 | `POST /v1/audio/speech` |
| 语音转写 | `POST /v1/audio/transcriptions` |
| 向量嵌入 | `POST /v1/embeddings` |
| 重排序 | `POST /v1/rerank` |

网关缺哪个接口，对应的节点就用不了，其他节点照常。

</details>

## 14 种节点

| 分组 | 节点 | 做什么 |
| --- | --- | --- |
| 输入 | 便签、图片素材、音频素材 | 写文字、上传图片、上传或现场录音 |
| 生成 | 文本、图片、视频、语音合成 | 文本可以看图，图片可以带参考图，视频可以指定首帧 |
| 理解 | 语音转写、向量嵌入、重排序、影片审核 | 听写、算相似度、按相关度排序、给视频打分 |
| 逻辑 | 决策、条件、模板拼接 | 让模型选路、按规则分流、把几段文字拼起来 |

端口按类型上色，类型对不上的两个口连不起来。指令里写 `{{input}}` 可以引用上游的内容。

常用操作：拖动空白处平移，`⌘`/`Ctrl` + 滚轮缩放，`Delete` 删除选中的节点或连线，`Alt` + `←`/`→` 切换分页。关掉分页不会删除画布，它还在「画布库」里。

## 数据和安全

画布、素材和视频任务都存在本机的 `~/.dsh/infinite-canvas/`。节点运行时，提示词、图片、抽帧和音频会发给你设置的网关，再由网关转给模型厂商。插件没有统计，也不联系其他服务；唯一的例外是网关用网址返回图片时，插件会去那个网址下载。

- 密钥只在 dsh 服务端读取，不会进到网页或画布文件里。
- 所有接口都在 dsh 的登录保护之后，写入还要求同源请求。
- 除了网关本身，下载图片时拒绝指向内网的地址，也不接受图片以外的内容。
- 打开别人给的画布文件时，指向外部网站的媒体链接会被清掉。

画布文件里有你的提示词和运行结果，发给别人之前先看一眼。发现安全问题请走 [私密报告](https://github.com/punkcanyang/dsh-infinite-canvas/security/advisories/new)，不要开公开 issue。

## 目前的限制

- 内置的免费语音用的是 macOS 的 `say`，其他系统要选网关里的语音模型。
- 同一张画布不要在两个窗口里同时编辑，后保存的会盖掉先保存的。
- 请求视频时如果网关超时，没法确定它收了没有。节点会提示这一点，重跑前最好先到网关后台查一下。
- 审核分数来自模型，只能当参考。要上线的片子请自己再看一遍。

## 开发

没有依赖，也没有编译步骤：`index.js` 是服务端，`client.js` 是界面。测试用一个假网关，不花钱。

```bash
npm test
```

## 授权

[MIT](LICENSE)
