# language-study 项目说明

外语精读跟读网页：`korean/`（TOPIK 5–6 级）和 `french/`（DELF B1–B2）。每个页面是一个自包含的 HTML 文件，由 Python 脚本从数据生成，通过 GitHub Pages 发布在 https://seriosqi.github.io/language-study/ 。用户也可以把页面发布成 claude.ai 的 Artifact（Claude Code 能直接发布）。

## 结构

- `index.html`：首页，手写的，链接到两个语言页面。
- `korean/`、`french/`：各自的 `index.html` 是生成出来的，不要手改；改 `src/` 后运行 `python build.py`（在 `src/` 里运行，无第三方依赖）。
  - `articles.py`：文章、生词、语法、练习题，以及每句参考译文 `TRANS`。
  - `shadow_data.py`：意群（`" / "` 分隔）、读音标注、发音规则。
  - `build.py`：渲染器，带校验：高亮片段必须能在原句找到且不重叠；读音片段不跨意群；意群拼回去必须等于原句；每句必须在 `TRANS` 中有非空译文。不通过就报错退出。
  - `template.html`：样式和全部前端代码，`<!--ARTICLES-->`、`<!--RULES-->`、`/*PLAYER_CSS*/`、`/*STUDY_CSS*/`、`/*PLAYER_JS*/`、`/*STUDY_JS*/` 是插入点。
- `shared/player.css`、`shared/player.js`：韩语和法语共用的精准音频跟读播放器，由两边 `build.py` 自动内联到各自 `index.html`。
- `shared/study.css`、`shared/study.js`：韩语和法语共用的精读增强模块（逐句折叠译文、`★` 生词/语法本地收藏与复习弹窗），由两边 `build.py` 自动内联。
- `gen_audio.py`：用 `edge-tts`（`ko-KR-SunHiNeural` / `fr-FR-DeniseNeural`）离线生成每句 MP3 及精确意群毫秒时间戳（`<lang>/audio/*.mp3` + `timings.json`），增量缓存。
- 改文章或意群后：先跑 `python gen_audio.py korean`（或 `french` / `all`），再跑对应语言的 `python build.py`。

## 版本和同步（用户明确要求）

- 用户的电脑上有这个仓库的本地副本（`G:\claude\外语学习\language-study`），既要本地有真实文件，又要和 GitHub 同步。
- 每次改动：改 `src/` → `python build.py` → 本地浏览器检查 → commit → 打标签 → push。
- 标签按语言分开：`korean-vN`、`french-vN`。旧版本靠标签取回，不再复制文件夹。页面底部的「版本记录」也要同步加一行。
- 用户说「先告诉我」「先说方案」时，只讲方案和取舍，等确认后再动手。回复用中文，直接说结论。

## 内容约定

- 排版：每句单独成行，生词和语法按句中出现顺序紧跟该句，不分成生词表、语法表。字号大、行距宽。
- 韩语：汉字词标繁体汉字，固有词标「固有词」。读音以《标准国语大辞典》为准，只标读音和拼写不同的地方（`유용성` 已核查《标准国语大辞典》标准音为 `[유용성]`，与拼写一致故不再标紧音）。
- 法语：生词标词性、阴阳性、IPA。读音标注用 IPA，`.` 为音节分界；片段里 `‿` 表示连读，`|` 表示禁止联诵（页面显示为 ǀ）。撇号和标点前的不换行空格由 `build.py` 的 `fix()` 统一处理，数据里写普通的 `'` 和空格。
- 用户觉得 B2–C1 的法语偏难，目前用 B1–B2。

## 朗读和跟读的实现

- 用浏览器的 Web Speech API，没有音频文件。韩语用 `ko-KR`，法语用 `fr-FR`，自动挑选 Natural / Online / Google 语音。两边的本地设置分开存（`topik-*` 和 `delf-*`）。
- 「跟读这句」三步：听整句 → 逐块跟读 → 再听整句。第二步优先「整句暂停」：整句只合成一次，靠 `boundary` 事件在意群边界 `pause()`，保留句中语调。Chrome 的 Google 语音通常不发 `boundary`，会自动退回逐块朗读。
- 每句一条整句进度条：按词定位，可暂停、继续、点击或拖动跳转。有 `boundary` 时原地暂停；没有时按时间估算进度，继续时从当前词重新合成。
- 「倒序累加」用户觉得没用，已删除，不要再加回来。
- 改了播放逻辑后，可以用 jsdom 模拟 `speechSynthesis`（分别模拟报告和不报告 `boundary` 两种语音），把点语块、暂停、继续、跳转都跑一遍。
- 页面要能单独打开：保留 `<!doctype html>`、charset 和 viewport；手机宽度（约 390px）下页面不能横向滚动。
