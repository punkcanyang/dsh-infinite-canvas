window.__ModuleLoader__.load({
  id: '@local/infinite-canvas',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useRef, useEffect, useLayoutEffect, useCallback, useSyncExternalStore } = React;

    const NS = 'infinite-canvas';
    const PANEL_ID = 'infinite-canvas';
    const STORAGE_KEY = 'dsh-infinite-canvas:v1';
    const PREFS_KEY = 'dsh-infinite-canvas:prefs';
    const RECENT_KEY = 'dsh-infinite-canvas:recent-models';
    const RECENT_MODELS = 5;
    const API = '/api/infinite-canvas';
    const MIN_SCALE = 0.1;
    const MAX_SCALE = 4;
    const GRID = 24;
    const HEAD_H = 40;
    const ROW = 22;
    const PORT_PAD = 6;
    const COLORS = ['#ffe08a', '#ffb8a8', '#a8e6c1', '#a9d4ff', '#d7c2ff', '#f1f1f1'];
    const SKIP = { type: 'skip' };

    // ------------------------------------------------------------ data types and modules

    const TYPE_COLORS = {
      text: '#3b82f6', image: '#d946ef', audio: '#10b981', video: '#f97316',
      vector: '#8b5cf6', list: '#0ea5e9', number: '#eab308', any: '#94a3b8',
    };

    /** Whether a value of type `src` may flow into an input of type `dst`. */
    function compatible(src, dst) {
      if (src === dst || dst === 'any' || src === 'any') return true;
      if (dst === 'text') return src === 'list' || src === 'number';
      if (dst === 'list') return src === 'text';
      return false;
    }

    const IMAGE_COUNTS = ['1', '2', '3', '4'];
    const IMAGE_SIZES = ['auto', '1024x1024', '1536x1024', '1024x1536'];
    const VIDEO_SIZES = ['auto', '1280x720', '720x1280'];
    const VIDEO_SECONDS = ['auto', '4', '6', '8', '10'];
    const RATIOS = ['any', '16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3'];
    const FILM_RATIOS = ['auto', ...RATIOS.slice(1)];
    const CONDITION_OPS = ['contains', 'not_contains', 'equals', 'not_equals', 'regex', 'gt', 'gte', 'lt', 'lte', 'len_gt', 'empty', 'not_empty'];
    const PREFERRED = {
      text: ['deepseek/deepseek-flash', 'auto/deepseek-v4-flash'],
      image: ['grok/grok-imagine-image'],
      video: ['grok/grok-imagine-video-1.5', 'minimax/MiniMax-H3'],
      embedding: ['zenmux/google/gemini-embedding-2'],
      rerank: ['zenmux/qwen/qwen3-rerank'],
      audio: ['zenmux/qwen/qwen3.8-omni-flash', 'zenmux/google/gemini-3.5-flash'],
      asr: [],
      tts: ['local:say'],
      vision: ['deepseek/deepseek-flash', 'zenmux/google/gemini-3.5-flash'],
    };

    const P = {
      model: (list) => ({ key: 'model', kind: 'model', list }),
      prompt: (rows) => ({ key: 'prompt', kind: 'textarea', rows: rows || 3 }),
      redo: [
        { key: 'autoRetry', kind: 'toggle' },
        { key: 'maxRetries', kind: 'number', min: 1, max: 5, step: 1, show: (p) => !!p.autoRetry },
        { key: 'useFeedback', kind: 'toggle', show: (p) => !!p.autoRetry },
      ],
    };

    const MODULES = {
      note: { group: 'input', color: '#e0a800', size: [220, 150], inputs: [], outputs: [{ id: 'text', type: 'text' }] },
      'input.image': {
        group: 'input', color: TYPE_COLORS.image, icon: 'image', size: [260, 290], source: true,
        inputs: [], outputs: [{ id: 'image', type: 'image' }], params: [{ key: 'url', kind: 'upload', accept: 'image/*', media: 'image' }],
      },
      'input.audio': {
        group: 'input', color: TYPE_COLORS.audio, icon: 'audio', size: [300, 250], source: true,
        inputs: [], outputs: [{ id: 'audio', type: 'audio' }], params: [{ key: 'url', kind: 'upload', accept: 'audio/*', media: 'audio', record: true }],
      },
      'input.video': {
        group: 'input', color: TYPE_COLORS.video, icon: 'video', size: [320, 320], source: true,
        inputs: [], outputs: [{ id: 'video', type: 'video' }], params: [{ key: 'url', kind: 'upload', accept: 'video/*', media: 'video' }],
      },
      llm: {
        group: 'generate', color: TYPE_COLORS.text, icon: 'text', size: [340, 470],
        inputs: [{ id: 'prompt', type: 'text', multi: true, gate: true }, { id: 'image', type: 'image', multi: true }],
        outputs: [{ id: 'text', type: 'text' }],
        params: [P.model('text'), { key: 'system', kind: 'textarea', rows: 2 }, P.prompt(3)],
      },
      image: {
        group: 'generate', color: TYPE_COLORS.image, icon: 'image', size: [340, 520],
        inputs: [{ id: 'prompt', type: 'text', multi: true, gate: true }, { id: 'ref', type: 'image', multi: true }],
        outputs: [{ id: 'image', type: 'image' }],
        params: [P.model('image'), { key: 'size', kind: 'select', options: IMAGE_SIZES }, { key: 'count', kind: 'select', options: IMAGE_COUNTS }, P.prompt(3)],
      },
      video: {
        group: 'generate', color: TYPE_COLORS.video, icon: 'video', size: [360, 540],
        inputs: [{ id: 'prompt', type: 'text', multi: true, gate: true }, { id: 'frame', type: 'image' }],
        outputs: [{ id: 'video', type: 'video' }],
        params: [P.model('video'), { key: 'seconds', kind: 'select', options: VIDEO_SECONDS }, { key: 'size', kind: 'select', options: VIDEO_SIZES }, P.prompt(3)],
      },
      speech: {
        group: 'generate', color: TYPE_COLORS.audio, icon: 'speech', size: [320, 380],
        inputs: [{ id: 'text', type: 'text', multi: true, gate: true }],
        outputs: [{ id: 'audio', type: 'audio' }],
        params: [P.model('tts'), { key: 'voice', kind: 'voice' }, { key: 'rate', kind: 'number', min: 80, max: 400, step: 10, show: (p) => (p.model || 'local:say') === 'local:say' }, { key: 'text', kind: 'textarea', rows: 3 }],
      },
      stt: {
        group: 'understand', color: TYPE_COLORS.audio, icon: 'stt', size: [320, 400],
        inputs: [{ id: 'audio', type: 'audio', gate: true }],
        outputs: [{ id: 'text', type: 'text' }],
        params: [{ key: 'mode', kind: 'select', options: ['chat', 'asr'] }, { key: 'model', kind: 'model', list: (p) => (p.mode === 'asr' ? 'asr' : 'audio') }, { key: 'instruction', kind: 'textarea', rows: 2 }],
      },
      embed: {
        group: 'understand', color: TYPE_COLORS.vector, icon: 'vector', size: [300, 280],
        inputs: [{ id: 'a', type: 'text', gate: true }, { id: 'b', type: 'text' }],
        outputs: [{ id: 'vector', type: 'vector' }, { id: 'score', type: 'number' }],
        params: [P.model('embedding')],
      },
      rerank: {
        group: 'understand', color: TYPE_COLORS.list, icon: 'rerank', size: [340, 470],
        inputs: [{ id: 'query', type: 'text', gate: true }, { id: 'docs', type: 'list', multi: true, gate: true }],
        outputs: [{ id: 'top', type: 'text' }, { id: 'ranked', type: 'list' }],
        params: [P.model('rerank'), { key: 'topN', kind: 'number', min: 1, max: 50, step: 1 }, { key: 'query', kind: 'textarea', rows: 2 }, { key: 'docs', kind: 'textarea', rows: 4 }],
      },
      decision: {
        group: 'logic', color: '#ef4444', icon: 'decision', size: [320, 440],
        inputs: [{ id: 'input', type: 'text', multi: true, gate: true }],
        outputs: null, // derived from the options parameter
        params: [P.model('text'), { key: 'question', kind: 'textarea', rows: 2 }, { key: 'options', kind: 'textarea', rows: 3 }],
      },
      condition: {
        group: 'logic', color: '#64748b', icon: 'condition', size: [290, 250],
        inputs: [{ id: 'value', type: 'any', gate: true }],
        outputs: [{ id: 'true', type: 'any' }, { id: 'false', type: 'any' }],
        params: [{ key: 'op', kind: 'select', options: CONDITION_OPS }, { key: 'operand', kind: 'text', show: (p) => !['empty', 'not_empty'].includes(p.op || 'contains') }],
      },
      review: {
        group: 'understand', color: '#f43f5e', icon: 'review', size: [360, 600],
        inputs: [{ id: 'video', type: 'video', gate: true }, { id: 'brief', type: 'text', multi: true }],
        outputs: [{ id: 'pass', type: 'video' }, { id: 'fail', type: 'video' }, { id: 'report', type: 'text' }, { id: 'score', type: 'number' }, { id: 'transcript', type: 'text' }],
        params: [
          P.model('vision'),
          { key: 'frames', kind: 'number', min: 1, max: 24, step: 1 },
          { key: 'passScore', kind: 'number', min: 0, max: 100, step: 5 },
          { key: 'criteria', kind: 'textarea', rows: 5 },
          { key: 'minSeconds', kind: 'number', min: 0, step: 1, off: true },
          { key: 'maxSeconds', kind: 'number', min: 0, step: 1, off: true },
          { key: 'ratio', kind: 'select', options: RATIOS },
          { key: 'audioCheck', kind: 'toggle', default: true },
          { key: 'audioModel', kind: 'model', list: 'audio', show: (p) => p.audioCheck !== false },
          { key: 'minVolume', kind: 'number', min: -90, max: 0, step: 1, off: true, show: (p) => p.audioCheck !== false },
          ...P.redo,
        ],
      },
      'review.image': {
        group: 'understand', color: '#f43f5e', icon: 'reviewImage', size: [360, 560],
        inputs: [{ id: 'image', type: 'image', multi: true, gate: true }, { id: 'brief', type: 'text', multi: true }],
        outputs: [{ id: 'pass', type: 'image' }, { id: 'fail', type: 'image' }, { id: 'report', type: 'text' }, { id: 'score', type: 'number' }],
        params: [
          P.model('vision'),
          { key: 'passScore', kind: 'number', min: 0, max: 100, step: 5 },
          { key: 'criteria', kind: 'textarea', rows: 5 },
          { key: 'ratio', kind: 'select', options: RATIOS },
          ...P.redo,
        ],
      },
      // `sort`: what is linked to this input is used in an order a person can change.
      compose: {
        group: 'edit', color: '#0d9488', icon: 'film', size: [380, 660],
        inputs: [{ id: 'video', type: 'video', multi: true, gate: true, sort: true }, { id: 'voice', type: 'audio', multi: true, sort: true }, { id: 'music', type: 'audio' }, { id: 'subtitle', type: 'text', multi: true, sort: true }],
        outputs: [{ id: 'video', type: 'video' }, { id: 'srt', type: 'text' }],
        params: [
          { key: 'transition', kind: 'select', options: ['cut', 'fade'], named: ['cut', 'fade'] },
          { key: 'fade', kind: 'number', min: 0.1, max: 3, step: 0.1, blank: 0.5, show: (p) => p.transition === 'fade' },
          { key: 'ratio', kind: 'select', options: FILM_RATIOS, named: ['auto'] },
          { key: 'fit', kind: 'select', options: ['pad', 'crop'], named: ['pad', 'crop'] },
          { key: 'longVoice', kind: 'select', options: ['freeze', 'speed', 'trim'], named: ['freeze', 'speed', 'trim'] },
          { key: 'clipVolume', kind: 'number', min: 0, max: 400, step: 10, blank: 100 },
          { key: 'musicVolume', kind: 'number', min: 0, max: 400, step: 10, blank: 100 },
        ],
      },
      frame: {
        group: 'edit', color: TYPE_COLORS.image, icon: 'frame', size: [300, 330],
        inputs: [{ id: 'video', type: 'video', gate: true }], outputs: [{ id: 'image', type: 'image' }],
        params: [{ key: 'at', kind: 'select', options: ['last', 'first', 'time'], named: ['last', 'first', 'time'] }, { key: 'moment', kind: 'number', min: 0, step: 0.1, blank: 0, show: (p) => p.at === 'time' }],
      },
      template: {
        group: 'logic', color: '#0f766e', icon: 'template', size: [300, 320],
        inputs: [{ id: 'a', type: 'text', multi: true }, { id: 'b', type: 'text', multi: true }, { id: 'c', type: 'text', multi: true }],
        outputs: [{ id: 'text', type: 'text' }],
        params: [{ key: 'template', kind: 'textarea', rows: 4 }],
      },
    };
    const GROUPS = [
      ['input', ['note', 'input.image', 'input.audio', 'input.video']],
      ['generate', ['llm', 'image', 'video', 'speech']],
      ['understand', ['stt', 'embed', 'rerank', 'review', 'review.image']],
      ['edit', ['compose', 'frame']],
      ['logic', ['decision', 'condition', 'template']],
    ];
    const QUIET = -40; // mean dB below which a video is hard to hear
    const DEFAULT_PARAMS = {
      review: {
        frames: 8, passScore: 70, autoRetry: false, maxRetries: 2, useFeedback: true, audioCheck: true, minVolume: QUIET,
        criteria: '画面清晰，没有明显变形、闪烁或穿帮 | 2\n内容符合原始需求描述 | 3\n镜头运动流畅自然 | 1\n声音清楚，没有爆音或长时间静音 | 1\n!不能出现文字、字幕或水印 | 1',
      },
      'review.image': {
        passScore: 70, autoRetry: false, maxRetries: 2, useFeedback: true,
        criteria: '画面清晰，没有变形、多余的手指或糊成一团的细节 | 2\n内容符合原始需求描述 | 3\n没有违反常识的地方，例如冰饮冒热气、影子方向不一致 | 2\n!不能出现乱码文字或水印 | 1',
      },
      stt: { mode: 'chat' },
      decision: { options: '是\n否' },
      condition: { op: 'contains' },
      template: { template: '{{a}}\n\n{{b}}' },
      rerank: { topN: 3 },
      speech: { rate: 200 },
      image: { size: 'auto' },
      video: { seconds: 'auto', size: 'auto' },
      compose: { transition: 'cut', ratio: 'auto', fit: 'pad', longVoice: 'freeze', clipVolume: 100, musicVolume: 100 },
      frame: { at: 'last' },
    };

    const typeOf = (n) => n.type || 'note';
    const TITLE_MAX = 80;
    /** What a person called a node, or undefined. */
    const soundTitle = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, TITLE_MAX) : undefined);
    const titleOf = (n, t) => soundTitle(n.title) || t('mod.' + typeOf(n));
    const modOf = (n) => MODULES[typeOf(n)] || MODULES.note;
    const lines = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);
    const inputsOf = (n) => modOf(n).inputs || [];
    function outputsOf(n) {
      if (typeOf(n) === 'decision') {
        const opts = lines((n.params || {}).options);
        return [...opts.map((label, i) => ({ id: 'o' + i, type: 'text', label })), { id: 'reason', type: 'text' }];
      }
      return modOf(n).outputs || [];
    }
    /** What comes out of a port. A condition passes on what it is given, so its type is that of what is linked to it: 'any' while nothing is. */
    function flowType(d, node, portId, seen = []) {
      const port = outputsOf(node).find((p) => p.id === portId);
      if (!port || port.type !== 'any' || seen.includes(node.id)) return port ? port.type : 'any';
      const edge = d.edges.find((e) => e.to === node.id && (inputsOf(node)[0] || {}).id === e.toPort);
      const up = edge && d.notes.find((n) => n.id === edge.from);
      return up ? flowType(d, up, edge.fromPort, [...seen, node.id]) : 'any';
    }
    /** Of the links below this node, also those further down through conditions, one that cannot use what now comes out: the two types, or null. */
    function misfit(d, node, seen = []) {
      if (seen.includes(node.id)) return null;
      for (const e of d.edges) {
        const out = e.from === node.id && outputsOf(node).find((p) => p.id === e.fromPort);
        const next = out && out.type === 'any' && d.notes.find((n) => n.id === e.to);
        const inp = next && inputsOf(next).find((p) => p.id === e.toPort);
        if (!inp) continue;
        const from = flowType(d, node, e.fromPort);
        if (!compatible(from, inp.type)) return { from, to: inp.type };
        const below = inp.type === 'any' ? misfit(d, next, [...seen, node.id]) : null;
        if (below) return below;
      }
      return null;
    }
    /** The input of a node that something of this type is best linked to: one of that very type before one that can also use it, a free one before one in use. */
    function portFor(node, type, taken = () => false) {
      const ports = inputsOf(node).filter((p) => compatible(type, p.type));
      const free = ports.filter((p) => p.multi || !taken(p.id));
      return (free.length ? free : ports).sort((a, b) => (b.type === type) - (a.type === type))[0] || null;
    }

    // ------------------------------------------------------------ dictionaries

    const DICTS = {
      zh: {
        panel: '无限画布',
        'group.input': '输入', 'group.generate': '生成', 'group.understand': '理解', 'group.edit': '剪辑', 'group.logic': '逻辑',
        'mod.note': '便签 / 文本', 'mod.input.image': '图片素材', 'mod.input.audio': '音频素材',
        'mod.llm': '文本生成', 'mod.image': '图片生成', 'mod.video': '视频生成', 'mod.speech': '语音合成',
        'mod.stt': '语音转写', 'mod.embed': '向量嵌入', 'mod.rerank': '重排序',
        'mod.decision': '决策', 'mod.condition': '条件', 'mod.template': '模板拼接',
        'desc.note': '可编辑文字，输出 text', 'desc.input.image': '上传图片，输出 image', 'desc.input.audio': '上传或录制音频，输出 audio',
        'desc.llm': '对话模型生成文字，可看图', 'desc.image': '文生图 / 参考图编辑', 'desc.video': '文生视频 / 首帧生视频', 'desc.speech': '文字转语音',
        'desc.stt': '音频转文字或理解音频', 'desc.embed': '生成向量并计算相似度', 'desc.rerank': '按相关度给文档排序',
        'desc.decision': '让模型在多个分支中选择', 'desc.condition': '按规则走 真 / 假 分支', 'desc.template': '把多个输入拼成一段文字',
        'port.text': '文本', 'port.prompt': '提示词', 'port.image': '图片', 'port.ref': '参考图', 'port.frame': '首帧',
        'port.video': '视频', 'port.audio': '音频', 'port.a': 'A', 'port.b': 'B', 'port.c': 'C', 'port.vector': '向量', 'port.score': '相似度', 'port.reviewScore': '分数',
        'port.query': '查询', 'port.docs': '文档', 'port.top': '最相关', 'port.ranked': '排序结果', 'port.input': '输入', 'port.reason': '理由',
        'port.value': '值', 'port.true': '真', 'port.false': '假',
        'param.model': '模型', 'param.system': '系统提示', 'param.prompt': '指令', 'param.size': '尺寸', 'param.count': '数量', 'param.seconds': '时长',
        'param.voice': '音色', 'param.rate': '语速', 'param.text': '朗读文字', 'param.mode': '方式', 'param.instruction': '转写指令',
        'param.topN': '返回条数', 'param.query': '查询（未连线时使用）', 'param.docs': '文档（每行一条，未连线时使用）',
        'param.question': '判断问题', 'param.options': '分支选项（每行一个）', 'param.op': '规则', 'param.operand': '比较值', 'param.template': '模板',
        'ph.prompt': '写给模型的指令；可用 {{input}} 引用上游内容', 'ph.system': '可选：角色或风格设定',
        'ph.text': '未连线时朗读这里的文字', 'ph.instruction': '逐字转写这段音频，只输出文字',
        'ph.question': '例如：这段内容的情绪是？', 'ph.options': '正面\n负面\n中性', 'ph.template': '用 {{a}} {{b}} {{c}} 引用输入',
        'ph.query': '要查询的问题', 'ph.docs': '一行一条候选文档', 'ph.operand': '比较的文字、数字或正则',
        'opt.auto': '自动', 'opt.chat': '多模态模型', 'opt.asr': '专用 ASR 接口', 'opt.systemVoice': '系统默认',
        'op.contains': '包含', 'op.not_contains': '不包含', 'op.equals': '等于', 'op.not_equals': '不等于', 'op.regex': '匹配正则',
        'op.gt': '大于', 'op.gte': '大于等于', 'op.lt': '小于', 'op.lte': '小于等于', 'op.len_gt': '长度大于', 'op.empty': '为空', 'op.not_empty': '不为空',
        'st.queued': '等待中', 'st.running': '运行中', 'st.done': '完成', 'st.skipped': '已跳过', 'st.error': '出错',
        runAll: '运行工作流', runChanged: '运行变更', runChangedN: '运行变更 ({n})', moreRun: '更多运行方式', rerunAll: '全部重跑', rerunAllHint: '没改过的节点也重新生成',
        newResult: '换一个结果', nothingChanged: '没有改动，不用重跑', needsYou: '有节点在等你决定，处理后再继续', 'stand.stale': '已过期', 'stand.maybe': '可能过期',
        'standHint.stale': '输入或参数改过，这是改动之前的结果', 'standHint.maybe': '上游会重新运行，结果变了这里才需要重跑',
        stopAll: '停止', addModule: '添加模块', runNode: '运行到此节点', stopNode: '停止',
        zoomIn: '放大', zoomOut: '缩小', resetZoom: '重置为 100%', fit: '适应内容',
        undo: '撤销', redo: '重做', duplicateNodes: '复制一份', selectedN: '已选 {n} 个节点', copiedN: '已复制 {n} 个节点', deleteNode: '删除', color: '颜色', resize: '调整大小', placeholder: '双击输入内容…',
        help: '操作说明',
        hint: '双击空白处|添加模块\n从输出口拖到输入口|连线；拖到空白处，选一个能接上的模块\n拖动空白处|平移\n按住 Shift 拖动|框选\n⌘/Ctrl + 滚轮|缩放\n⌘/Ctrl + Z|撤销\n双击节点标题或分页|改名\n分页 ×|只关闭，不删除。存档在「画布库」',
        renameHint: '双击改名', foldParams: '收起设置', showParams: '展开设置', picturesN: '{n} 张',
        searchModels: '搜索模型…', searchVoices: '搜索音色…', recentModels: '最近使用', noChoices: '没有匹配的选项', searchModules: '搜索模块…', linkTo: '接到哪个模块？', noModules: '没有匹配的模块',
        welcome: '欢迎来到工作流画布 👋\n\n双击空白处添加模块；从节点右侧的彩色输出口拖到另一个节点左侧的输入口即可连线，颜色代表数据类型。\n点「运行工作流」从上游到下游依次执行；决策、条件节点会只放行被选中的分支。',
        loadingModels: '正在加载模型…', modelsError: '无法获取模型列表：{msg}', retry: '重试',
        upload: '上传', replace: '替换', record: '录音', stopRecord: '停止录音', uploading: '上传中…', micError: '无法使用麦克风：{msg}',
        copy: '复制', copied: '已复制', openImage: '在新标签页打开',
        usingPicture: '下游用第 {n} 张', pickPicture: '第 {n} 张。点击选用', pickedPicture: '第 {n} 张，下游用这张', candidates: '候选图片',
        someImages: '已有 {n}/{total} 张', fewImages: '要了 {total} 张，只得到 {n} 张', fewImagesWhy: '要了 {total} 张，只得到 {n} 张：{msg}',
        resultN: '第 {n} 次，共保留 {total} 次', olderResult: '看上一次的结果', newerResult: '看下一次的结果',
        needPrompt: '缺少输入：请连线或填写指令', needUpload: '请先上传文件', needAudio: '请连接音频输入', needText: '缺少要处理的文字',
        needOptions: '至少需要两个分支选项', needValue: '请连接要判断的输入', needDocs: '缺少候选文档', needQuery: '缺少查询',
        upstreamFailed: '上游节点失败', notChosen: '图片审核没有完成，还没选出用哪一张。再运行一次，或者先在图片节点上手动选一张', cycle: '工作流存在循环连线', emptyResult: '模型没有返回内容', failed: '生成失败',
        'type.text': '文本', 'type.image': '图片', 'type.audio': '音频', 'type.video': '视频', 'type.vector': '向量', 'type.list': '列表', 'type.number': '数字', 'type.any': '任意',
        badLink: '类型不匹配：{from} → {to}', badPass: '条件节点后面接的是{to}，这里不能接{from}', wrongInput: '「{port}」要的是{to}，接上来的是{from}，用不上。请改接或删掉这条连线', loopLink: '这条连线会形成循环',
        queued: '排队中', in_progress: '生成中 {p}%', dims: '{n} 维', chosen: '选择', branch: '走 {b} 分支', interrupted: '已中断',
        emptyOutput: '运行后结果会显示在这里',
        'mod.review': '影片审核', 'desc.review': '抽帧给模型按标准打分，分通过 / 不通过',
        'mod.review.image': '图片审核', 'desc.review.image': '按标准给图片打分，多张时选出最好的一张',
        'mod.input.video': '视频素材', 'mod.compose': '成片合成', 'mod.frame': '取画面',
        'desc.input.video': '上传现有视频，输出 video', 'desc.compose': '把视频、旁白、配乐和字幕剪成一支片子', 'desc.frame': '取出首帧、末帧或某一秒的画面',
        'port.voice': '旁白', 'port.music': '配乐', 'port.subtitle': '字幕文字', 'port.srt': 'SRT 字幕',
        'param.transition': '转场', 'param.fade': '叠化时长（秒）', 'param.fit': '比例不同时', 'param.longVoice': '旁白比画面长时',
        'param.clipVolume': '视频原声音量（%）', 'param.musicVolume': '配乐音量（%）', 'param.at': '取哪一帧', 'param.moment': '第几秒',
        'opt.transition.cut': '硬切', 'opt.transition.fade': '叠化', 'opt.ratio.auto': '跟第一段', 'opt.fit.pad': '补黑边', 'opt.fit.crop': '裁切填满',
        'opt.longVoice.freeze': '停在最后一帧', 'opt.longVoice.speed': '加快旁白', 'opt.longVoice.trim': '切掉多出的旁白',
        'opt.at.last': '末帧', 'opt.at.first': '首帧', 'opt.at.time': '指定秒数',
        'sort.video': '视频顺序', 'sort.voice': '旁白顺序', 'sort.subtitle': '字幕顺序', dragToSort: '拖动排序', moveUp: '上移', moveDown: '下移',
        composing: '合成中 {p}%', clipsN: '{n} 段', secondsN: '{n} 秒', filmQuiet: '声音太轻，没有放大，以免放大噪声', filmHeld: '旁白比画面长，最后一帧多停 {n} 秒', filmTempo: '旁白加快到 {n} 倍', filmCut: '旁白多出的 {n} 秒已切掉',
        downloadFilm: '下载影片', downloadSrt: '下载字幕',
        'err.no-ffmpeg': '找不到 ffmpeg。剪辑在本机进行，请先安装 ffmpeg', 'err.file-gone': '用到的文件已经不在这台电脑上。请重新运行生成它的节点，或重新上传', 'err.no-picture': '有一个文件里没有画面', 'err.no-sound': '有一段旁白或配乐里没有声音',
        'err.too-late': '这支视频只有 {seconds} 秒', 'err.too-large': '文件太大，上限 4 GB', 'err.unsupported': '不支持这种文件', 'err.unreadable': '文件损坏或不完整，可能没有下载完', 'err.closing': '插件正在关闭或重新加载，这一步已中断', filmLost: '合成中断，请再运行一次',
        'port.pass': '通过', 'port.fail': '不通过', 'port.report': '审核报告', 'port.brief': '原始需求',
        'param.frames': '抽帧数量', 'param.passScore': '通过分数（0–100）', 'param.criteria': '评分标准（每行一条，| 权重，! 开头为必过项）',
        'param.audioCheck': '检查声音（自动转写语音）', 'param.audioModel': '转写模型', 'port.transcript': '逐字稿',
        audio: '声音', meanVol: '平均 {n} dB', peakVol: '峰值 {n} dB', silenceSec: '静音 {n} 秒', noAudioTrack: '这段视频没有音轨',
        audioLevels: '声音：平均 {mean} dB，峰值 {max} dB，静音 {silence} 秒', transcriptFailed: '语音转写失败：{msg}',
        'param.minSeconds': '最短时长（秒）', 'param.maxSeconds': '最长时长（秒）', 'param.ratio': '画面比例', 'param.minVolume': '最低平均音量（dB）', 'opt.any': '不检查', off: '不检查',
        checkSeconds: '时长 {got} 秒（要求 {want}）', checkRatio: '画面 {got}（要求 {want}）', checkVolume: '平均音量 {got} dB（要求不低于 {want} dB）',
        secondsFrom: '至少 {min} 秒', secondsTo: '最多 {max} 秒', secondsBetween: '{min} 到 {max} 秒', tooQuiet: '音量偏低',
        versions: '各个版本', versionN: '第 {n} 版', pictureN: '第 {n} 张', roundPicture: '第 {r} 轮第 {n} 张', versionScores: '各自得分：{list}。选用{one}', pickVersion: '{one}，{score}。点击改用', judgedBefore: '按之前的要求评的', pickedByHand: '手动选定',
        reviewingImages: '审核中（{n}/{total} 张）', needImage: '请连接图片输入', tooManyImages: '一次最多审 {n} 张图片', badSeconds: '最短时长大于最长时长，没有视频能通过',
        cannotRedoImage: '只有接着一个图片生成节点时才能自动重做',
        'param.autoRetry': '不通过时自动重做', 'param.maxRetries': '最多重做次数', 'param.useFeedback': '把审核意见加进提示词',
        'ph.criteria': '画面清晰 | 2\n符合需求 | 3\n!不能有水印',
        reviewPass: '通过', reviewFail: '不通过', scoreOf: '{score} 分 / 通过线 {pass}', attemptOf: '第 {n} 次（共 {total} 次机会）',
        threshold: '通过线 {n}', mustFailed: '必过项未通过：{items}', suggestions: '修改建议：{text}',
        reviewing: '审核中（第 {n}/{total} 次）', reviewingOne: '审核中…', redoing: '未通过，重做中（{n}/{total}）',
        needVideo: '请连接视频输入', needCriteria: '请至少写一条评分标准', cannotRedo: '视频输入不是来自视频生成节点，无法自动重做',
        feedbackPrefix: '【上一版未通过审核，请在这一版修正以下问题】',
        boards: '画布', boardName: '画布', newBoard: '新建画布', duplicateBoard: '复制这张画布', deleteBoard: '删除',
        cancel: '取消', confirmDelete: '删除「{name}」？', copySuffix: '副本', boardRunning: '工作流运行中',
        library: '画布库', openLibrary: '打开画布库', closeLibrary: '关闭', closeTab: '关闭分页（存档保留）', rename: '改名',
        exportBoard: '导出 JSON', importBoard: '导入', revealFolder: '打开存档文件夹', searchBoards: '搜索画布…',
        trashN: '最近删除 ({n})', restore: '恢复', unnamedBoard: '未命名画布', deletedAt: '{when}删除', boardCount: '共 {n} 张', nodeCount: '{n} 个节点', opened: '已打开', noBoards: '还没有画布', noMatches: '没有匹配的画布',
        noOpenBoards: '没有打开的画布', loading: '加载中…', savedIn: '存档位置：{dir}', saveFailed: '保存失败：{msg}', saveUnclear: '没有收到存档的确认',
        clashChanged: '这张画布在别处改过，这里的改动还没有存下来', clashGone: '这张画布在别处被删掉了，这里的内容还没有存下来', clashCopy: '把这里的存成副本', clashTake: '放弃这里的改动，载入新版', clashClose: '不留了，关闭分页',
        unsavedCopy: '另一窗口的改动', damagedBoard: '文件损坏，读不了', 'err.damaged': '这个画布文件损坏了，读不出来。文件还在存档文件夹里', 'err.gone': '这张画布在别处被删掉了',
        exportPack: '连素材一起导出（zip）', packMissing: '已导出，但有 {n} 个素材已经不在这台电脑上，没能放进去', importMissing: '已导入「{name}」，但有 {n} 个素材不在文件里，要重新上传或重跑', importing: '正在导入…',
        'err.bad-pack': '这个 zip 读不出画布：文件不完整，或者里面没有画布', 'err.pack-too-large': '素材合计超过 4 GB，放不进一个文件',
        media: '素材', mediaTotal: '共 {n} 个，占 {size}', mediaUnusedOnly: '没用到的', mediaAll: '全部', mediaNone: '还没有素材', mediaAllUsed: '没有可以清理的素材', mediaUnused: '没有画布用到', mediaFresh: '刚生成，先留着', mediaDeleted: '只有最近删除的画布用到', mediaOpen: '打开着的画布还可能用到', mediaUsedBy: '用在 {names}',
        mediaClean: '把没用到的移到废纸篓（{n} 个，{size}）', mediaCleanAsk: '把 {n} 个素材移到废纸篓？一共 {size}', mediaCleanGo: '移到废纸篓', mediaCleaned: '已把 {n} 个素材移到废纸篓', mediaCleanedTo: '已移走 {n} 个素材，放在 {dir}', mediaMore: '还有 {n} 个没有列出', mediaOne: '移到废纸篓', mediaStuck: '有 {n} 个移不走，可能被锁定了', mediaDoubtful: '这些素材可能还有别的画布在用：现在只看了 {dir}。如果换过存档位置，或外接硬盘没接上，先别清理。', 'err.no-boards-folder': '找不到放画布的文件夹，没法判断哪些素材还在用',
        importInvalid: '不是有效的画布文件', justNow: '刚刚', minutesAgo: '{n} 分钟前', hoursAgo: '{n} 小时前', daysAgo: '{n} 天前',
        'st.manual': '待人工', 'st.interrupted': '已中断',
        unparseable: '模型的回答读不懂，没有替你做决定', reviewUnparseable: '审核模型的回答读不懂，没有打分，也不会触发重做',
        reviewIncomplete: '必过项没有得到评分，需要你来判断', modelSaid: '模型原话：{raw}', unratedItems: '未评：{items}', notRated: '未评',
        reviewAgain: '再审一次', markPass: '算通过', markFail: '算不通过', pickOne: '请选一个分支：', decidedByHand: '人工决定',
        resolved: '已记录你的决定，可以继续运行下游节点', jobGone: '上游已经查不到这支视频。再次运行会重新生成一支', afterRun: '等这次运行结束后再操作', optionsChanged: '分支选项已经改过，请重新运行这个节点', videoChanged: '审核的内容已经换过，请再审一次',
        slotWait: '排队中（同时运行数已满）', interruptedPartial: '已中断，内容不完整，不会传给下游',
        jobWaiting: '正在等上游生成', jobKept: '这支视频可能还在上游生成，任务已保留', stopWaiting: '停止等待', resumeJob: '继续查询',
        discardJob: '放弃任务', discardSure: '确定放弃？取不回来', stoppedWaiting: '已停止等待',
        jobUnreachable: '连续多次连不上，任务已保留：{msg}', jobLostContact: '连接中断，任务已保留', jobNeverSent: '这次请求没有送到上游，没有生成视频，可以重新运行',
        jobUncertain: '不确定上游是否已经开始生成（可能已计费），请到模型平台确认后再重跑：{msg}', jobNotSaved: '画布存不了盘，为了不丢视频任务，这次没有发送请求',
        redoPending: '重做的视频还没取回。取回后请再审一次',
        confirmTitle: '要运行吗？', confirmNodes: '最多运行 {n} 个模型节点：{list}', confirmVideos: '新生成视频 {n} 支', confirmRedos: '审核不通过时，最多再重做 {n} 支视频', confirmImageRedos: '图片审核不通过时，最多再重做 {n} 次图片', confirmImages: '图片合计最多 {n} 张', confirmEarly: '{n} 支视频会直接用当前的图，图片审核还没选过',
        confirmAdopt: '接着取回 {n} 支已在生成的视频', confirmMaybe: '其中 {n} 支只在上游结果有变时才会重新生成', confirmRemake: '会放弃 {n} 支还没取回的旧视频：提示词、首帧或设置变了，或者要重跑、重做', confirmGo: '运行', listSep: '、',
      },
      en: {
        panel: 'Infinite canvas',
        'group.input': 'Input', 'group.generate': 'Generate', 'group.understand': 'Understand', 'group.edit': 'Edit', 'group.logic': 'Logic',
        'mod.note': 'Note / text', 'mod.input.image': 'Image asset', 'mod.input.audio': 'Audio asset',
        'mod.llm': 'Text generation', 'mod.image': 'Image generation', 'mod.video': 'Video generation', 'mod.speech': 'Speech synthesis',
        'mod.stt': 'Transcription', 'mod.embed': 'Embedding', 'mod.rerank': 'Rerank',
        'mod.decision': 'Decision', 'mod.condition': 'Condition', 'mod.template': 'Template',
        'desc.note': 'Editable text, outputs text', 'desc.input.image': 'Upload an image', 'desc.input.audio': 'Upload or record audio',
        'desc.llm': 'Chat model writes text, can see images', 'desc.image': 'Text-to-image or reference edit', 'desc.video': 'Text- or frame-to-video', 'desc.speech': 'Text to speech',
        'desc.stt': 'Audio to text or audio Q&A', 'desc.embed': 'Vectors and similarity', 'desc.rerank': 'Rank documents by relevance',
        'desc.decision': 'Let a model pick a branch', 'desc.condition': 'Rule-based true / false branch', 'desc.template': 'Combine inputs into text',
        'port.text': 'Text', 'port.prompt': 'Prompt', 'port.image': 'Image', 'port.ref': 'Reference', 'port.frame': 'First frame',
        'port.video': 'Video', 'port.audio': 'Audio', 'port.a': 'A', 'port.b': 'B', 'port.c': 'C', 'port.vector': 'Vector', 'port.score': 'Similarity', 'port.reviewScore': 'Score',
        'port.query': 'Query', 'port.docs': 'Documents', 'port.top': 'Top match', 'port.ranked': 'Ranked', 'port.input': 'Input', 'port.reason': 'Reason',
        'port.value': 'Value', 'port.true': 'True', 'port.false': 'False',
        'param.model': 'Model', 'param.system': 'System prompt', 'param.prompt': 'Instruction', 'param.size': 'Size', 'param.count': 'Pictures', 'param.seconds': 'Duration',
        'param.voice': 'Voice', 'param.rate': 'Rate', 'param.text': 'Text to read', 'param.mode': 'Method', 'param.instruction': 'Instruction',
        'param.topN': 'Results', 'param.query': 'Query (when unlinked)', 'param.docs': 'Documents (one per line, when unlinked)',
        'param.question': 'Question', 'param.options': 'Branches (one per line)', 'param.op': 'Rule', 'param.operand': 'Compare with', 'param.template': 'Template',
        'ph.prompt': 'Instruction for the model; {{input}} inserts upstream content', 'ph.system': 'Optional role or style',
        'ph.text': 'Read this when nothing is linked', 'ph.instruction': 'Transcribe this audio verbatim. Output only the transcript.',
        'ph.question': 'e.g. What is the sentiment?', 'ph.options': 'positive\nnegative\nneutral', 'ph.template': 'Use {{a}} {{b}} {{c}}',
        'ph.query': 'Search question', 'ph.docs': 'One candidate per line', 'ph.operand': 'Text, number, or regex',
        'opt.auto': 'Auto', 'opt.chat': 'Multimodal model', 'opt.asr': 'ASR endpoint', 'opt.systemVoice': 'System default',
        'op.contains': 'contains', 'op.not_contains': 'does not contain', 'op.equals': 'equals', 'op.not_equals': 'does not equal', 'op.regex': 'matches regex',
        'op.gt': '>', 'op.gte': '≥', 'op.lt': '<', 'op.lte': '≤', 'op.len_gt': 'length >', 'op.empty': 'is empty', 'op.not_empty': 'is not empty',
        'st.queued': 'Queued', 'st.running': 'Running', 'st.done': 'Done', 'st.skipped': 'Skipped', 'st.error': 'Error',
        runAll: 'Run workflow', runChanged: 'Run changes', runChangedN: 'Run changes ({n})', moreRun: 'More ways to run', rerunAll: 'Rerun everything', rerunAllHint: 'Including nodes that have not changed',
        newResult: 'Get another result', nothingChanged: 'Nothing has changed, so there is nothing to run', needsYou: 'A node is waiting for your decision before the rest can go on', 'stand.stale': 'Out of date', 'stand.maybe': 'May be out of date',
        'standHint.stale': 'The inputs or settings have changed since this result was made', 'standHint.maybe': 'Something above will run again. This only reruns if that changes its inputs',
        stopAll: 'Stop', addModule: 'Add module', runNode: 'Run up to this node', stopNode: 'Stop',
        zoomIn: 'Zoom in', zoomOut: 'Zoom out', resetZoom: 'Reset to 100%', fit: 'Fit content',
        undo: 'Undo', redo: 'Redo', duplicateNodes: 'Duplicate', selectedN: '{n} nodes selected', copiedN: 'Copied nodes: {n}', deleteNode: 'Delete', color: 'Color', resize: 'Resize', placeholder: 'Double-click to type…',
        help: 'How to use the canvas',
        hint: 'Double-click empty space|Add a module\nDrag from an output to an input|Connect. Let go over empty space to choose a module that fits\nDrag empty space|Pan\nShift + drag|Select\n⌘/Ctrl + wheel|Zoom\n⌘/Ctrl + Z|Undo\nDouble-click a node title or a tab|Rename\n× on a tab|Closes it. The canvas stays in the Library',
        renameHint: 'Double-click to rename', foldParams: 'Hide settings', showParams: 'Show settings', picturesN: '{n} pictures',
        searchModels: 'Search models…', searchVoices: 'Search voices…', recentModels: 'Recently used', noChoices: 'Nothing matches', searchModules: 'Search modules…', linkTo: 'Connect to which module?', noModules: 'No module matches',
        welcome: 'Welcome to the workflow canvas 👋\n\nDouble-click empty space to add a module. Drag from a colored output port on the right of a node to an input port on the left of another; colors are data types.\nRun workflow executes upstream to downstream; decision and condition nodes only let the chosen branch through.',
        loadingModels: 'Loading models…', modelsError: 'Could not load models: {msg}', retry: 'Retry',
        upload: 'Upload', replace: 'Replace', record: 'Record', stopRecord: 'Stop recording', uploading: 'Uploading…', micError: 'Microphone unavailable: {msg}',
        copy: 'Copy', copied: 'Copied', openImage: 'Open in a new tab',
        usingPicture: 'Passing on picture {n}', pickPicture: 'Picture {n}. Click to use it', pickedPicture: 'Picture {n}, passed on', candidates: 'Pictures to choose from',
        someImages: '{n} of {total} pictures', fewImages: 'Asked for {total} pictures, got {n}', fewImagesWhy: 'Asked for {total} pictures, got {n}: {msg}',
        resultN: 'Result {n} of {total} kept', olderResult: 'Show the result before this', newerResult: 'Show the result after this',
        needPrompt: 'Missing input: link something or write an instruction', needUpload: 'Upload a file first', needAudio: 'Link an audio input', needText: 'No text to process',
        needOptions: 'At least two branches are required', needValue: 'Link the value to test', needDocs: 'No candidate documents', needQuery: 'No query',
        upstreamFailed: 'An upstream node failed', notChosen: 'The image review did not finish, so no picture has been chosen yet. Run again, or choose one yourself on the image node', cycle: 'The workflow contains a loop', emptyResult: 'The model returned nothing', failed: 'Generation failed',
        'type.text': 'text', 'type.image': 'image', 'type.audio': 'audio', 'type.video': 'video', 'type.vector': 'vector', 'type.list': 'list', 'type.number': 'number', 'type.any': 'any',
        badLink: 'Type mismatch: {from} → {to}', badPass: 'What follows the condition needs {to}, so {from} cannot go in here', wrongInput: '“{port}” needs {to} but is linked to {from}, which it cannot use. Link something else or remove the link', loopLink: 'That link would create a loop',
        queued: 'Queued', in_progress: 'Generating {p}%', dims: '{n} dims', chosen: 'Chose', branch: 'Took the {b} branch', interrupted: 'Interrupted',
        emptyOutput: 'Results appear here after a run',
        'mod.review': 'Video review', 'desc.review': 'Score sampled frames against criteria, pass / fail',
        'mod.review.image': 'Image review', 'desc.review.image': 'Score pictures against criteria and pick the best',
        'mod.input.video': 'Video asset', 'mod.compose': 'Film', 'mod.frame': 'Grab frame',
        'desc.input.video': 'Upload a video', 'desc.compose': 'Cut videos, narration, music and subtitles into a film', 'desc.frame': 'The first, the last or any other frame',
        'port.voice': 'Narration', 'port.music': 'Music', 'port.subtitle': 'Subtitles', 'port.srt': 'SRT subtitles',
        'param.transition': 'Transition', 'param.fade': 'Dissolve length (s)', 'param.fit': 'Other shapes', 'param.longVoice': 'Narration too long',
        'param.clipVolume': 'Clip sound (%)', 'param.musicVolume': 'Music volume (%)', 'param.at': 'Frame', 'param.moment': 'At second',
        'opt.transition.cut': 'Cut', 'opt.transition.fade': 'Dissolve', 'opt.ratio.auto': 'As the first clip', 'opt.fit.pad': 'Black bars', 'opt.fit.crop': 'Crop to fill',
        'opt.longVoice.freeze': 'Hold the last frame', 'opt.longVoice.speed': 'Speed up the voice', 'opt.longVoice.trim': 'Cut off the rest',
        'opt.at.last': 'Last', 'opt.at.first': 'First', 'opt.at.time': 'At a given second',
        'sort.video': 'Order of the videos', 'sort.voice': 'Order of the narration', 'sort.subtitle': 'Order of the subtitles', dragToSort: 'Drag to reorder', moveUp: 'Move up', moveDown: 'Move down',
        composing: 'Cutting {p}%', clipsN: 'clips: {n}', secondsN: '{n} s', filmQuiet: 'The sound is very quiet and was left as it is, so as not to amplify noise', filmHeld: 'The narration is longer, so the last frame is held for {n} s', filmTempo: 'Narration sped up {n} times', filmCut: '{n} s of narration were cut off',
        downloadFilm: 'Download film', downloadSrt: 'Download subtitles',
        'err.no-ffmpeg': 'ffmpeg was not found. Films are cut on this computer, so please install ffmpeg first', 'err.file-gone': 'A file used here is no longer on this computer. Run the node that made it again, or upload it once more', 'err.no-picture': 'One of the files has no picture', 'err.no-sound': 'One of the narrations or the music has no sound',
        'err.too-late': 'This video is only {seconds} s long', 'err.too-large': 'The file is too large. The limit is 4 GB', 'err.unsupported': 'This kind of file is not supported', 'err.unreadable': 'The file is damaged or incomplete. It may not have been downloaded fully', 'err.closing': 'Stopped, because the plugin is closing or reloading', filmLost: 'The film was not finished. Please run it again',
        'port.pass': 'Pass', 'port.fail': 'Fail', 'port.report': 'Report', 'port.brief': 'Brief',
        'param.frames': 'Frames to sample', 'param.passScore': 'Pass score (0–100)', 'param.criteria': 'Criteria (one per line, | weight, leading ! = must pass)',
        'param.audioCheck': 'Check sound (auto-transcribe speech)', 'param.audioModel': 'Transcription model', 'port.transcript': 'Transcript',
        audio: 'Sound', meanVol: 'mean {n} dB', peakVol: 'peak {n} dB', silenceSec: 'silence {n} s', noAudioTrack: 'This video has no audio track',
        audioLevels: 'Sound: mean {mean} dB, peak {max} dB, silence {silence} s', transcriptFailed: 'Transcription failed: {msg}',
        'param.minSeconds': 'Shortest length (s)', 'param.maxSeconds': 'Longest length (s)', 'param.ratio': 'Aspect ratio', 'param.minVolume': 'Lowest mean volume (dB)', 'opt.any': 'Not checked', off: 'not checked',
        checkSeconds: '{got} s long (required: {want})', checkRatio: 'Picture is {got} (required: {want})', checkVolume: 'Mean volume {got} dB (required: at least {want} dB)',
        secondsFrom: 'at least {min} s', secondsTo: 'at most {max} s', secondsBetween: '{min} to {max} s', tooQuiet: 'quiet',
        versions: 'Versions', versionN: 'Version {n}', pictureN: 'Picture {n}', roundPicture: 'Round {r}, picture {n}', versionScores: 'Scores: {list}. Using {one}', pickVersion: '{one}, {score}. Click to use it', judgedBefore: 'judged by earlier criteria', pickedByHand: 'Picked by hand',
        reviewingImages: 'Reviewing ({n}/{total} pictures)', needImage: 'Link an image input', tooManyImages: 'At most {n} pictures can be reviewed at once', badSeconds: 'The shortest length is above the longest, so no video can pass',
        cannotRedoImage: 'Automatic redos need exactly one image generation node as the source',
        'param.autoRetry': 'Redo automatically on fail', 'param.maxRetries': 'Max redos', 'param.useFeedback': 'Add review notes to the prompt',
        'ph.criteria': 'Sharp image | 2\nMatches the brief | 3\n!No watermark',
        reviewPass: 'Pass', reviewFail: 'Fail', scoreOf: '{score} / pass at {pass}', attemptOf: 'attempt {n} of {total}',
        threshold: 'pass at {n}', mustFailed: 'Must-pass items failed: {items}', suggestions: 'Suggested fix: {text}',
        reviewing: 'Reviewing ({n}/{total})', reviewingOne: 'Reviewing…', redoing: 'Failed, regenerating ({n}/{total})',
        needVideo: 'Link a video input', needCriteria: 'Write at least one criterion', cannotRedo: 'The video does not come from a video generation node, so it cannot be redone',
        feedbackPrefix: '[The previous version failed review. Fix these issues in this version]',
        boards: 'Canvases', boardName: 'Canvas', newBoard: 'New canvas', duplicateBoard: 'Duplicate this canvas', deleteBoard: 'Delete',
        cancel: 'Cancel', confirmDelete: 'Delete "{name}"?', copySuffix: 'copy', boardRunning: 'Workflow running',
        library: 'Library', openLibrary: 'Open library', closeLibrary: 'Close', closeTab: 'Close tab (canvas stays saved)', rename: 'Rename',
        exportBoard: 'Export JSON', importBoard: 'Import', revealFolder: 'Show save folder', searchBoards: 'Search canvases…',
        trashN: 'Recently deleted ({n})', restore: 'Restore', unnamedBoard: 'Untitled canvas', deletedAt: 'deleted {when}', boardCount: '{n} total', nodeCount: '{n} nodes', opened: 'Open', noBoards: 'No canvases yet', noMatches: 'No matching canvases',
        noOpenBoards: 'No canvas is open', loading: 'Loading…', savedIn: 'Saved in {dir}', saveFailed: 'Save failed: {msg}', saveUnclear: 'the save was not confirmed',
        clashChanged: 'This canvas was changed elsewhere. Your changes here are not saved', clashGone: 'This canvas was deleted elsewhere. What is here is not saved', clashCopy: 'Save mine as a copy', clashTake: 'Discard mine and load the new version', clashClose: 'Discard it and close the tab',
        unsavedCopy: 'changes from another window', damagedBoard: 'Damaged file', 'err.damaged': 'This canvas file is damaged and cannot be read. It is still in the save folder', 'err.gone': 'This canvas was deleted elsewhere',
        exportPack: 'Export with media (zip)', packMissing: 'Exported without {n} of its media files, no longer on this computer', importMissing: 'Imported "{name}" without {n} of its media files, which the file did not hold: upload them again or run those nodes', importing: 'Importing…',
        'err.bad-pack': 'No canvas could be read from this zip: it is incomplete, or there is none in it', 'err.pack-too-large': 'The media add up to more than 4 GB, which is too much for one file',
        media: 'Media', mediaTotal: '{n} files, {size}', mediaUnusedOnly: 'Unused', mediaAll: 'All', mediaNone: 'No media yet', mediaAllUsed: 'Nothing to clear out', mediaUnused: 'Used by no canvas', mediaFresh: 'Just made, kept for now', mediaDeleted: 'Used only by recently deleted canvases', mediaOpen: 'An open canvas may still need it', mediaUsedBy: 'Used in {names}',
        mediaClean: 'Move unused to the Trash ({n}, {size})', mediaCleanAsk: 'Move {n} of these files to the Trash? Together {size}', mediaCleanGo: 'Move to Trash', mediaCleaned: 'Moved to the Trash: {n}', mediaCleanedTo: 'Moved to {dir}: {n}', mediaMore: '{n} more not shown', mediaOne: 'Move to Trash', mediaStuck: '{n} could not be moved and may be locked', mediaDoubtful: 'Canvases kept elsewhere may still use some of these files: only {dir} was looked at. If the save folder was changed, or its disk is not connected, do not clear anything yet.', 'err.no-boards-folder': 'The folder with the canvases is not there, so nobody can tell which media are still used',
        importInvalid: 'Not a valid canvas file', justNow: 'just now', minutesAgo: '{n} min ago', hoursAgo: '{n} h ago', daysAgo: '{n} d ago',
        'st.manual': 'Needs you', 'st.interrupted': 'Interrupted',
        unparseable: 'The model\'s reply could not be read, so no branch was chosen', reviewUnparseable: 'The reviewer\'s reply could not be read. Nothing was scored and no redo was started',
        reviewIncomplete: 'A must-pass item was not rated, so this one is yours to judge', modelSaid: 'Model said: {raw}', unratedItems: 'Not rated: {items}', notRated: 'not rated',
        reviewAgain: 'Review again', markPass: 'Accept', markFail: 'Reject', pickOne: 'Pick a branch:', decidedByHand: 'Decided by hand',
        resolved: 'Decision saved. You can run the nodes after this one', jobGone: 'The gateway no longer knows this video. Running again makes a new one', afterRun: 'Available when this run ends', optionsChanged: 'The branches have changed. Run this node again',videoChanged: 'What was reviewed has changed since. Review it again', 
        slotWait: 'Waiting for a free slot', interruptedPartial: 'Interrupted. This text is incomplete and is not passed on',
        jobWaiting: 'Waiting for the video', jobKept: 'This video may still be generating. Its job is kept', stopWaiting: 'Stop waiting', resumeJob: 'Keep checking',
        discardJob: 'Discard job', discardSure: 'Discard for good?', stoppedWaiting: 'Stopped waiting',
        jobUnreachable: 'Could not connect after several tries. The job is kept: {msg}', jobLostContact: 'Connection lost. The job is kept', jobNeverSent: 'The request never reached the gateway, so no video was made. You can run it again',
        jobUncertain: 'The video may have been created and billed; check with your provider before running again: {msg}', jobNotSaved: 'The canvas could not be saved, so the video was not requested: its job would have been lost on a reload',
        redoPending: 'The regenerated video has not arrived yet. Review again once it has',
        confirmTitle: 'Run this?', confirmNodes: 'Up to {n} model nodes: {list}', confirmVideos: 'New videos: {n}', confirmRedos: 'Extra videos if a review fails: up to {n}', confirmImageRedos: 'Extra image runs if an image review fails: up to {n}', confirmImages: 'Pictures in all: up to {n}', confirmEarly: 'Videos using a picture the image review has not chosen yet: {n}',
        confirmAdopt: 'Videos already generating that will be picked up: {n}', confirmMaybe: '{n} of them only if what feeds them turns out different', confirmRemake: 'Videos not picked up yet that will be given up: {n}. Their prompt, first frame or settings changed, or they are made again', confirmGo: 'Run', listSep: ', ',
      },
    };

    // ------------------------------------------------------------ helpers

    const clampScale = (s) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));
    const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
    function readJSON(key) { try { const raw = window.localStorage.getItem(key); return raw ? JSON.parse(raw) : undefined; } catch (_) { return undefined; } }
    function writeJSON(key, value) { try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* quota or privacy mode */ } }
    function tf(t, key, params) {
      let s = t(key, params);
      for (const [k, v] of Object.entries(params || {})) s = s.split('{' + k + '}').join(String(v));
      return s;
    }
    const isSkip = (v) => !!v && v.type === 'skip';
    function toText(v) {
      if (!v || isSkip(v)) return '';
      switch (v.type) {
        case 'text': return v.text == null ? '' : String(v.text);
        case 'number': return v.value == null ? '' : String(v.value);
        case 'list': return toList(v).join('\n');
        case 'vector': return `[${v.dims}]`;
        case 'image': return (v.urls || []).join('\n');
        case 'audio': case 'video': return v.url || '';
        default: return '';
      }
    }
    const toList = (v) => (v && v.type === 'list' ? (v.items || []).filter(Boolean).map((x) => String(x.text == null ? '' : x.text)) : lines(toText(v)));
    const textOf = (values) => (values || []).map(toText).map((s) => s.trim()).filter(Boolean).join('\n\n');
    const sleep = (ms, signal) => new Promise((resolve, reject) => {
      if (signal && signal.aborted) { reject(abortError()); return; }
      const stop = () => { clearTimeout(id); reject(abortError()); };
      const id = setTimeout(() => { if (signal) signal.removeEventListener('abort', stop); resolve(); }, ms);
      if (signal) signal.addEventListener('abort', stop, { once: true });
    });

    const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
    const isAbort = (e) => !!e && e.name === 'AbortError';
    /** Short fingerprint of a request (cyrb53), used to tell whether a waiting video still matches the prompt. */
    function fingerprint(value) {
      const str = JSON.stringify(value);
      let a = 0xdeadbeef;
      let b = 0x41c6ce57;
      for (let i = 0; i < str.length; i += 1) {
        const ch = str.charCodeAt(i);
        a = Math.imul(a ^ ch, 2654435761);
        b = Math.imul(b ^ ch, 1597334677);
      }
      a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
      b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
      return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
    }

    // ------------------------------------------------------------ what is up to date

    const composePrompt = (values, instruction) => {
      const upstream = textOf(values);
      const own = String(instruction || '').trim();
      if (own.includes('{{input}}')) return own.split('{{input}}').join(upstream);
      return [upstream, own].filter(Boolean).join('\n\n');
    };
    /** Criteria lines: `text | weight`, a leading `!` marks a must-pass item. */
    function parseCriteria(text) {
      return lines(text).map((line) => {
        let rest = line;
        const must = rest.startsWith('!') || rest.startsWith('！');
        if (must) rest = rest.slice(1).trim();
        let weight = 1;
        const m = /\s*[|｜]\s*(\d+(?:\.\d+)?)\s*$/.exec(rest);
        if (m) { weight = Number(m[1]); rest = rest.slice(0, m.index).trim(); }
        return { text: rest, weight, must };
      }).filter((c) => c.text);
    }
    /** The input a review judges, by kind of review. It has the name of the module that can make such a thing again. */
    const REVIEWED = { review: 'video', 'review.image': 'image' };
    const isReview = (n) => Object.hasOwn(REVIEWED, typeOf(n));
    /** Which files a value stands for, to tell one version from another. */
    const mediaId = (v) => (v ? v.url || (Array.isArray(v.urls) ? v.urls.join(' ') : '') : '');
    /** How many pictures an image node asks for. */
    const picturesOf = (p) => Math.min(IMAGE_COUNTS.length, Math.max(1, Math.floor(Number((p || {}).count)) || 1));
    /** The one file a generator passes on: of several pictures the chosen one, or the first while none of them is chosen. */
    function chosenOf(node) {
      const v = (node.outputs || {})[typeOf(node)];
      if (!v || isSkip(v)) return '';
      if (!Array.isArray(v.urls)) return v.url || '';
      const url = (node.pick || {}).url;
      return v.urls.includes(url) ? url : v.urls[0] || '';
    }
    const MAX_RESULTS = 5;
    /** What an image node has to remember to give out its present pictures again. */
    const resultOf = (n) => ({ value: n.outputs.image, key: n.key || '', batch: n.batch, pick: n.pick });
    /** The last results of an image node, oldest first, with the present one among them. */
    function resultsOf(n) {
      const list = Array.isArray(n.results) ? n.results : [];
      const now = (n.outputs || {}).image;
      if (!now || isSkip(now) || !mediaId(now)) return list;
      const at = list.findIndex((r) => mediaId(r.value) === mediaId(now));
      return at < 0 ? [...list, resultOf(n)] : list.map((r, i) => (i === at ? resultOf(n) : r));
    }
    /** The results to keep: the oldest go first, but never one of `stay`. */
    function trimmed(list, ...stay) {
      const all = [...list];
      while (all.length > MAX_RESULTS) all.splice(all.findIndex((r) => !stay.includes(r)), 1);
      return all;
    }
    /** An image node that gives out `next`. What it gave out before is kept, up to a limit. One that had been dropped comes back as the oldest. */
    function withResult(n, next, again) {
      const list = resultsOf(n);
      const at = list.findIndex((r) => mediaId(r.value) === mediaId(next.value));
      const all = trimmed(at >= 0 ? list.map((r, i) => (i === at ? next : r)) : again ? [next, ...list] : [...list, next], next);
      return { ...n, outputs: { image: next.value }, key: next.key, batch: next.batch, pick: next.pick, home: undefined, results: all.length > 1 ? all : undefined };
    }
    /** An image node whose run was cut short, with the pictures that had come. They have been paid for, so they are kept, but without taking the place of what the node gives out. */
    function withCame({ came, ...n }) {
      if (!came) return n;
      const list = resultsOf(n);
      const now = mediaId((n.outputs || {}).image);
      return list.length && now ? { ...n, results: trimmed([...list, came], came, list.find((r) => mediaId(r.value) === now)) } : { ...withResult(n, came), was: n.was === 'skipped' ? undefined : n.was };
    }
    /** Whether an image node has several pictures, none of which a person has chosen. A review of them may still change which one is passed on. */
    const isOpen = (n) => typeOf(n) === 'image' && urlsOf([(n.outputs || {}).image]).length > 1 && !(n.pick && n.pick.byHand && chosenOf(n) === n.pick.url);
    /** What a finished review judged, as input values. */
    const judgedBy = (type, r) => { const v = type === 'review' ? r.video : r.image; return Array.isArray(v) ? v : v ? [v] : []; };
    /** The generator a review can have run again: the only thing linked to the input it judges. */
    function sourceOf(d, id) {
      const port = REVIEWED[typeOf(d.notes.find((n) => n.id === id) || {})];
      if (!port) return null;
      const into = d.edges.filter((e) => e.to === id && e.toPort === port);
      const up = into.length === 1 && d.notes.find((n) => n.id === into[0].from);
      return up && typeOf(up) === port ? up.id : null;
    }
    const MAX_IMAGES = 12;
    const MAX_VERSIONS = 24;
    /** How many requirements a version misses that it must meet. A person who passed it has seen them. Of several pictures, one that a person turned down comes last. */
    const missed = (v) => (v.byHand && v.pass ? 0 : v.byHand && ((v.from || {}).urls || []).length > 1 ? 1e6 : (v.mustFailed || []).length + (v.checks || []).filter((c) => c.ok === false).length);
    /** Below zero when version `a` did better than `b`: fewer missed requirements, then a pass, then the score. */
    const compareVersions = (a, b) => missed(a) - missed(b) || (b.pass ? 1 : 0) - (a.pass ? 1 : 0) || (b.score ?? -1) - (a.score ?? -1);
    const bestOf = (versions) => versions.reduce((x, y) => (compareVersions(y, x) < 0 ? y : x));
    /** The versions a review has judged. One saved by an older release knows only the last. */
    function versionsOf(node) {
      const r = (node.outputs || {}).__review;
      if (!r) return [];
      const list = Array.isArray(r.versions) ? r.versions.filter((v) => v && typeof v === 'object' && typeof v.url === 'string') : [];
      return list.length ? list : [{ ...r, url: mediaId(judgedBy(typeOf(node), r)[0]), from: judgedBy(typeOf(node), r)[0], key: node.key }];
    }
    /** What to call one of the things a review has judged: versions of one thing, or pictures, which have the same number here as on the node that made them. */
    function nameOf(v, i, t, list) {
      const urls = (v.from || {}).urls || [];
      if (!urls.length || !list.some((x) => ((x.from || {}).urls || []).length > 1)) return tf(t, v.from ? 'versionN' : 'pictureN', { n: v.n || i + 1 });
      return tf(t, v.round > 1 ? 'roundPicture' : 'pictureN', { r: v.round, n: urls.indexOf(v.url) + 1 });
    }
    /** Requirements that are measured. Absent when there are none, so that reviews made before they existed still count. */
    function wanted(p, video) {
      const num = (v) => (v != null && v !== '' && Number(v) && Number.isFinite(Number(v)) ? Number(v) : undefined);
      const quiet = video && p.audioCheck !== false ? num(p.minVolume) : undefined;
      const w = {
        minSeconds: video ? num(p.minSeconds) : undefined, maxSeconds: video ? num(p.maxSeconds) : undefined,
        ratio: p.ratio && p.ratio !== 'any' ? p.ratio : undefined, minVolume: quiet && -Math.abs(quiet),
      };
      return Object.values(w).some((v) => v !== undefined) ? w : undefined;
    }
    const urlsOf = (values) => (values || []).flatMap((v) => (v && v.urls) || []);

    /**
     * What each module sends, built from its parameters and input values. The runners send exactly this,
     * and its fingerprint is how a finished node knows whether it would still ask for the same thing.
     */
    const REQUESTS = {
      llm: (p, v) => ({ model: p.model, system: p.system || undefined, prompt: composePrompt(v.prompt, p.prompt), images: urlsOf(v.image) }),
      image: (p, v) => ({ model: p.model, prompt: composePrompt(v.prompt, p.prompt), size: p.size || 'auto', images: urlsOf(v.ref), n: picturesOf(p) > 1 ? picturesOf(p) : undefined }), // absent for one, so that pictures made before there was a choice still count
      // Key order matters: jobs saved by 2.5.0 carry the fingerprint of this exact shape.
      video: (p, v) => ({ model: p.model, prompt: composePrompt(v.prompt, p.prompt), seconds: p.seconds || 'auto', size: p.size || 'auto', image: urlsOf(v.frame)[0] }),
      speech: (p, v) => ({ model: p.model, input: textOf(v.text) || String(p.text || '').trim(), voice: p.voice || undefined, rate: p.model === 'local:say' ? p.rate : undefined }),
      stt: (p, v) => ({ model: p.model, audio: ((v.audio || [])[0] || {}).url, mode: p.mode === 'asr' ? 'asr' : 'chat', instruction: p.instruction || undefined }),
      embed: (p, v) => { const b = textOf(v.b); return { model: p.model, inputs: b ? [textOf(v.a), b] : [textOf(v.a)] }; },
      rerank: (p, v) => ({
        model: p.model, query: textOf(v.query) || String(p.query || '').trim(),
        documents: (v.docs && v.docs.length) ? v.docs.flatMap(toList) : lines(p.docs), topN: Number(p.topN) || 3,
      }),
      decision: (p, v) => ({ model: p.model, question: p.question || '', options: lines(p.options), input: textOf(v.input) }),
      review: (p, v) => ({
        model: p.model, video: ((v.video || [])[0] || {}).url, frames: p.frames || 8, passScore: p.passScore ?? 70,
        criteria: parseCriteria(p.criteria), brief: textOf(v.brief), audio: p.audioCheck !== false, audioModel: p.audioCheck !== false ? p.audioModel : undefined,
        want: wanted(p, true),
      }),
      'review.image': (p, v) => ({
        model: p.model, images: [...new Set(urlsOf(v.image))], passScore: p.passScore ?? 70, criteria: parseCriteria(p.criteria), brief: textOf(v.brief), want: wanted(p, false),
      }),
      // Only what makes a difference, so that changing a setting that has no effect does not ask for the film again.
      compose: (p, v) => {
        const [clips, voices, music] = ['video', 'voice', 'music'].map((k) => (v[k] || []).map((x) => x.url).filter(Boolean));
        const fade = clips.length > 1 && p.transition === 'fade';
        return {
          clips, voices, music: music[0], subtitles: (v.subtitle || []).map(toText).filter((x) => x.trim()),
          transition: fade ? 'fade' : 'cut', fade: fade ? p.fade ?? 0.5 : undefined, ratio: p.ratio || 'auto', fit: p.fit || 'pad',
          longVoice: voices.length ? p.longVoice || 'freeze' : undefined, clipVolume: p.clipVolume ?? 100, musicVolume: music.length ? p.musicVolume ?? 100 : undefined,
        };
      },
      frame: (p, v) => ({ video: ((v.video || [])[0] || {}).url, at: p.at || 'last', seconds: p.at === 'time' ? p.moment ?? 0 : undefined }),
      condition: (p, v) => ({ value: (v.value || [])[0], op: p.op || 'contains', operand: String(p.operand == null ? '' : p.operand) }),
      template: (p, v) => ({ template: p.template == null ? null : String(p.template), a: textOf(v.a), b: textOf(v.b), c: textOf(v.c) }),
    };
    const keyOf = (type, params, inputs) => (REQUESTS[type] ? fingerprint(REQUESTS[type](params || {}, inputs)) : null);

    /**
     * Notes and uploaded files have no run of their own: what they hold is their output.
     * Of several pictures only the chosen one is passed on. A review that judges them is given `all`, so choosing another asks nothing of it again.
     */
    function valueFrom(node, port, all) {
      if (typeOf(node) === 'note') return { type: 'text', text: node.text || '' };
      if (!modOf(node).source) {
        const v = node.status === 'skipped' ? SKIP : (node.outputs || {})[port];
        return typeOf(node) === 'image' && v && !isSkip(v) && Array.isArray(v.urls) && v.urls.length ? { type: 'image', urls: all ? v.urls : [chosenOf(node)] } : v;
      }
      const url = (node.params || {}).url;
      if (!url) return undefined;
      const { type } = outputsOf(node)[0];
      return type === 'image' ? { type, urls: [url] } : { type, url };
    }

    /** Per node: its input values, whether every branch into a gated port was skipped, a value of a type its input cannot use, and the fingerprint of what it would send now. */
    const seenNodes = new WeakMap();
    function lookAt(node, into, edges) {
      const ups = into.map(({ up }) => up);
      const hit = seenNodes.get(node);
      if (hit && hit.edges === edges && hit.ups.length === ups.length && hit.ups.every((u, i) => u === ups[i])) return hit;
      const inputs = {};
      let gated = false;
      let wrong = null;
      for (const port of inputsOf(node)) {
        const values = into.filter(({ e }) => e.toPort === port.id).map(({ e, up }) => valueFrom(up, e.fromPort, REVIEWED[typeOf(node)] === port.id));
        if (port.gate && values.length && values.every(isSkip)) gated = true;
        inputs[port.id] = values.filter((v) => v && !isSkip(v));
        const odd = inputs[port.id].find((v) => v.type && !compatible(v.type, port.type));
        if (odd && !wrong) wrong = { port, type: odd.type };
      }
      const made = { edges, ups, inputs, gated, wrong, key: keyOf(typeOf(node), node.params, inputs) };
      seenNodes.set(node, made);
      return made;
    }

    /** A video asked for and not yet picked up. */
    const liveJob = (n) => (n && n.job && !n.job.gone ? n.job : null);
    /** Whether a node holds a finished result: not a placeholder for a skipped branch, not a question for a person. */
    const hasResult = (node) => {
      const outs = node.outputs || {};
      if (outs.__pending || (outs.__review && outs.__review.verdict === 'manual')) return false;
      return Object.values(outs).some((v) => v && !isSkip(v) && v.type !== 'meta');
    };
    /** The status of a node whose attempt is given up: its earlier result, if there is one, still stands. */
    const resting = (n) => (n.was === 'manual' || n.was === 'skipped' ? n.was : n.status === 'skipped' ? 'skipped' : n.key && hasResult(n) ? 'done' : 'idle');

    /** Whether a review would ask about this version today what it asked then. `info` is its entry in `standing`. */
    const stillAsked = ({ node, inputs }, v) => !!v.from && v.key === keyOf(typeOf(node), node.params, { ...inputs, [REVIEWED[typeOf(node)]]: [v.from] });
    /** Whether a version comes from what the generator was last asked by hand or by a run, and not from before that. */
    const ofBatch = (gen, v) => v.made === gen.key && v.batch === gen.batch;
    /** Whether what node `id` gives out reaches node `of`. */
    function isAbove(all, id, of, seen = new Set()) {
      return all.get(of).ups.some((x) => x === id || (!seen.has(x) && (seen.add(x), isAbove(all, id, x, seen))));
    }
    /** The image nodes whose chosen picture this node is made from. */
    function chosenFor(d, id) {
      const byId = new Map(d.notes.map((n) => [n.id, n]));
      const own = sourceOf(d, id);
      return [...new Set(d.edges.filter((e) => e.to === id && !(REVIEWED[typeOf(byId.get(id))] === 'image' && e.toPort === 'image' && typeOf(byId.get(e.from) || {}) === 'image')).map((e) => (typeOf(byId.get(e.from) || {}) === 'review.image' ? sourceOf(d, e.from) : e.from)))].filter((x) => x && x !== own && byId.has(x) && typeOf(byId.get(x)) === 'image');
    }
    /**
     * Whether a review that may have this generator run again reads what another review says about the same thing.
     * Each new version then changes what it is asked, and a version put back changes it once more, so nothing is chosen here: the newest version stays.
     * When only the review `alone` is run, what matters is whether such a review reads that one.
     */
    function entangled(d, all, src, alone) {
      const reviews = d.notes.filter((n) => isReview(n) && sourceOf(d, n.id) === src).map((n) => n.id);
      const above = (id, found = new Set()) => { for (const x of all.get(id).ups) if (!found.has(x)) { found.add(x); above(x, found); } return found; };
      return reviews.length > 1 && reviews.some((id) => { const up = redoLimit(all.get(id).node.params || {}) ? above(id) : null; return up && reviews.some((x) => x !== id && up.has(x) && (!alone || x === alone)); });
    }
    /** Whether running this review may change what its generator gives out: by having it run again, by choosing among its pictures, or by settling on an earlier version after a run that was stopped. */
    function maySwap(d, all, id, act) {
      const info = all.get(id);
      const src = sourceOf(d, id);
      if (!src || (act !== 'run' && act !== 'check')) return false;
      if (redoLimit(info.node.params || {})) return true;
      const gen = all.get(src).node;
      if (typeOf(gen) === 'image' && (picturesOf(gen.params) > 1 || urlsOf([(gen.outputs || {}).image]).length > 1)) return true;
      const now = chosenOf(gen);
      return act === 'run' && versionsOf(info.node).some((v) => v.verdict !== 'manual' && ofBatch(gen, v) && v.url !== now && stillAsked(info, v));
    }

    /** A failed review that is now allowed more redos than it had is worth running again. */
    const mayRedoMore = (node) => {
      const r = (node.outputs || {}).__review;
      return !!r && !r.pass && r.verdict !== 'manual' && !r.byHand && !r.picked && r.total >= 1 && redoLimit(node.params || {}) + 1 > r.total;
    };

    const saysWrong = (node, wrong, t) => tf(t, 'wrongInput', { port: portLabel(node, wrong.port, t), from: t('type.' + wrong.type), to: t('type.' + wrong.port.type) });

    /**
     * How every node of a canvas stands. Nothing here is stored: it follows from the document alone.
     * - holds: the node has an answer (a result, a skip or a question for a person) to exactly what it would be asked now
     * - state: fresh, stale (not run, or changed since), maybe (something above it may change), waiting (for a person)
     */
    const seenDocs = new WeakMap();
    function standing(d) {
      const hit = seenDocs.get(d);
      if (hit) return hit;
      const byId = new Map(d.notes.map((n) => [n.id, n]));
      const into = new Map(d.notes.map((n) => [n.id, []]));
      for (const e of d.edges) if (byId.has(e.from) && into.has(e.to)) into.get(e.to).push({ e, up: byId.get(e.from) });
      const all = new Map();
      const visit = (id) => {
        const done = all.get(id);
        if (done) return done;
        const node = byId.get(id);
        const info = { ...lookAt(node, into.get(id), d.edges), node, state: 'stale', holds: false, solid: false, ups: [...new Set(into.get(id).map(({ up }) => up.id))] };
        all.set(id, info); // set first, so a loop in a damaged file ends here
        const source = modOf(node).source;
        if (typeOf(node) === 'note' || source) {
          info.holds = !source || !!(node.params || {}).url;
          info.solid = info.holds;
          if (info.holds) info.state = 'fresh';
          return info;
        }
        // Linked before such links were refused: what is there was made without it. Judged by the link, as a condition may still hold what it was given before.
        info.badly = !!info.wrong && into.get(id).some(({ e, up }) => { const port = inputsOf(node).find((x) => x.id === e.toPort); return !!port && !compatible(flowType(d, up, e.fromPort), port.type); });
        const same = !info.badly && (node.key == null || node.key === info.key);
        if (node.status === 'skipped') info.holds = info.gated;
        else if (node.status === 'manual') info.holds = same && !info.gated;
        else if (node.status === 'done') info.holds = same && !info.gated && !mayRedoMore(node);
        // Asking for another version and not getting one does not spoil the version that is there.
        else if (node.status !== 'running' && node.status !== 'queued') {
          info.solid = !!node.key && same && !info.gated && hasResult(node);
          // A video already asked for is still picked up, unless it answers another request than the current one.
          const job = liveJob(node);
          info.holds = info.solid && !mayRedoMore(node) && !(job && (!job.sig || job.sig === info.key));
        }
        info.solid = info.solid || info.holds;
        const sure = info.ups.map(visit).every((u) => u.solid && u.state !== 'maybe' && u.state !== 'waiting');
        if (info.holds) info.state = !sure ? 'maybe' : node.status === 'manual' ? 'waiting' : 'fresh';
        else if (info.solid && !sure) info.solid = false;
        return info;
      };
      for (const n of d.notes) visit(n.id);
      seenDocs.set(d, all);
      return all;
    }

    /**
     * What a run of `targets` would do with each node it touches. The button, the question about cost
     * and the run itself all go by this one answer.
     * - run: ask again. check: ask again only if its inputs turn out different. reuse: leave as it is.
     * - hold: waits for a person. blocked: below such a node.
     * `force` is true to run everything again, or the id of one node to run again even if nothing changed.
     */
    function outline(d, targets, force) {
      const all = standing(d);
      const whole = targets.length !== 1 || force === true;
      const acts = new Map();
      /** Pictures that a review has asked a person about: what else uses them waits for the answer, or it would be made from one of them now and from another later. */
      const unanswered = (id) => whole && chosenFor(d, id).some((src) => isOpen(all.get(src).node) && d.notes.some((r) => r.id !== id && targets.includes(r.id) && typeOf(r) === 'review.image'
        && sourceOf(d, r.id) === src && !isAbove(all, id, r.id) && ['hold', 'blocked'].includes(visit(r.id))));
      const touched = new Set(); // uses a video or picture that a review may have redone
      const visit = (id) => {
        if (acts.has(id)) return acts.get(id);
        const info = all.get(id);
        if (!info) return 'reuse';
        acts.set(id, 'reuse');
        const { node } = info;
        const still = typeOf(node) === 'note' || (modOf(node).source && info.holds);
        const forced = !still && (force === true || force === id);
        let act;
        // Running one node leaves everything above a current result alone, also when another result is asked for.
        if (still) act = 'reuse';
        else if (!whole && !touched.has(id) && (info.state === 'fresh' || info.state === 'waiting')) act = forced ? 'run' : info.state === 'waiting' ? 'hold' : 'reuse';
        else {
          const ups = info.ups.map(visit);
          if (ups.some((a) => a === 'hold' || a === 'blocked')) act = 'blocked';
          else if (forced || !info.holds) act = 'run';
          else if (touched.has(id) || ups.some((a) => a === 'run' || a === 'check')) act = 'check';
          else act = node.status === 'manual' ? 'hold' : 'reuse';
          if (act !== 'hold' && act !== 'blocked' && unanswered(id)) act = 'blocked';
        }
        acts.set(id, act);
        return act;
      };
      for (;;) {
        targets.forEach(visit);
        const before = touched.size;
        for (const [id, act] of acts) {
          if (!all.has(id) || !maySwap(d, all, id, act)) continue;
          const src = sourceOf(d, id);
          for (const x of acts.keys()) if (src && x !== id && all.has(x) && all.get(x).ups.includes(src)) touched.add(x);
        }
        if (touched.size === before) return acts;
        acts.clear();
      }
    }
    /** For the run button: how many nodes need running, whether a person is being waited for, and whether anything has run yet. */
    function summary(d) {
      const acts = outline(d, everythingIn(d), false);
      const modules = d.notes.filter((n) => REQUESTS[typeOf(n)]);
      return {
        pending: d.notes.filter((n) => acts.get(n.id) === 'run' && !isBusy(n)).length,
        waiting: modules.some((n) => acts.get(n.id) === 'hold'),
        ran: modules.some((n) => ['done', 'skipped', 'manual'].includes(n.status) || n.key),
      };
    }
    const isBusy = (n) => n.status === 'running' || n.status === 'queued';
    const everythingIn = (d) => d.notes.filter((n) => typeOf(n) !== 'note').map((n) => n.id);

    /** Canvases saved before fingerprints existed: take what is there as current unless the canvas itself shows otherwise. Nothing is run. */
    const withKeys = (d) => {
      const all = standing(d);
      const newer = (n) => all.get(n.id).ups.some((x) => { const up = all.get(x).node; return REQUESTS[typeOf(up)] && (up.ranAt || 0) > (n.ranAt || 0); });
      return { ...d, notes: d.notes.map((n) => {
        if (n.key != null || !REQUESTS[typeOf(n)]) return n;
        const { key: now, inputs } = all.get(n.id);
        // A review says itself what it judged. Otherwise, something above that finished later means this was made from an earlier version of it.
        const judged = isReview(n) && (n.outputs || {}).__review ? judgedBy(typeOf(n), n.outputs.__review) : [];
        const key = newer(n) ? '' : judged.length ? keyOf(typeOf(n), n.params, { ...inputs, [REVIEWED[typeOf(n)]]: judged }) : now;
        if (n.status === 'done' || n.status === 'manual') return { ...n, key };
        if (n.status === 'queued') return n.was === 'done' || n.was === 'manual' ? { ...n, key } : n; // cut off by a reload before its turn came
        // A failed attempt left the version before it in place. Text may be half written, so that is not trusted.
        return hasResult(n) && typeOf(n) !== 'llm' && ['error', 'interrupted', 'running'].includes(n.status) ? { ...n, key } : n;
      }) };
    };

    /** How many requests of each kind may run at once, across every open canvas. The Host may override these. */
    const LIMITS = { text: 4, image: 2, video: 1, render: 1 };
    const gates = {};
    function setLimits(next) {
      for (const kind of Object.keys(LIMITS)) if (next && next[kind] >= 1) LIMITS[kind] = Math.floor(next[kind]);
      for (const kind of Object.keys(gates)) pump(kind);
    }
    function pump(kind) {
      const g = gates[kind];
      while (g.queue.length && g.active < LIMITS[kind]) { g.active += 1; g.queue.shift()(); }
    }
    /** Run `fn` once a slot of this kind is free; `onWait` is called only when it has to queue. */
    async function withSlot(kind, signal, onWait, fn) {
      const g = gates[kind] || (gates[kind] = { active: 0, queue: [] });
      if (signal && signal.aborted) throw abortError();
      if (g.active < LIMITS[kind] && !g.queue.length) g.active += 1;
      else {
        onWait();
        await new Promise((resolve, reject) => {
          const go = () => { if (signal) signal.removeEventListener('abort', leave); resolve(); };
          const leave = () => { const i = g.queue.indexOf(go); if (i >= 0) { g.queue.splice(i, 1); reject(abortError()); } };
          g.queue.push(go);
          if (signal) signal.addEventListener('abort', leave, { once: true });
        });
      }
      try {
        if (signal && signal.aborted) throw abortError();
        return await fn();
      } finally { g.active -= 1; pump(kind); }
    }

    /** What a runner returns when a person has to decide before anything downstream may run. */
    class Hold { constructor(outputs) { this.outputs = outputs; } }
    const POLL = { first: 4000, max: 30000, failures: 10 };
    /** Modules that call a model, for the summary shown before a run. */
    const MODEL_TYPES = ['llm', 'image', 'video', 'speech', 'stt', 'embed', 'rerank', 'review', 'review.image', 'decision'];
    const redoLimit = (p) => (p.autoRetry ? Math.min(5, Math.max(1, Math.round(Number(p.maxRetries) || 1))) : 0);
    /** A copy of a canvas must not claim the original's video jobs or half-finished runs. */
    const withoutRuns = (doc) => ({ ...doc, notes: doc.notes.map(withCame).map(({ job, feedback, streaming, was, wasError, ...n }) => (job || n.status === 'running' || n.status === 'queued' ? { ...n, status: resting({ ...n, was }), statusText: '', error: null } : n)) });

    /** Only files this plugin stored itself. A canvas file from someone else must not make the browser call other sites. */
    const OWN_MEDIA = /^\/api\/infinite-canvas\/media\/[\w.-]+$/;
    const MEDIA_KEYS = ['url', 'urls', 'video', 'image', 'frames', 'images'];
    function ownMediaOnly(v, key) {
      if (typeof v === 'string') return !v || !MEDIA_KEYS.includes(key) || OWN_MEDIA.test(v);
      if (Array.isArray(v)) return v.every((x) => ownMediaOnly(x, key));
      return !v || typeof v !== 'object' || Object.entries(v).every(([k, x]) => ownMediaOnly(x, k));
    }
    /** A review as it came out of a file, without anything that is not of the kind it should be. What is right stays as it is. */
    function soundReview(r) {
      if (!r || typeof r !== 'object' || Array.isArray(r)) return undefined;
      const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
      const isText = (v) => typeof v === 'string';
      const plain = (v) => v == null || typeof v !== 'object';
      const isMedia = (v) => isObject(v) && (isText(v.url) || (Array.isArray(v.urls) && v.urls.every(isText)));
      const out = { ...r };
      for (const k of ['criteria', 'checks', 'mustFailed', 'unrated', 'frames', 'history', 'versions']) if (k in out && !Array.isArray(out[k])) delete out[k];
      for (const k of ['criteria', 'checks', 'history', 'frames']) if (out[k]) out[k] = out[k].filter((x) => isObject(x) && Object.entries(x).every(([key, v]) => plain(v) || key === 'image' || key === 'video'));
      for (const k of ['mustFailed', 'unrated']) if (out[k]) out[k] = out[k].filter(isText);
      if (out.criteria) out.criteria = out.criteria.filter((c) => isText(c.text));
      if (out.frames) out.frames = out.frames.filter((f) => isText(f.url));
      if (out.versions) out.versions = out.versions.map(soundReview).filter((v) => v && isText(v.url));
      if ('image' in out) out.image = (Array.isArray(out.image) ? out.image : [out.image]).filter(isMedia);
      for (const k of ['video', 'from']) if (k in out && !isMedia(out[k])) delete out[k];
      if ('audio' in out) { if (!isObject(out.audio)) delete out.audio; else if (!Object.values(out.audio).every(plain)) out.audio = Object.fromEntries(Object.entries(out.audio).filter(([, v]) => plain(v))); }
      for (const k of ['summary', 'suggestions', 'raw', 'error', 'url', 'asked', 'made', 'batch', 'key', 'verdict']) if (out[k] != null && !isText(out[k])) delete out[k];
      for (const k of ['score', 'passScore', 'total', 'attempt', 'n', 'round']) if (out[k] != null && typeof out[k] !== 'number') delete out[k];
      return out;
    }
    /** An image value without anything that is not of the kind it should be. */
    const soundImage = ({ asked, why, ...v }) => ({ ...v, ...(Number.isFinite(asked) ? { asked } : {}), ...(typeof why === 'string' ? { why } : {}) });
    const soundPick = (p) => (p && typeof p === 'object' && typeof p.url === 'string' && ownMediaOnly(p) ? { url: p.url, byHand: p.byHand === true || undefined } : undefined);
    /** Earlier pictures of a node as they came out of a file: only what can be shown and given out again. */
    function soundResults(list) {
      const isText = (v) => typeof v === 'string';
      const good = (Array.isArray(list) ? list : []).filter((r) => r && typeof r === 'object' && r.value && r.value.type === 'image' && Array.isArray(r.value.urls) && r.value.urls.length && r.value.urls.every(isText) && ownMediaOnly(r.value))
        .map((r) => ({ value: soundImage(r.value), key: isText(r.key) ? r.key : '', batch: isText(r.batch) ? r.batch : undefined, pick: soundPick(r.pick) }));
      return good.length ? good.slice(-MAX_RESULTS) : undefined;
    }
    const COLOR = /^#[0-9a-f]{3,8}$/i; // used as CSS, where other values could load something
    const dropForeignMedia = (n) => {
      const clean = { ...n };
      if (n.color != null && !COLOR.test(n.color)) clean.color = COLORS[0];
      if (!ownMediaOnly(n.params)) clean.params = { ...n.params, url: '' };
      if (n.outputs && n.outputs.__review !== undefined) clean.outputs = { ...n.outputs, __review: soundReview(n.outputs.__review) };
      if (typeOf(n) === 'image') {
        const v = (clean.outputs || {}).image;
        if (v && typeof v === 'object' && ('asked' in v || 'why' in v)) clean.outputs = { ...clean.outputs, image: soundImage(v) };
        if ((clean.params || {}).count !== undefined) clean.params = { ...clean.params, count: String(picturesOf(clean.params)) };
      }
      if (n.title !== undefined) clean.title = soundTitle(n.title);
      if (n.results !== undefined) clean.results = soundResults(n.results);
      if (n.came !== undefined) clean.came = (soundResults([n.came]) || [])[0];
      if (n.pick !== undefined) clean.pick = soundPick(n.pick);
      if (n.home !== undefined) {
        const at = soundPick(n.home);
        const stood = at && n.home.stood && typeof n.home.stood === 'object' ? Object.fromEntries(Object.entries(n.home.stood).filter(([, v]) => typeof v === 'string')) : {};
        clean.home = at && { url: at.url, stood };
      }
      if (!ownMediaOnly(n.outputs)) Object.assign(clean, { outputs: {}, key: undefined, status: 'idle', error: null });
      return clean;
    };

    function createStore(init) {
      let state;
      let ready = false;
      const subs = new Set();
      return {
        get() { if (!ready) { state = init(); ready = true; } return state; },
        set(next) {
          const cur = this.get();
          const value = typeof next === 'function' ? next(cur) : next;
          if (value === cur) return;
          state = value;
          subs.forEach((f) => f());
        },
        subscribe(f) { subs.add(f); return () => subs.delete(f); },
      };
    }

    // ------------------------------------------------------------ undo

    /** What a person can change about a node, besides its parameters. Everything else comes from runs, and undo leaves it alone. */
    const EDITABLE = ['x', 'y', 'w', 'h', 'text', 'color', 'title'];
    const HISTORY = { steps: 100, pause: 1000 };
    const sameItems = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

    /**
     * What an edit changed, or null. Each entry is a pair: how it was, how it is.
     * - fields: node id -> field -> pair (parameters as `params.<key>`). order: the node ids, when nodes came or went. edges: the whole list,
     *   because the order of links into one port is part of what a node sends.
     */
    function editBetween(a, b) {
      const fields = new Map();
      const was = new Map(a.notes.map((n) => [n.id, n]));
      for (const n of b.notes) {
        const o = was.get(n.id);
        if (!o || o === n) continue;
        const pairs = {};
        for (const k of EDITABLE) if (o[k] !== n[k]) pairs[k] = [o[k], n[k]];
        const [p, q] = [o.params || {}, n.params || {}];
        for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) if (p[k] !== q[k]) pairs[`params.${k}`] = [p[k], q[k]];
        if (Object.keys(pairs).length) fields.set(n.id, pairs);
      }
      const [from, to] = [a.notes.map((n) => n.id), b.notes.map((n) => n.id)];
      const order = sameItems(from, to) ? null : [from, to];
      const edges = sameItems(a.edges, b.edges) ? null : [a.edges, b.edges];
      return fields.size || order || edges ? { fields, order, edges } : null;
    }
    /** Two edits in a row as one, or null when the second took the first back. */
    function joinEdits(a, b) {
      const fields = new Map(a.fields);
      for (const [id, pairs] of b.fields) {
        const all = { ...fields.get(id) };
        for (const [k, [from, to]] of Object.entries(pairs)) {
          const first = all[k] ? all[k][0] : from;
          if (first === to) delete all[k]; else all[k] = [first, to];
        }
        if (Object.keys(all).length) fields.set(id, all); else fields.delete(id);
      }
      const both = (x, y) => { const pair = x && y ? [x[0], y[1]] : x || y; return pair && !sameItems(pair[0], pair[1]) ? pair : null; };
      const [order, edges] = [both(a.order, b.order), both(a.edges, b.edges)];
      return fields.size || order || edges ? { fields, order, edges } : null;
    }

    /**
     * The edits made to one canvas, newest last. Undo puts back only what an edit changed, so a result
     * that has arrived since stays. Nodes taken off the canvas are kept as long as a step can bring
     * them back, and a run that is still busy with one goes on writing to it here.
     */
    function createHistory(store) {
      let past = [];
      let future = [];
      let shelf = null; // what could be redone before the gesture under way began, in case it comes to nothing
      let composing = null; // text being composed with an input method: one step, however long choosing the characters takes
      const away = new Map();

      /** Put one side of a step on the canvas: 0 for how it was, 1 for how it became. */
      function apply(step, side) {
        const d = store.get();
        let { notes } = d;
        const back = [];
        if (step.order) {
          const here = new Map(notes.map((n) => [n.id, n]));
          const ids = new Set(step.order[side]);
          const gone = new Set(step.order[1 - side].filter((id) => !ids.has(id)));
          for (const id of gone) if (here.has(id)) { away.set(id, here.get(id)); here.delete(id); }
          for (const id of ids) if (!here.has(id) && away.has(id)) { here.set(id, away.get(id)); away.delete(id); back.push(id); }
          notes = [...ids].filter((id) => here.has(id)).map((id) => here.get(id));
          for (const [id, n] of here) if (!ids.has(id)) notes.push(n);
        }
        if (step.fields.size) {
          notes = notes.map((n) => {
            const pairs = step.fields.get(n.id);
            if (!pairs) return n;
            const next = { ...n, params: { ...n.params } };
            if (!n.params) delete next.params;
            for (const [k, pair] of Object.entries(pairs)) {
              const [at, key] = k.startsWith('params.') ? [next.params || (next.params = {}), k.slice(7)] : [next, k];
              if (pair[side] === undefined) delete at[key]; else at[key] = pair[side];
            }
            return next;
          });
        }
        const edges = step.edges ? step.edges[side] : d.edges;
        store.set({ ...d, notes, edges });
        const here = new Set(notes.map((n) => n.id));
        const ids = [...new Set([...step.fields.keys(), ...back])].filter((id) => here.has(id));
        const [was, is] = step.edges || [[], []];
        const changed = [...was, ...is].filter((e) => was.includes(e) !== is.includes(e)).flatMap((e) => [e.from, e.to]);
        const near = (changed.length ? changed : was.filter((e, i) => is[i] !== e).map((e) => e.to)).filter((id) => here.has(id)); // the same links in another order: the node they lead to
        return { ids, back, near }; // near: only the links of these changed
      }

      /** Let go of removed nodes that no step can bring back any more. */
      function tidy() {
        if (past.length > HISTORY.steps) past = past.slice(-HISTORY.steps);
        if (!away.size) return;
        const kept = new Set([...past, ...future, ...(shelf ? shelf.steps : [])].flatMap((s) => (s.order ? s.order.flat() : [])));
        for (const id of away.keys()) if (!kept.has(id)) away.delete(id);
      }

      function move(from, to, side, only) {
        const step = from[from.length - 1];
        if (!step || (only && !within(step, only))) return null;
        from.pop();
        shelf = null;
        step.group = null; // what is done next is a step of its own
        to.push(step);
        return apply(step, side);
      }
      /** Whether a step changed nothing but the settings, the text or the name of this node. */
      const within = (step, id) => !step.order && !step.edges && step.fields.size === 1 && step.fields.has(id)
        && Object.keys(step.fields.get(id)).every((k) => k === 'text' || k === 'title' || k.startsWith('params.'));

      return {
        /**
         * Change the canvas by hand. Edits with the same `group` count as one step: for a string while they follow
         * each other closely (typing), for an object however long it takes (one drag).
         */
        edit(change, group) {
          const a = store.get();
          const b = change(a);
          const step = editBetween(a, b);
          if (step) {
            const now = Date.now();
            const last = past[past.length - 1];
            const joins = !!last && !!group && last.group === group && !future.length
              && (typeof group === 'object' || now - last.at < HISTORY.pause || (!!composing && composing.step === last));
            const whole = joins ? joinEdits(last, step) : step;
            if (joins) past.pop();
            if (whole) past.push({ ...whole, group, at: now });
            if (composing) composing.step = whole ? past[past.length - 1] : null;
            if (!joins && !(shelf && shelf.group === group)) shelf = group && typeof group === 'object' ? { group, steps: future } : null;
            future = !whole && shelf ? shelf.steps : [];
            if (step.order) { const stay = new Set(step.order[1]); for (const n of a.notes) if (!stay.has(n.id)) away.set(n.id, n); }
            tidy();
          }
          store.set(b);
        },
        /** With `only`, the id of a node being typed in: nothing outside that node's own text and settings is touched. */
        undo: (only) => move(past, future, 0, only),
        redo: (only) => move(future, past, 1, only),
        /** Take back a gesture that came to nothing, as if it had not been made. */
        cancel(group) {
          const last = past[past.length - 1];
          if (!last || last.group !== group) return;
          past.pop();
          if (shelf && shelf.group === group) future = shelf.steps;
          shelf = null;
          apply(last, 0);
          tidy();
        },
        /** An input method has begun or finished composing text. */
        compose(on) {
          if (!on && composing && composing.step) composing.step.at = Date.now(); // some browsers report the chosen text only after this
          composing = on ? { step: null } : null;
        },
        /** Write to a node that is off the canvas. */
        patch(id, change) { if (away.has(id)) away.set(id, change(away.get(id))); },
        can: () => ({ undo: past.length, redo: future.length }),
        /** Everything undo or redo could bring back, as text. */
        held: () => JSON.stringify([...away.values(), ...[...past, ...future, ...(shelf ? shelf.steps : [])].map((s) => [...s.fields.values()])]),
        away,
      };
    }

    // ------------------------------------------------------------ links and copied nodes

    /** A link from `from` to `to` closes a loop when `to` already reaches `from`. */
    function wouldLoop(edges, from, to) {
      const stack = [to];
      const seen = new Set();
      while (stack.length) {
        const x = stack.pop();
        if (x === from) return true;
        if (seen.has(x)) continue;
        seen.add(x);
        for (const e of edges) if (e.from === x) stack.push(e.to);
      }
      return false;
    }
    /** The links of a canvas with one more, or why it cannot be made. A copied link may be a wrong one from an older canvas: it stays, as in the original. */
    function linked(d, { from, fromPort, to, toPort }, copied) {
      const a = d.notes.find((n) => n.id === from);
      const b = d.notes.find((n) => n.id === to);
      const out = a && outputsOf(a).find((p) => p.id === fromPort);
      const inp = b && inputsOf(b).find((p) => p.id === toPort);
      if (!out || !inp || from === to) return {};
      const type = copied ? out.type : flowType(d, a, fromPort);
      if (!compatible(type, inp.type)) return { problem: 'badLink', types: { from: type, to: inp.type } };
      if (wouldLoop(d.edges, from, to)) return { problem: 'loopLink' };
      const edges = [...d.edges.filter((e) => !(e.to === to && e.toPort === toPort && (!inp.multi || (e.from === from && e.fromPort === fromPort)))), { id: uid(), from, fromPort, to, toPort }];
      // What goes into a condition also goes on to what is linked after it.
      const types = !copied && inp.type === 'any' ? misfit({ ...d, edges }, b) : null;
      return types ? { problem: 'badPass', types } : { edges };
    }

    /** The links into one input, in the order they are used, and the same links with one moved to another place. */
    const linksInto = (d, id, port) => d.edges.filter((e) => e.to === id && e.toPort === port);
    function reordered(d, id, port, from, to) {
      const mine = linksInto(d, id, port);
      if (from === to || !mine[from] || !mine[to]) return d.edges;
      const next = mine.slice();
      next.splice(to, 0, ...next.splice(from, 1));
      return d.edges.map((e) => (mine.includes(e) ? next.shift() : e));
    }

    const CLIP_KIND = 'dsh-infinite-canvas/nodes';
    /** Nodes as they go on the clipboard: what a person put into them and the links between them, no results. */
    function copyNodes(d, ids) {
      const notes = d.notes.filter((n) => ids.includes(n.id)).sort((a, b) => (a.z || 1) - (b.z || 1))
        .map(({ id, type, x, y, w, h: height, text, color, title, params }) => ({ id, type: type || 'note', x, y, w, h: height, text, color, title: soundTitle(title), params }));
      const edges = d.edges.filter((e) => ids.includes(e.from) && ids.includes(e.to)).map(({ from, fromPort, to, toPort }) => ({ from, fromPort, to, toPort }));
      return { kind: CLIP_KIND, version: 1, notes, edges };
    }
    /** Copied nodes ready to be added, with ids of their own, or null. The clipboard may hold anything, so only what is known is taken over. */
    function readNodes(text) {
      let j = text;
      if (typeof text === 'string') { if (!text.includes(CLIP_KIND)) return null; try { j = JSON.parse(text); } catch (_) { return null; } }
      if (!j || j.kind !== CLIP_KIND || !Array.isArray(j.notes)) return null;
      const ids = new Map();
      const num = (v, fallback, min = -1e6, max = 1e6) => (Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback);
      const notes = [];
      for (const n of j.notes) {
        if (!n || typeof n.id !== 'string' || ids.has(n.id) || !Object.hasOwn(MODULES, n.type)) continue;
        const [w, height] = MODULES[n.type].size;
        const node = { id: uid(), type: n.type, x: num(n.x, 0), y: num(n.y, 0), w: num(n.w, w, 200, 4000), h: num(n.h, height, 120, 4000), status: 'idle', outputs: {} };
        if (n.type === 'note') Object.assign(node, { text: typeof n.text === 'string' ? n.text : '', color: typeof n.color === 'string' ? n.color : COLORS[0] });
        else {
          if (soundTitle(n.title)) node.title = soundTitle(n.title);
          const known = new Set([...(MODULES[n.type].params || []).map((p) => p.key), ...(MODULES[n.type].source ? ['name'] : [])]);
          node.params = Object.fromEntries(Object.entries(n.params && typeof n.params === 'object' ? n.params : {}).filter(([k, v]) => known.has(k) && ['string', 'number', 'boolean'].includes(typeof v)));
        }
        ids.set(n.id, node.id);
        notes.push(dropForeignMedia(node));
      }
      let edges = [];
      for (const e of Array.isArray(j.edges) ? j.edges : []) {
        if (e && ids.has(e.from) && ids.has(e.to)) edges = linked({ notes, edges }, { ...e, from: ids.get(e.from), to: ids.get(e.to) }, true).edges || edges;
      }
      return notes.length ? { notes, edges } : null;
    }
    const boundsOf = (notes) => ({
      left: Math.min(...notes.map((n) => n.x)), top: Math.min(...notes.map((n) => n.y)),
      right: Math.max(...notes.map((n) => n.x + n.w)), bottom: Math.max(...notes.map((n) => n.y + n.h)),
    });
    /** Where to look from so that all of this is in view and clear of what lies along the edges of the page. `inset`: how much of each side is covered, in pixels. */
    function viewOf(at, width, height, inset) {
      const [w, hh] = [at.right - at.left, at.bottom - at.top];
      const [free, tall] = [width - inset.left - inset.right, height - inset.top - inset.bottom];
      const scale = clampScale(Math.min(free / Math.max(w, 1), tall / Math.max(hh, 1), 1.2));
      // Too much to show at once even from as far as it goes: begin at the upper left.
      return { scale, x: inset.left + Math.max(0, (free - w * scale) / 2) - at.left * scale, y: inset.top + Math.max(0, (tall - hh * scale) / 2) - at.top * scale };
    }
    const touches = (a, b) => a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;

    /** Port centres in world coordinates; the layout is fixed so edges never need DOM measurement. */
    function inPortPos(n, i) { return { x: n.x, y: n.y + HEAD_H + PORT_PAD + i * ROW + ROW / 2 }; }
    function outPortPos(n, i) {
      if (typeOf(n) === 'note') return { x: n.x + n.w, y: n.y + n.h / 2 };
      return { x: n.x + n.w, y: n.y + HEAD_H + PORT_PAD + i * ROW + ROW / 2 };
    }
    const portRows = (n) => (typeOf(n) === 'note' ? 0 : Math.max(inputsOf(n).length, outputsOf(n).length));

    /** Bring older canvases (free-form nodes, port-less links) into the workflow format. */
    function migrate(d) {
      if (d.version === 2) return d;
      const rename = { text: 'llm' };
      const notes = (d.notes || []).map((n) => {
        const type = rename[n.type] || n.type || 'note';
        if (type === 'note') return { ...n, type };
        const params = { ...(n.params || {}) };
        if (n.model) params.model = n.model;
        if (n.prompt) params.prompt = n.prompt;
        const outputs = {};
        if (type === 'llm' && n.output) outputs.text = { type: 'text', text: n.output };
        if (type === 'image' && n.images && n.images.length) outputs.image = { type: 'image', urls: n.images };
        if (type === 'video' && n.video && n.video.url) outputs.video = { type: 'video', url: n.video.url };
        return { id: n.id, type, x: n.x, y: n.y, w: n.w, h: Math.max(n.h, (MODULES[type] || MODULES.note).size[1]), z: n.z, params, outputs, status: Object.keys(outputs).length ? 'done' : 'idle' };
      });
      const byId = new Map(notes.map((n) => [n.id, n]));
      const edges = [];
      for (const e of d.edges || []) {
        const a = byId.get(e.from);
        const b = byId.get(e.to);
        if (!a || !b) continue;
        const out = e.fromPort ? outputsOf(a).find((p) => p.id === e.fromPort) : outputsOf(a)[0];
        const inp = e.toPort ? inputsOf(b).find((p) => p.id === e.toPort) : inputsOf(b).find((p) => out && compatible(out.type, p.type));
        if (out && inp) edges.push({ id: e.id || uid(), from: a.id, fromPort: out.id, to: b.id, toPort: inp.id });
      }
      return { version: 2, notes, edges, view: d.view };
    }

    // ------------------------------------------------------------ styles

    const CSS = `
.dic-shell{display:flex;flex-direction:column;flex:1 1 auto;width:100%;height:100%;min-height:0;background:var(--dsw-alias-bg-base)}
.dic-tabs{flex:none;display:flex;align-items:center;gap:4px;height:40px;padding:0 8px;overflow-x:auto;overflow-y:hidden;
  border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);scrollbar-width:thin}
.dic-tab{flex:none;display:flex;align-items:center;gap:4px;height:28px;padding:0 4px 0 6px;border-radius:8px;max-width:240px;
  color:var(--dsw-alias-label-secondary);font-size:13px}
.dic-tab:hover{background:var(--dsw-alias-bg-layer-2)}
.dic-tab-active{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-weight:600}
.dic-tab-name{border:none;background:transparent;color:inherit;font:inherit;cursor:pointer;padding:0 4px;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;height:100%}
.dic-tab-input{width:140px;height:22px;font:inherit;font-size:13px;padding:0 6px;border-radius:6px;border:1px solid var(--dsw-alias-brand-primary);
  background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);outline:none}
.dic-tab-mini{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 4px;border:none;border-radius:5px;
  background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;font-weight:400;cursor:pointer;opacity:.75}
.dic-tab-mini:hover{opacity:1;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
.dic-tab-mini:focus-visible,.dic-tab-name:focus-visible,.dic-tab-add:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dic-tab-confirm{font-weight:400;gap:6px;padding:0 6px}
.dic-danger-text{color:var(--dsw-alias-state-error-primary)!important;font-weight:600}
.dic-tab-add{flex:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border:none;border-radius:8px;
  background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dic-tab-add:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dic-stage{position:relative;flex:1 1 auto;min-height:0;display:flex;flex-direction:column}
.dic-tab-lib{flex:none;display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border:none;border-radius:8px;background:transparent;
  color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;font-weight:600;cursor:pointer}
.dic-tab-lib:hover,.dic-tab-lib.dic-on{background:var(--dsw-alias-bg-layer-2)}
.dic-tab-lib:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dic-lib{position:absolute;left:8px;top:8px;bottom:8px;z-index:40;width:380px;max-width:calc(100% - 16px);display:flex;flex-direction:column;gap:10px;
  padding:12px 0 0;border-radius:12px;background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l1);box-shadow:0 12px 36px rgba(0,0,0,.2);font-size:13px}
.dic-lib-head{display:flex;align-items:center;gap:8px;padding:0 10px 0 14px}
.dic-input.dic-lib-search{margin:0 12px;flex:none}
.dic-lib-list{flex:1;min-height:0;overflow:auto;padding:0 6px 6px}
.dic-lib-row{display:flex;align-items:center;gap:8px;padding:8px;border-radius:8px;cursor:pointer;outline:none}
.dic-lib-row:hover,.dic-lib-row:focus-visible{background:var(--dsw-alias-bg-layer-2)}
.dic-lib-confirm{cursor:default;background:var(--dsw-alias-bg-layer-2)}
.dic-lib-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.dic-lib-name{display:flex;align-items:center;gap:6px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.dic-lib-badge{font-size:10px;font-weight:400;padding:1px 6px;border-radius:999px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);border:1px solid var(--dsw-alias-border-l1)}
.dic-lib-actions{display:flex;gap:2px;opacity:0;transition:opacity .12s}
.dic-lib-row:hover .dic-lib-actions,.dic-lib-row:focus-within .dic-lib-actions{opacity:1}
.dic-lib-trash{flex:none;max-height:45%;display:flex;flex-direction:column;border-top:1px solid var(--dsw-alias-border-l1);padding:6px}
.dic-lib-trash>.dic-tab-lib{align-self:flex-start;font-weight:400;color:var(--dsw-alias-label-secondary)}
.dic-lib-trash>.dic-lib-list{padding:0}
.dic-lib-trash .dic-lib-row{cursor:default}
.dic-lib-foot{flex:none;padding:8px 14px 10px;border-top:1px solid var(--dsw-alias-border-l1);font-size:11px;color:var(--dsw-alias-label-secondary);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dic-clash{flex:none;display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 12px;font-size:13px;color:var(--dsw-alias-label-primary);
  background:color-mix(in srgb,#f59e0b 16%,var(--dsw-alias-bg-base));border-bottom:1px solid color-mix(in srgb,#f59e0b 45%,transparent)}
.dic-clash>span{flex:1;min-width:220px}
.dic-media-row{cursor:default}
.dic-media-thumb{flex:none;width:44px;height:34px;display:flex;align-items:center;justify-content:center;border-radius:6px;overflow:hidden;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.dic-media-thumb:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dic-media-thumb img{width:100%;height:100%;object-fit:cover}
.dic-media-where{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dic-media-warn{margin-bottom:8px;padding:6px 8px;border-radius:6px;font-size:12px;word-break:break-word;color:var(--dsw-alias-label-primary);background:color-mix(in srgb,#f59e0b 16%,var(--dsw-alias-bg-base))}
.dic-media-clean{flex:none;padding:8px 12px 0;border-top:1px solid var(--dsw-alias-border-l1)}
.dic-empty-state{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;color:var(--dsw-alias-label-secondary)}
.dic-root{position:relative;flex:1 1 auto;width:100%;height:auto;min-height:0;overflow:hidden;overflow:clip;outline:none;
  background-color:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);user-select:none;-webkit-user-select:none;touch-action:none;cursor:default;font-size:13px}
.dic-root.dic-panning{cursor:grabbing}
.dic-world{position:absolute;left:0;top:0;width:0;height:0;transform-origin:0 0}
.dic-edges{position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible;pointer-events:none;z-index:0}
.dic-edge-hit{stroke:transparent;stroke-width:14;fill:none;pointer-events:stroke;cursor:pointer}
.dic-edge{stroke-width:2.2;fill:none;pointer-events:none}
.dic-edge.dic-off{stroke-dasharray:5 5;opacity:.35}
.dic-edge.dic-bad{stroke:var(--dsw-alias-state-error-primary);stroke-dasharray:2 5;stroke-linecap:round}
.dic-edge.dic-sel{stroke-width:3.6}
.dic-edge.dic-live{stroke-dasharray:6 6;animation:dic-flow .6s linear infinite}
@keyframes dic-flow{to{stroke-dashoffset:-12}}
.dic-node{position:absolute;box-sizing:border-box;border-radius:8px;cursor:grab;display:flex;flex-direction:column}
.dic-note{color:#1f2328;box-shadow:0 1px 2px rgba(0,0,0,.12),0 4px 14px rgba(0,0,0,.10)}
.dic-mod{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:12px;box-shadow:0 2px 6px rgba(0,0,0,.06),0 8px 24px rgba(0,0,0,.08)}
.dic-mod.st-running,.dic-mod.st-queued{border-color:var(--dsw-alias-brand-primary)}
.dic-mod.st-error{border-color:var(--dsw-alias-state-error-primary)}
.dic-mod.st-manual,.dic-mod.st-interrupted{border-color:#d97706}
.dic-mod.st-skipped{opacity:.55;border-style:dashed}
.dic-node.dic-sel{box-shadow:0 0 0 2px var(--dsw-alias-brand-primary),0 6px 20px rgba(0,0,0,.18)}
.dic-note.dic-sel{box-shadow:0 0 0 2px var(--dsw-alias-bg-base),0 0 0 4px var(--dsw-alias-brand-primary),0 6px 20px rgba(0,0,0,.18)}
.dic-node-bar{position:absolute;left:0;bottom:100%;margin-bottom:6px;display:flex;gap:4px;align-items:center;padding:4px 6px;
  border-radius:8px;background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l1);box-shadow:0 4px 12px rgba(0,0,0,.12);white-space:nowrap}
.dic-node-bar.dic-many{bottom:auto;margin:0;z-index:9;font-size:12px}
.dic-many>span{padding:0 4px}
.dic-box{position:absolute;pointer-events:none;border:1px solid var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent)}
.dic-swatch{width:16px;height:16px;border-radius:50%;border:1px solid rgba(0,0,0,.18);padding:0;cursor:pointer}
.dic-swatch.dic-on{box-shadow:0 0 0 2px var(--dsw-alias-brand-primary)}
.dic-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border:none;border-radius:6px;
  background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;padding:0}
.dic-icon-btn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dic-icon-btn.dic-danger:hover{color:var(--dsw-alias-state-error-primary)}
.dic-icon-btn:disabled{opacity:.4;cursor:default}
.dic-text{flex:1;padding:12px 14px;font-size:14px;line-height:1.5;white-space:pre-wrap;word-break:break-word;overflow:hidden}
.dic-text.dic-empty{opacity:.45}
.dic-textarea{flex:1;margin:0;padding:12px 14px;font:inherit;font-size:14px;line-height:1.5;color:inherit;background:transparent;
  border:none;outline:none;resize:none;user-select:text;-webkit-user-select:text;cursor:text}
.dic-resize{position:absolute;right:0;bottom:0;width:16px;height:16px;cursor:nwse-resize;z-index:2;
  background:linear-gradient(135deg,transparent 50%,rgba(127,127,127,.45) 50%,rgba(127,127,127,.45) 60%,transparent 60%,transparent 72%,rgba(127,127,127,.45) 72%,rgba(127,127,127,.45) 82%,transparent 82%);border-bottom-right-radius:8px}
.dic-head{box-sizing:border-box;height:${HEAD_H}px;flex:none;display:flex;align-items:center;gap:8px;padding:0 8px 0 12px;font-weight:600;font-size:13px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dic-head-icon{display:inline-flex;width:20px;height:20px;border-radius:6px;align-items:center;justify-content:center;color:#fff;flex:none}
.dic-head-title{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dic-input.dic-title-input{height:24px;font-size:13px;font-weight:600;user-select:text;-webkit-user-select:text}
.dic-pill{flex:none;margin-left:auto;display:inline-flex;align-items:center;gap:5px;font-weight:400;font-size:11px;padding:2px 7px;border-radius:999px;
  background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);white-space:nowrap;max-width:45%;overflow:hidden;text-overflow:ellipsis}
.dic-pill.st-done{color:var(--dsw-alias-state-success-primary)}
.dic-pill.st-error{color:var(--dsw-alias-state-error-primary)}
.dic-pill.st-running,.dic-pill.st-queued{color:var(--dsw-alias-brand-primary)}
.dic-pill.st-maybe{color:var(--dsw-alias-label-secondary)}
.dic-pill.st-manual,.dic-pill.st-interrupted,.dic-pill.st-stale{color:color-mix(in srgb,#d97706 60%,var(--dsw-alias-label-primary))}
.dic-head-spacer{margin-left:auto}
.dic-callout{display:flex;flex-direction:column;gap:6px;padding:8px 10px;border-radius:8px;border:1px solid #d97706;font-size:12px;line-height:1.5}
.dic-callout .dic-raw{max-height:96px;overflow:auto;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-secondary);user-select:text;-webkit-user-select:text}
.dic-veil{position:absolute;inset:0;z-index:50;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45);cursor:default}
.dic-dialog{width:360px;max-width:calc(100% - 32px);box-sizing:border-box;display:flex;flex-direction:column;gap:10px;padding:18px;border-radius:12px;outline:none;
  background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);box-shadow:0 16px 48px rgba(0,0,0,.3);line-height:1.55}
.dic-dialog ul{margin:0;padding-left:18px}
.dic-dialog strong{font-size:14px}
.dic-spin{width:9px;height:9px;border-radius:50%;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);animation:dic-spin .8s linear infinite;flex:none}
@keyframes dic-spin{to{transform:rotate(360deg)}}
.dic-ports{position:relative;flex:none;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dic-port{position:absolute;height:${ROW}px;display:flex;align-items:center;gap:6px;font-size:11px;color:var(--dsw-alias-label-secondary);white-space:nowrap;max-width:48%}
.dic-port.dic-pin{left:0;padding-left:12px}
.dic-port.dic-pout{right:0;padding-right:12px;justify-content:flex-end}
.dic-port span.dic-plabel{overflow:hidden;text-overflow:ellipsis}
.dic-dot{position:absolute;top:50%;width:12px;height:12px;margin-top:-6px;border-radius:50%;box-sizing:border-box;border:2px solid var(--dsw-alias-bg-layer-1);cursor:crosshair;z-index:3}
.dic-pin .dic-dot{left:-7px}
.dic-pout .dic-dot{right:-7px}
.dic-dot:hover{transform:scale(1.35)}
.dic-dot.dic-hollow{background:var(--dsw-alias-bg-layer-1)!important;border-width:2px}
.dic-note .dic-dot{right:-7px;top:50%;border-color:var(--dsw-alias-bg-base)}
.dic-body{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:7px;padding:10px 12px 14px;cursor:auto}
.dic-body>*{flex-shrink:0}
.dic-params{display:flex;flex-direction:column;gap:7px}
.dic-fold{display:flex;align-items:center;gap:4px;width:100%;min-height:22px;padding:0 4px 0 0;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;text-align:left;cursor:pointer}
.dic-fold:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.dic-fold>svg{flex:none}
.dic-fold>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dic-field{display:flex;flex-direction:column;gap:3px}
.dic-field.dic-inline{flex-direction:row;align-items:center;gap:6px}
.dic-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.dic-label{font-size:11px;color:var(--dsw-alias-label-secondary);flex:none}
.dic-select,.dic-input,.dic-area{box-sizing:border-box;font:inherit;font-size:12px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);
  border:1px solid var(--dsw-alias-border-l1);border-radius:7px;outline:none;user-select:text;-webkit-user-select:text;min-width:0}
.dic-select{height:26px;padding:0 4px;cursor:pointer;flex:1}
.dic-choose{display:flex;align-items:center;justify-content:space-between;gap:4px;padding:0 3px 0 7px;text-align:left}
.dic-choose>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dic-choose>svg{flex:none;color:var(--dsw-alias-label-secondary)}
.dic-input{height:26px;padding:0 7px;flex:1}
.dic-area{width:100%;padding:6px 8px;line-height:1.45;resize:vertical;cursor:text}
.dic-select:focus,.dic-input:focus,.dic-area:focus{border-color:var(--dsw-alias-brand-primary)}
.dic-meta{font-size:11px;color:var(--dsw-alias-label-secondary)}
.dic-err{font-size:12px;color:var(--dsw-alias-state-error-primary);white-space:pre-wrap;word-break:break-word;user-select:text;-webkit-user-select:text}
.dic-primary{height:26px;padding:0 10px;border:none;border-radius:7px;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground,#fff);font:inherit;font-size:12px;font-weight:600;cursor:pointer}
.dic-ghost{height:26px;padding:0 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer}
.dic-dim{color:var(--dsw-alias-label-secondary)}
.dic-primary:disabled,.dic-ghost:disabled{opacity:.45;cursor:default}
.dic-ghost.dic-pick{height:auto;min-height:26px;padding:4px 9px;text-align:left;white-space:normal;word-break:break-word}
.dic-ghost:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.dic-ghost.dic-rec{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.dic-out{border-radius:8px;background:var(--dsw-alias-bg-layer-2);cursor:auto;min-height:44px}
.dic-out-text{padding:8px 10px;font-size:12.5px;line-height:1.55;white-space:pre-wrap;word-break:break-word;user-select:text;-webkit-user-select:text;cursor:text}
.dic-out-empty{display:flex;align-items:center;justify-content:center;min-height:44px;color:var(--dsw-alias-label-secondary);font-size:11px;opacity:.75;padding:0 8px;text-align:center}
.dic-out-imgs{display:grid;grid-template-columns:1fr;gap:6px;padding:6px}
.dic-out-imgs.dic-multi{grid-template-columns:1fr 1fr}
.dic-out-imgs img{width:100%;height:auto;display:block;border-radius:6px;cursor:zoom-in;background:var(--dsw-alias-bg-base)}
.dic-cand{position:relative;min-width:0}
.dic-few{margin:5px 8px 0;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden}
.dic-cand-pick{display:block;width:100%;min-height:56px;padding:0;border:none;border-radius:6px;background:var(--dsw-alias-bg-base);cursor:pointer;box-shadow:0 0 0 1px var(--dsw-alias-border-l1)}
.dic-cand-pick img{cursor:inherit}
.dic-cand-pick:hover:not(:disabled):not(.dic-on){box-shadow:0 0 0 2px var(--dsw-alias-border-l2)}
.dic-cand-pick.dic-on{box-shadow:0 0 0 2px var(--dsw-alias-brand-primary)}
.dic-cand-pick:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:3px}
.dic-cand-pick:disabled{cursor:default}
.dic-cand-n{position:absolute;left:5px;top:5px;min-width:18px;padding:0 5px;border-radius:9px;font-size:11px;font-weight:700;line-height:18px;text-align:center;color:#fff;background:rgba(0,0,0,.6);pointer-events:none}
.dic-on>.dic-cand-n{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground,#fff)}
.dic-cand-open{position:absolute;right:5px;top:5px;display:flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:none;border-radius:6px;color:#fff;background:rgba(0,0,0,.6);cursor:zoom-in;opacity:0}
.dic-cand:hover .dic-cand-open,.dic-cand-open:focus-visible{opacity:1}
.dic-cand-open:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
@media (hover:none){.dic-cand-open{opacity:1}}
.dic-results{display:flex;align-items:center;gap:2px;padding:4px 6px 0 8px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dic-results>span:first-child{flex:1;min-width:0}
.dic-results .dic-icon-btn:disabled{opacity:.35;cursor:default}
.dic-out video{width:100%;display:block;border-radius:8px;background:#000}
.dic-out audio,.dic-body audio{width:100%;display:block;height:34px}
.dic-out-head{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 8px 0;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dic-rank{margin:0;padding:6px 8px 8px 28px;font-size:12px;line-height:1.5}
.dic-rank li{margin:2px 0;user-select:text;-webkit-user-select:text}
.dic-score{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;margin-left:6px;font-size:11px}
.dic-big{font-size:22px;font-weight:600;padding:6px 10px;font-variant-numeric:tabular-nums}
.dic-switch{position:relative;width:30px;height:18px;flex:none;border-radius:999px;border:none;padding:0;cursor:pointer;background:var(--dsw-alias-border-l2);transition:background .15s}
.dic-switch.dic-on{background:var(--dsw-alias-brand-primary)}
.dic-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dic-knob{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .15s}
.dic-switch.dic-on .dic-knob{transform:translateX(12px);background:var(--dsw-alias-label-primary-foreground,#fff)}
.dic-audio{margin:0 8px 6px;padding:6px 8px;border-radius:6px;background:var(--dsw-alias-bg-layer-1);display:flex;flex-direction:column;gap:4px}
.dic-transcript{font-size:12px;line-height:1.5;white-space:pre-wrap;word-break:break-word;user-select:text;-webkit-user-select:text;border-left:2px solid var(--dsw-alias-border-l2);padding-left:8px}
.dic-frames{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;padding:8px}
.dic-frames img{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:4px;cursor:zoom-in;display:block;background:#000}
.dic-versions{display:flex;flex-wrap:wrap;gap:6px;padding:8px 8px 0}
.dic-version{position:relative;flex:none;width:72px;height:54px;padding:0;border:2px solid transparent;border-radius:7px;overflow:hidden;cursor:pointer;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font:inherit}
.dic-version img{width:100%;height:100%;object-fit:cover;display:block}
.dic-version:hover:not(:disabled){border-color:var(--dsw-alias-border-l2)}
.dic-version.dic-on{border-color:var(--dsw-alias-brand-primary)}
.dic-version:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dic-version:disabled{cursor:default}
.dic-version.dic-past img,.dic-version.dic-past .dic-version-score{opacity:.5}
.dic-version-none{display:flex;align-items:center;justify-content:center;height:100%}
.dic-version-score{position:absolute;right:2px;bottom:2px;padding:0 5px;border-radius:5px;font-size:11px;font-weight:700;line-height:16px;color:#fff;font-variant-numeric:tabular-nums}
.dic-version-score.dic-yes{background:#16a34a}
.dic-version-score.dic-no{background:#dc2626}
.dic-version-score.dic-wait{background:#b45309}
.dic-criteria{list-style:none;margin:0;padding:0 8px 6px;display:flex;flex-direction:column;gap:4px;font-size:12px;line-height:1.45}
.dic-criteria li{display:flex;gap:8px;align-items:flex-start;user-select:text;-webkit-user-select:text}
.dic-crit-score{flex:none;min-width:22px;text-align:center;border-radius:5px;font-weight:700;font-variant-numeric:tabular-nums;color:#fff;padding:0 3px}
.dic-ok .dic-crit-score{background:#16a34a}
.dic-bad .dic-crit-score{background:#dc2626}
.dic-unrated .dic-crit-score{background:#64748b}
.dic-choice{display:inline-flex;align-items:center;gap:6px;margin:8px 8px 0;padding:3px 9px;border-radius:999px;font-size:12px;font-weight:600;color:#fff}
.dic-preview video{width:100%;max-height:220px;display:block;border-radius:8px;background:#000}
.dic-order{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:3px}
.dic-order li{display:flex;align-items:center;gap:6px;min-height:30px;padding:2px 4px 2px 2px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-base);font-size:12px}
.dic-order li.dic-held{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2)}
.dic-grip{display:inline-flex;align-self:stretch;align-items:center;padding:0 3px;color:var(--dsw-alias-label-secondary);cursor:grab;touch-action:none}
.dic-held .dic-grip{cursor:grabbing}
.dic-order-n{min-width:12px;text-align:center;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}
.dic-order video{width:40px;height:26px;object-fit:cover;border-radius:4px;background:#000;pointer-events:none}
.dic-order-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dic-order .dic-icon-btn:disabled{opacity:.3;cursor:default}
.dic-film{display:flex;flex-direction:column;gap:4px}
a.dic-ghost{display:inline-flex;align-items:center;text-decoration:none;box-sizing:border-box}
.dic-preview img{max-width:100%;max-height:180px;display:block;margin:0 auto;border-radius:6px}
.dic-toolbar{position:absolute;top:12px;left:12px;z-index:10;display:flex;gap:4px;align-items:center;padding:4px;border-radius:10px;
  background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);box-shadow:0 2px 10px rgba(0,0,0,.08)}
.dic-btn{display:inline-flex;align-items:center;gap:6px;height:28px;min-width:28px;justify-content:center;padding:0 9px;border:none;border-radius:7px;
  background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;cursor:pointer}
.dic-btn:hover{background:var(--dsw-alias-bg-layer-2)}
.dic-btn:disabled{opacity:.35;cursor:default;background:transparent}
.dic-btn.dic-run{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground,#fff);font-weight:600}
.dic-btn.dic-run:hover{filter:brightness(1.08)}
.dic-split{display:inline-flex}
.dic-split>.dic-run:first-child:not(:last-child){border-radius:7px 0 0 7px}
.dic-split>.dic-caret{border-radius:0 7px 7px 0;min-width:22px;padding:0 4px;border-left:1px solid color-mix(in srgb,currentColor 35%,transparent)}
.dic-btn.dic-run.dic-quiet{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.dic-btn.dic-run.dic-stopping{background:var(--dsw-alias-state-error-primary);color:#fff}
.dic-help-btn:focus-visible,.dic-fold:focus-visible,.dic-choose:focus-visible,.dic-btn:focus-visible,.dic-icon-btn:focus-visible,.dic-swatch:focus-visible,.dic-primary:focus-visible,.dic-ghost:focus-visible,.dic-menu-item:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dic-zoom{min-width:52px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}
.dic-sep{width:1px;height:18px;background:var(--dsw-alias-border-l1);margin:0 2px}
.dic-help-btn{position:absolute;left:12px;bottom:12px;z-index:10;width:28px;height:28px;padding:0;border-radius:50%;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);
  color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;font-weight:600;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.08)}
.dic-help-btn:hover,.dic-help-btn[aria-expanded=true]{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dic-menu.dic-help{display:block;left:12px;bottom:48px;width:380px;max-width:calc(100% - 24px);max-height:calc(100% - 60px);padding:10px 14px;font-size:12px;line-height:1.5}
.dic-help dl{margin:0;display:flex;flex-direction:column;gap:5px}
.dic-help dl>div{display:flex;gap:12px}
.dic-help dt{flex:none;width:136px;color:var(--dsw-alias-label-secondary)}
.dic-help dd{margin:0;flex:1}
.dic-toast{position:absolute;left:50%;top:60px;transform:translateX(-50%);z-index:30;padding:6px 12px;border-radius:8px;font-size:12px;
  background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l1);box-shadow:0 6px 18px rgba(0,0,0,.15);color:var(--dsw-alias-label-primary)}
.dic-menu{position:absolute;z-index:20;width:440px;padding:8px;border-radius:12px;background:var(--dsw-alias-bg-overlay);
  border:1px solid var(--dsw-alias-border-l1);box-shadow:0 8px 28px rgba(0,0,0,.18);display:grid;grid-template-columns:1fr 1fr;gap:2px 10px}
.dic-menu{max-height:calc(100% - 16px);overflow-y:auto;box-sizing:border-box}
.dic-menu.dic-menu-run{display:block;width:230px}
.dic-menu-group{grid-column:span 1}
.dic-menu.dic-pick-menu{display:flex;flex-direction:column;gap:6px;overflow:hidden;max-width:calc(100% - 16px)}
.dic-find{flex:none;display:flex;align-items:center;gap:6px;height:30px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary)}
.dic-find:focus-within{border-color:var(--dsw-alias-brand-primary)}
.dic-find input{flex:1;min-width:0;height:100%;padding:0;border:none;outline:none;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;user-select:text;-webkit-user-select:text}
.dic-pick-list{flex:1;min-height:0;overflow-y:auto}
.dic-menu-modules .dic-pick-list{display:grid;grid-template-columns:1fr 1fr;gap:2px 10px;align-content:start}
.dic-menu.dic-menu-choose{width:320px;padding-right:4px}
.dic-menu-choose .dic-find{margin-right:4px}
.dic-menu-choose .dic-pick-list{flex:none;height:300px;max-height:calc(100vh - 220px)}
.dic-menu-choose .dic-menu-title{position:sticky;top:0;z-index:1;background:var(--dsw-alias-bg-overlay)}
.dic-menu-choose .dic-menu-item{font-size:12px}
.dic-menu-choose .dic-menu-item>span{flex:1;min-width:0;display:flex;align-items:baseline;gap:8px;overflow-wrap:anywhere}
.dic-menu-choose .dic-menu-item small{margin:0 0 0 auto;flex:none}
.dic-menu-item.dic-now{background:var(--dsw-alias-bg-layer-2)}
.dic-menu-item.dic-chosen{color:var(--dsw-alias-brand-primary);font-weight:600}
.dic-menu-title{font-size:11px;color:var(--dsw-alias-label-secondary);padding:6px 8px 2px;font-weight:600}
.dic-menu-item{display:flex;align-items:center;gap:8px;width:100%;padding:5px 8px;border:none;border-radius:7px;background:transparent;
  color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;cursor:pointer;text-align:left}
.dic-menu-item:hover{background:var(--dsw-alias-bg-layer-2)}
.dic-menu-item small{display:block;font-size:11px;color:var(--dsw-alias-label-secondary);margin-top:1px}
`;

    // ------------------------------------------------------------ icons

    const svgIcon = (size, children, extra) => h('svg', Object.assign({
      width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
    }, extra), children);
    const ICONS = {
      note: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M5 4h14v11l-5 5H5z' }), h('path', { key: 'b', d: 'M14 20v-5h5' })]),
      text: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M5 6h14M5 11h14M5 16h9' })]),
      image: (s) => svgIcon(s, [h('rect', { key: 'a', x: 4, y: 5, width: 16, height: 14, rx: 2 }), h('circle', { key: 'b', cx: 9, cy: 10, r: 1.6 }), h('path', { key: 'c', d: 'M20 16l-5-5-8 8' })]),
      video: (s) => svgIcon(s, [h('rect', { key: 'a', x: 3, y: 6, width: 13, height: 12, rx: 2 }), h('path', { key: 'b', d: 'M16 10l5-3v10l-5-3z' })]),
      audio: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2' })]),
      speech: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M4 9v6h4l5 4V5L8 9z' }), h('path', { key: 'b', d: 'M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12' })]),
      stt: (s) => svgIcon(s, [h('rect', { key: 'a', x: 7, y: 3, width: 6, height: 11, rx: 3 }), h('path', { key: 'b', d: 'M4 11a6 6 0 0 0 12 0M10 17v4M15 19h6M15 15h6' })]),
      vector: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M4 20L20 4M4 20l5-12M4 20l12-4' }), h('circle', { key: 'b', cx: 4, cy: 20, r: 1.5 })]),
      rerank: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M4 6h10M4 12h7M4 18h4M17 5v14M14 16l3 3 3-3' })]),
      decision: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M12 3v6M12 9l-6 6v6M12 9l6 6v6' }), h('circle', { key: 'b', cx: 12, cy: 9, r: 1.5 })]),
      condition: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M12 3l8 9-8 9-8-9z' }), h('path', { key: 'b', d: 'M10 12h4' })]),
      reviewImage: (s) => svgIcon(s, [h('rect', { key: 'a', x: 3, y: 4, width: 18, height: 16, rx: 2 }), h('path', { key: 'b', d: 'M8 12l3 3 5-6' })]),
      review: (s) => svgIcon(s, [h('rect', { key: 'a', x: 3, y: 5, width: 13, height: 12, rx: 2 }), h('path', { key: 'b', d: 'M16 9l5-3v10l-5-3' }), h('path', { key: 'c', d: 'M6.5 11l2 2 4-4' })]),
      template: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M8 4H6a2 2 0 0 0-2 2v4l-2 2 2 2v4a2 2 0 0 0 2 2h2M16 4h2a2 2 0 0 1 2 2v4l2 2-2 2v4a2 2 0 0 1-2 2h-2' })]),
      film: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M4 10h16v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z' }), h('path', { key: 'b', d: 'M4 10l-.6-3.2 15.7-3 .6 3.2zM8.5 5.9l2.2 3M13.5 4.9l2.2 3' })]),
      frame: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3' }), h('circle', { key: 'b', cx: 12, cy: 12, r: 3 })]),
      grip: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M9 6v.01M15 6v.01M9 12v.01M15 12v.01M9 18v.01M15 18v.01', strokeWidth: 2.6 })]),
      up: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M7 14l5-5 5 5' })]),
      play: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M7 5l12 7-12 7z', fill: 'currentColor' })]),
      again: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M19 12a7 7 0 1 1-2.2-5.1' }), h('path', { key: 'b', d: 'M19.5 3.5v4.2h-4.2' })]),
      undo: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M8 5L4 9l4 4' }), h('path', { key: 'b', d: 'M4 9h10a5.5 5.5 0 0 1 0 11H9' })]),
      redo: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M16 5l4 4-4 4' }), h('path', { key: 'b', d: 'M20 9H10a5.5 5.5 0 0 0 0 11h5' })]),
      copy: (s) => svgIcon(s, [h('rect', { key: 'a', x: 8, y: 8, width: 12, height: 12, rx: 2 }), h('path', { key: 'b', d: 'M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3' })]),
      down: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M7 10l5 5 5-5' })]),
      left: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M14 7l-5 5 5 5' })]),
      next: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M10 7l5 5-5 5' })]),
      search: (s) => svgIcon(s, [h('circle', { key: 'a', cx: 10.5, cy: 10.5, r: 6 }), h('path', { key: 'b', d: 'M15 15l5 5' })]),
      right: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M10 7l5 5-5 5' })]),
      stop: (s) => svgIcon(s, [h('rect', { key: 'a', x: 6, y: 6, width: 12, height: 12, rx: 2, fill: 'currentColor' })]),
      plus: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M12 5v14M5 12h14' })]),
      minus: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M5 12h14' })]),
      fit: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5' })]),
      trash: (s) => svgIcon(s, [h('path', { key: 'a', d: 'M4 7h16M10 11v6M14 11v6' }), h('path', { key: 'b', d: 'M6 7l1 13h10l1-13M9 7V4h6v3' })]),
    };
    const iconFor = (type) => ICONS[(MODULES[type] && MODULES[type].icon) || 'note'];

    function PanelIcon({ size }) {
      return svgIcon(size || 18, [
        h('rect', { key: 'a', x: 3, y: 4, width: 7, height: 6, rx: 1.5 }),
        h('rect', { key: 'b', x: 14, y: 4, width: 7, height: 6, rx: 1.5 }),
        h('rect', { key: 'c', x: 8.5, y: 15, width: 7, height: 6, rx: 1.5 }),
        h('path', { key: 'd', d: 'M10 7h4M6.5 10v2.5h11V10M12 12.5V15' }),
      ]);
    }

    // ------------------------------------------------------------ engine

    function createEngine(store, modelStore, toastStore, t, { persist = async () => {}, decided = () => {}, boardName = () => '' } = {}) {
      const prefs = readJSON(PREFS_KEY) || {};
      let current = null;
      const runState = createStore(() => ({ running: false }));
      const confirm = createStore(() => null);
      /** Whose settings have been opened or closed by hand: node id -> whether they are open. For as long as this window has the canvas, and not part of it. */
      const folds = createStore(() => ({}));
      const fold = (id, open) => folds.set((f) => ({ ...f, [id]: open }));
      const letFold = (id) => folds.set((f) => { if (!(id in f)) return f; const { [id]: _, ...rest } = f; return rest; });
      /** Video nodes being waited for: node id -> AbortController. Whoever holds the entry may write the node. */
      const waits = new Map();
      /** Redos asked for by reviews, one at a time per generator. */
      const redoing = new Map();

      const find = (id) => store.get().notes.find((n) => n.id === id);
      const history = createHistory(store);
      const patched = (d, id, patch) => ({ ...d, notes: d.notes.map((n) => (n.id === id ? { ...n, ...(typeof patch === 'function' ? patch(n) : patch) } : n)) });
      /** For runs. A node deleted in the meantime still gets its result, in case the deletion is undone. */
      const update = (id, patch) => (find(id) ? store.set((d) => patched(d, id, patch)) : history.patch(id, (n) => ({ ...n, ...(typeof patch === 'function' ? patch(n) : patch) })));
      /** For changes made by hand, which can be undone. */
      const edit = (id, patch, group) => history.edit((d) => patched(d, id, patch), group);
      function setParams(id, patch) {
        const node = find(id);
        if (!node) { update(id, (n) => ({ params: { ...(n.params || {}), ...patch } })); return; } // a recording or an upload that was finished after its node was deleted
        // A model shown as the default is written down before another is chosen: choosing one changes the default, and undo has to lead back to what was shown.
        const p = node.params || {};
        if ((modOf(node).params || []).some((s) => s.kind === 'model' && s.key in patch && !p[s.key])) pin(id, withModels(node));
        edit(id, (n) => ({ params: { ...(n.params || {}), ...patch } }), `${id}:${Object.keys(patch)}`);
      }
      const toast = (msg) => {
        toastStore.set({ msg, at: Date.now() });
        setTimeout(() => { if (toastStore.get().msg === msg) toastStore.set({ msg: null }); }, 2600);
      };

      function listFor(spec, params) { return typeof spec.list === 'function' ? spec.list(params || {}) : spec.list; }
      function defaultModel(list) {
        const m = modelStore.get();
        const items = (m.status === 'ready' && m[list]) || [];
        const has = (id) => !items.length || items.some((x) => x.id === id);
        if (prefs[list] && has(prefs[list])) return prefs[list];
        for (const id of PREFERRED[list] || []) if (has(id)) return id;
        return items.length ? items[0].id : (PREFERRED[list] || [''])[0] || '';
      }
      /** Other canvases and other windows write here too, so what is there is read again first. */
      const stored = (key) => { const v = readJSON(key); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; };
      const recentModels = (list) => { const v = stored(RECENT_KEY)[list]; return (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string').slice(0, RECENT_MODELS); };
      function rememberModel(list, model) {
        writeJSON(PREFS_KEY, Object.assign(prefs, stored(PREFS_KEY), { [list]: model }));
        writeJSON(RECENT_KEY, { ...stored(RECENT_KEY), [list]: [model, ...recentModels(list).filter((x) => x !== model)].slice(0, RECENT_MODELS) });
      }

      let loading = null;
      function loadModels(force) {
        const cur = modelStore.get();
        if (!force && (cur.status === 'ready' || loading)) return;
        modelStore.set({ status: 'loading' });
        loading = fetch(API + '/models')
          .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; })
          .then((j) => { setLimits(j.limits); modelStore.set({ status: 'ready', ...j }); })
          .catch((e) => modelStore.set({ status: 'error', error: String(e.message || e) }))
          .finally(() => { loading = null; });
      }

      async function post(path, body, signal) {
        const res = await fetch(API + path, {
          method: 'POST', signal,
          headers: { 'content-type': 'application/json', 'x-infinite-canvas': '1' },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          let data = {};
          try { data = await res.json(); } catch (_) { /* not JSON */ }
          throw Object.assign(new Error(data.error || `${res.status}`), { status: res.status, code: data.code, data });
        }
        return res;
      }
      const postJson = async (path, body, signal) => (await post(path, body, signal)).json();

      /** What the Host says went wrong, in the language of the page where there are words for it. */
      const worded = (e) => {
        const key = `err.${e && e.code}`;
        return e && e.code && t(key) !== key ? Object.assign(new Error(tf(t, key, e.data || {})), { code: e.code }) : e;
      };
      /** While a file is on its way or something is being recorded, this canvas must not be replaced: the result has nowhere else to go. */
      let held = 0;
      const hold = () => { let on = true; held += 1; return () => { if (on) { on = false; held -= 1; } }; };
      /** The file itself is sent, not a text made from it, so a large video takes no memory here or in the Host. */
      async function uploadFile(blob) {
        try {
          const res = await fetch(API + '/upload', { method: 'POST', headers: { 'content-type': blob.type || 'application/octet-stream', 'x-infinite-canvas': '1' }, body: blob });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw Object.assign(new Error(data.error || `${res.status}`), { code: data.code, data });
          return data;
        } catch (e) { throw worded(e); }
      }

      /** A node's parameters with every visible model field filled in, so a later change of default model does not touch it. */
      function withModels(node) {
        const p = { ...(node.params || {}) };
        for (const spec of modOf(node).params || []) if (spec.kind === 'model' && !p[spec.key] && (!spec.show || spec.show(p))) p[spec.key] = defaultModel(listFor(spec, p));
        return p;
      }
      /** Remember which model a result came from, unless another has been chosen in the meantime. */
      const pinModels = (n, used) => {
        const pins = {};
        for (const spec of modOf(n).params || []) if (spec.kind === 'model' && used[spec.key] && !(n.params || {})[spec.key] && (!spec.show || spec.show(n.params || {}))) pins[spec.key] = used[spec.key];
        return { ...(n.params || {}), ...pins };
      };
      /** A review that asked for a redo leaves its notes on the generator; append them to the prompt. */
      const withFeedback = (node, prompt) => (prompt && node.feedback ? `${prompt}\n\n${t('feedbackPrefix')}\n${node.feedback}` : prompt);

      function reviewReport(r, attempt, total) {
        const word = r.verdict === 'manual' ? t('st.manual') : r.pass ? t('reviewPass') : t('reviewFail');
        const head = `${word}${r.byHand ? `（${t('decidedByHand')}）` : ''}${r.score == null ? '' : ` · ${tf(t, 'scoreOf', { score: r.score, pass: r.passScore })}`}` + (total > 1 ? ` · ${tf(t, 'attemptOf', { n: attempt, total })}` : '');
        const a = r.audio || {};
        const audioLine = !a.checked ? '' : !a.hasAudio ? t('noAudioTrack')
          : [tf(t, 'audioLevels', { mean: a.meanVolume ?? '?', max: a.maxVolume ?? '?', silence: a.silenceSeconds ?? '?' }), a.transcript ? `${t('port.transcript')}：${a.transcript}` : ''].filter(Boolean).join('\n');
        const measured = (r.checks || []).map((c) => `${c.ok == null ? '?' : c.ok ? '✓' : '✗'} [!] ${checkText(c)}`);
        const all = (r.versions || []).filter((v) => v.asked === r.asked);
        const scores = all.length > 1 ? tf(t, 'versionScores', { list: all.map((v, i) => `${nameOf(v, i, t, all)} ${v.score == null ? '?' : v.score}`).join(t('listSep')), one: nameOf(r, all.findIndex((v) => v.url === r.url), t, all) }) : '';
        const rows = (r.criteria || []).map((c) => `${c.score == null ? '?' : c.score >= 6 ? '✓' : '✗'} ${c.must ? '[!] ' : ''}${c.text}（${c.score == null ? t('notRated') : `${c.score}/10`}）${c.comment ? `：${c.comment}` : ''}`);
        return [head, scores, audioLine, '', ...measured, ...rows, r.summary ? `\n${r.summary}` : '', r.suggestions && !r.pass ? `\n${tf(t, 'suggestions', { text: r.suggestions })}` : ''].filter((x) => x !== '').join('\n');
      }
      const checkText = (c) => textOfCheck(c, t);
      const feedbackOf = (r) => [
        ...(r.checks || []).filter((c) => c.ok === false).map((c) => `- ${checkText(c)}`),
        ...(r.criteria || []).filter((c) => c.score != null && c.score < 6).map((c) => `- ${c.text}：${c.comment || `${c.score}/10`}`),
        r.suggestions ? `${tf(t, 'suggestions', { text: r.suggestions })}` : '',
      ].filter(Boolean).join('\n');

      const branchOutputs = (options, input, index, reason) => {
        const out = { reason: { type: 'text', text: reason || '' }, __choice: { type: 'meta', index, label: options[index] } };
        options.forEach((_, i) => { out['o' + i] = i === index ? { type: 'text', text: input } : SKIP; });
        return out;
      };
      /**
       * The outputs of a review that settled on version `v`. What belongs to the review as a whole is in `all`:
       * `versions`, `asked` (the question without the thing judged), `total` and `history`.
       */
      function reviewOutputs(type, v, all) {
        const value = type === 'review' ? { type: 'video', url: v.url } : { type: 'image', urls: [v.url] };
        const r = { ...v, ...all, type: 'meta', ...(type === 'review' ? { video: value } : {}) };
        return {
          pass: r.verdict !== 'manual' && r.pass ? value : SKIP,
          fail: r.verdict !== 'manual' && !r.pass ? value : SKIP,
          report: { type: 'text', text: reviewReport(r, v.attempt || 1, r.total) },
          score: r.score == null ? SKIP : { type: 'number', value: r.score },
          ...(type === 'review' ? { transcript: r.audio && r.audio.transcript ? { type: 'text', text: r.audio.transcript } : SKIP } : {}),
          __review: r,
        };
      }
      /** A review node that has settled on another of its versions. */
      const withVersion = (n, v) => {
        const { versions, asked, total, history: tries } = n.outputs.__review;
        const image = typeOf(n) === 'review.image' ? { image: v.from ? [v.from] : n.outputs.__review.image } : {};
        return { ...n, status: v.verdict === 'manual' ? 'manual' : 'done', error: null, key: v.key, outputs: reviewOutputs(typeOf(n), v, { versions, asked: v.asked || asked, total, history: tries, ...image }) };
      };
      /**
       * Give a generator back one of the versions it made, and have its reviews stand for that one. One change, so nothing ever sees half of it.
       * Of several pictures made together, `url` is the one to pass on, and `byHand` says that a person chose it.
       * A video still being made is no longer waited for: fetched after a reload, it would take the place of this one.
       */
      const putBack = (src, { from, made, url }, picks, byHand) => store.set((d) => ({ ...d, notes: d.notes.map((n) => {
        if (n.id !== src) return picks.has(n.id) ? withVersion(n, picks.get(n.id)) : n;
        const back = typeOf(n) === 'image'
          ? withResult(n, { value: (resultsOf(n).find((r) => mediaId(r.value) === mediaId(from)) || { value: from }).value, key: made, batch: n.batch, pick: (from.urls || []).length > 1 ? { url, byHand: byHand || undefined } : undefined }, true)
          : { ...n, ...(n.job ? { job: { ...n.job, aside: true } } : {}), outputs: { ...n.outputs, [typeOf(n)]: from }, key: made };
        return { ...back, status: 'done', error: null, statusText: '' };
      }) }));
      /** What these reviews have said about one version, for those that have seen it. */
      const saidOf = (reviews, url) => new Map(reviews.flatMap((n) => {
        const same = versionsOf(n).filter((v) => v.key && v.from && v.url === url);
        return same.length ? [[n.id, same.find((v) => v.picked) || bestOf(same)]] : [];
      }));
      /** A person turned down one of several pictures: an earlier choice of it, made by hand, no longer stands, unless they passed it in another review. */
      const unchoose = (id, v) => {
        const src = sourceAbove(id);
        if (!src || ((v.from || {}).urls || []).length < 2) return;
        if (store.get().notes.some((n) => n.id !== id && isReview(n) && sourceAbove(n.id) === src && versionsOf(n).some((x) => x.url === v.url && x.byHand && x.pass))) return;
        const off = (x) => { if (x.url !== v.url) return x; const { picked, ...rest } = x; return rest; };
        store.set((d) => ({ ...d, notes: d.notes.map((n) => {
          if (n.id === src) return n.pick && n.pick.url === v.url ? { ...n, pick: { url: v.url } } : n;
          const r = (n.outputs || {}).__review;
          if (!r || !isReview(n) || sourceOf(d, n.id) !== src) return n;
          return { ...n, outputs: { ...n.outputs, __review: Array.isArray(r.versions) ? { ...off(r), versions: r.versions.map(off) } : off(r) } };
        }) }));
      };
      /** Note which version a person wants, in every review of the same thing, in place of any earlier choice. `id` is one of these reviews, or what they judge. */
      const markChosen = (id, v) => store.set((d) => {
        const src = isReview(find(id)) ? sourceOf(d, id) : id;
        const same = (n, x) => !!v.url && x.url === v.url && (n.id === id || (!!v.from && !!x.from));
        const mark = (n, { picked, ...x }) => (same(n, x) ? { ...x, picked: true } : x);
        return { ...d, notes: d.notes.map((n) => {
          const r = (n.outputs || {}).__review;
          if (!r || (n.id !== id && !(src && isReview(n) && sourceOf(d, n.id) === src))) return n;
          const marked = mark(n, r);
          return { ...n, outputs: { ...n.outputs, __review: Array.isArray(r.versions) ? { ...marked, versions: r.versions.map((x) => mark(n, x)) } : marked } };
        }) };
      });

      /**
       * After reviews of a generator's output have finished: the version that did best is the one everybody gets.
       * Every review of it on the canvas has a say, also one that was not part of this run, as long as what it said still answers what it would be asked now.
       * `ids` are the reviews that have just finished, `among` says which ones have a say.
       */
      function choose(src, ids, among = () => true) {
        const gen = find(src);
        // An image node whose last attempt failed still gives out the pictures it had.
        if (!gen || !gen.key || (gen.status !== 'done' && !(typeOf(gen) === 'image' && !isBusy(gen) && standing(store.get()).get(src).holds))) return;
        const made = mediaId((gen.outputs || {})[typeOf(gen)]); // everything it made last, of which `now` is passed on
        const now = chosenOf(gen);
        const all = standing(store.get());
        const reviews = store.get().notes.filter((n) => (n.outputs || {}).__review && sourceAbove(n.id) === src && among(n) && (ids.includes(n.id) || !isBusy(n)));
        if (reviews.some((n) => n.status === 'manual' && mediaId(judgedBy(typeOf(n), n.outputs.__review)[0]) === made)) return; // a person has to look at this one
        let voters = reviews.map((n) => {
          const mine = ids.includes(n.id);
          const looked = versionsOf(n).filter((v) => v.from && (v.made ? ofBatch(gen, v) : mediaId(v.from) === made) && (mine ? v.asked === n.outputs.__review.asked : stillAsked(all.get(n.id), v)));
          return { id: n.id, mine, looked, versions: looked.filter((v) => v.verdict !== 'manual') };
        }).filter((x) => x.versions.length);
        const of = (voter, test) => { const list = voter.versions.filter(test); return list.length ? bestOf(list) : null; };
        // Not every review has seen what is there now, and those that have are content with it: the next run asks the others.
        const seen = voters.map((x) => of(x, (v) => mediaId(v.from) === made)).filter(Boolean);
        if (!voters.length) return;
        if (seen.length && seen.length < voters.length && seen.every((v) => v.pass)) {
          if (!(urlsOf([(gen.outputs || {}).image]).length > 1)) return;
          voters = voters.map((x) => ({ ...x, versions: x.versions.filter((v) => mediaId(v.from) === made) })).filter((x) => x.versions.length); // but one of these pictures is theirs to choose
        }
        /** The versions that all of these have judged, in the order they were made. */
        const takesOf = (who) => (!who.length ? [] : [...new Map(who[0].versions.map((v) => [v.url, v.from]))].flatMap(([url, from]) => {
          const picks = new Map(who.map((x) => [x.id, of(x, (v) => v.url === url)]));
          const each = [...picks.values()];
          return each.every(Boolean) ? [{ url, from, made: gen.key, picks, missed: each.reduce((n, v) => n + missed(v), 0), passes: each.filter((v) => v.pass).length }] : [];
        }));
        let takes = takesOf(voters);
        const shared = takes.length > 0;
        if (!shared) takes = takesOf(voters.filter((x) => x.mine));
        // Scores are compared only where both versions have one. Equally good: the later one, which was made knowing what was wrong with the earlier, but the first of pictures made together.
        const ahead = (x, y) => [...x.picks].reduce((n, [id, v]) => { const w = y.picks.get(id); return v.score == null || w.score == null ? n : n + w.score - v.score; }, 0);
        const better = (x, y) => { const by = x.missed - y.missed || y.passes - x.passes || ahead(x, y); return by > 0 || (by === 0 && mediaId(x.from) !== mediaId(y.from)) ? y : x; };
        const best = takes.length ? takes.reduce(better) : null;
        // One whose request failed in an earlier run has yet to judge the newest version: that one stays for it, and so does its error.
        const failed = store.get().notes.filter((n) => isReview(n) && among(n) && !ids.includes(n.id) && n.status === 'error' && sourceAbove(n.id) === src
          && !((n.outputs || {}).__review && mediaId(judgedBy(typeOf(n), n.outputs.__review)[0]) === made));
        /** Whether the generator gives this one out and all these reviews stand for it already. */
        const settled = (url, picks) => url === now && [...picks.keys()].every((id) => find(id).outputs.__review.url === url);
        // What a person picked or passed last stays, unless a later version satisfies every review.
        const lists = reviews.map((n) => versionsOf(n).filter((v) => v.from && v.made && ofBatch(gen, v))).filter((x) => x.length);
        const own = typeOf(gen) === 'image' && urlsOf([(gen.outputs || {}).image]).length > 1 && !isOpen(gen) ? { url: now, from: gen.outputs.image, made: gen.key } : null;
        const chosen = own || lists.flat().find((v) => v.picked);
        if (chosen) {
          const place = (list, v) => list.findIndex((x) => mediaId(x.from) === mediaId(v.from));
          const later = best && lists.some((list) => place(list, chosen) >= 0 && place(list, best) > place(list, chosen));
          if (!later || best.passes < (failed.length ? best.picks.size : lists.length)) {
            const picks = saidOf(reviews.filter((n) => !failed.includes(n)), chosen.url);
            if (!settled(chosen.url, picks)) putBack(src, chosen, picks, true);
            return;
          }
        }
        // No picture satisfies every review. One that none of them turned down, but that one of them could not judge, is for a person to look at.
        // Where no picture was judged by all of them, it is the one that the fewest turned down; whoever could not judge it asks.
        const urls = urlsOf([(gen.outputs || {}).image]);
        if (urls.length > 1 && voters.length > 1 && !failed.length && !(shared && best.passes === voters.length)) {
          const count = (x, verdict) => x.said.filter((v) => v.verdict === verdict).length;
          const refused = (x) => x.said.filter((v) => v.byHand && !v.pass).length; // by a person, which weighs more than any score
          const turned = shared ? refused({ said: [...best.picks.values()] }) : 0;
          const open = urls.map((url) => ({ url, from: gen.outputs.image, made: gen.key, picks: new Map(voters.map((x) => [x.id, x.looked.find((v) => v.url === url && mediaId(v.from) === made && v.key)])) }))
            .map((x) => ({ ...x, said: [...x.picks.values()] })).filter((x) => x.said.every(Boolean) && (!shared || (count(x, 'manual') && !count(x, 'fail')) || refused(x) < turned));
          const total = (x) => x.said.reduce((n, v) => n + (v.score || 0), 0);
          const more = (x, y) => refused(x) - refused(y) || count(x, 'fail') - count(y, 'fail') || count(y, 'pass') - count(x, 'pass') || total(y) - total(x);
          if (open.length) {
            const ask = open.reduce((x, y) => (more(x, y) > 0 ? y : x));
            if (!settled(ask.url, ask.picks)) putBack(src, ask, ask.picks);
            return;
          }
        }
        // A review that reads something made from the picture chosen before would be asked anew each time another one is: that one stays while it will do.
        const kept = gen.pick && gen.pick.url === now && urls.length > 1 && takes.find((x) => x.url === now && x.passes === voters.length);
        if (kept && !failed.length && reviews.some((n) => all.get(n.id).ups.some((x) => x !== src && isAbove(all, src, x)))) { if (!settled(now, kept.picks)) putBack(src, kept, kept.picks); return; }
        if (best && !failed.length && !settled(best.url, best.picks)) putBack(src, best, best.picks);
      }

      /** The reviews of the same thing whose report this review reads, and whether one of them reads this one's. */
      const reviewsAbove = (d, all, id) => d.notes.filter((n) => n.id !== id && isReview(n) && sourceOf(d, n.id) === sourceOf(d, id) && isAbove(all, n.id, id));
      /**
       * A review that reads another one's report comes after that one has chosen among several pictures, and stands for the same picture, as far as it has judged it.
       * Having the earlier one change its mind would change its report, and so what this one was asked. Where none has chosen yet, this one does.
       */
      function follow(id, later = () => false) {
        const d = store.get();
        const node = find(id);
        const src = sourceAbove(id);
        const gen = src && find(src);
        const made = gen && typeOf(gen) === 'image' && urlsOf([(gen.outputs || {}).image]).length > 1 && mediaId(gen.outputs.image);
        const judged = (n) => (n.outputs || {}).__review && mediaId(judgedBy(typeOf(n), n.outputs.__review)[0]) === made;
        if (!made || isBusy(gen) || !node || node.status !== 'done' || !judged(node)) return;
        const all = standing(d);
        const led = !isOpen(gen) || d.notes.some((n) => n.id !== id && isReview(n) && sourceAbove(n.id) === src && !isBusy(n) && judged(n) && all.get(n.id).holds);
        const url = led ? chosenOf(gen) : node.outputs.__review.url;
        if (!led) update(src, { pick: { url } });
        const v = versionsOf(node).find((x) => x.url === url && x.key);
        const readers = d.notes.filter((n) => isReview(n) && reviewsAbove(d, all, n.id).some((x) => x.id === id));
        if (!v || node.outputs.__review.url === url || (isOpen(gen) && readers.some((n) => !later(n.id) && all.get(n.id).holds))) return; // a person's choice is followed in any case
        update(id, (n) => withVersion(n, v));
        for (const n of readers) if (standing(store.get()).get(n.id).holds) follow(n.id, later); // its earlier answer is to this report
      }
      /** A review that is linked again, or came back with an undo, may stand for another picture than the one that has been chosen since. And before a run (`before`): one that held the choice up may be gone. */
      function rejoin(before) {
        if (current) return;
        const all = standing(store.get());
        for (const gen of store.get().notes) {
          if (typeOf(gen) !== 'image' || isBusy(gen) || urlsOf([(gen.outputs || {}).image]).length < 2) continue;
          // A review that was not linked when a person chose may still have an earlier choice marked.
          if (!isOpen(gen) && store.get().notes.some((n) => isReview(n) && sourceAbove(n.id) === gen.id && versionsOf(n).some((v) => v.picked && v.url !== chosenOf(gen)))) markChosen(gen.id, { url: chosenOf(gen), from: gen.outputs.image });
          const apart = store.get().notes.filter((n) => typeOf(n) === 'review.image' && (n.outputs || {}).__review && sourceAbove(n.id) === gen.id && (n.status === 'done' || (n.status === 'error' && isOpen(gen)) ? all.get(n.id).state === 'fresh' : !before && !isOpen(gen) && !isBusy(n) && all.get(n.id).holds)
            && mediaId(judgedBy('review.image', n.outputs.__review)[0]) === mediaId(gen.outputs.image) && n.outputs.__review.url !== chosenOf(gen));
          if (!apart.length) continue;
          if (isOpen(gen)) {
            const d = store.get();
            const linked = d.notes.filter((n) => isReview(n) && sourceAbove(n.id) === gen.id);
            const first = linked.filter((n) => !reviewsAbove(d, all, n.id).length);
            if (first.length === linked.length) choose(gen.id, []);
            // Where one reads the report of another, that one has chosen; moving it would change what was asked.
            else if (first.length === 1 && apart.includes(first[0]) && first[0].outputs.__review.pass) update(gen.id, { pick: { url: first[0].outputs.__review.url } });
            else if (!apart.some((n) => first.includes(n))) for (const n of apart) follow(n.id);
            // The ones that read those reports have yet to answer, or to answer again: what they are about to read is settled first.
            else if (before && linked.every((n) => first.includes(n) || !all.get(n.id).holds)) {
              if (first.every((n) => apart.includes(n)) && new Set(first.map((n) => n.outputs.__review.url)).size === 1) { update(gen.id, { pick: { url: first[0].outputs.__review.url } }); continue; }
              choose(gen.id, [], (n) => first.some((x) => x.id === n.id));
              for (const n of linked) if (!first.includes(n) && standing(store.get()).get(n.id).holds) follow(n.id); // what it reads may now say again what it answered
            }
            continue;
          }
          const url = chosenOf(gen);
          markChosen(gen.id, { url, from: gen.outputs.image });
          const picks = saidOf(apart.map((n) => find(n.id)), url);
          store.set((d) => ({ ...d, notes: d.notes.map((n) => (picks.has(n.id) ? withVersion(n, picks.get(n.id)) : n)) }));
        }
      }

      /** Whether a review still has the same files linked as the ones it judged. */
      const sameFiles = ({ node, inputs }) => {
        const files = (values) => [...new Set((values || []).flatMap((v) => (v.urls ? v.urls : [v.url])).filter(Boolean))].join(' ');
        const now = files(inputs[REVIEWED[typeOf(node)]]);
        return !!now && now === files(judgedBy(typeOf(node), node.outputs.__review));
      };

      /** A person prefers another version. The generator gives out that one from now on, so everything that used the other shows as out of date. */
      function pickVersion(id, url) {
        const node = find(id);
        const r = node && (node.outputs || {}).__review;
        const v = r && versionsOf(node).find((x) => x.url === url);
        const src = sourceAbove(id);
        if (!v || (r.url === url && !(src && v.made && mediaId(v.from) === mediaId((find(src).outputs || {})[typeOf(find(src))]) && chosenOf(find(src)) !== url))) return;
        if (current || isBusy(node)) { toast(t('afterRun')); return; }
        if (!v.from || !v.made) { // several sources, or none that can make another: only this review changes
          if (!sameFiles(standing(store.get()).get(id))) { toast(t('videoChanged')); return; }
          markChosen(id, v);
          update(id, (n) => withVersion(n, versionsOf(n).find((x) => x.url === url)));
          return;
        }
        const gen = src && find(src);
        const now = gen && mediaId((gen.outputs || {})[typeOf(gen)]);
        if (!now || !versionsOf(node).some((x) => mediaId(x.from) === now)) { toast(t('videoChanged')); return; } // it has made something else since
        if (isBusy(gen) || waits.has(src)) { toast(t('afterRun')); return; }
        markChosen(id, v);
        const others = store.get().notes.filter((n) => n.id === id || (sourceAbove(n.id) === src && !isBusy(n) && (n.outputs || {}).__review));
        const picks = saidOf(others, v.url);
        picks.set(id, versionsOf(find(id)).find((x) => x.url === url));
        putBack(src, v, picks, true);
      }

      /** Have an image node give out one of its results, or another picture of one. Its reviews follow where they have seen it; nothing is asked for. */
      function giveOut(id, result) {
        const node = find(id);
        if (current || isBusy(node)) { toast(t('afterRun')); return; }
        const reviews = store.get().notes.filter((n) => sourceAbove(n.id) === id && !isBusy(n) && (n.outputs || {}).__review);
        const was = chosenOf(node);
        // Where the reviews had left it. Looking at other results and coming back there is not a choice.
        const home = node.home || (!(node.pick && node.pick.byHand) && !reviews.some((n) => versionsOf(n).some((v) => v.picked && v.url === was)) ? { url: was, stood: Object.fromEntries(reviews.map((n) => [n.id, n.outputs.__review.url])) } : undefined);
        update(id, (n) => ({ ...withResult(n, result, true), status: 'done', error: null, statusText: '' }));
        const url = chosenOf(find(id));
        const back = !!home && url === home.url && !(result.pick && result.pick.byHand);
        update(id, { home: back ? undefined : home });
        markChosen(id, back ? {} : { url, from: result.value });
        const picks = saidOf(reviews.map((n) => find(n.id)), url);
        // Each review stands where it stood, which may be a question about another of these pictures.
        if (back) for (const n of reviews) {
          const v = versionsOf(find(n.id)).find((x) => x.key && x.url === (home.stood || {})[n.id]);
          if (v && !(v.byHand && !v.pass)) picks.set(n.id, v);
        }
        store.set((d) => ({ ...d, notes: d.notes.map((n) => (picks.has(n.id) ? withVersion(n, picks.get(n.id)) : n)) }));
      }
      /** A person chooses one of the pictures an image node made together. */
      function pickImage(id, url) {
        const node = find(id);
        const value = node && typeOf(node) === 'image' && (node.outputs || {}).image;
        if (value && !isSkip(value) && (value.urls || []).includes(url)) giveOut(id, { ...resultOf(node), pick: { url, byHand: true } });
      }
      /** Go to an earlier or later result of an image node, counted from the oldest. */
      function showResult(id, index) {
        const node = find(id);
        const list = node && typeOf(node) === 'image' && node.status !== 'skipped' ? resultsOf(node) : [];
        if (list[index] && mediaId(list[index].value) !== mediaId((node.outputs || {}).image)) giveOut(id, list[index]);
      }

      /** Change a node's job, but only while it is still the same request. */
      const setJob = (id, rid, patch) => update(id, (n) => (n.job && n.job.rid === rid ? { job: patch && { ...n.job, ...patch } } : {}));

      /** A request that made no video gives the node back the older job it was going to replace, if there was one. */
      const dropJob = (id, rid) => update(id, (n) => (n.job && n.job.rid === rid ? { job: n.job.prev || null } : {}));

      /**
       * Wait for the video a node has already asked for. The job stays on the node until the video
       * is here or the gateway says it failed, so stopping, reloading or losing the connection never drops it.
       */
      async function waitForJob(id, signal, progress, delay = 0) {
        let failures = 0;
        let pause = POLL.first;
        const rid = ((find(id) || history.away.get(id) || {}).job || {}).rid;
        if (delay) await sleep(delay, signal);
        for (let polls = 1; ; polls += 1) {
          const job = (find(id) || {}).job;
          if (!find(id)) { update(id, { resume: true }); throw abortError(); } // deleted; picked up again if that is undone
          if (!job || job.rid !== rid) throw abortError(); // discarded
          let problem;
          try {
            const r = await fetch(API + (job.id ? `/video/${encodeURIComponent(job.id)}` : `/video-request/${encodeURIComponent(rid)}`), { signal });
            const s = await r.json().catch(() => ({}));
            if (!job.id) {
              if (r.ok && s.id) { setJob(id, rid, { id: s.id, prev: undefined }); persist(); failures = 0; continue; }
              if (s.code === 'unknown-request') { dropJob(id, rid); throw Object.assign(new Error(t('jobNeverSent')), { final: true }); }
              if (s.code === 'uncertain') { dropJob(id, rid); throw Object.assign(new Error(tf(t, 'jobUncertain', { msg: s.error || '' })), { final: true }); }
            } else if (r.status === 404) {
              setJob(id, rid, { gone: true }); // can still be asked about by hand, but the next run makes a new video
              throw Object.assign(new Error(s.error || t('failed')), { final: true });
            } else if (r.ok && s.status === 'completed' && s.url) {
              update(id, { batch: 'batch' in job ? job.batch || undefined : uid() }); // also when it is picked up much later
              setJob(id, rid, null);
              return { type: 'video', url: s.url };
            } else if (r.ok && s.status === 'failed') {
              setJob(id, rid, null);
              throw Object.assign(new Error(s.error || t('failed')), { final: true });
            }
            if (r.ok && job.id) progress(s.status === 'queued' ? t('queued') : tf(t, 'in_progress', { p: Math.round(s.progress || 0) }));
            else problem = s.error || String(r.status);
          } catch (e) {
            if (isAbort(e) || signal.aborted) throw abortError();
            if (e.final) throw e;
            problem = String(e.message || e);
          }
          if (problem) {
            failures += 1;
            if (failures >= POLL.failures) throw new Error(tf(t, 'jobUnreachable', { msg: problem }));
          } else failures = 0;
          // Steady for the first minute, then, or while the connection is down, less and less often.
          if (problem || polls > 15) pause = Math.min(POLL.max, pause * 1.5);
          else pause = POLL.first;
          await sleep(pause, signal);
        }
      }

      /** Record why a node stopped without a result. A question for a person that was being asked again is still open. */
      function settle(id, e) {
        update(id, (n) => {
          if (isAbort(e) && n.was === 'manual') return { status: 'manual', error: null, statusText: '', was: undefined };
          const stopped = isAbort(e);
          // Stopped with nothing under way and nothing half written: the node is as it was.
          if (stopped && !n.job && !n.streaming && (n.was === 'done' || n.was === 'skipped')) return { status: n.was, error: null, statusText: '', was: undefined };
          const error = !stopped ? String((e && e.message) || e || t('failed')) : n.job ? t('stoppedWaiting') : t(n.streaming ? 'interruptedPartial' : 'interrupted');
          return { status: stopped ? 'interrupted' : 'error', error, statusText: '', streaming: undefined, was: undefined };
        });
      }

      /** The status of a queued node that never started: what it was before. Whether that is still current is worked out from its inputs. */
      const unqueued = (node) => (node.was === 'running' ? 'interrupted' : node.was || 'idle');

      /** Write the models a request uses into the node. A result that matched the node before still matches it afterwards. */
      function pin(id, used) {
        const info = standing(store.get()).get(id);
        if (!info) return;
        const params = pinModels(info.node, used);
        update(id, { params, ...(info.node.key && info.node.key === info.key ? { key: keyOf(typeOf(info.node), params, info.inputs) } : {}) });
      }

      /** Stop the loop that waits for a node's video; its job stays on the node. */
      function takeOver(id) {
        const ac = waits.get(id);
        if (ac) { waits.delete(id); ac.abort(); }
      }

      /** Pick a kept video job back up, outside of any workflow run. */
      async function resumeJob(id) {
        const node = find(id);
        if (!node || !node.job || waits.has(id)) return;
        const ac = new AbortController();
        waits.set(id, ac);
        const mine = () => waits.get(id) === ac;
        const { sig, rid } = node.job;
        const used = withModels(node);
        if (sig && sig === keyOf('video', used, standing(store.get()).get(id).inputs)) pin(id, used);
        setJob(id, rid, { aside: undefined });
        letFold(id);
        update(id, { status: 'running', error: null, statusText: t('jobWaiting') });
        try {
          const video = await waitForJob(id, ac.signal, (statusText) => { if (mine()) update(id, { statusText }); });
          // It answers what was asked for then. If the node has been changed since, it shows as out of date.
          if (mine()) update(id, { status: 'done', outputs: { video }, key: sig || (standing(store.get()).get(id) || {}).key, error: null, statusText: '', was: undefined, ranAt: Date.now() });
        } catch (e) {
          if (mine()) settle(id, e);
        } finally { if (mine()) waits.delete(id); }
      }
      function stopWaiting(id) { const ac = waits.get(id); if (ac) ac.abort(); }
      function discardJob(id) {
        takeOver(id);
        decided(id);
        update(id, (n) => ({ job: null, error: null, statusText: '', status: resting(n), was: undefined }));
      }

      /** A person decides a review nobody could score. */
      function resolveReview(id, pass) {
        const info = standing(store.get()).get(id);
        const r = info && (info.node.outputs || {}).__review;
        if (!r || info.node.status !== 'manual') return;
        const type = typeOf(info.node);
        if (!sameFiles(info)) { toast(t('videoChanged')); return; }
        // The person has seen the settings as they are now, so the decision counts for those.
        const shown = versionsOf(info.node).find((v) => !r.url || v.url === r.url) || { ...r, url: mediaId(judgedBy(type, r)[0]) };
        const v = { ...shown, verdict: pass ? 'pass' : 'fail', pass, byHand: true, key: info.key };
        const versions = Array.isArray(r.versions) ? r.versions.map((x) => (x === shown ? v : x)) : undefined;
        update(id, (n) => withVersion({ ...n, outputs: { ...n.outputs, __review: { ...r, versions } } }, v));
        if (pass) markChosen(id, v); else unchoose(id, v);
        // Of several pictures, the one passed by a person is the one to go on with, wherever they are used. After one is turned down, the next that could not be judged is shown, or the best of the others goes on.
        const gen = find(sourceAbove(id));
        if (gen && typeOf(gen) === 'image' && !isBusy(gen) && v.made && ((v.from || {}).urls || []).length > 1 && mediaId(v.from) === mediaId((gen.outputs || {}).image)) {
          if (pass) putBack(gen.id, { ...v, made: gen.key }, saidOf(store.get().notes.filter((n) => n.id !== id && sourceAbove(n.id) === gen.id && !isBusy(n) && (n.outputs || {}).__review), v.url), true);
          else {
            const rest = versionsOf(find(id)).filter((x) => x.asked === v.asked && mediaId(x.from) === mediaId(v.from));
            const next = !rest.some((x) => x.pass) && rest.find((x) => x.verdict === 'manual');
            if (next) update(id, (n) => withVersion(n, next));
            else { choose(gen.id, [id]); rejoin(); } // one that reads this one's report is back to what it was asked before, and had no say
          }
        }
        toast(t('resolved'));
      }
      /** A person picks the branch a model could not. */
      function resolveDecision(id, index) {
        const info = standing(store.get()).get(id);
        const pending = info && (info.node.outputs || {}).__pending;
        if (!pending || info.node.status !== 'manual') return;
        if (lines((info.node.params || {}).options).join('\n') !== pending.options.join('\n')) { toast(t('optionsChanged')); return; }
        const input = textOf(info.inputs.input);
        if (!input) { toast(t('needText')); return; }
        update(id, { status: 'done', error: null, key: info.key, outputs: branchOutputs(pending.options, input, index, t('decidedByHand')) });
        toast(t('resolved'));
      }

      /**
       * Both kinds of review: judge what is there, have it made again while that is allowed, and keep every version.
       * What comes out is the version judged last; `choose` settles on the best once all reviews of it are done.
       */
      const answered = new Map(); // review id -> what came back before one of its requests failed
      async function reviewAll({ node, p: used, req, inputs, signal, progress, regenerate, slot, redos }) {
        const type = typeOf(node);
        const port = REVIEWED[type];
        const filesOf = (vals) => [...new Set(vals.flatMap((v) => (type === 'review' ? [v.url] : v.urls || [])).filter(Boolean))];
        let values = type === 'review' ? inputs.video.slice(0, 1) : inputs.image;
        if (!filesOf(values).length) throw new Error(t(type === 'review' ? 'needVideo' : 'needImage'));
        if (filesOf(values).length > MAX_IMAGES) throw new Error(tf(t, 'tooManyImages', { n: MAX_IMAGES }));
        if (!req.criteria.length) throw new Error(t('needCriteria'));
        if (req.want && req.want.minSeconds > req.want.maxSeconds) throw new Error(t('badSeconds'));
        // Never more than was announced when the run started; a limit raised since then counts for the next run.
        const src = sourceAbove(node.id);
        const limit = src && src !== redos.src ? 0 : Math.min(redoLimit(used), redos.limit);
        const retries = Math.min(limit, redos.left);
        const asked = keyOf(type, used, { ...inputs, [port]: [] });
        const ask = async (url) => {
          const { images, ...rest } = req;
          try { return await postJson('/review', { ...rest, [port]: url }, signal); }
          catch (e) { if (e.data && e.data.verdict === 'manual') return e.data; throw e; } // nobody could judge it: a person decides, and it is never redone
        };
        // The redo writes down which model it uses. Done first, so that every version is known to answer the same request.
        if (src && find(src).key) pin(src, withModels(find(src)));
        let gen = (src && find(src)) || {};
        // Versions judged before still count while the generator goes on from them, as after a run that was stopped. A result asked for by hand starts afresh.
        const before = (node.outputs || {}).__review;
        // Those judged by other criteria are kept as well, to be picked by hand, but not compared.
        let versions = before && gen.key ? versionsOf(node).filter((v) => v.from && v.made && ofBatch(gen, v)) : [];
        const tries = [];
        for (let attempt = 1; ; attempt += 1) {
          const files = filesOf(values);
          const word = (n) => (files.length > 1 ? tf(t, 'reviewingImages', { n, total: files.length }) : limit ? tf(t, 'reviewing', { n: attempt, total: limit + 1 }) : t('reviewingOne'));
          progress(word(0));
          const key = keyOf(type, used, { ...inputs, [port]: values });
          // Answers that came before another request of the same review failed are not paid for twice.
          const had = (answered.get(node.id) || {}).key === key ? answered.get(node.id).got : new Map();
          let begun = false;
          const replies = await Promise.allSettled(files.map(async (url) => {
            if (!had.has(url)) had.set(url, await slot('text', () => { begun = true; progress(word(had.size)); return ask(url); }, () => { if (!begun) progress(t('slotWait')); }));
            if (had.size < files.length) progress(word(had.size));
          }));
          const failed = replies.find((x) => x.status === 'rejected');
          if (failed) { answered.set(node.id, { key, got: had }); throw signal.aborted ? abortError() : failed.reason; }
          answered.delete(node.id);
          const chosen = (url) => { const g = find(src); return !!g && !!g.pick && !!g.pick.byHand && chosenOf(g) === url && g.pick.url === url; };
          const wanted = (url) => !!src && (chosen(url) || store.get().notes.some((n) => n.id !== node.id && isReview(n) && sourceAbove(n.id) === src && versionsOf(n).some((v) => v.picked && v.url === url)));
          const these = files.map((url) => {
            const old = versions.find((v) => v.url === url) || {};
            return { ...had.get(url), attempt, url, n: old.n, picked: old.picked || wanted(url) || undefined, from: src ? values[0] : undefined, made: src ? gen.key : undefined, batch: src ? gen.batch : undefined, key, asked };
          });
          const round = (versions.find((v) => mediaId(v.from) === mediaId(values[0])) || {}).round || versions.reduce((n, v) => Math.max(n, v.round || 0), 0) + 1;
          if (src) for (const v of these) v.round = round;
          let count = versions.reduce((n, v) => Math.max(n, v.n || 0), 0);
          for (const v of these) if (!v.n) { count += 1; v.n = count; }
          // Of several pictures the best that passes; if none does, one that could not be judged comes before the rest.
          const passing = these.filter((v) => v.pass);
          const shown = passing.length ? bestOf(passing) : these.find((v) => v.verdict === 'manual' && v.picked) || these.find((v) => v.verdict === 'manual') || bestOf(these);
          versions = [...versions.map((v) => these.find((x) => x.url === v.url) || v), ...these.filter((x) => !versions.some((v) => v.url === x.url))];
          if (versions.length > MAX_VERSIONS) { // pictures made together stay or go together
            const sets = new Map();
            for (const v of [...new Set([...these, ...versions.filter((x) => x.picked), ...[...versions].sort(compareVersions)])]) { const of = v.from ? mediaId(v.from) : v.url; sets.set(of, [...(sets.get(of) || []), v]); }
            const kept = new Set();
            for (const set of sets.values()) if (!kept.size || kept.size + set.length <= MAX_VERSIONS) for (const v of set) kept.add(v);
            versions = versions.filter((v) => kept.has(v));
          }
          tries.push({ attempt, score: shown.score, pass: shown.pass, [port]: shown.url });
          const outputs = (total) => reviewOutputs(type, shown, { versions, asked, total, history: tries.slice(), ...(type === 'review' ? {} : { image: values }) });
          if (shown.pass || shown.verdict === 'manual' || attempt > retries) return shown.verdict === 'manual' ? new Hold(outputs(limit + 1)) : outputs(limit + 1);
          // Written down before it is redone, so that stopping now loses neither this version nor its score.
          update(node.id, (n) => ({ outputs: outputs(attempt), key, params: pinModels(n, used), was: undefined }));
          // The same goes for the picture to pass on, unless a review whose report this one reads has chosen it.
          if (src && isOpen(find(src)) && mediaId(find(src).outputs.image) === mediaId(values[0])) {
            const d = store.get();
            const all = standing(d);
            if (!reviewsAbove(d, all, node.id).some((n) => n.status === 'done' && (n.outputs || {}).__review && mediaId(judgedBy(typeOf(n), n.outputs.__review)[0]) === mediaId(values[0]) && all.get(n.id).holds)) update(src, { pick: { url: shown.url } });
          }
          progress(tf(t, 'redoing', { n: attempt, total: limit }));
          try {
            const next = await regenerate(port, used.useFeedback === false ? null : feedbackOf(shown), values[0]);
            values = [next.value];
            gen = next.gen; // as it was when it gave this out; it may be edited while the review is under way
          } catch (e) {
            if (isAbort(e) || signal.aborted) throw abortError();
            if (e.pending) throw e;
            tries.push({ attempt: attempt + 1, error: String(e.message || e) });
            return outputs(limit + 1);
          }
        }
      }

      // Each runner receives the node, its params, the non-skipped values per input port, and helpers.
      const RUNNERS = {
        'input.image': () => { throw new Error(t('needUpload')); }, // only run while nothing has been uploaded
        'input.audio': () => { throw new Error(t('needUpload')); },
        'input.video': () => { throw new Error(t('needUpload')); },

        /** The answer comes as lines of JSON: how far it is, and at the end the film. */
        async compose({ req, signal, progress, slot }) {
          if (!req.clips.length) throw new Error(t('needVideo'));
          const { srt, srtUrl, ...film } = await slot('render', async () => {
            progress(tf(t, 'composing', { p: 0 }));
            const reader = (await post('/compose', req, signal)).body.getReader();
            const dec = new TextDecoder();
            let buf = '';
            for (;;) {
              const { done, value } = await reader.read();
              buf += done ? dec.decode() + '\n' : dec.decode(value, { stream: true });
              const rows = buf.split('\n');
              buf = rows.pop();
              for (const row of rows) {
                if (!row.trim()) continue;
                const j = JSON.parse(row);
                if (j.film) return j.film;
                if (j.error) throw Object.assign(new Error(j.error), { code: j.code, data: j });
                if (j.progress != null) progress(tf(t, 'composing', { p: j.progress }));
              }
              if (done) throw new Error(t('filmLost'));
            }
          }).catch((e) => { throw worded(e); });
          const { url, ...facts } = film;
          return { video: { type: 'video', url }, srt: srt ? { type: 'text', text: srt } : SKIP, __film: { type: 'meta', ...facts, clips: req.clips.length, url: srtUrl || undefined } };
        },

        async frame({ req, signal }) {
          if (!req.video) throw new Error(t('needVideo'));
          const j = await postJson('/frame', req, signal).catch((e) => { throw worded(e); });
          return { image: { type: 'image', urls: [j.url] } };
        },

        async llm({ req, signal, partial, slot }) {
          if (!req.prompt) throw new Error(t('needPrompt'));
          return slot('text', async () => {
          const res = await post('/text', req, signal);
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          let buf = '';
          let acc = '';
          let last = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
              const line = buf.slice(0, i).trim();
              buf = buf.slice(i + 1);
              if (!line.startsWith('data:')) continue;
              const data = line.slice(5).trim();
              if (!data || data === '[DONE]') continue;
              let j;
              try { j = JSON.parse(data); } catch (_) { continue; }
              if (j.error) throw new Error(j.error.message || String(j.error));
              const delta = j.choices && j.choices[0] && j.choices[0].delta;
              if (delta && typeof delta.content === 'string' && delta.content) {
                acc += delta.content;
                const now = Date.now();
                if (now - last > 60) { last = now; partial({ text: { type: 'text', text: acc } }); }
              }
            }
          }
          if (!acc) throw new Error(t('emptyResult'));
          return { text: { type: 'text', text: acc } };
          });
        },

        async image({ node, req, used, inputs, redo, signal, progress, slot }) {
          if (!req.prompt) throw new Error(t('needPrompt'));
          const asked = req.n || 1;
          const urls = [];
          let [lost, why] = [0, undefined]; // made and paid for, but it could not be fetched: not asked for again
          const [key, batch] = [keyOf('image', used, inputs), redo ? node.batch : uid()];
          const ask = async (n, onWait) => {
            const j = await slot('image', () => postJson('/image', { ...req, n, prompt: withFeedback(node, req.prompt) }, signal), onWait);
            for (const url of j.images || []) if (!urls.includes(url) && (urls.length < asked || n === req.n)) urls.push(url);
            if (j.lost) { lost += j.lost; why = why || j.why; }
            // On the node at once, so that a reload before the last one comes does not lose the others.
            if (urls.length && urls.length < asked) update(node.id, (n) => ({ came: { value: { type: 'image', urls: [...urls], asked, why }, key, batch, pick: undefined }, params: pinModels(n, used) }));
          };
          await ask(req.n);
          // Some models make one picture however many are asked for. The rest are asked for one by one; what has arrived is kept whatever becomes of them.
          const missing = asked - urls.length - lost;
          if (missing > 0) {
            const word = () => progress(tf(t, 'someImages', { n: urls.length, total: asked }));
            word();
            const rest = await Promise.allSettled(Array.from({ length: missing }, () => ask(undefined, word).then(word)));
            const failed = rest.find((x) => x.status === 'rejected');
            if (failed && !signal.aborted) why = String((failed.reason && failed.reason.message) || failed.reason);
          }
          const value = { type: 'image', urls, ...(urls.length < asked ? { asked, why } : {}) };
          if (signal.aborted && urls.length) update(node.id, (n) => ({ came: undefined, ...withCame({ ...n, came: { value, key, batch, pick: undefined } }), params: pinModels(n, used) }));
          return { image: value };
        },

        async video({ node, req, used, redo, signal, progress, slot }) {
          if (!req.prompt) throw new Error(t('needPrompt'));
          const waiting = liveJob(find(node.id));
          // Without the review's notes, so a redo that was cut short still counts as the same video.
          const sig = fingerprint(req);
          if (waiting && (!waiting.sig || waiting.sig === sig)) {
            setJob(node.id, waiting.rid, { aside: undefined }); // wanted after all
            return { video: await waitForJob(node.id, signal, progress) };
          }
          return slot('video', async () => {
            // Saved before sending, so a reload at any later moment can ask the Host what became of it.
            // The job it replaces is kept along with it until the gateway has accepted this one.
            const job = { rid: `v${uid()}`, sig, at: Date.now(), batch: redo ? node.batch || null : uid(), prev: (find(node.id) || {}).job || undefined };
            pin(node.id, used);
            update(node.id, { job });
            const saved = await persist();
            const mine = (((find(node.id) || {}).job) || {}).rid === job.rid;
            if (signal.aborted || !mine) { dropJob(node.id, job.rid); throw abortError(); }
            if (saved === false) { dropJob(node.id, job.rid); throw new Error(t('jobNotSaved')); }
            progress(t('queued'));
            try {
              const made = await postJson('/video', { ...req, prompt: withFeedback(node, req.prompt), requestId: job.rid }, signal);
              setJob(node.id, job.rid, { id: made.id, prev: undefined });
            } catch (e) {
              if (isAbort(e)) throw e;
              if (e.status) dropJob(node.id, job.rid);
              if (e.code === 'uncertain') throw new Error(tf(t, 'jobUncertain', { msg: e.message }));
              if (e.status) throw e;
              throw new Error(t('jobLostContact'));
            }
            persist();
            return { video: await waitForJob(node.id, signal, progress, POLL.first) };
          });
        },

        async speech({ req, signal, slot }) {
          if (!req.input) throw new Error(t('needText'));
          const j = await slot('text', () => postJson('/speech', req, signal));
          return { audio: { type: 'audio', url: j.url } };
        },

        async stt({ req, signal, slot }) {
          if (!req.audio) throw new Error(t('needAudio'));
          const j = await slot('text', () => postJson('/transcribe', req, signal));
          if (!j.text) throw new Error(t('emptyResult'));
          return { text: { type: 'text', text: j.text } };
        },

        async embed({ req, signal, slot }) {
          if (!req.inputs[0]) throw new Error(t('needText'));
          const j = await slot('text', () => postJson('/embed', req, signal));
          const [va, vb] = j.vectors;
          const out = { vector: { type: 'vector', dims: j.dims, preview: va.slice(0, 6).map((x) => Number(x.toFixed(4))) }, score: SKIP };
          if (vb) {
            let dot = 0; let na = 0; let nb = 0;
            for (let i = 0; i < va.length; i += 1) { dot += va[i] * vb[i]; na += va[i] * va[i]; nb += vb[i] * vb[i]; }
            out.score = { type: 'number', value: Number((dot / Math.sqrt(na * nb)).toFixed(4)) };
          }
          return out;
        },

        async rerank({ req, signal, slot }) {
          if (!req.query) throw new Error(t('needQuery'));
          if (!req.documents.length) throw new Error(t('needDocs'));
          const j = await slot('text', () => postJson('/rerank', req, signal));
          const items = (j.results || []).map((r) => ({ text: r.text, score: Number(r.score.toFixed(4)) }));
          return { top: items.length ? { type: 'text', text: items[0].text } : SKIP, ranked: { type: 'list', items } };
        },

        async decision({ req, signal, slot }) {
          const { options, input } = req;
          if (options.length < 2) throw new Error(t('needOptions'));
          if (!input) throw new Error(t('needText'));
          let j;
          try {
            j = await slot('text', () => postJson('/decide', req, signal));
          } catch (e) {
            if (e.code !== 'unparseable') throw e;
            return new Hold({ __pending: { type: 'meta', options, input, raw: e.data.raw || '' } });
          }
          return branchOutputs(options, input, j.index, j.reason);
        },

        condition({ req }) {
          const { value, op, operand } = req;
          if (!value) throw new Error(t('needValue'));
          const text = toText(value);
          const num = value.type === 'number' ? Number(value.value) : Number.parseFloat(text);
          const target = Number.parseFloat(operand);
          let pass;
          switch (op) {
            case 'contains': pass = text.includes(operand); break;
            case 'not_contains': pass = !text.includes(operand); break;
            case 'equals': pass = text.trim() === operand.trim(); break;
            case 'not_equals': pass = text.trim() !== operand.trim(); break;
            case 'regex': try { pass = new RegExp(operand, 'i').test(text); } catch (e) { throw new Error(String(e.message)); } break;
            case 'gt': pass = num > target; break;
            case 'gte': pass = num >= target; break;
            case 'lt': pass = num < target; break;
            case 'lte': pass = num <= target; break;
            case 'len_gt': pass = text.length > target; break;
            case 'empty': pass = !text.trim(); break;
            case 'not_empty': pass = !!text.trim(); break;
            default: pass = false;
          }
          return { true: pass ? value : SKIP, false: pass ? SKIP : value, __choice: { type: 'meta', index: pass ? 0 : 1, label: pass ? 'true' : 'false' } };
        },

        review: (ctx) => reviewAll(ctx),
        'review.image': (ctx) => reviewAll(ctx),

        template({ p, inputs }) {
          const tpl = p.template == null ? '{{a}}\n\n{{b}}' : String(p.template);
          const text = tpl.replace(/\{\{\s*([abc])\s*\}\}/g, (_, k) => textOf(inputs[k])).trim();
          return { text: { type: 'text', text } };
        },
      };

      /** Returns 'ok', 'fail', or 'hold' when a person has to decide first. */
      async function runOne(id, runSignal, redos = { limit: 0, left: 0 }, redo = false) {
        const node = find(id);
        if (!node) return 'fail';
        const { inputs, gated, wrong } = standing(store.get()).get(id);
        const used = withModels(node);
        const type = typeOf(node);
        if (gated) {
          const outputs = {};
          for (const o of outputsOf(node)) outputs[o.id] = SKIP;
          update(id, { status: 'skipped', ...(type === 'image' && resultsOf(node).length ? { results: resultsOf(node) } : {}), outputs, key: undefined, error: null, statusText: '', was: undefined, wasError: undefined });
          return 'ok';
        }
        // A result or a question for a person outlives the wrong link; the node says what is wrong for as long as the link is there.
        if (wrong && (hasResult(node) || (node.outputs || {}).__pending || (node.status === 'queued' ? unqueued(node) : node.status) === 'manual')) { unqueue(id); return 'fail'; }
        // A video node can be told to stop waiting on its own, without stopping the whole run.
        const own = typeOf(node) === 'video' ? new AbortController() : null;
        const signal = own ? own.signal : runSignal;
        const forward = () => own.abort();
        if (own) {
          takeOver(id);
          waits.set(id, own);
          if (runSignal.aborted) own.abort(); else runSignal.addEventListener('abort', forward, { once: true });
        }
        letFold(id);
        update(id, (n) => ({ status: 'running', error: null, wasError: undefined, statusText: '', was: n.status === 'queued' ? n.was : n.status }));
        try {
          const runner = RUNNERS[type];
          // Linked before such links were refused. Left out without a word, the result would look as if it had been used.
          if (wrong) throw new Error(saysWrong(node, wrong, t));
          const progress = (statusText) => update(id, { statusText });
          const result = await runner({
            node, p: used, used, inputs, signal, progress, redos, redo, req: REQUESTS[type] && REQUESTS[type](used, inputs),
            slot: (kind, fn, onWait) => {
              let before = null;
              const wait = onWait || (() => { before = (find(id) || {}).statusText || ''; progress(t('slotWait')); });
              return withSlot(kind, signal, wait, () => {
                if (!find(id)) throw abortError(); // deleted while it was waiting: do not pay for it
                if (before !== null) progress(before);
                return fn();
              });
            },
            partial: (o) => update(id, (n) => ({ streaming: true, key: '', outputs: { ...(n.outputs || {}), ...o } })),
            regenerate: async (portId, feedback, seen) => {
              const edge = store.get().edges.find((e) => e.to === id && e.toPort === portId);
              const src = edge && find(edge.from);
              const refused = () => new Error(t(portId === 'image' ? 'cannotRedoImage' : 'cannotRedo'));
              if (!src || sourceAbove(id) !== src.id) throw refused();
              // Two reviews of one result take turns, so neither throws away what the other has paid for.
              const turn = (redoing.get(src.id) || Promise.resolve()).then(async () => {
                if (signal.aborted) throw abortError();
                const before = find(src.id);
                if (!before) throw refused();
                const ready = before.status === 'done' && before.outputs && before.outputs[edge.fromPort];
                if (ready && !isSkip(ready) && mediaId(ready) && mediaId(ready) !== mediaId(seen)) return { value: ready, gen: before }; // the other review already had it redone
                if (src.id !== redos.src) throw refused(); // linked since the run started, so never announced
                // A kept job for another request is not the redo being waited for.
                const other = before.job && before.job.sig && before.job.sig !== standing(store.get()).get(src.id).key ? before.job.rid : null;
                update(src.id, { feedback: feedback || null });
                let r;
                redos.left -= 1;
                try { r = await runOne(src.id, signal, undefined, true); } finally { update(src.id, { feedback: null }); }
                if (signal.aborted) throw abortError();
                const after = find(src.id);
                if (liveJob(after) && !(other && after.job.rid === other)) throw Object.assign(new Error(t('redoPending')), { pending: true });
                if (r !== 'ok' || !after || after.status !== 'done') {
                  // The version that was reviewed is still there, so the generator is not in error.
                  if (after && ready) update(src.id, { status: 'done', outputs: before.outputs, key: after.key || before.key, error: null, statusText: '', ranAt: before.ranAt });
                  throw new Error((after && after.error) || t('upstreamFailed'));
                }
                const v = after.outputs && after.outputs[edge.fromPort];
                if (!v || isSkip(v) || !mediaId(v)) throw new Error(t('emptyResult'));
                return { value: v, gen: after };
              });
              redoing.set(src.id, turn.catch(() => {}));
              const v = await turn;
              update(id, { status: 'running' });
              return v;
            },
          });
          if (signal.aborted) throw abortError();
          const hold = result instanceof Hold;
          const outputs = hold ? result.outputs : result;
          // Taken from what was sent, not from the node as it is now: it may have been edited meanwhile.
          // A review answers for the last version it saw, which a redo may have replaced.
          const key = outputs.__review ? outputs.__review.key : keyOf(type, used, inputs);
          // Pictures made before stay within reach. A redo belongs to the results it is compared with.
          const made = (n) => (type === 'image' ? withResult(n, { value: outputs.image, key, batch: redo ? n.batch : uid(), pick: undefined }) : { outputs, key });
          update(id, (n) => ({ ...made(n), status: hold ? 'manual' : 'done', params: pinModels(n, used), error: null, statusText: '', streaming: undefined, was: undefined, came: undefined, ranAt: Date.now() }));
          return hold ? 'hold' : 'ok';
        } catch (e) {
          if (!own || waits.get(id) === own) settle(id, e); // otherwise something else has taken the node over
          return 'fail';
        } finally {
          if (own) {
            runSignal.removeEventListener('abort', forward);
            if (waits.get(id) === own) waits.delete(id);
          }
        }
      }

      const sourceAbove = (id) => sourceOf(store.get(), id);
      const unqueue = (id) => update(id, (n) => (n.status === 'queued' ? { status: unqueued(n), error: n.wasError || null, was: undefined, wasError: undefined } : {}));
      const everything = () => everythingIn(store.get());
      /** Pressing run on a node that is already up to date, or that waits for a person, means: ask again. */
      const forceFor = (id) => { const s = standing(store.get()).get(id); return s && (s.state === 'fresh' || s.state === 'waiting') ? id : false; };

      /** What a run could cost, or null when there is nothing to ask about. Skipped branches and unchanged inputs make it less, never more. */
      function costOf(targets, force) {
        const d = store.get();
        const all = standing(d);
        const acts = outline(d, targets, force);
        const counts = {};
        const cost = { nodes: 0, counts, videos: 0, maybe: 0, adopt: 0, remade: 0, redos: 0, imageRedos: 0, images: 0, early: 0 };
        // Whether anything above a node may give it different inputs. Rules and templates give the same answer to the same input.
        const redone = new Set([...acts].filter(([id, act]) => maySwap(d, all, id, act)).map(([id]) => sourceAbove(id)).filter(Boolean));
        let endless = false;
        const replaced = new Set(); // videos whose redo would give up an older job
        const moved = new Map();
        const moves = (id) => {
          if (!moved.has(id)) {
            moved.set(id, false);
            moved.set(id, all.get(id).ups.some((x) => {
              const act = acts.get(x);
              return redone.has(x) || ((act === 'run' || act === 'check') && (MODEL_TYPES.includes(typeOf(all.get(x).node)) || !all.get(x).holds)) || (acts.has(x) && moves(x));
            }));
          }
          return moved.get(id);
        };
        for (const [id, act] of acts) {
          const { node, key, gated } = all.get(id);
          const type = typeOf(node);
          if ((act !== 'run' && act !== 'check') || !MODEL_TYPES.includes(type)) continue;
          if (gated && !moves(id)) continue; // on a branch that was not taken
          cost.nodes += 1;
          counts[type] = (counts[type] || 0) + 1;
          if (type === 'image') cost.images += picturesOf(node.params);
          if (type === 'video') {
            const job = liveJob(node);
            if (job && (!job.sig || job.sig === key) && !moves(id)) cost.adopt += 1;
            else {
              // It uses a picture that an image review outside this run has yet to choose: several are open now, or several new ones are about to come.
              if (chosenFor(d, id).some((x) => {
                const n = all.get(x).node;
                const anew = ['run', 'check'].includes(acts.get(x)) && picturesOf(n.params) > 1;
                return (anew || isOpen(n)) && d.notes.some((r) => typeOf(r) === 'review.image' && !acts.has(r.id) && sourceAbove(r.id) === x && (anew || !['fresh', 'maybe'].includes(all.get(r.id).state)));
              })) cost.early += 1;
              cost.videos += 1;
              if (job) cost.remade += 1;
              else if (act === 'check') cost.maybe += 1;
            }
          }
          const from = isReview(node) && sourceAbove(id);
          if (from) {
            const extra = redoLimit(node.params || {});
            if (type === 'review') cost.redos += extra; else { cost.imageRedos += extra; cost.images += extra * picturesOf(all.get(from).node.params); }
            if (extra && !endless) endless = entangled(d, all, from);
            const act = acts.get(from);
            if (extra && liveJob(all.get(from).node) && act !== 'run' && act !== 'check') replaced.add(from);
          }
        }
        cost.remade += replaced.size; // an older job kept on a current video is dropped once a redo is accepted
        // Pictures are made without asking, except where every run may ask for more of them.
        return cost.videos || cost.redos || (endless && cost.imageRedos) ? cost : null;
      }

      /** Start a run from the page. Anything that can make a video is confirmed first. */
      function request(targets, force) {
        if (current || confirm.get()) return;
        rejoin(true);
        const cost = costOf(targets, force);
        if (cost) confirm.set({ cost, targets, force }); else runGraph(targets, force);
      }
      function answer(yes) {
        const c = confirm.get();
        confirm.set(null);
        if (!yes || !c) return;
        // A video may have arrived while the question was open, which can make this run cost more than it said.
        const now = costOf(c.targets, c.force);
        if (now && (now.videos > c.cost.videos || now.videos + now.redos > c.cost.videos + c.cost.redos)) confirm.set({ ...c, cost: now });
        else runGraph(c.targets, c.force);
      }

      /**
       * Who has to wait for whom because a review may have a video or a picture redone.
       * - groups: reviews of the same result finish together. after: other nodes that use it wait for its reviews.
       * Neither applies where it would make a node wait for itself.
       */
      function sharing(all, acts, upsOf, redos, alone) {
        let kept = { groups: new Map(), after: new Map() };
        const loops = ({ groups, after }) => {
          const unit = (id) => groups.get(id) || id;
          const waits = new Map();
          for (const id of acts.keys()) {
            const on = waits.get(unit(id)) || new Set();
            for (const x of [...upsOf(id), ...(after.get(id) || [])]) on.add(unit(x));
            waits.set(unit(id), on);
          }
          const state = new Map();
          const open = (u) => {
            if (state.has(u)) return state.get(u) === 'open';
            state.set(u, 'open');
            const found = [...waits.get(u)].some(open);
            state.set(u, 'done');
            return found;
          };
          return [...waits.keys()].some(open);
        };
        const above = (id, found = new Set()) => { for (const x of upsOf(id)) if (!found.has(x)) { found.add(x); above(x, found); } return found; };
        // The generator itself need not be part of the run, as when only a review of it is asked again.
        for (const src of new Set([...redos.values()].map((x) => x.src).filter(Boolean))) {
          const users = [...acts.keys()].filter((id) => all.get(id).ups.includes(src) || chosenFor(store.get(), id).includes(src));
          const reviews = users.filter((id) => sourceAbove(id) === src);
          if (!reviews.some((id) => redos.get(id).swaps)) continue;
          // A review that only reads what another one says about the same thing comes after it.
          const first = reviews.filter((id) => { const up = above(id); return !reviews.some((x) => x !== id && up.has(x)); });
          if (first.length && !entangled(store.get(), all, src, alone)) {
            const group = { src, firsts: new Map() };
            group.settled = new Promise((resolve) => { group.settle = resolve; });
            const together = { groups: new Map(kept.groups), after: kept.after };
            for (const id of first) together.groups.set(id, group);
            if (!loops(together)) kept = together;
          }
          // One at a time: a node that one of the reviews depends on cannot wait for them, but the others still can.
          for (const id of users) {
            if (reviews.includes(id)) continue;
            const next = { groups: kept.groups, after: new Map(kept.after).set(id, [...(kept.after.get(id) || []), ...reviews]) };
            if (!loops(next)) kept = next;
          }
        }
        return kept;
      }

      /**
       * Run `targets` and whatever they depend on. Nodes whose inputs are still the same keep their
       * result unless forced, and that is checked again once everything above them has finished.
       * Independent branches run in parallel.
       */
      async function runGraph(targets, force) {
        if (current) return;
        rejoin(true);
        const ac = new AbortController();
        current = ac;
        runState.set({ running: true });
        try {
          const acts = outline(store.get(), targets, force);
          const all = standing(store.get());
          const upsOf = (id) => all.get(id).ups.filter((x) => acts.has(x));
          const works = (id) => acts.get(id) === 'run' || acts.get(id) === 'check';
          const isForced = (id) => force === true || force === id;

          // What each review may have redone, as stated before the run.
          const redos = new Map([...acts.keys()].map((id) => {
            const limit = redoLimit(all.get(id).node.params || {});
            return [id, { limit, left: works(id) ? limit : 0, src: sourceAbove(id), swaps: maySwap(store.get(), all, id, acts.get(id)) }];
          }));
          const judges = [...acts.keys()].filter((id) => works(id) && isReview(all.get(id).node));
          const { groups, after } = sharing(all, acts, upsOf, redos, targets.length === 1 && judges.length === 1 ? judges[0] : null);

          const memo = new Map();
          const held = new Set(); // waits for a decision above it
          const asked = new Set(); // has sent something in this run
          const began = new Set();
          const visiting = new Set();
          const plan = (id) => {
            if (memo.has(id)) return memo.get(id);
            if (visiting.has(id)) throw new Error(t('cycle'));
            visiting.add(id);
            const act = acts.get(id);
            const waitFor = upsOf(id).map(plan);
            const alsoWait = (after.get(id) || []).map(plan);
            visiting.delete(id);
            if (works(id)) { takeOver(id); update(id, (n) => ({ status: 'queued', error: null, statusText: '', was: n.status, wasError: n.error || undefined })); }
            const first = (async () => {
              const results = await Promise.all(waitFor);
              const judged = await Promise.all(alsoWait);
              if (!works(id)) return act === 'reuse' ? 'ok' : 'hold';
              if (ac.signal.aborted) { unqueue(id); return 'fail'; }
              const node = find(id);
              if (!node) { unqueue(id); return 'fail'; }
              const had = act === 'check' || ['done', 'manual', 'skipped'].includes(node.was);
              if (results.includes('fail')) {
                if (had) unqueue(id); else update(id, { status: 'error', error: t('upstreamFailed'), was: undefined, wasError: undefined });
                return 'fail';
              }
              if (results.includes('hold')) { held.add(id); if (had) unqueue(id); else update(id, { status: 'idle', was: undefined, wasError: undefined }); return 'hold'; } // waits for the person's decision upstream
              // A review of several pictures has not chosen one: made now, this would be made again from another picture.
              // One that was not run again may have turned out to be unable to judge the picture that the others chose.
              const open = judged.length ? chosenFor(store.get(), id).filter((x) => find(x) && isOpen(find(x))) : [];
              const person = open.some((x) => store.get().notes.some((r) => typeOf(r) === 'review.image' && r.status === 'manual' && sourceAbove(r.id) === x && !isAbove(all, id, r.id) && (acts.has(r.id) || all.get(id).ups.includes(x)))
                || (after.get(id) || []).some((r, i) => sourceAbove(r) === x && judged[i] === 'hold'));
              if (person || open.some((x) => (after.get(id) || []).some((r, i) => sourceAbove(r) === x && judged[i] !== 'ok'))) {
                if (person) held.add(id);
                if (had) unqueue(id); else update(id, person ? { status: 'idle', was: undefined, wasError: undefined } : { status: 'error', error: t('notChosen'), was: undefined, wasError: undefined });
                return person ? 'hold' : 'fail';
              }
              if (!isForced(id)) {
                const d = store.get();
                const before = { ...node, status: unqueued(node) };
                if (standing({ ...d, notes: d.notes.map((n) => (n === node ? before : n)) }).get(id).holds) { unqueue(id); return before.status === 'manual' ? 'hold' : 'ok'; }
              }
              began.add(id);
              asked.add(id);
              return runOne(id, ac.signal, redos.get(id));
            })();
            const group = groups.get(id);
            if (group) group.firsts.set(id, first);
            const alone = () => first.then((r) => { if (r !== 'ok' || !asked.has(id) || !isReview(find(id) || {})) return r; follow(id, (x) => works(x) && !began.has(x)); return find(id).status === 'manual' ? 'hold' : r; });
            const promise = group ? group.settled.then((r) => r.get(id)) : alone();
            memo.set(id, promise);
            return promise;
          };
          /** Reviews of one result: when one of them has it redone, the others look at the new version too, within what they may still redo. Then the best version is passed on. */
          const settleGroup = async (group) => {
            const results = new Map();
            for (const [id, first] of group.firsts) results.set(id, await first);
            const looked = new Set(); // each review looks at a version once here, whatever is edited meanwhile
            while (!ac.signal.aborted) {
              const gen = find(group.src) || {};
              const made = mediaId((gen.outputs || {})[typeOf(gen)]);
              const behind = made && [...results.keys()].find((id) => {
                const node = find(id) || {};
                const r = (node.outputs || {}).__review;
                return results.get(id) !== 'fail' && acts.get(id) !== 'blocked' && !held.has(id) && sourceAbove(id) === group.src && !looked.has(`${id} ${made}`) && r && mediaId(judgedBy(typeOf(node), r)[0]) !== made;
              });
              if (!behind) break;
              looked.add(`${behind} ${made}`);
              asked.add(behind);
              results.set(behind, await runOne(behind, ac.signal, redos.get(behind)));
            }
            // After a failed request nothing is settled: the newest version has yet to be judged, and the error has to be seen. Of several pictures one is still to be chosen when a review was deleted or unlinked meanwhile.
            const several = urlsOf([((find(group.src) || {}).outputs || {}).image]).length > 1;
            if (!ac.signal.aborted && ![...results].some(([id, r]) => r === 'fail' && (!several || sourceAbove(id) === group.src)) && [...results.keys()].some((id) => asked.has(id))) choose(group.src, [...results.keys()].filter((id) => acts.get(id) !== 'blocked' && !held.has(id)));
            // Following a person's choice, a review may now stand for a picture that it could not judge.
            for (const [id, r] of results) if (r === 'ok' && asked.has(id) && (find(id) || {}).status === 'manual') results.set(id, 'hold');
            return results;
          };
          let promises;
          try {
            promises = targets.filter((id) => acts.has(id)).map(plan);
          } catch (e) {
            ac.abort(); // nodes planned before the loop was found have not started yet, and must not
            toast(String(e.message || e));
            for (const id of memo.keys()) unqueue(id);
            return;
          }
          for (const group of new Set(groups.values())) group.settle(settleGroup(group));
          // The run is over only when every branch is, also when something in one of them went wrong: until then it can be stopped.
          const ends = await Promise.allSettled(promises);
          const broken = ends.find((x) => x.status === 'rejected');
          if (broken) { for (const id of memo.keys()) unqueue(id); toast(String((broken.reason && broken.reason.message) || broken.reason)); }
          else if (ends.some((x) => x.value === 'hold')) toast(t('needsYou'));
        } finally {
          current = null;
          runState.set({ running: false });
        }
      }

      const runAll = () => runGraph(everything(), true);
      const runChanged = () => runGraph(everything(), false);
      const runNode = (id) => runGraph([id], forceFor(id));
      const askAll = () => request(everything(), true);
      const askNode = (id) => request([id], forceFor(id));
      /** Another result from the same inputs. */
      const askAgain = (id) => request([id], id);
      /** Run only what has changed. Says so when there is nothing to do. */
      function askChanged() {
        rejoin(true);
        const { pending, waiting } = summary(store.get());
        if (!pending) { toast(t(waiting ? 'needsYou' : 'nothingChanged')); return; }
        request(everything(), false);
      }
      /** Stop the run. Videos already asked for keep their job and can be picked up later. */
      function stop() { if (current) current.abort(); }
      function dispose() { stop(); for (const ac of waits.values()) ac.abort(); }

      /** With a `group`, part of the same step as the edit before it. */
      function connect(from, fromPort, to, toPort, group) {
        const { edges, problem, types } = linked(store.get(), { from, fromPort, to, toPort });
        if (problem) toast(tf(t, problem, types && { from: t('type.' + types.from), to: t('type.' + types.to) }));
        if (!edges) return false;
        history.edit((d) => ({ ...d, edges }), group);
        rejoin();
        return true;
      }

      /** Use what is linked to an input in another order. With a `group`, part of the same step as the move before it. */
      const moveLink = (id, port, from, to, group) => history.edit((d) => ({ ...d, edges: reordered(d, id, port, from, to) }), group);

      /** Undo or redo one step. Returns which nodes it concerned, or null when there was nothing to do. */
      function travel(go, only) {
        const made = go(only);
        if (!made) return null;
        rejoin();
        for (const id of made.back) {
          if (!find(id).resume) continue;
          update(id, { resume: undefined });
          resumeJob(id); // also during a run: it has let go of this node, and takes it over if it needs it again
        }
        return made;
      }

      /** After loading: whatever was under way is over, except videos, which are picked up again. */
      function recover() {
        const open = new Set(store.get().notes.filter((n) => n.status === 'running').map((n) => n.id));
        store.set((d) => (d.notes.some((n) => n.status === 'running' || n.status === 'queued' || n.feedback)
          ? { ...d, notes: d.notes.map((n) => {
            const { feedback, streaming, was, wasError, ...rest } = n.status === 'running' ? withCame(n) : n;
            if (n.status === 'queued') return { ...rest, status: unqueued(n), error: wasError || null, statusText: '' };
            if (n.status !== 'running') return feedback === undefined ? n : rest;
            if (typeOf(n) === 'note') return { ...rest, status: 'idle', statusText: '' };
            if (was === 'manual') return { ...rest, status: 'manual', error: null, statusText: '' };
            return { ...rest, status: 'interrupted', error: t(streaming ? 'interruptedPartial' : 'interrupted'), statusText: '' };
          }) }
          : d));
        // A job left over from another request stays on its node; fetching it here would replace a result that is current.
        const waiting = [...standing(store.get())].filter(([, info]) => {
          const job = liveJob(info.node);
          if (!job || job.aside || info.node.status === 'skipped') return false;
          if (!job.sig || !hasResult(info.node) || job.sig === keyOf('video', withModels(info.node), info.inputs)) return true;
          return open.has(info.node.id) && !info.holds;
        });
        for (const [id] of waiting) resumeJob(id);
      }

      return {
        update, edit, setParams, history, undo: (only) => travel(history.undo, only), redo: (only) => travel(history.redo, only), loadModels, defaultModel, rememberModel, listFor, uploadFile, moveLink, boardName, runAll, runChanged, runNode, askAll, askChanged, askNode, askAgain, answer, confirm, stop, dispose, connect, toast,
        hold, holds: () => held > 0, resumeJob, stopWaiting, discardJob, resolveReview, resolveDecision, pickVersion, pickImage, showResult, costOf,
        runState, recover, isRunning: () => !!current, folds, fold, recentModels,
      };
    }

    /** A measured requirement in words. */
    function textOfCheck(c, t) {
      const got = c.got ?? '?';
      if (c.id === 'seconds') return tf(t, 'checkSeconds', { got, want: tf(t, c.min == null ? 'secondsTo' : c.max == null ? 'secondsFrom' : 'secondsBetween', { min: c.min, max: c.max }) });
      if (c.id === 'volume') return tf(t, 'checkVolume', { got, want: c.min });
      return tf(t, 'checkRatio', { got, want: c.want });
    }

    // ------------------------------------------------------------ fields

    function ModelField({ spec, node, models, engine, t, onChoose }) {
      const p = node.params || {};
      const list = engine.listFor(spec, p);
      const value = p[spec.key] || engine.defaultModel(list);
      if (models.status === 'loading' || models.status === 'idle') return h('span', { className: 'dic-meta' }, t('loadingModels'));
      if (models.status === 'error') {
        return h('div', { className: 'dic-row' },
          h('span', { className: 'dic-err', style: { flex: 1 } }, tf(t, 'modelsError', { msg: models.error })),
          h('button', { type: 'button', className: 'dic-ghost', onClick: () => engine.loadModels(true) }, t('retry')));
      }
      const model = (models[list] || []).find((m) => m.id === value);
      return h('div', { className: 'dic-field dic-inline' },
        h('span', { className: 'dic-label' }, t('param.' + spec.key)),
        h(ChooseButton, { node, spec, label: t('param.' + spec.key), text: model ? model.name : value, title: value, onChoose }));
    }

    /** Looks like a select, but its choices are only put in the page once it is opened: there may be hundreds. */
    function ChooseButton({ node, spec, label, text, title, onChoose }) {
      return h('button', { type: 'button', className: 'dic-select dic-choose', 'data-param': spec.key, 'aria-haspopup': 'listbox', 'aria-label': `${label} ${text}`, title, onClick: (e) => onChoose(e.currentTarget, node.id, spec.key) },
        h('span', null, String(text ?? '')), ICONS.down(13));
    }

    /** What can be chosen for a setting with many choices, in groups, and what choosing one does. */
    function choicesOf(node, key, models, engine, t) {
      const spec = (modOf(node).params || []).find((s) => s.key === key);
      const p = node.params || {};
      const grouped = (items, of) => { const [all, seen] = [new Map(), new Set()]; for (const x of items) { if (seen.has(x.id)) continue; seen.add(x.id); const g = of(x); if (!all.has(g)) all.set(g, []); all.get(g).push(x); } return [...all.entries()]; };
      if (spec.kind === 'voice') {
        const rank = (v) => (v.lang.startsWith('zh') ? 0 : v.lang.startsWith('en') ? 1 : 2);
        const voices = (models.voices || []).slice().sort((a, b) => rank(a) - rank(b) || a.lang.localeCompare(b.lang) || a.id.localeCompare(b.id));
        return {
          value: p.voice || '', ask: t('searchVoices'), pick: (id) => engine.setParams(node.id, { voice: id }),
          groups: [{ id: '', items: [{ id: '', label: t('opt.systemVoice') }, ...(typeof p.voice === 'string' && p.voice && !voices.some((v) => v.id === p.voice) ? [{ id: p.voice, label: p.voice }] : [])] }, ...grouped(voices, (v) => v.lang).map(([lang, vs]) => ({ id: lang, title: lang, items: vs.map((v) => ({ id: v.id, label: v.id, find: lang })) }))],
        };
      }
      const list = engine.listFor(spec, p);
      const items = models[list] || [];
      const providerOf = (id) => (id.includes(':') ? id.split(':')[0] : id.split('/')[0]);
      const recent = engine.recentModels(list).map((id) => items.find((m) => m.id === id)).filter(Boolean);
      return {
        value: p[key] || engine.defaultModel(list), ask: t('searchModels'), pick: (id) => { engine.setParams(node.id, { [key]: id }); engine.rememberModel(list, id); },
        groups: [
          ...(recent.length ? [{ id: ' recent', title: t('recentModels'), again: true, items: recent.map((m) => ({ id: m.id, label: m.name, sub: providerOf(m.id) })) }] : []),
          ...grouped(items, (m) => providerOf(m.id)).map(([provider, ms]) => ({ id: provider, title: provider, items: ms.map((m) => ({ id: m.id, label: m.name, find: m.id })) })),
        ],
      };
    }

    function VoiceField({ spec, node, models, engine, t, onChoose }) {
      const p = node.params || {};
      const model = p.model || engine.defaultModel('tts');
      if (model !== 'local:say') {
        return h('div', { className: 'dic-field dic-inline' },
          h('span', { className: 'dic-label' }, t('param.voice')),
          h('input', { className: 'dic-input', value: p.voice || '', placeholder: 'alloy', onChange: (e) => engine.setParams(node.id, { voice: e.target.value }) }));
      }
      return h('div', { className: 'dic-field dic-inline' },
        h('span', { className: 'dic-label' }, t('param.voice')),
        h(ChooseButton, { node, spec, label: t('param.voice'), text: p.voice || t('opt.systemVoice'), onChoose }));
    }

    function UploadField({ spec, node, engine, t }) {
      const p = node.params || {};
      const [awaitingMic, setAwaitingMic] = useState(false);
      const letGo = useRef(null);
      const here = useRef(true);
      const fileRef = useRef(null);
      const recRef = useRef(null);
      const [busy, setBusy] = useState(false);
      const [recording, setRecording] = useState(false);
      const [error, setError] = useState(null);

      const send = async (blob, name) => {
        setBusy(true);
        setError(null);
        const done = engine.hold();
        try {
          const j = await engine.uploadFile(blob);
          engine.setParams(node.id, { url: j.url, name });
          engine.update(node.id, { status: 'idle', outputs: {}, error: null });
        } catch (e) { setError(String(e.message || e)); } finally { done(); setBusy(false); }
      };
      const onFile = (e) => {
        const f = e.target.files && e.target.files[0];
        e.target.value = '';
        if (f) send(f, f.name);
        free();
      };
      // Held from before the dialog or the question about the microphone: coming back from those is when this window looks for a newer version.
      const keep = () => { if (letGo.current) letGo.current(); letGo.current = engine.hold(); };
      const free = () => { if (letGo.current) letGo.current(); letGo.current = null; };
      const toggleRecord = async () => {
        if (recording && recRef.current) { recRef.current.stop(); return; }
        keep();
        setAwaitingMic(true);
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          const off = () => stream.getTracks().forEach((tr) => tr.stop());
          if (!here.current) { off(); free(); return; }
          const rec = new MediaRecorder(stream);
          const chunks = [];
          rec.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
          rec.onstop = () => {
            off();
            setRecording(false);
            recRef.current = null;
            const type = rec.mimeType || 'audio/webm';
            send(new Blob(chunks, { type }), `recording.${type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'}`);
            free();
          };
          try { rec.start(); } catch (e) { off(); throw e; }
          recRef.current = rec;
          setRecording(true);
        } catch (e) { free(); setError(tf(t, 'micError', { msg: String(e.message || e) })); } finally { setAwaitingMic(false); }
      };
      useEffect(() => {
        here.current = true;
        const input = fileRef.current;
        if (input) input.addEventListener('cancel', free);
        return () => { here.current = false; if (input) input.removeEventListener('cancel', free); if (recRef.current) recRef.current.stop(); else free(); };
      }, []);

      return h('div', { className: 'dic-field' },
        p.url ? h('div', { className: 'dic-preview' },
          spec.media === 'image' ? h('img', { src: p.url, alt: p.name || '', draggable: false })
            : spec.media === 'video' ? h('video', { src: p.url, controls: true, playsInline: true, preload: 'metadata' }) : h('audio', { src: p.url, controls: true, preload: 'metadata' })) : null,
        h('div', { className: 'dic-row' },
          h('input', { ref: fileRef, type: 'file', accept: spec.accept, style: { display: 'none' }, onChange: onFile }),
          h('button', { type: 'button', className: 'dic-ghost', disabled: busy || recording || awaitingMic, onClick: () => { if (fileRef.current) { keep(); fileRef.current.click(); } } }, busy ? t('uploading') : (p.url ? t('replace') : t('upload'))),
          spec.record ? h('button', { type: 'button', className: 'dic-ghost' + (recording ? ' dic-rec' : ''), disabled: busy || awaitingMic, onClick: toggleRecord }, recording ? t('stopRecord') : t('record')) : null,
          p.name ? h('span', { className: 'dic-meta', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 120 } }, p.name) : null),
        error ? h('div', { className: 'dic-err' }, error) : null);
    }

    function ParamField({ spec, node, models, engine, t, onChoose }) {
      const p = node.params || {};
      if (spec.show && !spec.show(p)) return null;
      const set = (v) => engine.setParams(node.id, { [spec.key]: v });
      const label = t('param.' + spec.key);
      const stop = (e) => e.stopPropagation();
      switch (spec.kind) {
        case 'model': return h(ModelField, { spec, node, models, engine, t, onChoose });
        case 'voice': return h(VoiceField, { spec, node, models, engine, t, onChoose });
        case 'upload': return h(UploadField, { spec, node, engine, t });
        case 'select': {
          return h('div', { className: 'dic-field dic-inline' },
            h('span', { className: 'dic-label' }, label),
            h('select', {
              className: 'dic-select', value: p[spec.key] || spec.options[0],
              onChange: (e) => {
                const v = e.target.value;
                if (spec.key === 'mode') engine.setParams(node.id, { mode: v, model: engine.defaultModel(v === 'asr' ? 'asr' : 'audio') });
                else set(v);
              },
            }, spec.options.map((o) => h('option', { key: o, value: o }, named(spec, o, t)))));
        }
        case 'number':
          return h('div', { className: 'dic-field dic-inline' },
            h('span', { className: 'dic-label' }, label),
            h('input', { className: 'dic-input', type: 'number', min: spec.min, max: spec.max, step: spec.step, placeholder: spec.off ? t('off') : spec.blank == null ? undefined : String(spec.blank), value: p[spec.key] == null ? '' : p[spec.key], onChange: (e) => set(e.target.value === '' ? undefined : Number(e.target.value)), onKeyDown: stop }));
        case 'text':
          return h('div', { className: 'dic-field dic-inline' },
            h('span', { className: 'dic-label' }, label),
            h('input', { className: 'dic-input', value: p[spec.key] || '', placeholder: t('ph.' + spec.key), onChange: (e) => set(e.target.value), onKeyDown: stop }));
        case 'toggle': {
          const on = p[spec.key] == null ? !!spec.default : !!p[spec.key];
          return h('div', { className: 'dic-field dic-inline' },
            h('button', {
              type: 'button', role: 'switch', 'aria-checked': on, className: 'dic-switch' + (on ? ' dic-on' : ''),
              onClick: () => set(!on),
            }, h('span', { className: 'dic-knob' })),
            h('span', { className: 'dic-label', style: { color: 'var(--dsw-alias-label-primary)' } }, label));
        }
        case 'textarea':
        default:
          return h('div', { className: 'dic-field' },
            h('span', { className: 'dic-label' }, label),
            h('textarea', {
              className: 'dic-area', rows: spec.rows || 3, value: p[spec.key] || '', placeholder: t('ph.' + spec.key),
              onChange: (e) => set(e.target.value),
              onKeyDown: (e) => { e.stopPropagation(); if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (!e.repeat) engine.askNode(node.id); } },
            }));
      }
    }

    // ------------------------------------------------------------ outputs

    function CopyButton({ text, t }) {
      const [done, setDone] = useState(false);
      return h('button', {
        type: 'button', className: 'dic-icon-btn', style: { width: 'auto', padding: '0 6px', fontSize: 11 },
        onClick: () => { navigator.clipboard && navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); }); },
      }, done ? t('copied') : t('copy'));
    }

    function ValueView({ value, label, t }) {
      if (!value || isSkip(value)) return null;
      switch (value.type) {
        case 'text':
          return h('div', { className: 'dic-out dic-scroll' },
            h('div', { className: 'dic-out-head' }, h('span', null, label), value.text ? h(CopyButton, { text: value.text, t }) : null),
            h('div', { className: 'dic-out-text' }, value.text));
        case 'image': {
          const urls = value.urls || [];
          return h('div', { className: 'dic-out' }, h('div', { className: 'dic-out-imgs' + (urls.length > 1 ? ' dic-multi' : '') },
            urls.map((src) => h('img', { key: src, src, title: t('openImage'), draggable: false, onClick: () => window.open(src, '_blank', 'noopener') }))));
        }
        case 'video': return h('div', { className: 'dic-out' }, h('video', { src: value.url, controls: true, loop: true, playsInline: true, preload: 'metadata' }));
        case 'audio': return h('div', { className: 'dic-out', style: { padding: 6 } }, h('audio', { src: value.url, controls: true, preload: 'metadata' }));
        case 'number': return h('div', { className: 'dic-out' }, h('div', { className: 'dic-out-head' }, label), h('div', { className: 'dic-big' }, String(value.value)));
        case 'vector':
          return h('div', { className: 'dic-out' }, h('div', { className: 'dic-out-head' }, label),
            h('div', { className: 'dic-out-text' }, `${tf(t, 'dims', { n: value.dims })} · [${(value.preview || []).join(', ')}, …]`));
        case 'list':
          return h('div', { className: 'dic-out dic-scroll' }, h('div', { className: 'dic-out-head' }, label),
            h('ol', { className: 'dic-rank' }, (value.items || []).map((it, i) => h('li', { key: i }, it.text, it.score != null ? h('span', { className: 'dic-score' }, it.score) : null))));
        default: return null;
      }
    }

    function AudioSummary({ audio, check, t }) {
      if (!audio.hasAudio) return h('div', { className: 'dic-audio dic-meta' }, ICONS.speech(13), t('noAudioTrack'));
      const quiet = check ? check.ok === false : audio.meanVolume != null && audio.meanVolume < QUIET;
      const clip = audio.maxVolume != null && audio.maxVolume > -1;
      return h('div', { className: 'dic-audio' },
        h('div', { className: 'dic-row', style: { gap: 10 } },
          h('span', { className: 'dic-meta', style: { display: 'inline-flex', alignItems: 'center', gap: 4 } }, ICONS.speech(13), t('audio')),
          h('span', { className: 'dic-meta', style: quiet && check ? { color: 'var(--dsw-alias-state-error-primary)', fontWeight: 600 } : undefined }, tf(t, 'meanVol', { n: audio.meanVolume ?? '?' }) + (quiet ? ` · ${t('tooQuiet')}` : '')),
          h('span', { className: 'dic-meta', style: clip ? { color: 'var(--dsw-alias-state-error-primary)', fontWeight: 600 } : undefined }, tf(t, 'peakVol', { n: audio.maxVolume ?? '?' })),
          h('span', { className: 'dic-meta' }, tf(t, 'silenceSec', { n: audio.silenceSeconds ?? 0 }))),
        audio.transcript ? h('div', { className: 'dic-transcript' }, audio.transcript) : null,
        audio.transcriptError ? h('div', { className: 'dic-err' }, tf(t, 'transcriptFailed', { msg: audio.transcriptError })) : null,
        audio.levelsError ? h('div', { className: 'dic-err' }, audio.levelsError) : null);
    }

    /** Shown on a video node whose job is not finished: paid work the user must be able to reach. */
    function JobBar({ node, engine, running, t }) {
      const [sure, setSure] = useState(0); // when the first click came; a double click must not confirm
      if (node.status === 'queued') return null;
      if (node.status === 'running') {
        return h('div', { className: 'dic-row' }, h('button', { type: 'button', className: 'dic-ghost', onClick: () => engine.stopWaiting(node.id) }, t('stopWaiting')));
      }
      return h('div', { className: 'dic-callout' },
        h('span', null, t(node.job.gone ? 'jobGone' : 'jobKept')),
        running ? h('span', { className: 'dic-dim' }, t('afterRun')) : null,
        h('div', { className: 'dic-row' },
          h('button', { type: 'button', className: 'dic-primary', disabled: running, onClick: () => engine.resumeJob(node.id) }, t('resumeJob')),
          h('button', { type: 'button', className: 'dic-ghost' + (sure ? ' dic-danger-text' : ''), disabled: running, onBlur: () => setSure(0), onClick: () => { if (!sure) setSure(Date.now()); else if (Date.now() - sure > 600) engine.discardJob(node.id); } }, t(sure ? 'discardSure' : 'discardJob'))));
    }

    /** Shown when a model's answer could not be used and a person has to decide. */
    function ManualBar({ node, engine, running, t }) {
      const outs = node.outputs || {};
      const r = outs.__review;
      const pending = outs.__pending;
      const raw = r ? r.raw : pending && pending.raw;
      const btn = (key, label, act, look) => h('button', {
        key, type: 'button', className: look || 'dic-ghost', disabled: running,
        // The button goes away with the question, so keyboard focus moves to the canvas.
        onClick: (e) => { const root = e.currentTarget.closest('.dic-root'); act(); if (root) root.focus(); },
      }, label);
      return h('div', { className: 'dic-callout' },
        h('b', null, r ? t(r.code === 'incomplete' ? 'reviewIncomplete' : 'reviewUnparseable') : t('unparseable')),
        raw ? h('div', { className: 'dic-raw dic-scroll' }, tf(t, 'modelSaid', { raw })) : null,
        running ? h('span', { className: 'dic-dim' }, t('afterRun')) : null,
        r ? h('div', { className: 'dic-row' },
          btn('again', t('reviewAgain'), () => engine.askAgain(node.id), 'dic-primary'),
          btn('pass', t('markPass'), () => engine.resolveReview(node.id, true)),
          btn('fail', t('markFail'), () => engine.resolveReview(node.id, false))) : null,
        pending ? h('div', { className: 'dic-row' }, h('span', null, t('pickOne')),
          pending.options.map((o, i) => btn(i, o, () => engine.resolveDecision(node.id, i), 'dic-ghost dic-pick'))) : null);
    }

    function ConfirmRun({ ask, engine, t }) {
      const ref = useRef(null);
      useEffect(() => {
        const before = document.activeElement;
        const veil = ref.current.parentElement;
        const behind = [...veil.parentElement.children].filter((el) => el !== veil && !el.inert);
        for (const el of behind) el.inert = true; // nothing behind the question can be edited while it is open
        ref.current.focus();
        return () => {
          for (const el of behind) el.inert = false;
          const root = veil.parentElement || document.querySelector('.dic-root');
          const back = before && before.isConnected && before !== document.body ? before : root;
          if (back) back.focus({ preventScroll: true });
        };
      }, []);
      const { cost } = ask;
      const stop = (e) => e.stopPropagation();
      const list = MODEL_TYPES.filter((type) => cost.counts[type]).map((type) => `${t('mod.' + type)} ${cost.counts[type]}`).join(t('listSep'));
      const row = (key, n) => (n ? h('li', { key }, tf(t, key, { n })) : null);
      return h('div', { className: 'dic-veil', onPointerDown: stop, onMouseDown: (e) => { if (e.target === e.currentTarget) e.preventDefault(); }, onDoubleClick: stop, onWheel: stop },
        h('div', {
          ref, className: 'dic-dialog', role: 'alertdialog', 'aria-modal': true, 'aria-label': t('confirmTitle'), 'aria-describedby': 'dic-confirm-cost', tabIndex: -1,
          onKeyDown: (e) => {
            e.stopPropagation();
            if (e.key === 'Escape') engine.answer(false);
            else if (e.key === 'Tab') {
              const all = [...e.currentTarget.querySelectorAll('button')];
              const at = all.indexOf(document.activeElement);
              e.preventDefault();
              all[(at < 0 ? (e.shiftKey ? all.length - 1 : 0) : at + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus();
            }
            else if (e.key === 'Enter' && e.target === e.currentTarget && !e.repeat && !e.metaKey && !e.ctrlKey) engine.answer(true);
          },
        },
        h('strong', null, t('confirmTitle')),
        h('ul', { id: 'dic-confirm-cost' },
          h('li', null, tf(t, 'confirmNodes', { n: cost.nodes, list })),
          row('confirmVideos', cost.videos), row('confirmMaybe', cost.maybe), row('confirmRedos', cost.redos), row('confirmImageRedos', cost.imageRedos), row('confirmImages', cost.images > (cost.counts.image || 0) + cost.imageRedos ? cost.images : 0), row('confirmEarly', cost.early), row('confirmRemake', cost.remade), row('confirmAdopt', cost.adopt)),
        h('div', { className: 'dic-row', style: { justifyContent: 'flex-end' } },
          h('button', { type: 'button', className: 'dic-ghost', onClick: () => engine.answer(false) }, t('cancel')),
          h('button', { type: 'button', className: 'dic-primary', onClick: () => engine.answer(true) }, t('confirmGo')))));
    }

    const portLabel = (node, port, t) => port.label || t(isReview(node) && port.id === 'score' ? 'port.reviewScore' : 'port.' + port.id);

    /** The pictures of an image node, one of which is passed on, and the way back to its earlier results. */
    function Pictures({ node, value, engine, running, t }) {
      const urls = value.urls || [];
      const many = urls.length > 1;
      const list = resultsOf(node);
      const at = list.findIndex((r) => mediaId(r.value) === mediaId(value));
      const chosen = chosenOf(node);
      const open = (src) => window.open(src, '_blank', 'noopener');
      const turn = (by, word, icon) => h('button', {
        type: 'button', className: 'dic-icon-btn', title: t(word), 'aria-label': t(word), disabled: running || !list[at + by],
        onClick: (e) => {
          const button = e.currentTarget;
          engine.showResult(node.id, at + by);
          setTimeout(() => { const other = button.disabled && [...button.parentElement.querySelectorAll('button')].find((x) => x !== button && !x.disabled); if (other) other.focus(); }, 0); // at either end, the focus goes to the way back
        },
      }, icon(13));
      const few = value.asked > urls.length ? tf(t, value.why ? 'fewImagesWhy' : 'fewImages', { n: urls.length, total: value.asked, msg: value.why }) : '';
      return h('div', { className: 'dic-out' },
        many || list.length > 1 ? h('div', { className: 'dic-results' },
          h('span', null, many ? tf(t, 'usingPicture', { n: urls.indexOf(chosen) + 1 }) : ''),
          list.length > 1 ? h(React.Fragment, null, turn(-1, 'olderResult', ICONS.left), h('span', { title: tf(t, 'resultN', { n: at + 1, total: list.length }) }, `${at + 1} / ${list.length}`), turn(1, 'newerResult', ICONS.right)) : null) : null,
        few ? h('div', { className: 'dic-err dic-few', title: few }, few) : null,
        h('div', { className: 'dic-out-imgs' + (many ? ' dic-multi' : ''), ...(many ? { role: 'group', 'aria-label': t('candidates') } : {}) }, urls.map((src, i) => {
          if (!many) return h('img', { key: src, src, title: t('openImage'), draggable: false, onClick: () => open(src) });
          const on = src === chosen;
          const word = tf(t, on ? 'pickedPicture' : 'pickPicture', { n: i + 1 });
          return h('div', { key: src, className: 'dic-cand' },
            h('button', { type: 'button', className: 'dic-cand-pick' + (on ? ' dic-on' : ''), 'aria-pressed': on, 'aria-label': word, title: word, disabled: running, onClick: () => engine.pickImage(node.id, src) },
              h('img', { src, alt: '', draggable: false }), h('span', { className: 'dic-cand-n' }, i + 1)),
            h('button', { type: 'button', className: 'dic-cand-open', title: t('openImage'), 'aria-label': `${t('openImage')} ${i + 1}`, onClick: () => open(src) }, ICONS.fit(13)));
        })),);
    }

    /** Every version a review has judged, with its score. Clicking one passes that one on instead. */
    function Versions({ node, r, engine, running, t }) {
      const list = versionsOf(node);
      if (list.length < 2) return null;
      return h('div', { className: 'dic-versions', role: 'group', 'aria-label': t('versions') }, list.map((v, i) => {
        const on = v.url === r.url;
        const word = t(v.verdict === 'manual' ? 'st.manual' : v.pass ? 'reviewPass' : 'reviewFail');
        const score = v.verdict === 'manual' ? '?' : v.score == null ? word : String(v.score);
        const past = v.asked !== r.asked;
        const said = [v.verdict === 'manual' || v.score == null ? word : `${score} · ${word}`, past ? t('judgedBefore') : ''].filter(Boolean).join(t('listSep'));
        const frames = Array.isArray(v.frames) ? v.frames : [];
        const still = typeOf(node) === 'review.image' ? v.url : (frames[Math.floor(frames.length / 2)] || {}).url;
        const label = nameOf(v, i, t, list);
        return h('button', {
          key: v.url, type: 'button', className: 'dic-version' + (on ? ' dic-on' : '') + (past ? ' dic-past' : ''), 'aria-pressed': on, disabled: running,
          title: on ? `${label} · ${said}` : tf(t, 'pickVersion', { one: label, score: said }), 'aria-label': `${label} ${said}`, onClick: () => engine.pickVersion(node.id, v.url),
        }, still ? h('img', { src: still, alt: '', draggable: false }) : h('span', { className: 'dic-version-none' }, ICONS.video(18)),
        h('span', { className: 'dic-version-score ' + (v.verdict === 'manual' ? 'dic-wait' : v.pass ? 'dic-yes' : 'dic-no') }, score));
      }));
    }

    /** What is linked to an input, in the order it is used. Dragging a row by its handle, or the arrows, changes the order. */
    function LinkOrder({ node, port, links, engine, t }) {
      const listRef = useRef(null);
      const [held, setHeld] = useState(null); // the link being dragged
      const now = useRef(links);
      now.current = links;
      const grab = (e, id) => { if (e.button === 0) { e.preventDefault(); setHeld({ id, group: {} }); } }; // one drag is one step to undo
      useEffect(() => {
        if (!held) return undefined;
        const drag = (e) => {
          const from = now.current.findIndex((l) => l.e.id === held.id);
          if (from < 0 || !listRef.current) return;
          // Past the middle of a neighbour, the row takes its place.
          const middles = [...listRef.current.children].map((el) => { const box = el.getBoundingClientRect(); return box.top + box.height / 2; });
          let to = from;
          while (to > 0 && e.clientY < middles[to - 1]) to -= 1;
          if (to === from) while (to < middles.length - 1 && e.clientY > middles[to + 1]) to += 1;
          if (to !== from) engine.moveLink(node.id, port.id, from, to, held.group);
        };
        const drop = () => setHeld(null);
        const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); engine.history.cancel(held.group); drop(); } };
        // On the window, because a row that changes places is taken out of the page for a moment.
        const on = [['pointermove', drag], ['pointerup', drop], ['pointercancel', drop], ['blur', drop], ['keydown', key, true]];
        on.forEach((x) => window.addEventListener(...x));
        return () => on.forEach((x) => window.removeEventListener(...x));
      }, [held]);
      const move = (e, from, to) => {
        const row = e.currentTarget.closest('li');
        const list = listRef.current;
        const way = to < from ? 0 : 1;
        engine.moveLink(node.id, port.id, from, to);
        // The focus stays on the row that moved, on an arrow that still works.
        if (row && list) setTimeout(() => { const at = list.children[to]; const pair = at ? [...at.querySelectorAll('.dic-icon-btn')] : []; const next = pair[way] && !pair[way].disabled ? pair[way] : pair[1 - way]; if (next) next.focus(); }, 0);
      };
      return h('div', { className: 'dic-field' },
        h('span', { className: 'dic-label' }, t('sort.' + port.id)),
        h('ol', { className: 'dic-order', ref: listRef }, links.map(({ e, up, value }, i) => {
          const name = soundTitle(up.title) || (up.params || {}).name || (value && value.type === 'text' ? toText(value).trim().split('\n')[0] : '') || (typeOf(up) === 'note' ? '' : String((up.params || {}).prompt || (up.params || {}).text || '').trim().split('\n')[0]) || t('mod.' + typeOf(up));
          return h('li', { key: e.id, className: held && held.id === e.id ? 'dic-held' : undefined },
            h('span', { className: 'dic-grip', title: t('dragToSort'), onPointerDown: (ev) => grab(ev, e.id) }, ICONS.grip(13)),
            h('span', { className: 'dic-order-n' }, i + 1),
            value && value.type === 'video' && value.url ? h('video', { src: `${value.url}#t=0.1`, muted: true, playsInline: true, preload: 'metadata', tabIndex: -1 }) : null,
            h('span', { className: 'dic-order-name', title: name }, name),
            h('button', { type: 'button', className: 'dic-icon-btn', disabled: !i, title: t('moveUp'), 'aria-label': `${t('moveUp')} ${i + 1}`, onClick: (ev) => move(ev, i, i - 1) }, ICONS.up(13)),
            h('button', { type: 'button', className: 'dic-icon-btn', disabled: i === links.length - 1, title: t('moveDown'), 'aria-label': `${t('moveDown')} ${i + 1}`, onClick: (ev) => move(ev, i, i + 1) }, ICONS.down(13)));
        })));
    }

    /** What a finished film is like, what was done to make everything fit, and its files. */
    function FilmFacts({ film, video, name, t }) {
      const facts = [film.clips > 1 && tf(t, 'clipsN', { n: film.clips }), film.seconds != null && tf(t, 'secondsN', { n: film.seconds }), film.width && `${film.width}×${film.height}`, film.fps && `${film.fps} fps`, film.lufs != null && `${film.lufs} LUFS`].filter(Boolean);
      const notes = [film.held > 0 && tf(t, 'filmHeld', { n: film.held }), film.tempo > 1 && tf(t, 'filmTempo', { n: film.tempo }), film.cut > 0 && tf(t, 'filmCut', { n: film.cut }), film.quiet && t('filmQuiet')].filter(Boolean);
      const file = (name || t('mod.compose')).replace(/[\\/:*?"<>|]+/g, ' ').trim();
      return h('div', { className: 'dic-film' },
        h('div', { className: 'dic-meta' }, facts.join(' · ')),
        notes.map((x) => h('div', { key: x, className: 'dic-meta' }, x)),
        h('div', { className: 'dic-row' },
          h('a', { className: 'dic-ghost', href: video.url, download: `${file}.mp4` }, t('downloadFilm')),
          film.url ? h('a', { className: 'dic-ghost', href: film.url, download: `${file}.srt` }, t('downloadSrt')) : null));
    }

    function Outputs({ node, engine, running, t }) {
      const type = typeOf(node);
      const outs = node.outputs || {};
      const mod = modOf(node);
      if (mod.source) return null;
      if (outs.__pending) return null; // the question is shown instead
      const choice = outs.__choice;
      const blocks = [];
      if (choice && type === 'decision') {
        blocks.push(h('div', { key: 'choice', className: 'dic-out' },
          h('span', { className: 'dic-choice', style: { background: mod.color } }, `${t('chosen')} → ${choice.label}`),
          outs.reason && outs.reason.text ? h('div', { className: 'dic-out-text' }, outs.reason.text) : null));
      } else if (outs.__review && isReview(node)) {
        const r = outs.__review;
        blocks.push(h('div', { key: 'review', className: 'dic-out' },
          h('div', { className: 'dic-row', style: { padding: '8px 8px 0' } },
            h('span', { className: 'dic-choice', style: { margin: 0, background: r.verdict === 'manual' ? '#b45309' : r.pass ? '#16a34a' : '#dc2626' } }, r.verdict === 'manual' ? t('st.manual') : r.pass ? t('reviewPass') : t('reviewFail')),
            r.byHand || r.picked ? h('span', { className: 'dic-meta' }, t(r.byHand ? 'decidedByHand' : 'pickedByHand')) : null,
            h('span', { className: 'dic-big', style: { padding: 0, fontSize: 18 } }, r.score == null ? '–' : r.score),
            h('span', { className: 'dic-meta' }, `/ 100 · ${tf(t, 'threshold', { n: r.passScore })}`),
            !r.versions && r.history && r.history.length > 1 ? h('span', { className: 'dic-meta' }, ' · ' + r.history.filter((x) => x.score != null).map((x) => x.score).join(' → ')) : null),
          h(Versions, { node, r, engine, running, t }),
          r.mustFailed && r.mustFailed.length ? h('div', { className: 'dic-err', style: { padding: '4px 10px 0' } }, tf(t, 'mustFailed', { items: r.mustFailed.join(t('listSep')) })) : null,
          r.unrated && r.unrated.length && r.score != null ? h('div', { className: 'dic-meta', style: { padding: '4px 10px 0' } }, tf(t, 'unratedItems', { items: r.unrated.join(t('listSep')) })) : null,
          !(r.frames || []).length ? null : h('div', { className: 'dic-frames' }, r.frames.map((f) => h('img', { key: f.url, src: f.url, title: `${f.time}s`, draggable: false, onClick: () => window.open(f.url, '_blank', 'noopener') }))),
          r.audio && r.audio.checked ? h(AudioSummary, { audio: r.audio, check: (r.checks || []).find((c) => c.id === 'volume'), t }) : null,
          r.checks && r.checks.length ? h('ul', { className: 'dic-criteria' }, r.checks.map((c) => h('li', { key: c.id, className: c.ok == null ? 'dic-unrated' : c.ok ? 'dic-ok' : 'dic-bad' },
            h('span', { className: 'dic-crit-score' }, c.ok == null ? '?' : c.ok ? '✓' : '✗'), h('span', null, h('b', null, '! ' + textOfCheck(c, t)))))) : null,
          h('ul', { className: 'dic-criteria' }, (r.criteria || []).map((c, i) => h('li', { key: i, className: c.score == null ? 'dic-unrated' : c.score >= 6 ? 'dic-ok' : 'dic-bad' },
            h('span', { className: 'dic-crit-score', title: c.score == null ? t('notRated') : undefined }, c.score == null ? '?' : c.score),
            h('span', null, h('b', null, (c.must ? '! ' : '') + c.text), c.comment ? h('span', { className: 'dic-meta' }, ' — ' + c.comment) : null)))),
          r.summary ? h('div', { className: 'dic-out-text' }, r.summary) : null,
          !r.pass && r.suggestions ? h('div', { className: 'dic-out-text' }, tf(t, 'suggestions', { text: r.suggestions })) : null,
          (r.history || []).filter((x) => x.error).map((x, i) => h('div', { key: 'e' + i, className: 'dic-err', style: { padding: '0 10px 8px' } }, x.error))));
        const v = outs.pass && !isSkip(outs.pass) ? outs.pass : isSkip(outs.fail) ? r.video || (r.url ? { type: 'image', urls: [r.url] } : null) : outs.fail;
        if (v && !isSkip(v)) blocks.push(h(ValueView, { key: 'video', value: v, t }));
      } else if (choice && type === 'condition') {
        blocks.push(h('div', { key: 'choice', className: 'dic-out' },
          h('span', { className: 'dic-choice', style: { background: choice.index === 0 ? '#16a34a' : '#64748b' } }, tf(t, 'branch', { b: t('port.' + choice.label) }))));
      } else {
        for (const port of outputsOf(node)) {
          const v = outs[port.id];
          if (v && !isSkip(v) && type === 'image') blocks.push(h(Pictures, { key: port.id, node, value: v, engine, running, t }));
          else if (v && !isSkip(v)) blocks.push(h(ValueView, { key: port.id, value: v, label: portLabel(node, port, t), t }));
          if (port.id === 'video' && outs.__film && v && v.url) blocks.push(h(FilmFacts, { key: 'film', film: outs.__film, video: v, name: engine.boardName(), t }));
        }
      }
      if (!blocks.length) return h('div', { className: 'dic-out' }, h('div', { className: 'dic-out-empty' }, t('emptyOutput')));
      return h(React.Fragment, null, blocks);
    }

    // ------------------------------------------------------------ nodes

    function StatusPill({ node, stand, t }) {
      const st = node.status || 'idle';
      if ((stand === 'stale' || stand === 'maybe') && (['done', 'skipped', 'manual'].includes(st) || (st === 'idle' && hasResult(node)))) {
        return h('span', { className: 'dic-pill st-' + stand, title: t('standHint.' + stand) }, t('stand.' + stand));
      }
      if (st === 'idle') return h('span', { className: 'dic-head-spacer' });
      const text = (st === 'running' && node.statusText) || t('st.' + st);
      return h('span', { className: 'dic-pill st-' + st, title: node.error || text },
        st === 'running' || st === 'queued' ? h('span', { className: 'dic-spin' }) : null, text);
    }

    function PortDot({ node, port, side, index, type = port.type, connected, onDown, t }) {
      const color = TYPE_COLORS[type];
      return h('span', {
        className: 'dic-dot' + (connected ? '' : ' dic-hollow'),
        style: { background: color, borderColor: connected ? undefined : color },
        title: `${portLabel(node, port, t)} · ${t('type.' + type)}`,
        onPointerDown: (e) => onDown(e, node, side, port, index),
      });
    }

    const composing = (e) => e.nativeEvent.isComposing || e.keyCode === 229; // this key belongs to the input method

    /** The name of a node while it is being changed. Written down as it is typed, as one step to undo. */
    function TitleInput({ node, engine, t, onEnd }) {
      const group = useRef({});
      const before = useRef(node.title).current;
      const typed = useRef(false);
      return h('input', {
        className: 'dic-input dic-title-input', autoFocus: true, maxLength: TITLE_MAX, value: node.title || '', placeholder: t('mod.' + typeOf(node)), 'aria-label': t('rename'),
        onFocus: (e) => e.currentTarget.select(),
        onChange: (e) => { typed.current = true; engine.edit(node.id, { title: e.target.value || undefined }, group.current); },
        onBlur: () => onEnd(),
        onKeyDown: (e) => {
          e.stopPropagation();
          if (composing(e) || (e.key !== 'Enter' && e.key !== 'Escape')) return;
          e.preventDefault();
          if (e.key === 'Escape') {
            engine.history.cancel(group.current);
            if (typed.current) engine.edit(node.id, { title: before }, group.current); // part of it is a step of its own if an upload ended meanwhile, or after an undo in here
          }
          onEnd(true);
        },
      });
    }

    /** Whether a node has anything to show that its settings should make room for. A question that waits for a person is no result. */
    const hasShown = (n) => !modOf(n).source && typeOf(n) !== 'note' && (n.status === 'manual' || Object.entries(n.outputs || {}).some(([k, v]) => k !== '__pending' && v && !isSkip(v)));

    const named = (spec, o, t) => (spec.named && spec.named.includes(o) ? t(`opt.${spec.key}.${o}`) : spec.key === 'op' ? t('op.' + o) : ['auto', 'any', 'chat', 'asr'].includes(o) ? t('opt.' + o) : o);
    /** The settings of a node in one line: the model, what was written, and what was chosen other than automatic. */
    function briefOf(node, models, engine, t) {
      const p = node.params || {};
      let model = false;
      return (modOf(node).params || []).map((spec) => {
        if (spec.show && !spec.show(p)) return '';
        if (spec.key === 'system' && String(p.prompt || '').trim()) return ''; // what is asked says more than the role
        if (spec.kind === 'model') {
          if (model) return '';
          model = true;
          const list = engine.listFor(spec, p);
          const id = p[spec.key] || engine.defaultModel(list);
          return String(((models[list] || []).find((m) => m.id === id) || {}).name || id || '').split('/').pop();
        }
        if (spec.key === 'options') return ''; // one of the branches would read like the answer
        if (spec.kind === 'voice') return typeof p.voice === 'string' ? p.voice : '';
        if (spec.kind === 'textarea' || spec.kind === 'text') return (lines(p[spec.key])[0] || '').slice(0, 120);
        if (spec.kind === 'select') { const o = p[spec.key] || spec.options[0]; return ['auto', 'any'].includes(o) || (spec.key === 'count' && o === '1') ? '' : spec.key === 'count' ? tf(t, 'picturesN', { n: o }) : named(spec, o, t); }
        if (spec.key === 'moment') return tf(t, 'secondsN', { n: p.moment || 0 });
        return spec.key === 'passScore' ? tf(t, 'threshold', { n: p.passScore ?? 70 }) : '';
      }).filter(Boolean).join(' · ');
    }

    function ModuleNode(props) {
      const { node, t, selected, alone, models, engine, connected, running, stand, linksOf, passing, editing, folds } = props;
      const type = typeOf(node);
      const mod = modOf(node);
      const ins = inputsOf(node);
      const outs = outputsOf(node);
      const rows = portRows(node);
      const st = node.status || 'idle';
      const foldable = hasShown(node) && (mod.params || []).length > 0;
      const [held, setHeld] = useState(false); // something is being typed here: what has the keyboard must not go away because a run ends
      const byHand = folds[node.id];
      const open = !foldable || props.choosing || (byHand == null ? held : byHand); // a list opened from here stays with its button
      const bodyRef = useRef(null);
      useEffect(() => {
        if (!held) return undefined;
        let pressed = true; // in here, as is the press that began it: whatever takes the focus then, nothing may move away under the pointer
        const away = (e) => {
          const inside = !!bodyRef.current && bodyRef.current.contains(e.target);
          if (e.type === 'keydown') pressed = false;
          else if (e.type === 'pointerdown') { pressed = inside; if (!inside) setHeld(false); } else if (!inside && !pressed) setHeld(false);
        };
        const on = ['pointerdown', 'focusin', 'keydown'];
        on.forEach((x) => document.addEventListener(x, away, true));
        return () => on.forEach((x) => document.removeEventListener(x, away, true));
      }, [held]);
      useLayoutEffect(() => { if (!open && bodyRef.current) bodyRef.current.scrollTop = 0; }, [open]);
      const another = stand === 'fresh' && ['done', 'error', 'interrupted'].includes(st) && MODEL_TYPES.includes(type); // nothing to catch up on: offer another version instead
      return h('div', {
        className: `dic-node dic-mod st-${st}` + (selected ? ' dic-sel' : ''),
        style: { left: node.x, top: node.y, width: node.w, height: node.h, zIndex: node.z || 1 },
        'data-id': node.id,
        onPointerDown: (e) => props.onPointerDownBody(e, node),
      },
      alone ? h('div', { className: 'dic-node-bar', onPointerDown: (e) => e.stopPropagation(), onDoubleClick: (e) => e.stopPropagation() },
        h('button', { type: 'button', className: 'dic-icon-btn', title: t('rename'), 'aria-label': t('rename'), onClick: () => props.onEdit(node.id) }, ICON_EDIT(15)),
        h('button', { type: 'button', className: 'dic-icon-btn dic-danger', title: t('deleteNode'), 'aria-label': t('deleteNode'), onClick: () => props.onDelete(node.id) }, ICONS.trash(15))) : null,
      h('div', { className: 'dic-head' },
        h('span', { className: 'dic-head-icon', style: { background: mod.color } }, iconFor(type)(13)),
        editing ? h(TitleInput, { node, engine, t, onEnd: props.onEndEdit })
          : h('span', { className: 'dic-head-title', title: [soundTitle(node.title), t('mod.' + type), t('renameHint')].filter(Boolean).join(' · '), onDoubleClick: () => props.onEdit(node.id) }, titleOf(node, t)),
        h(StatusPill, { node, stand, t }),
        mod.source ? null : h('button', {
          type: 'button', className: 'dic-icon-btn', title: t(another ? 'newResult' : 'runNode'), 'aria-label': t(another ? 'newResult' : 'runNode'), disabled: running,
          onClick: () => (another ? engine.askAgain(node.id) : engine.askNode(node.id)),
        }, another ? ICONS.again(13) : ICONS.play(13))),
      rows ? h('div', { className: 'dic-ports', style: { height: rows * ROW + PORT_PAD * 2 } },
        ins.map((port, i) => h('div', { key: 'i' + port.id, className: 'dic-port dic-pin', style: { top: PORT_PAD + i * ROW } },
          h(PortDot, { node, port, side: 'in', index: i, type: port.type === 'any' ? passing : port.type, connected: connected.has(`${node.id}:in:${port.id}`), onDown: props.onPortDown, t }),
          h('span', { className: 'dic-plabel' }, portLabel(node, port, t)))),
        outs.map((port, i) => h('div', { key: 'o' + port.id, className: 'dic-port dic-pout', style: { top: PORT_PAD + i * ROW } },
          h('span', { className: 'dic-plabel' }, portLabel(node, port, t)),
          h(PortDot, { node, port, side: 'out', index: i, type: port.type === 'any' ? passing : port.type, connected: connected.has(`${node.id}:out:${port.id}`), onDown: props.onPortDown, t })))) : null,
      h('div', { ref: bodyRef, className: 'dic-body dic-scroll', onPointerDownCapture: () => { if (props.choosing) setHeld(true); } }, // the press closes the list
        foldable ? h('button', { type: 'button', className: 'dic-fold', 'aria-expanded': open, title: t(open ? 'foldParams' : 'showParams'), onClick: () => { if (open) setHeld(false); engine.fold(node.id, !open); } },
          (open ? ICONS.down : ICONS.next)(13), h('span', null, open ? t('foldParams') : briefOf(node, models, engine, t) || t('showParams'))) : null,
        [...new Set([props.wrong, node.error])].filter(Boolean).map((msg) => h('div', { key: msg, className: 'dic-err' }, msg)),
        node.job ? h(JobBar, { node, engine, running, t }) : null,
        st === 'manual' ? h(ManualBar, { node, engine, running, t }) : null,
        open ? h('div', { className: 'dic-params', onFocus: () => setHeld(true), onPointerDownCapture: () => setHeld(true) },
          ins.filter((port) => port.sort).map((port) => { const links = linksOf(node.id, port.id); return links.length > 1 ? h(LinkOrder, { key: port.id, node, port, links, engine, t }) : null; }),
          (mod.params || []).map((spec) => h(ParamField, { key: spec.key, spec, node, models, engine, t, onChoose: props.onChoose }))) : null,
        h(Outputs, { node, engine, running, t })),
      h('div', { className: 'dic-resize', title: t('resize'), onPointerDown: (e) => props.onPointerDownResize(e, node) }));
    }

    function NoteNode(props) {
      const { node, t, selected, alone, editing, connected } = props;
      const port = outputsOf(node)[0];
      return h('div', {
        className: 'dic-node dic-note' + (selected ? ' dic-sel' : ''),
        style: { left: node.x, top: node.y, width: node.w, height: node.h, background: node.color, zIndex: node.z || 1 },
        'data-id': node.id,
        onPointerDown: (e) => props.onPointerDownBody(e, node),
        onDoubleClick: (e) => { e.stopPropagation(); props.onEdit(node.id); },
      },
      alone && !editing ? h('div', { className: 'dic-node-bar', onPointerDown: (e) => e.stopPropagation(), onDoubleClick: (e) => e.stopPropagation() },
        COLORS.map((c) => h('button', {
          key: c, type: 'button', className: 'dic-swatch' + (c === node.color ? ' dic-on' : ''),
          style: { background: c }, title: t('color'), 'aria-label': t('color') + ' ' + c,
          onClick: () => props.engine.edit(node.id, { color: c }),
        })),
        h('span', { className: 'dic-sep' }),
        h('button', { type: 'button', className: 'dic-icon-btn dic-danger', title: t('deleteNode'), 'aria-label': t('deleteNode'), onClick: () => props.onDelete(node.id) }, ICONS.trash(15))) : null,
      editing
        ? h('textarea', {
          className: 'dic-textarea', autoFocus: true, value: node.text || '',
          onChange: (e) => props.engine.edit(node.id, { text: e.target.value }, `${node.id}:text`),
          onBlur: () => props.onEndEdit(),
          onPointerDown: (e) => e.stopPropagation(),
          onKeyDown: (e) => { e.stopPropagation(); if (e.key === 'Escape' && !composing(e)) props.onEndEdit(true); },
          onFocus: (e) => { const el = e.currentTarget; el.setSelectionRange(el.value.length, el.value.length); },
        })
        : h('div', { className: 'dic-text' + (node.text ? '' : ' dic-empty') }, node.text || t('placeholder')),
      h(PortDot, { node, port, side: 'out', index: 0, connected: connected.has(`${node.id}:out:text`), onDown: props.onPortDown, t }),
      h('div', { className: 'dic-resize', title: t('resize'), onPointerDown: (e) => props.onPointerDownResize(e, node) }));
    }

    // ------------------------------------------------------------ page

    const CONTROLS = 'textarea,select,input,button,video,audio,a,.dic-grip,.dic-node-bar,.dic-dot';
    const INTERACTIVE = `${CONTROLS},.dic-out,.dic-body`;
    const NOTHING = { ids: [], edge: null };
    const DRAG_START = 3; // pixels; less than this is a click
    const IS_MAC = typeof navigator !== 'undefined' && /Mac|iP(hone|ad|od)/.test(navigator.platform || '');
    const keyHint = (key) => (IS_MAC ? key.replace('Shift+', '⇧').replace('Mod+', '⌘') : key.replace('Mod+', 'Ctrl+'));

    const plain = (s) => String(s == null ? '' : s).normalize('NFKC').toLowerCase();
    /** Of these groups, the items in which every word typed is found. */
    function matching(groups, query) {
      const words = plain(query).split(/\s+/).filter(Boolean);
      if (!words.length) return groups;
      const has = (x) => { const all = plain([x.label, x.sub, x.find, x.id].filter(Boolean).join(' ')); return words.every((w) => all.includes(w)); };
      return groups.filter((g) => !g.again).map((g) => ({ ...g, items: g.items.filter(has) })).filter((g) => g.items.length); // what is listed a second time is found once
    }
    /** Which item Enter takes: while nothing is typed the one chosen now, else the first that has it in its name. */
    function firstOf(items, query, value) {
      const q = plain(query).trim();
      const at = q ? items.findIndex((x) => plain(x.label).includes(q)) : items.findIndex((x) => x.id === value);
      return Math.max(0, at);
    }

    /** A list to search and choose from. `at`: where it opens, in pixels on the page, with `over` the upper edge of what it belongs to. */
    function PickMenu({ at, className, groups, value, ask, none, onPick, onClose }) {
      const [query, setQuery] = useState('');
      const [active, setActive] = useState(null);
      const [place, setPlace] = useState(at);
      const ref = useRef(null);
      const id = useRef(`dic-${uid()}`).current;
      const shown = matching(groups, query);
      const items = shown.flatMap((g) => g.items);
      const on = active == null ? firstOf(items, query, value) : Math.min(active, items.length - 1);
      const stop = (e) => e.stopPropagation();
      // Kept inside the page: above what it belongs to when there is no room below.
      useLayoutEffect(() => {
        const el = ref.current;
        const room = el && el.offsetParent;
        if (!room) return undefined;
        const put = () => {
          const [w, tall] = [el.offsetWidth, el.offsetHeight];
          const above = at.over != null && at.top + tall > room.clientHeight - 8 && at.over - tall >= 8;
          setPlace({ left: Math.max(8, Math.min(at.left, room.clientWidth - w - 8)), top: Math.max(8, Math.min(above ? at.over - tall : at.top, room.clientHeight - tall - 8)) });
        };
        put();
        const sized = new ResizeObserver(put);
        sized.observe(room);
        return () => sized.disconnect();
      }, [at.left, at.top]);
      useLayoutEffect(() => { ref.current.querySelector('input').focus({ preventScroll: true }); }, []);
      // Only the list scrolls: scrollIntoView would also move the page behind it.
      useLayoutEffect(() => {
        const list = ref.current && ref.current.querySelector('.dic-pick-list');
        const el = list && list.querySelector('.dic-now');
        if (!el) return;
        const [a, b] = [list.getBoundingClientRect(), el.getBoundingClientRect()];
        if (active == null) list.scrollTop = on ? list.scrollTop + b.top - a.top - (a.height - b.height) / 2 : 0;
        else list.scrollTop += Math.min(0, b.top - a.top - 26) + Math.max(0, b.bottom - a.bottom);
      }, [on, query]);
      const key = (e) => {
        e.stopPropagation();
        if (composing(e)) return;
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (step) { if (items.length) setActive((on + step + items.length) % items.length); } else if (e.key === 'Enter') { if (items[on]) onPick(items[on].id); } else if (e.key === 'Escape' || e.key === 'Tab') onClose(); else return;
        e.preventDefault();
      };
      let i = -1;
      return h('div', { ref, className: `dic-menu dic-pick-menu ${className || ''}`, style: { left: place.left, top: place.top }, onPointerDown: stop, onDoubleClick: stop, onKeyDown: key, onMouseDown: (e) => { if (!e.target.closest('input')) e.preventDefault(); } }, // typing goes on after a click beside the choices
        h('div', { className: 'dic-find' }, ICONS.search(14), h('input', {
          value: query, placeholder: ask, 'aria-label': ask, role: 'combobox', 'aria-expanded': true, 'aria-controls': id, 'aria-activedescendant': items[on] ? `${id}-${on}` : undefined, autoComplete: 'off', spellCheck: false,
          onChange: (e) => { setQuery(e.target.value); setActive(null); },
        })),
        h('div', { id, role: 'listbox', className: 'dic-pick-list', 'aria-label': ask },
          items.length ? shown.map((g) => h('div', { key: g.id, role: 'group', 'aria-label': g.title, className: 'dic-menu-group' },
            g.title ? h('div', { className: 'dic-menu-title' }, g.title) : null,
            g.items.map((x) => {
              i += 1;
              const chosen = value !== undefined && x.id === value;
              return h('button', { key: x.id, id: `${id}-${i}`, type: 'button', role: 'option', tabIndex: -1, 'aria-selected': chosen, 'data-item': x.id, className: 'dic-menu-item' + (i === on ? ' dic-now' : '') + (chosen ? ' dic-chosen' : ''), onClick: () => onPick(x.id) },
                x.icon || null, h('span', null, x.label, x.sub ? h('small', null, x.sub) : null));
            }))) : h('div', { className: 'dic-out-empty' }, none)));
    }

    /** The modules, or with `accepts` only those with an input that this type can be linked to. Found by their names in either language. */
    const modulesFor = (accepts) => GROUPS.map(([group, types]) => [group, types.filter((type) => !accepts || portFor({ type }, accepts))]).filter(([, types]) => types.length);
    function ModuleMenu({ at, accepts, t, onPick, onClose }) {
      const groups = modulesFor(accepts).map(([group, types]) => ({
        id: group, title: t('group.' + group),
        items: types.map((type) => ({
          id: type, label: t('mod.' + type), sub: t('desc.' + type), find: `${DICTS.zh['mod.' + type]} ${DICTS.en['mod.' + type]}`,
          icon: h('span', { className: 'dic-head-icon', style: { background: MODULES[type].color } }, iconFor(type)(13)),
        })),
      }));
      return h(PickMenu, { at, className: 'dic-menu-modules', groups, ask: t(accepts ? 'linkTo' : 'searchModules'), none: t('noModules'), onPick, onClose });
    }

    function CanvasPage({ t, store, modelStore, toastStore, engine }) {
      const doc = useSyncExternalStore(store.subscribe, () => store.get());
      const models = useSyncExternalStore(modelStore.subscribe, () => modelStore.get());
      const toast = useSyncExternalStore(toastStore.subscribe, () => toastStore.get());
      const runState = useSyncExternalStore(engine.runState.subscribe, () => engine.runState.get());
      const ask = useSyncExternalStore(engine.confirm.subscribe, () => engine.confirm.get());
      const folds = useSyncExternalStore(engine.folds.subscribe, () => engine.folds.get());
      const setDoc = store.set.bind(store);
      const [selection, setSelection] = useState(NOTHING);
      const [editing, setEditing] = useState(null);
      const [linkDraft, setLinkDraft] = useState(null);
      const [panning, setPanning] = useState(false);
      const [box, setBox] = useState(null);
      const [menu, setMenu] = useState(null);
      const rootRef = useRef(null);
      const dragRef = useRef(null);
      const onMenu = useRef(false);

      useEffect(() => { engine.loadModels(false); }, [engine]);
      // Left open, the run menu would come back when the run ends and take the focus from whatever is being typed.
      useEffect(() => { if (runState.running) setMenu((m) => (m && m.run ? null : m)); }, [runState.running]);

      const toWorld = (cx, cy) => {
        const r = rootRef.current.getBoundingClientRect();
        const v = store.get().view;
        return { x: (cx - r.left - v.x) / v.scale, y: (cy - r.top - v.y) / v.scale };
      };

      const zoomAt = useCallback((sx, sy, factor) => {
        store.set((d) => {
          const v = d.view;
          const s = clampScale(v.scale * factor);
          const k = s / v.scale;
          return { ...d, view: { scale: s, x: sx - (sx - v.x) * k, y: sy - (sy - v.y) * k } };
        });
      }, [store]);

      useEffect(() => {
        const el = rootRef.current;
        if (!el) return undefined;
        const onWheel = (e) => {
          const zoom = e.ctrlKey || e.metaKey;
          if (zoom && e.target instanceof Element && e.target.closest('.dic-menu')) { e.preventDefault(); return; }
          if (el.querySelector('.dic-menu-choose') && !(e.target instanceof Element && e.target.closest('.dic-menu'))) { // it would stay behind while its node moves
            el.focus({ preventScroll: true });
            setMenu((m) => (m && m.choose ? null : m));
          }
          if (!zoom && e.target instanceof Element) {
            if (e.target.closest('.dic-menu,.dic-veil')) return;
            let s = e.target.closest('textarea,.dic-scroll,select');
            while (s) {
              if (s.scrollHeight > s.clientHeight + 1) return;
              s = s.parentElement && s.parentElement.closest('.dic-scroll');
            }
          }
          e.preventDefault();
          const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
          const r = el.getBoundingClientRect();
          if (zoom) {
            zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * unit * 0.01));
          } else {
            const dx = (e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX) * unit;
            const dy = (e.shiftKey && e.deltaX === 0 ? 0 : e.deltaY) * unit;
            store.set((d) => ({ ...d, view: { ...d.view, x: d.view.x - dx, y: d.view.y - dy } }));
          }
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
      }, [zoomAt, store]);

      const topZ = () => store.get().notes.reduce((m, n) => Math.max(m, n.z || 1), 0);

      const selected = selection.ids.filter((id) => doc.notes.some((n) => n.id === id));
      const select = (ids) => setSelection({ ids, edge: null });
      const capture = (e) => { try { rootRef.current.setPointerCapture(e.pointerId); } catch (_) { /* pointer gone */ } };
      /** Let go of text marked inside a node, or it would be what ⌘C copies. */
      const unmark = () => {
        const marked = window.getSelection();
        if (marked && !marked.isCollapsed) marked.removeAllRanges();
      };
      /** Keyboard focus to the canvas. */
      const focusRoot = () => {
        if (!rootRef.current) return;
        rootRef.current.focus({ preventScroll: true });
        unmark();
      };
      const libraryOpen = () => !!rootRef.current.parentElement.querySelector('.dic-lib');
      // A canvas that has just been opened gets the keyboard, so that ⌘V works right after choosing its tab.
      useEffect(() => {
        const el = document.activeElement;
        if (libraryOpen() || (el && (el.isContentEditable || el.matches('textarea,input,select')))) return;
        rootRef.current.focus({ preventScroll: true });
      }, []);
      useEffect(() => () => engine.history.compose(false), [engine]); // closed in the middle of composing

      const removeNodes = (ids) => {
        engine.history.edit((d) => ({ ...d, notes: d.notes.filter((n) => !ids.includes(n.id)), edges: d.edges.filter((e) => !ids.includes(e.from) && !ids.includes(e.to)) }));
        setSelection(NOTHING);
        setEditing(null);
        focusRoot(); // the button that was clicked is gone, and undo needs the keyboard here
      };
      const removeEdge = (id) => {
        engine.history.edit((d) => ({ ...d, edges: d.edges.filter((e) => e.id !== id) }));
        setSelection(NOTHING);
      };

      /** What is in view, in canvas coordinates. */
      const viewport = () => {
        const el = rootRef.current;
        const v = store.get().view;
        return { left: -v.x / v.scale, top: -v.y / v.scale, right: (el.clientWidth - v.x) / v.scale, bottom: (el.clientHeight - v.y) / v.scale };
      };
      const inView = (notes) => { const view = viewport(); return notes.some((n) => touches(boundsOf([n]), view)); };
      /** Move the view when none of these nodes can be seen. */
      const reveal = (notes) => {
        const el = rootRef.current;
        const centre = (at) => setDoc((d) => ({ ...d, view: { ...d.view, x: el.clientWidth / 2 - ((at.left + at.right) / 2) * d.view.scale, y: el.clientHeight / 2 - ((at.top + at.bottom) / 2) * d.view.scale } }));
        if (!notes.length || inView(notes)) return;
        centre(boundsOf(notes));
        if (!inView(notes)) centre(boundsOf([notes[0]])); // far apart, with nothing in the middle
      };
      /** Add copied nodes next to the originals, or in the middle of the view when those are elsewhere. */
      const insert = (copied) => {
        const { notes } = store.get();
        const from = boundsOf(copied.notes);
        const view = viewport();
        let [dx, dy] = [32, 32];
        if (!inView(copied.notes.map((n) => ({ ...n, x: n.x + dx, y: n.y + dy })))) {
          dx = Math.round((view.left + view.right - from.left - from.right) / 2);
          dy = Math.round((view.top + view.bottom - from.top - from.bottom) / 2);
        }
        const [first] = copied.notes;
        while (notes.some((n) => n.x === first.x + dx && n.y === first.y + dy)) { dx += 32; dy += 32; }
        const z = topZ() + 1;
        const added = copied.notes.map((n, i) => ({ ...n, x: n.x + dx, y: n.y + dy, z: z + i }));
        engine.history.edit((d) => ({ ...d, notes: [...d.notes, ...added], edges: [...d.edges, ...copied.edges] }));
        setEditing(null);
        select(added.map((n) => n.id));
        focusRoot();
        reveal(added);
      };
      const duplicate = (ids) => { const copied = readNodes(copyNodes(store.get(), ids)); if (copied) insert(copied); };

      /** Undo or redo. From a text field only that node's own text and settings are concerned. */
      const travel = (go, field) => {
        const before = field && field.value;
        const made = go(field ? (field.closest('.dic-node') || { dataset: {} }).dataset.id || 'none' : undefined);
        if (!made) return;
        setMenu(null);
        if (field) {
          // The caret stays where the text changed instead of jumping to the end.
          setTimeout(() => {
            const now = field.value;
            if (!field.isConnected || now === before || !/^(textarea|text)$/.test(field.type)) return;
            let same = 0;
            while (same < Math.min(now.length, before.length) && now[now.length - 1 - same] === before[before.length - 1 - same]) same += 1;
            field.setSelectionRange(now.length - same, now.length - same);
          }, 0);
          return;
        }
        setEditing(null);
        select(made.ids);
        focusRoot();
        reveal(store.get().notes.filter((n) => (made.ids.length ? made.ids : made.near).includes(n.id)));
      };

      /** With a `link`, the node is put where that was let go, and linked to it. Both are one step to undo. */
      const addNodeAt = (type, wx, wy, link) => {
        const [w, hh] = MODULES[type].size;
        const group = {};
        const port = link && portFor({ type }, link.type);
        const node = { id: uid(), type, x: Math.round(wx - w / 2), y: Math.round(wy - 30), w, h: hh, z: topZ() + 1, status: 'idle', outputs: {} };
        if (type === 'note') { node.text = ''; node.color = COLORS[0]; } else {
          node.params = { ...(DEFAULT_PARAMS[type] || {}) };
          const modelSpec = (MODULES[type].params || []).find((s) => s.kind === 'model');
          if (modelSpec) node.params.model = engine.defaultModel(engine.listFor(modelSpec, node.params));
        }
        if (port) {
          const end = inPortPos({ x: 0, y: 0 }, inputsOf(node).findIndex((p) => p.id === port.id));
          Object.assign(node, { x: Math.round(wx - end.x), y: Math.round(wy - end.y) });
        }
        engine.history.edit((d) => ({ ...d, notes: [...d.notes, node] }), group);
        if (port) engine.connect(link.id, link.port, node.id, port.id, group);
        select([node.id]);
        setEditing(type === 'note' ? node.id : null);
        setMenu(null);
        focusRoot();
      };
      const addNodeCenter = (type) => {
        const el = rootRef.current;
        const v = store.get().view;
        const jitter = (Math.random() - 0.5) * 80;
        addNodeAt(type, (el.clientWidth / 2 - v.x) / v.scale + jitter, (el.clientHeight / 3 - v.y) / v.scale + jitter);
      };

      const fit = () => {
        const el = rootRef.current;
        const notes = store.get().notes;
        if (!notes.length) { setDoc((d) => ({ ...d, view: { x: 80, y: 80, scale: 1 } })); return; }
        const bar = el.querySelector('.dic-toolbar');
        setDoc((d) => ({ ...d, view: viewOf(boundsOf(notes), el.clientWidth, el.clientHeight, { top: bar.offsetTop + bar.offsetHeight + 56, left: 32, right: 32, bottom: 48 }) }));
      };

      const onRootPointerDown = (e) => {
        const empty = e.target === rootRef.current || (e.shiftKey && e.target instanceof Element && !!e.target.closest('.dic-edges'));
        if (e.button === 1 || (e.button === 0 && empty)) {
          const boxing = e.button === 0 && e.shiftKey;
          if (e.button === 0) { if (!boxing) setSelection(NOTHING); setEditing(null); setMenu(null); } else setMenu((m) => (m && m.choose ? null : m));
          focusRoot();
          e.preventDefault();
          const v = store.get().view;
          dragRef.current = boxing
            ? { type: 'box', sx: e.clientX, sy: e.clientY, start: toWorld(e.clientX, e.clientY), kept: selected }
            : { type: 'pan', sx: e.clientX, sy: e.clientY, ox: v.x, oy: v.y };
          if (!boxing) setPanning(true);
          capture(e);
        }
      };

      const onNodePointerDown = (e, node) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        const on = (what) => e.target instanceof Element && !!e.target.closest(what);
        if (!on('.dic-choose')) setMenu(null); // the click opens its list, or closes it
        if (editing === node.id) return;
        const adding = e.shiftKey && !on(CONTROLS);
        if (editing) setEditing(null);
        const had = selected.includes(node.id);
        if (!had) unmark();
        const ids = had && (adding || !on(INTERACTIVE)) ? selected : adding ? [...selected, node.id] : [node.id];
        select(ids);
        if ((node.z || 1) < topZ()) engine.update(node.id, { z: topZ() + 1 });
        if (on('.dic-grip')) focusRoot(); // like any other drag, so that undo takes back the move and not what was typed before
        if (!adding && on(INTERACTIVE)) return;
        focusRoot();
        // Which nodes stay selected when this turns out to be a click: with Shift the node is taken out again, without it only the node is left.
        const clicked = !had ? null : adding ? ids.filter((id) => id !== node.id) : [node.id];
        const at = new Map(store.get().notes.filter((n) => ids.includes(n.id)).map((n) => [n.id, n]));
        dragRef.current = { type: 'move', sx: e.clientX, sy: e.clientY, at, clicked, start: toWorld(e.clientX, e.clientY) };
        capture(e);
      };
      const onResizePointerDown = (e, node) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        select([node.id]);
        focusRoot();
        dragRef.current = { type: 'resize', id: node.id, sx: e.clientX, sy: e.clientY, start: toWorld(e.clientX, e.clientY), ow: node.w, oh: node.h };
        capture(e);
      };

      /** Dragging an output starts a link; dragging a connected input picks its link back up. */
      const onPortDown = (e, node, side, port, index) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        setMenu(null);
        focusRoot();
        let from = { id: node.id, port: port.id, index, type: flowType(store.get(), node, port.id) };
        let picked = null;
        if (side === 'in') {
          const d = store.get();
          picked = [...d.edges].reverse().find((x) => x.to === node.id && x.toPort === port.id);
          if (!picked) return;
          const src = d.notes.find((n) => n.id === picked.from);
          const outs = src ? outputsOf(src) : [];
          const idx = outs.findIndex((p) => p.id === picked.fromPort);
          if (!src || idx < 0) return;
          from = { id: src.id, port: picked.fromPort, index: idx, type: flowType(d, src, picked.fromPort) };
        }
        dragRef.current = { type: 'link', from, picked, sx: e.clientX, sy: e.clientY };
        capture(e);
      };

      const onPointerMove = (e) => {
        const drag = dragRef.current;
        if (!drag) return;
        if (drag.type === 'pan') {
          const x = drag.ox + e.clientX - drag.sx;
          const y = drag.oy + e.clientY - drag.sy;
          setDoc((d) => ({ ...d, view: { ...d.view, x, y } }));
          return;
        }
        if (!drag.moved) {
          if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < DRAG_START) return;
          drag.moved = true;
          if (drag.picked) engine.history.edit((d) => ({ ...d, edges: d.edges.filter((x) => x.id !== drag.picked.id) }), drag);
        }
        const p = toWorld(e.clientX, e.clientY);
        // The drag itself is the group, so however long it takes it is undone as one step.
        if (drag.type === 'move') {
          const [dx, dy] = [p.x - drag.start.x, p.y - drag.start.y];
          engine.history.edit((d) => ({ ...d, notes: d.notes.map((n) => { const o = drag.at.get(n.id); return o ? { ...n, x: Math.round(o.x + dx), y: Math.round(o.y + dy) } : n; }) }), drag);
        } else if (drag.type === 'resize') {
          engine.edit(drag.id, { w: Math.max(200, Math.round(drag.ow + p.x - drag.start.x)), h: Math.max(120, Math.round(drag.oh + p.y - drag.start.y)) }, drag);
        } else if (drag.type === 'link') {
          setLinkDraft({ from: drag.from, x: p.x, y: p.y });
        } else if (drag.type === 'box') {
          const area = { left: Math.min(p.x, drag.start.x), top: Math.min(p.y, drag.start.y), right: Math.max(p.x, drag.start.x), bottom: Math.max(p.y, drag.start.y) };
          setBox(area);
          select([...new Set([...drag.kept, ...store.get().notes.filter((n) => touches(boundsOf([n]), area)).map((n) => n.id)])]);
        }
      };

      const onPointerUp = (e) => {
        const drag = dragRef.current;
        dragRef.current = null;
        setPanning(false);
        setBox(null);
        if (drag && drag.type === 'move' && !drag.moved && drag.clicked) select(drag.clicked);
        if (!drag || drag.type !== 'link' || !drag.moved) return;
        setLinkDraft(null);
        if (e.type === 'pointercancel') return;
        const p = toWorld(e.clientX, e.clientY);
        const notes = store.get().notes;
        const radius = 16 / Math.min(1, store.get().view.scale);
        let best = null;
        for (const n of notes) {
          if (n.id === drag.from.id) continue;
          inputsOf(n).forEach((port, i) => {
            const pos = inPortPos(n, i);
            const dist = Math.hypot(pos.x - p.x, pos.y - p.y);
            if (dist < radius && (!best || dist < best.dist)) best = { node: n, port, dist };
          });
        }
        if (!best) {
          const target = [...notes].sort((a, b) => (b.z || 1) - (a.z || 1))
            .find((n) => n.id !== drag.from.id && p.x >= n.x && p.x <= n.x + n.w && p.y >= n.y && p.y <= n.y + n.h);
          if (target) {
            const edges = store.get().edges;
            const port = portFor(target, drag.from.type, (id) => edges.some((x) => x.to === target.id && x.toPort === id));
            if (port) best = { node: target, port };
            else if (inputsOf(target).length) engine.toast(tf(t, 'badLink', { from: t('type.' + drag.from.type), to: [...new Set(inputsOf(target).map((x) => t('type.' + x.type)))].join(' / ') }));
          }
        }
        const { picked } = drag;
        if (!best) {
          // A new link let go over nothing: choose what it should lead to. One that was picked up has been removed.
          const under = document.elementFromPoint(e.clientX, e.clientY);
          if (!picked && under && (under === rootRef.current || under.closest('.dic-edges')) && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 24 && modulesFor(drag.from.type).length) {
            const r = rootRef.current.getBoundingClientRect();
            setMenu({ link: drag.from, sx: e.clientX - r.left, sy: e.clientY - r.top, wx: p.x, wy: p.y });
          }
          return;
        }
        if (picked && picked.to === best.node.id && picked.toPort === best.port.id) engine.history.cancel(drag); // put back where it was
        else engine.connect(drag.from.id, drag.from.port, best.node.id, best.port.id, drag);
      };

      // The first click of two may take away the button or the list it was on, and the second then lands on what was behind.
      const onClickCapture = (e) => { if (e.detail === 1) onMenu.current = e.target instanceof Element && !!e.target.closest('.dic-menu,.dic-node-bar'); };
      const onDoubleClick = (e) => {
        if (onMenu.current) return;
        if (e.target !== rootRef.current || e.shiftKey) return;
        // The canvas holds the pointer while a button is down, so a double click on a node arrives here as well.
        const under = document.elementFromPoint(e.clientX, e.clientY);
        const on = under && under.closest('.dic-node');
        if (on) {
          const node = store.get().notes.find((n) => n.id === on.dataset.id);
          if (node && (typeOf(node) === 'note' || under.closest('.dic-head')) && !under.closest(`${CONTROLS},.dic-resize`)) { select([node.id]); setEditing(node.id); }
          return;
        }
        const r = rootRef.current.getBoundingClientRect();
        const p = toWorld(e.clientX, e.clientY);
        setMenu({ sx: e.clientX - r.left, sy: e.clientY - r.top, wx: p.x, wy: p.y });
      };

      const onKeyDown = (e) => {
        if (editing) return;
        if (e.target instanceof Element && e.target.closest('textarea,select,input')) return;
        if (e.target instanceof Element && e.key !== 'Escape' && e.target.closest('.dic-menu')) return; // the menu item has the key
        if (e.target instanceof Element && e.key === 'Enter' && e.target.closest('button')) return;
        if ((e.key === 'Delete' || e.key === 'Backspace') && e.target instanceof Element && e.target.closest('.dic-choose')) return; // meant for the choice
        if ((e.key === 'Delete' || e.key === 'Backspace') && (selected.length || selection.edge)) {
          e.preventDefault();
          if (selected.length) removeNodes(selected); else removeEdge(selection.edge);
        } else if (e.key === 'Escape') {
          setSelection(NOTHING);
          setMenu(null);
        } else if (e.key === 'Enter' && selected.length === 1) {
          const node = store.get().notes.find((n) => n.id === selected[0]);
          if (node && typeOf(node) === 'note') { e.preventDefault(); setEditing(node.id); }
        }
      };

      // Shortcuts are heard on the document: after a button or a field goes away the focus is on the page, and the copy events of the browser start there.
      const keysRef = useRef(null);
      keysRef.current = {
        /** The element that has the keyboard, when that is this canvas or nothing in particular. */
        target() {
          const el = document.activeElement;
          const root = rootRef.current;
          if (!root || ask || !root.getClientRects().length) return null;
          if (el && root.contains(el)) return el;
          if (libraryOpen()) return null; // the library covers the canvas
          return !el || el === document.body || el.closest('.dic-tabs button') ? root : null;
        },
        down(e) {
          if (!(e.metaKey || e.ctrlKey) || e.altKey || e.isComposing) return;
          const el = this.target();
          if (!el) return;
          const field = el.matches('textarea,input') ? el : null;
          if (field && field.closest('.dic-menu')) return; // what is typed to search is not part of the canvas
          const key = e.key.toLowerCase();
          const does = key === 'z' ? () => travel(e.shiftKey ? engine.redo : engine.undo, field)
            : key === 'y' && !IS_MAC && !e.shiftKey ? () => travel(engine.redo, field)
              : field || e.shiftKey ? null
                : key === 'd' ? () => { if (!e.repeat && selected.length) duplicate(selected); }
                  : key === 'a' ? () => { select(store.get().notes.map((n) => n.id)); focusRoot(); } : null;
          if (!does) return;
          e.preventDefault();
          e.stopPropagation();
          if (!dragRef.current) does();
        },
        clip(e) {
          const el = this.target();
          if (!el || el.matches('textarea,input') || dragRef.current) return;
          if (e.type === 'paste') {
            const copied = readNodes(e.clipboardData.getData('text/plain'));
            if (!copied) return;
            e.preventDefault();
            insert(copied);
            return;
          }
          const marked = window.getSelection();
          if (!selected.length || (marked && !marked.isCollapsed)) return;
          e.clipboardData.setData('text/plain', JSON.stringify(copyNodes(store.get(), selected)));
          e.preventDefault();
          engine.toast(tf(t, 'copiedN', { n: selected.length }));
          if (e.type === 'cut') removeNodes(selected);
        },
      };
      useEffect(() => {
        const down = (e) => keysRef.current.down(e);
        const clip = (e) => keysRef.current.clip(e);
        document.addEventListener('keydown', down, true);
        for (const type of ['copy', 'cut', 'paste']) document.addEventListener(type, clip);
        return () => {
          document.removeEventListener('keydown', down, true);
          for (const type of ['copy', 'cut', 'paste']) document.removeEventListener(type, clip);
        };
      }, []);

      const zoomBy = (factor) => {
        const el = rootRef.current;
        zoomAt(el.clientWidth / 2, el.clientHeight / 2, factor);
      };

      const { view, notes, edges } = doc;
      const byId = new Map(notes.map((n) => [n.id, n]));
      const connected = new Set();
      for (const ed of edges) { connected.add(`${ed.from}:out:${ed.fromPort}`); connected.add(`${ed.to}:in:${ed.toPort}`); }

      const curve = (p1, p2) => {
        const dx = Math.max(40, Math.abs(p2.x - p1.x) * 0.5);
        return `M${p1.x},${p1.y} C${p1.x + dx},${p1.y} ${p2.x - dx},${p2.y} ${p2.x},${p2.y}`;
      };

      const edgeEls = edges.map((ed) => {
        const a = byId.get(ed.from);
        const b = byId.get(ed.to);
        if (!a || !b) return null;
        const outs = outputsOf(a);
        const oi = outs.findIndex((p) => p.id === ed.fromPort);
        const ii = inputsOf(b).findIndex((p) => p.id === ed.toPort);
        if (oi < 0 || ii < 0) return null;
        const d = curve(outPortPos(a, oi), inPortPos(b, ii));
        const sel = selection.edge === ed.id;
        const value = a.outputs && a.outputs[ed.fromPort];
        const off = isSkip(value);
        const live = a.status === 'running' || b.status === 'running';
        const [type, wants] = [flowType(doc, a, ed.fromPort), inputsOf(b)[ii].type];
        const bad = !compatible(type, wants);
        return h('g', { key: ed.id },
          h('path', {
            className: 'dic-edge-hit', d,
            onPointerDown: (e) => { if (e.button !== 0 || e.shiftKey) return; e.stopPropagation(); focusRoot(); setEditing(null); setMenu(null); setSelection({ ids: [], edge: ed.id }); },
          }, bad ? h('title', null, tf(t, 'badLink', { from: t('type.' + type), to: t('type.' + wants) })) : null),
          h('path', { className: 'dic-edge' + (sel ? ' dic-sel' : '') + (off ? ' dic-off' : '') + (live && !off ? ' dic-live' : '') + (bad ? ' dic-bad' : ''), d, stroke: TYPE_COLORS[type] }));
      });

      let draftEl = null;
      const draft = linkDraft || (menu && menu.link ? { from: menu.link, x: menu.wx, y: menu.wy } : null); // it stays while choosing what it should lead to
      if (draft) {
        const a = byId.get(draft.from.id);
        if (a) draftEl = h('path', { className: 'dic-edge dic-live', d: curve(outPortPos(a, draft.from.index), draft), stroke: TYPE_COLORS[draft.from.type] });
      }

      const gridSize = GRID * view.scale;
      const stopBubble = (e) => e.stopPropagation();
      const running = runState.running;
      const common = {
        t, models, engine, connected, running, folds,
        onChoose: (button, id, key) => {
          if (menu && menu.choose && menu.choose.id === id && menu.choose.key === key) { closeMenu(); return; }
          const [r, b] = [rootRef.current.getBoundingClientRect(), button.getBoundingClientRect()];
          setMenu({ choose: { id, key }, at: { left: b.left - r.left, top: b.bottom - r.top + 4, over: b.top - r.top - 4 } });
        },
        onPointerDownBody: onNodePointerDown,
        onPointerDownResize: onResizePointerDown,
        onPortDown,
        onDelete: (id) => removeNodes([id]),
        onEdit: (id) => { select([id]); setEditing(id); },
        onEndEdit: (byKey) => { setEditing(null); if (byKey) focusRoot(); },
      };

      const stands = standing(doc);
      const todo = summary(doc);
      const nodeOf = new Map(notes.map((n) => [n.id, n]));
      const linksOf = (id, port) => linksInto(doc, id, port).filter((e) => nodeOf.has(e.from)).map((e) => ({ e, up: nodeOf.get(e.from), value: valueFrom(nodeOf.get(e.from), e.fromPort) }));
      const steps = engine.history.can();
      const choosing = menu && menu.choose && byId.get(menu.choose.id);
      const choices = choosing && (models.status === 'ready' || menu.choose.key === 'voice') ? choicesOf(choosing, menu.choose.key, models, engine, t) : null;
      /** Close a menu and give the keyboard back to where it was opened from. */
      const closeMenu = () => {
        const button = menu && menu.choose && rootRef.current.querySelector(`[data-id="${menu.choose.id}"] [data-param="${menu.choose.key}"]`);
        setMenu(null);
        if (button) button.focus({ preventScroll: true }); else focusRoot();
      };
      const barAt = (at, min, side, size) => Math.round(Math.max(min, Math.min(at, (rootRef.current ? rootRef.current[side] : 0) - size)));
      const many = selected.length > 1 && !box ? boundsOf(notes.filter((n) => selected.includes(n.id))) : null;

      return h('div', {
        ref: rootRef,
        className: 'dic-root' + (panning ? ' dic-panning' : ''),
        tabIndex: 0,
        role: 'application',
        'aria-label': t('panel'),
        style: gridSize >= 6 ? {
          backgroundImage: 'radial-gradient(circle, var(--dsw-alias-border-l2) 1px, transparent 1.2px)',
          backgroundSize: `${gridSize}px ${gridSize}px`,
          backgroundPosition: `${view.x}px ${view.y}px`,
        } : undefined,
        onPointerDown: onRootPointerDown,
        onPointerMove,
        onPointerUp,
        onPointerCancel: onPointerUp,
        onDoubleClick, onClickCapture,
        onKeyDown,
        onCompositionStart: () => engine.history.compose(true),
        onCompositionEnd: () => engine.history.compose(false),
        onMouseDown: (e) => { if (e.shiftKey && !e.target.closest('textarea,input,select')) e.preventDefault(); }, // Shift selects nodes here, not text
      },
      h('div', { className: 'dic-world', style: { transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` } },
        h('svg', { className: 'dic-edges' }, edgeEls, draftEl),
        notes.map((node) => h(typeOf(node) === 'note' ? NoteNode : ModuleNode, {
          key: node.id, node, ...common, linksOf, stand: stands.get(node.id).state, wrong: stands.get(node.id).badly && saysWrong(node, stands.get(node.id).wrong, t),
          passing: typeOf(node) === 'condition' ? flowType(doc, node, 'true') : undefined,
          selected: selected.includes(node.id), alone: selected.length === 1 && selected[0] === node.id,
          editing: editing === node.id, choosing: !!(menu && menu.choose && menu.choose.id === node.id),
        })),
        box ? h('div', { className: 'dic-box', style: { left: box.left, top: box.top, width: box.right - box.left, height: box.bottom - box.top, borderWidth: 1 / view.scale, zIndex: topZ() + 1 } }) : null),
      // Not part of the canvas, so that it keeps its size and never ends up behind the toolbar or out of view.
      many ? h('div', { className: 'dic-node-bar dic-many', style: { left: barAt(view.x + many.left * view.scale, 12, 'clientWidth', 190), top: barAt(view.y + many.top * view.scale - 42, 58, 'clientHeight', 70) }, onPointerDown: stopBubble, onDoubleClick: stopBubble },
        h('span', null, tf(t, 'selectedN', { n: selected.length })),
        h('button', { type: 'button', className: 'dic-icon-btn', title: `${t('duplicateNodes')} ${keyHint('Mod+D')}`, 'aria-label': t('duplicateNodes'), onClick: () => duplicate(selected) }, ICONS.copy(15)),
        h('button', { type: 'button', className: 'dic-icon-btn dic-danger', title: t('deleteNode'), 'aria-label': t('deleteNode'), onClick: () => removeNodes(selected) }, ICONS.trash(15))) : null,
      menu && menu.run && !running ? h('div', { className: 'dic-menu dic-menu-run', role: 'menu', style: { left: 12, top: 56 }, onPointerDown: stopBubble, onDoubleClick: stopBubble, onWheel: stopBubble },
        h('button', {
          type: 'button', role: 'menuitem', className: 'dic-menu-item', autoFocus: true,
          onClick: () => { setMenu(null); focusRoot(); engine.askAll(); },
        }, ICONS.again(15), h('span', null, t('rerunAll'), h('small', null, t('rerunAllHint'))))) : null,
      menu && menu.sx != null ? h(ModuleMenu, { key: `${menu.sx} ${menu.sy}`, at: { left: menu.sx, top: menu.sy }, accepts: menu.link && menu.link.type, t, onClose: closeMenu, onPick: (type) => (menu.wx == null ? addNodeCenter(type) : addNodeAt(type, menu.wx, menu.wy, menu.link)) }) : null,
      choices ? h(PickMenu, { key: `${menu.choose.id} ${menu.choose.key}`, at: menu.at, className: 'dic-menu-choose', ...choices, none: t('noChoices'), onClose: closeMenu, onPick: (id) => { choices.pick(id); closeMenu(); } }) : null,
      menu && menu.help ? h('div', { className: 'dic-menu dic-help', role: 'note', onPointerDown: stopBubble, onDoubleClick: stopBubble }, h('dl', null, t('hint').split('\n').map((line) => {
        const [what, how] = line.split('|');
        return h('div', { key: line }, h('dt', null, what), h('dd', null, how));
      }))) : null,
      h('div', { className: 'dic-toolbar', onPointerDown: (e) => { stopBubble(e); if (menu && menu.choose) setMenu(null); }, onDoubleClick: stopBubble },
        // One button that turns into Stop, so that it keeps the keyboard focus.
        h('div', { className: 'dic-split' },
          h('button', {
            type: 'button', className: 'dic-btn dic-run' + (running ? ' dic-stopping' : todo.pending ? '' : ' dic-quiet'),
            onClick: (e) => {
              if (e.detail > 1) return; // the second half of a double click must not stop what the first half started
              if (running) engine.stop(); else { setMenu(null); engine.askChanged(); }
            },
          },
          running ? ICONS.stop(13) : ICONS.play(13),
          running ? t('stopAll') : !todo.ran ? t('runAll') : todo.pending ? tf(t, 'runChangedN', { n: todo.pending }) : t('runChanged')),
          running ? null : h('button', {
            type: 'button', className: 'dic-btn dic-run dic-caret' + (todo.pending ? '' : ' dic-quiet'), title: t('moreRun'), 'aria-label': t('moreRun'), 'aria-haspopup': 'menu', 'aria-expanded': !!(menu && menu.run),
            onClick: () => setMenu(menu && menu.run ? null : { run: true }),
          }, ICONS.down(13))),
        h('button', { type: 'button', className: 'dic-btn', 'aria-haspopup': 'menu', 'aria-expanded': !!(menu && menu.sx != null && menu.wx == null), onClick: () => setMenu(menu && menu.sx != null && menu.wx == null ? null : { sx: 12, sy: 56 }) }, ICONS.plus(15), t('addModule')),
        h('span', { className: 'dic-sep' }),
        h('button', { type: 'button', className: 'dic-btn', disabled: !steps.undo, onClick: () => travel(engine.undo), title: `${t('undo')} ${keyHint('Mod+Z')}`, 'aria-label': t('undo') }, ICONS.undo(15)),
        h('button', { type: 'button', className: 'dic-btn', disabled: !steps.redo, onClick: () => travel(engine.redo), title: `${t('redo')} ${keyHint('Shift+Mod+Z')}`, 'aria-label': t('redo') }, ICONS.redo(15)),
        h('span', { className: 'dic-sep' }),
        h('button', { type: 'button', className: 'dic-btn', onClick: () => zoomBy(1 / 1.2), title: t('zoomOut'), 'aria-label': t('zoomOut') }, ICONS.minus(15)),
        h('button', { type: 'button', className: 'dic-btn dic-zoom', onClick: () => zoomBy(1 / store.get().view.scale), title: t('resetZoom') }, `${Math.round(view.scale * 100)}%`),
        h('button', { type: 'button', className: 'dic-btn', onClick: () => zoomBy(1.2), title: t('zoomIn'), 'aria-label': t('zoomIn') }, ICONS.plus(15)),
        h('button', { type: 'button', className: 'dic-btn', onClick: fit, title: t('fit'), 'aria-label': t('fit') }, ICONS.fit(15))),
      toast && toast.msg ? h('div', { className: 'dic-toast', role: 'status' }, toast.msg) : null,
      h('button', { type: 'button', className: 'dic-help-btn', title: t('help'), 'aria-label': t('help'), 'aria-expanded': !!(menu && menu.help), onPointerDown: stopBubble, onDoubleClick: stopBubble, onClick: () => setMenu(menu && menu.help ? null : { help: true }) }, '?'),
      ask ? h(ConfirmRun, { ask, engine, t }) : null);
    }

    // ------------------------------------------------------------ boards

    const TABS_KEY = 'dsh-infinite-canvas:tabs';
    const LEGACY_BOARDS_KEY = 'dsh-infinite-canvas:boards';
    const legacyBoardKey = (id) => `dsh-infinite-canvas:board:${id}`;
    const emptyDoc = () => ({ version: 2, notes: [], edges: [], view: { x: 80, y: 80, scale: 1 } });
    function normalizeDoc(d) {
      if (!d || !Array.isArray(d.notes)) return null;
      const m = migrate(d);
      return { ...withKeys({ ...m, notes: m.notes.map(dropForeignMedia) }), view: m.view && typeof m.view.scale === 'number' ? m.view : { x: 80, y: 80, scale: 1 } };
    }
    /** A node without what comes and goes while something runs, or `loose`: also without what lies on top of what. */
    const PASSING = ['running', 'queued', 'interrupted'];
    const lasting = ({ statusText, streaming, feedback, was, wasError, ...n }, loose) => JSON.stringify({ ...n, ...(PASSING.includes(n.status) ? { status: '', error: null } : {}), ...(loose ? { z: 0 } : {}) });
    /** What has become different between two states of a canvas: the ids of nodes, and whether links have. Where a window is looking does not count. */
    function changesIn(before, now, loose) {
      const old = new Map(before.notes.map((n) => [n.id, n]));
      const ids = [];
      for (const n of now.notes) {
        const was = old.get(n.id);
        old.delete(n.id);
        if (!was || (was !== n && lasting(was, loose) !== lasting(n, loose))) ids.push(n.id);
      }
      const links = before.edges !== now.edges && JSON.stringify(before.edges) !== JSON.stringify(now.edges);
      return { ids: [...ids, ...old.keys()], links, any: links || ids.length + old.size > 0 };
    }
    function removeKey(key) { try { window.localStorage.removeItem(key); } catch (_) { /* ignore */ } }

    async function boardApi(path, body, { text, leaving } = {}) {
      const payload = text === undefined ? (body === undefined ? undefined : JSON.stringify(body)) : text;
      const res = await fetch(API + path, payload === undefined ? undefined : {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-infinite-canvas': '1' }, body: payload,
        // Lets the last save outlive the page; browsers refuse this for bodies over 64 KB.
        keepalive: !!leaving && new Blob([payload]).size < 60000,
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(j.error || String(res.status)), { status: res.status, code: j.code });
      return j;
    }

    /** How long a video that was already under way when this window opened the canvas may stay unsaved: a window that started it, and is still open, saves it first. */
    const FETCHED = { wait: 45000 };

    /**
     * Saved canvases live on the Host (one JSON file each); this browser only
     * remembers which of them are open as tabs. Every loaded canvas keeps its
     * own store and engine, so a closed tab's workflow still runs to the end.
     */
    function createBoards(t, modelStore) {
      const instances = new Map();
      const running = createStore(() => ({}));
      const tabs = createStore(() => {
        const s = readJSON(TABS_KEY);
        return { open: (s && Array.isArray(s.open)) ? s.open : [], active: (s && s.active) || null };
      });
      const library = createStore(() => ({ status: 'loading', boards: [], dir: '' }));
      const saveTabs = () => writeJSON(TABS_KEY, tabs.get());
      /** A canvas put in the folder by hand may have no name yet. */
      const named = (b) => (b.name === undefined || b.name ? b : { ...b, name: b.hint || t('unnamedBoard') });
      const setMeta = (raw) => library.set((l) => {
        const meta = named(raw);
        const i = l.boards.findIndex((b) => b.id === meta.id);
        const boards = l.boards.slice();
        if (i >= 0) boards[i] = { ...boards[i], ...meta }; else boards.push(meta);
        return { ...l, boards };
      });

      const media = createStore(() => ({ status: 'loading', items: [] }));
      const importing = createStore(() => ({})); // busy, and then what came of it: the library that began it may be closed by then
      /** Which media the open canvases hold. Not all of it may be saved yet, and undo may bring back what they have no more. */
      const heldMedia = () => {
        const held = [...instances.values()].map((inst) => JSON.stringify(inst.store.get()) + inst.engine.history.held()).join('\n');
        const jobs = new Set([...held.matchAll(/"id":"([^"]+)"/g)].map((m) => `video-${m[1].replace(/[^\w.-]/g, '_')}.mp4`));
        return (name) => held.includes(name.replace(/^(film-\w+)\..*$/, '$1')) || jobs.has(name);
      };
      const download = (href, name) => { const a = document.createElement('a'); a.href = href; a.download = name; a.click(); };
      const trash = createStore(() => []);
      const loadTrash = async () => { try { trash.set((await boardApi('/trash')).boards || []); } catch (_) { /* the library itself reports a lost connection */ } };

      async function refresh() {
        loadTrash();
        try {
          const j = await boardApi('/boards');
          library.set({ status: 'ready', boards: (j.boards || []).map(named), dir: j.dir || '' });
          return j.boards || [];
        } catch (e) {
          library.set((l) => ({ ...l, status: 'error', error: String(e.message || e) }));
          return null;
        }
      }

      /** Upload canvases kept in this browser by earlier versions, then forget the local copies. */
      async function importLocal(existing) {
        const ids = new Set(existing.map((b) => b.id));
        const legacyIndex = readJSON(LEGACY_BOARDS_KEY);
        const found = [];
        if (legacyIndex && Array.isArray(legacyIndex.list)) {
          for (const b of legacyIndex.list) found.push({ id: b.id, name: b.name, key: legacyBoardKey(b.id) });
        }
        if (readJSON(STORAGE_KEY)) found.push({ id: uid(), name: `${t('boardName')} 1`, key: STORAGE_KEY });
        const imported = [];
        for (const b of found) {
          const doc = normalizeDoc(readJSON(b.key));
          if (doc && !ids.has(b.id)) {
            await boardApi(`/boards/${b.id}`, { name: b.name, doc });
            imported.push(b.id);
          }
        }
        for (const b of found) removeKey(b.key);
        removeKey(LEGACY_BOARDS_KEY);
        if (legacyIndex && Array.isArray(legacyIndex.list) && !readJSON(TABS_KEY)) {
          tabs.set({ open: legacyIndex.list.map((b) => b.id), active: legacyIndex.active });
          saveTabs();
        }
        return imported;
      }

      let started = null;
      function start() {
        if (started) return started;
        started = (async () => {
          let list = await refresh();
          if (!list) return;
          const imported = await importLocal(list);
          if (imported.length) list = (await refresh()) || list;
          if (!list.length) {
            await create({ ...emptyDoc(), notes: [{ id: uid(), type: 'note', x: 0, y: 0, w: 360, h: 210, text: t('welcome'), color: COLORS[0], z: 1 }] }, `${t('boardName')} 1`);
            return;
          }
          const known = new Set(list.map((b) => b.id));
          const cur = tabs.get();
          let open = cur.open.filter((id) => known.has(id));
          if (!open.length) open = [[...list].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0].id];
          tabs.set({ open, active: open.includes(cur.active) ? cur.active : open[0] });
          saveTabs();
        })();
        return started;
      }

      const nameOfBoard = (id) => (library.get().boards.find((b) => b.id === id) || {}).name || t('boardName');
      const worded = (e) => (e && e.code && t(`err.${e.code}`) !== `err.${e.code}` ? Object.assign(new Error(t(`err.${e.code}`)), { status: e.status, code: e.code }) : e);
      let serial = 0;

      /** With `given`, a canvas as the Host just answered it, the instance is ready at once. */
      function instance(id, given) {
        if (instances.has(id)) return instances.get(id);
        const state = createStore(() => ({ status: 'loading', clash: null }));
        const store = createStore(emptyDoc);
        const toastStore = createStore(() => ({ msg: null }));
        let at = id; // changes when this window's version goes on as a canvas of its own
        const engine = createEngine(store, modelStore, toastStore, t, { persist: () => flush(), decided: (x) => awaited.delete(x), boardName: () => (library.get().boards.find((b) => b.id === at) || {}).name });
        let timer = null;
        let loaded = false;
        let saving = Promise.resolve();
        let base = null; // the canvas when this window and the Host last agreed on it
        let rev; // what the Host calls that version
        let unanswered = []; // saves that went out and were not answered: one of them may be what the Host has now
        let owned = false; // whether one of those held work of this window's own
        let failed = false;
        let ran = false;
        const awaited = new Set(); // nodes whose video was already under way when this window opened the canvas

        /** What this window would lose: nothing, when only such videos came in. Every window that has the canvas open fetches those. */
        const onlyFetched = ({ ids, links }) => { const { undo, redo } = engine.history.can(); return !links && !ran && !undo && !redo && ids.every((x) => awaited.has(x)); };
        const ownWork = () => { const made = changesIn(base, store.get(), true); return made.any && !onlyFetched(made); };
        /** Whether something would be lost if this window let go of the canvas as it has it. */
        const busyHere = () => engine.isRunning() || engine.holds() || (owned && unanswered.length > 0) || ownWork();
        const later = (ms) => { clearTimeout(timer); timer = setTimeout(flush, ms); };
        const meet = (code) => {
          const clash = code === 'gone' ? 'gone' : 'changed';
          if (state.get().clash !== clash) state.set({ status: 'ready', clash });
        };
        /** What is in the folder is not what this window started from. Ask, unless there is nothing here that could be lost. */
        const differs = async (code) => {
          if (code !== 'gone' && !busyHere()) {
            const j = await boardApi(`/boards/${encodeURIComponent(at)}`).catch((e) => e);
            if (!loaded) return;
            if (j.doc && !busyHere()) { renew(inst, at, j); return; }
            if (!j.doc && j.status !== 404) { later(5000); return; } // no answer
            if (!j.doc) { meet('gone'); return; }
          }
          meet(code);
        };

        /** Resolves to whether the canvas as it is now is on the Host. */
        const saveNow = async ({ leaving, fetched } = {}) => {
          clearTimeout(timer);
          if (!loaded) return false;
          const now = store.get();
          // After a save without an answer nobody knows what the Host has, even when everything is as it was before.
          const sure = !unanswered.length;
          if (now === base && sure) return true;
          const { clash } = state.get();
          if (sure && !changesIn(base, now, true).any && !engine.isRunning()) {
            // Only looked at, or something brought to the front. That makes no new version, so it gets in nobody's way.
            const { view } = now;
            const tops = new Map(base.notes.map((n) => [n.id, n.z]));
            const order = Object.fromEntries(now.notes.filter((n) => n.z !== tops.get(n.id)).map((n) => [n.id, n.z]));
            if (!clash && (Object.keys(order).length || JSON.stringify(view) !== JSON.stringify(base.view))) {
              try {
                await boardApi(`/boards/${at}`, { view, order }, { leaving });
                if (loaded) base = { ...base, view, notes: base.notes.map((n) => (n.id in order ? { ...n, z: order[n.id] } : n)) };
              } catch (e) { if (loaded && e.status === 404) meet('gone'); /* otherwise it goes along with the next change */ }
            }
            return true;
          }
          if (clash && !leaving) return false;
          const own = changesIn(base, now, true);
          if ((sure || !owned) && own.any && onlyFetched(own) && !leaving && !fetched) { clearTimeout(timer); timer = setTimeout(() => flush({ fetched: true }), FETCHED.wait); return false; }
          const mark = uid();
          const body = { doc: now, base: rev, mark, after: unanswered.length ? unanswered : undefined };
          // Nobody can be asked any more when the page closes, so the Host keeps this version beside the other one.
          if (leaving && (ownWork() || (owned && !sure))) body.copyAs = `${nameOfBoard(at)} ${t('unsavedCopy')}`;
          const open = unanswered;
          owned = (owned && !sure) || ownWork();
          unanswered = [...open, mark].slice(-20);
          try {
            const j = await boardApi(`/boards/${at}`, body, { leaving });
            if (j.copied) { unanswered = []; setMeta(j.copied); return true; }
            if (!j.rev) throw new Error(t('saveUnclear'));
            base = now; rev = j.rev; unanswered = []; failed = false;
            setMeta(j.meta);
            return true;
          } catch (e) {
            if (!loaded) return false;
            if (e.code === 'changed' || e.code === 'gone') { unanswered = open; await differs(e.code); return false; } // a refusal is an answer, for this save
            failed = true;
            toastStore.set({ msg: tf(t, 'saveFailed', { msg: e.message }) });
            later(5000);
            return false;
          }
        };
        /** Saves go out one after another, so an older copy can never land on top of a newer one. */
        const flush = (how) => { clearTimeout(timer); saving = saving.then(() => saveNow(how)); return saving; };
        const offSave = store.subscribe(() => { if (loaded) later(600); });
        const offRun = engine.runState.subscribe(() => {
          const r = engine.runState.get().running;
          if (r) ran = true;
          running.set((m) => (!!m[at] === r ? m : { ...m, [at]: r }));
        });
        const ready = (j) => {
          store.set(normalizeDoc(j.doc) || emptyDoc());
          rev = j.rev;
          engine.recover();
          base = store.get(); // what recovering changed is not a change of this window's: another one may still be running it
          for (const n of base.notes) if (n.job) awaited.add(n.id);
          loaded = true;
          state.set({ status: 'ready', clash: null });
        };
        const stop = () => { offSave(); offRun(); loaded = false; clearTimeout(timer); engine.dispose(); };
        const inst = {
          key: `i${serial += 1}`, state, store, toastStore, engine, flush,
          /** Whether something here would be lost if the window closed now. */
          unsaved: () => loaded && (failed || !!state.get().clash) && (ownWork() || (owned && unanswered.length > 0)),
          busyHere: () => loaded && busyHere(),
          /** After this window was away: take over what has been changed elsewhere, if nothing has been changed here. */
          check() {
            saving = saving.then(async () => {
              const { clash } = state.get();
              if (!loaded || !rev || clash === 'changed' || (!clash && ((owned && unanswered.length) || engine.isRunning()))) return;
              const j = await boardApi(`/boards/${encodeURIComponent(at)}?have=${rev}`).catch((e) => e);
              if (!loaded || state.get().clash !== clash) return;
              if (j.status === 404) { meet('gone'); return; }
              if (j.same && clash) { state.set({ status: 'ready', clash: null }); later(600); } // it was deleted, and has been brought back
              if (!j.doc) return;
              if (busyHere()) { if (clash) meet('changed'); return; } // without a clash its own save will find out
              renew(inst, at, j);
            });
            return saving;
          },
          /** Save this window's version as a new canvas, and go on as that one. */
          copy(name) {
            const made = saving.then(async () => {
              const [to, now] = [uid(), store.get()];
              const j = await boardApi(`/boards/${to}`, { name, doc: now });
              at = to; base = now; rev = j.rev; unanswered = []; failed = false;
              state.set({ status: 'ready', clash: null });
              if (store.get() !== base) later(600);
              return j.meta;
            });
            saving = made.catch(() => {});
            return made;
          },
          // Saved as it stands, before stopping: a run cut short here is recovered when the canvas is next opened.
          // Nothing is retried after that: a later copy of this canvas may already have been edited.
          dispose() { const saved = saveNow({ leaving: true }); stop(); return saved; },
          /** Forget a canvas: nothing it still does may save it again. */
          async drop() { stop(); await saving; },
        };
        instances.set(id, inst);
        if (given) ready(given);
        else boardApi(`/boards/${encodeURIComponent(id)}`).then(ready).catch((e) => { stop(); state.set({ status: 'error', error: String(worded(e).message || e) }); });
        return inst;
      }

      /** Replace what this window has of a canvas with what the Host has now. It keeps looking where it was. */
      function renew(inst, id, j) {
        const { view } = inst.store.get();
        if (instances.get(id) !== inst) return;
        instances.delete(id);
        inst.drop();
        instance(id, { ...j, doc: { ...j.doc, view } });
        setMeta(j.meta);
      }
      /** A canvas that is no longer there. */
      function forget(id) {
        running.set((m) => { if (!(id in m)) return m; const n = { ...m }; delete n[id]; return n; });
        library.set((l) => ({ ...l, boards: l.boards.filter((b) => b.id !== id) }));
      }

      function nextName() {
        const names = new Set(library.get().boards.map((b) => b.name));
        let i = library.get().boards.length + 1;
        while (names.has(`${t('boardName')} ${i}`)) i += 1;
        return `${t('boardName')} ${i}`;
      }

      function open(id) {
        if (instances.has(id)) instances.get(id).check();
        tabs.set((s) => ({ open: s.open.includes(id) ? s.open : [...s.open, id], active: id }));
        saveTabs();
      }

      async function create(doc, name) {
        const id = uid();
        const j = await boardApi(`/boards/${id}`, { name: name || nextName(), doc: doc || emptyDoc() });
        setMeta(j.meta);
        open(id);
        return id;
      }

      function close(id) {
        const inst = instances.get(id);
        if (inst) inst.flush();
        tabs.set((s) => {
          const pos = s.open.indexOf(id);
          const openList = s.open.filter((x) => x !== id);
          const active = s.active === id ? (openList[Math.max(0, pos - 1)] || null) : s.active;
          return { open: openList, active };
        });
        saveTabs();
      }

      /** What replaces, renames or removes an open canvas happens one after another: each of these takes a few requests. */
      let acting = Promise.resolve();
      const inTurn = (fn) => { const done = acting.then(fn); acting = done.catch(() => {}); return done; };

      async function setBeside(id) {
        const inst = instances.get(id);
        const gone = inst.state.get().clash === 'gone';
        const meta = await inst.copy(`${nameOfBoard(id)} ${t('copySuffix')}`);
        instances.delete(id);
        instances.set(meta.id, inst);
        running.set((m) => { const { [id]: runs, ...rest } = m; return runs ? { ...rest, [meta.id]: runs } : rest; });
        setMeta(meta);
        tabs.set((s) => ({ open: s.open.flatMap((x) => (x === id ? (gone ? [meta.id] : [id, meta.id]) : [x])), active: meta.id }));
        if (gone) { forget(id); refresh(); } // it may have been brought back since
        saveTabs();
        return meta.id;
      }

      /** Delete a canvas. It stays open as it is until everything in it has been saved, because a deleted canvas can be restored. */
      async function putAway(id) {
        let inst = instances.get(id);
        for (let i = 0; inst && i < 5; i += 1) { // once more for what was typed meanwhile
          const seen = inst.store.get();
          await inst.flush();
          if (instances.get(id) === inst && inst.store.get() === seen) break;
          inst = instances.get(id);
        }
        if (inst && inst.unsaved()) {
          if (!inst.state.get().clash) throw new Error(tf(t, 'saveFailed', { msg: t('saveUnclear') }));
          // The one in the folder is another one: both are kept among the deleted.
          const { active } = tabs.get();
          const beside = await setBeside(id);
          tabs.set((s) => (s.open.includes(active) ? { ...s, active } : s));
          await putAway(beside);
          inst = instances.get(id);
        }
        instances.delete(id); // before the tab closes, so closing does not save it
        close(id);
        if (inst) { await inst.flush(); await inst.drop(); }
        await boardApi(`/boards/${id}/delete`, {});
        forget(id);
      }

      async function docOf(id) {
        const inst = instances.get(id);
        if (inst && inst.state.get().status === 'ready') return inst.store.get();
        return normalizeDoc((await boardApi(`/boards/${encodeURIComponent(id)}`)).doc) || emptyDoc();
      }

      return {
        tabs, library, trash, running, instance, start, refresh, open, close, create,
        select(id) { if (instances.has(id)) instances.get(id).check(); tabs.set((s) => ({ ...s, active: id })); saveTabs(); },
        async rename(id, name) {
          const clean = String(name || '').trim().slice(0, 80);
          if (!clean) return;
          setMeta({ id, name: clean });
          try { setMeta((await boardApi(`/boards/${id}`, { name: clean })).meta); } catch (e) { refresh(); throw worded(e); }
        },
        async duplicate(id) {
          const copy = JSON.parse(JSON.stringify(await docOf(id)));
          const from = library.get().boards.find((b) => b.id === id);
          return create(withoutRuns(copy), `${from ? from.name : t('boardName')} ${t('copySuffix')}`);
        },
        remove: (id) => inTurn(async () => { await putAway(id); await loadTrash(); }),
        /** Somebody else changed or deleted this canvas: what this window has goes on as a canvas of its own, with whatever it is running. */
        keepMine: (id) => inTurn(async () => { if (instances.has(id)) await setBeside(id); }),
        /** Let go of what this window has, in favour of what is in the folder. */
        takeTheirs: (id) => inTurn(async () => {
          const inst = instances.get(id);
          if (!inst) return;
          const { clash } = inst.state.get();
          const j = await boardApi(`/boards/${encodeURIComponent(id)}`).catch((e) => {
            if (e.status === 404 && clash === 'gone') return null;
            if (e.status === 404) inst.state.set({ status: 'ready', clash: 'gone' });
            throw worded(e);
          });
          if (!j) { instances.delete(id); inst.drop(); close(id); forget(id); return; }
          renew(inst, id, j);
        }),
        checkAll() { for (const inst of instances.values()) inst.check(); },
        unsaved: () => [...instances.values()].some((inst) => inst.unsaved()),
        /** Bring a deleted canvas back and open it. */
        restore: (file, name) => inTurn(async () => {
          const { meta } = await boardApi('/trash/restore', { file, name });
          setMeta(meta); // what is kept beside it is called after it
          // As this window knew it before another one deleted it. What it has of its own goes on as a canvas beside the restored one.
          if (instances.has(meta.id) && instances.get(meta.id).busyHere()) await setBeside(meta.id);
          const old = instances.get(meta.id);
          instances.delete(meta.id);
          if (old) await old.drop();
          setMeta(meta);
          open(meta.id);
          await loadTrash();
        }),
        async exportBoard(id) {
          const name = nameOfBoard(id);
          const blob = new Blob([JSON.stringify({ kind: 'dsh-infinite-canvas', name, doc: withoutRuns(await docOf(id)) }, null, 2)], { type: 'application/json' });
          const href = URL.createObjectURL(blob);
          download(href, `${name.replace(/[\\/:*?"<>|]+/g, '_')}.canvas.json`);
          setTimeout(() => URL.revokeObjectURL(href), 1000);
        },
        /** The canvas and everything it shows, in one file. Resolves to what there is to say about it. */
        async exportPack(id) {
          const j = await boardApi('/pack', { name: nameOfBoard(id), doc: withoutRuns(await docOf(id)) }).catch((e) => { throw worded(e); });
          download(`${API}/pack/${j.token}`, '');
          return j.missing ? tf(t, 'packMissing', { n: j.missing }) : null;
        },
        /** Resolves to what there is to say about it. */
        async importFile(file) {
          const packed = new Uint8Array(await file.slice(0, 2).arrayBuffer());
          let j;
          if (packed[0] === 0x50 && packed[1] === 0x4b) {
            const res = await fetch(API + '/unpack', { method: 'POST', headers: { 'content-type': 'application/zip', 'x-infinite-canvas': '1' }, body: file });
            j = await res.json().catch(() => ({}));
            if (!res.ok) throw worded(Object.assign(new Error(j.error || String(res.status)), { status: res.status, code: j.code }));
          } else { try { j = JSON.parse(await file.text()); } catch (_) { throw new Error(t('importInvalid')); } }
          const doc = normalizeDoc((j && j.doc) || j);
          if (!doc) throw new Error(t('importInvalid'));
          const name = (typeof j.name === 'string' && j.name.trim()) || file.name.replace(/(\.canvas)?\.(json|zip)$/i, '');
          await create(withoutRuns(doc), name);
          return j.missing ? tf(t, 'importMissing', { name, n: j.missing }) : null;
        },
        importing,
        /** Take in a file, one at a time. Resolves to whether it went well and there is nothing to say about it. */
        async takeIn(file) {
          if (importing.get().busy) return false;
          importing.set({ busy: true });
          try { const notice = await this.importFile(file); importing.set({ notice }); return !notice; } catch (e) { importing.set({ error: String(e.message || e) }); return false; }
        },
        media,
        async loadMedia() {
          try {
            const { items, dir, doubtful } = await boardApi('/media');
            const held = heldMedia();
            media.set({ status: 'ready', dir, doubtful, items: items.map((x) => (x.state === 'unused' && held(x.name) ? { ...x, state: 'open' } : x)) });
          } catch (e) { media.set((m) => ({ ...m, status: 'error', error: String(worded(e).message || e) })); }
        },
        /** Resolves to what there is to say about it. */
        async cleanMedia(names) {
          const held = heldMedia();
          try {
            const j = await boardApi('/media/clean', { names: names.filter((name) => !held(name)) });
            const said = tf(t, j.folder ? 'mediaCleanedTo' : 'mediaCleaned', { n: j.moved.length, dir: j.folder });
            return j.stuck ? `${said}${t('listSep')}${tf(t, 'mediaStuck', { n: j.stuck })}` : said;
          } catch (e) { throw worded(e); } finally { await this.loadMedia(); }
        },
        reveal: () => boardApi('/boards/reveal', {}),
        disposeAll() { for (const inst of instances.values()) inst.dispose(); instances.clear(); },
      };
    }

    function relTime(ms, t) {
      if (!ms) return '';
      const s = Math.max(0, (Date.now() - ms) / 1000);
      if (s < 60) return t('justNow');
      if (s < 3600) return tf(t, 'minutesAgo', { n: Math.floor(s / 60) });
      if (s < 86400) return tf(t, 'hoursAgo', { n: Math.floor(s / 3600) });
      if (s < 86400 * 7) return tf(t, 'daysAgo', { n: Math.floor(s / 86400) });
      return new Date(ms).toLocaleDateString();
    }

    const iconBtn = (title, onClick, icon, extra) => h('button', Object.assign({ type: 'button', className: 'dic-tab-mini', title, 'aria-label': title, onClick }, extra), icon);
    const ICON_X = (s) => svgIcon(s, [h('path', { key: 'a', d: 'M6 6l12 12M18 6L6 18' })]);
    const ICON_EXPORT = (s) => svgIcon(s, [h('path', { key: 'a', d: 'M12 15V3M7 8l5-5 5 5M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5' })]);
    const ICON_PACK = (s) => svgIcon(s, [h('path', { key: 'a', d: 'M4 8l8-4 8 4v8l-8 4-8-4z' }), h('path', { key: 'b', d: 'M4 8l8 4 8-4M12 12v8' })]);
    const ICON_EDIT = (s) => svgIcon(s, [h('path', { key: 'a', d: 'M4 20h4L19 9l-4-4L4 16z' })]);
    const ICON_LIB = (s) => svgIcon(s, [h('rect', { key: 'a', x: 3, y: 4, width: 7, height: 16, rx: 1.5 }), h('rect', { key: 'b', x: 13, y: 4, width: 8, height: 7, rx: 1.5 }), h('rect', { key: 'c', x: 13, y: 13, width: 8, height: 7, rx: 1.5 })]);

    function InlineName({ value, onCommit, onCancel, className }) {
      const [draft, setDraft] = useState(value);
      const done = useRef(false);
      const commit = () => { if (done.current) return; done.current = true; onCommit(draft); };
      return h('input', {
        className: className || 'dic-tab-input', autoFocus: true, value: draft,
        onChange: (e) => setDraft(e.target.value),
        onBlur: commit,
        onFocus: (e) => e.currentTarget.select(),
        onClick: (e) => e.stopPropagation(),
        onKeyDown: (e) => { e.stopPropagation(); if (composing(e)) return; if (e.key === 'Enter') commit(); else if (e.key === 'Escape') { done.current = true; onCancel(); } },
      });
    }

    function BoardTab({ board, active, running, t, boards }) {
      const [editing, setEditing] = useState(false);
      return h('div', {
        className: 'dic-tab' + (active ? ' dic-tab-active' : ''),
        role: 'tab', 'aria-selected': active, title: board.name,
        onDoubleClick: () => setEditing(true),
        onAuxClick: (e) => { if (e.button === 1) boards.close(board.id); },
      },
      running ? h('span', { className: 'dic-spin', title: t('boardRunning') }) : null,
      editing
        ? h(InlineName, { value: board.name, onCommit: (v) => { setEditing(false); boards.rename(board.id, v); }, onCancel: () => setEditing(false) })
        : h('button', { type: 'button', className: 'dic-tab-name', onClick: () => boards.select(board.id) }, board.name),
      editing ? null : iconBtn(t('closeTab'), () => boards.close(board.id), ICON_X(12)));
    }

    function LibraryRow({ board, isOpen, running, t, boards, onOpen, guard }) {
      const [editing, setEditing] = useState(false);
      const [confirming, setConfirming] = useState(false);
      const [busy, setBusy] = useState(false);
      const act = (fn) => async (e) => { e.stopPropagation(); setBusy(true); try { await guard(fn)(); } finally { setBusy(false); } };
      if (confirming) {
        return h('div', { className: 'dic-lib-row dic-lib-confirm', role: 'alert' },
          h('span', { className: 'dic-lib-name' }, tf(t, 'confirmDelete', { name: board.name })),
          h('button', { type: 'button', className: 'dic-ghost dic-danger-text', disabled: busy, onClick: act(() => boards.remove(board.id)) }, t('deleteBoard')),
          h('button', { type: 'button', className: 'dic-ghost', autoFocus: true, onClick: () => setConfirming(false) }, t('cancel')));
      }
      return h('div', {
        className: 'dic-lib-row', role: 'button', tabIndex: 0,
        onClick: () => { if (!editing) onOpen(board.id); },
        onKeyDown: (e) => { if (e.key === 'Enter' && !editing && e.target === e.currentTarget) onOpen(board.id); },
      },
      h('div', { className: 'dic-lib-main' },
        editing
          ? h(InlineName, { className: 'dic-input', value: board.name, onCommit: (v) => { setEditing(false); guard(() => boards.rename(board.id, v))(); }, onCancel: () => setEditing(false) })
          : h('div', { className: 'dic-lib-name' },
            running ? h('span', { className: 'dic-spin', title: t('boardRunning') }) : null,
            board.name,
            isOpen ? h('span', { className: 'dic-lib-badge' }, t('opened')) : null),
        h('div', { className: 'dic-meta' }, [relTime(board.updatedAt, t), board.damaged ? t('damagedBoard') : tf(t, 'nodeCount', { n: board.nodes || 0 })].filter(Boolean).join(' · '))),
      h('div', { className: 'dic-lib-actions', onClick: (e) => e.stopPropagation() },
        iconBtn(t('rename'), () => setEditing(true), ICON_EDIT(13)),
        iconBtn(t('duplicateBoard'), act(() => boards.duplicate(board.id)), ICONS.copy(13), { disabled: busy }),
        iconBtn(t('exportBoard'), act(() => boards.exportBoard(board.id)), ICON_EXPORT(13), { disabled: busy }),
        iconBtn(t('exportPack'), act(() => boards.exportPack(board.id)), ICON_PACK(13), { disabled: busy }),
        iconBtn(t('deleteBoard'), () => setConfirming(true), ICONS.trash(13))));
    }

    const sizeText = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
    const sumOf = (items) => items.reduce((n, x) => n + x.size, 0);
    const MEDIA_ROWS = 200;

    /** Everything in the media folder, and a way to clear out what nothing uses. */
    function MediaPane({ t, boards, names, guard }) {
      const media = useSyncExternalStore(boards.media.subscribe, () => boards.media.get());
      const [all, setAll] = useState(false);
      const [asking, setAsking] = useState(false);
      const [busy, setBusy] = useState(false);
      useEffect(() => { boards.loadMedia(); }, [boards]);
      const unused = media.items.filter((x) => x.state === 'unused');
      const list = all ? media.items : unused;
      const going = Array.isArray(asking) ? asking : unused;
      const clean = (items) => async () => { setBusy(true); try { await guard(() => boards.cleanMedia(items.map((x) => x.name)))(); } finally { setBusy(false); setAsking(false); } };
      const where = (x) => (x.state === 'used' ? tf(t, 'mediaUsedBy', { names: x.boards.map((id) => names.get(id) || id).join(t('listSep')) }) : t({ deleted: 'mediaDeleted', fresh: 'mediaFresh', open: 'mediaOpen', unused: 'mediaUnused' }[x.state]));
      const choice = (on, label) => h('button', { type: 'button', className: 'dic-tab-lib' + (all === on ? ' dic-on' : ''), 'aria-pressed': all === on, onClick: () => setAll(on) }, label);
      return h(React.Fragment, null,
        h('div', { className: 'dic-row', style: { padding: '0 12px' } }, choice(false, t('mediaUnusedOnly')), choice(true, t('mediaAll')),
          h('span', { className: 'dic-meta', style: { marginLeft: 'auto' } }, media.status === 'ready' ? tf(t, 'mediaTotal', { n: media.items.length, size: sizeText(sumOf(media.items)) }) : '')),
        media.status === 'error' ? h('div', { className: 'dic-err', style: { padding: '0 12px' } }, media.error) : null,
        h('div', { className: 'dic-lib-list' },
          media.status === 'loading' ? h('div', { className: 'dic-out-empty' }, t('loading')) : null,
          media.status === 'ready' && !list.length ? h('div', { className: 'dic-out-empty' }, t(media.items.length ? 'mediaAllUsed' : 'mediaNone')) : null,
          list.slice(0, MEDIA_ROWS).map((x) => h('div', { key: x.name, className: 'dic-lib-row dic-media-row' },
            h('a', { className: 'dic-media-thumb', href: x.url, target: '_blank', rel: 'noopener', title: x.name, 'aria-label': x.name }, x.kind === 'image' ? h('img', { src: x.url, alt: '', loading: 'lazy' }) : (ICONS[x.kind] || ICONS.note)(16)),
            h('div', { className: 'dic-lib-main' },
              h('div', { className: 'dic-media-where', title: where(x) }, where(x)),
              h('div', { className: 'dic-meta' }, `${sizeText(x.size)} · ${relTime(x.at, t)}`)),
            x.state === 'unused' ? h('div', { className: 'dic-lib-actions' }, iconBtn(t('mediaOne'), media.doubtful ? () => setAsking([x]) : clean([x]), ICONS.trash(13), { disabled: busy })) : null)),
          list.length > MEDIA_ROWS ? h('div', { className: 'dic-out-empty' }, tf(t, 'mediaMore', { n: list.length - MEDIA_ROWS })) : null),
        !unused.length ? null : h('div', { className: 'dic-row dic-media-clean' }, asking
          ? [h('span', { key: 'a', role: 'alert', style: { flex: '1 1 100%' } }, media.doubtful ? h('div', { className: 'dic-media-warn' }, tf(t, 'mediaDoubtful', { dir: boards.library.get().dir })) : null, tf(t, 'mediaCleanAsk', { n: going.length, size: sizeText(sumOf(going)) })),
            h('button', { key: 'b', type: 'button', className: 'dic-ghost dic-danger-text', disabled: busy, onClick: clean(going) }, t('mediaCleanGo')),
            h('button', { key: 'c', type: 'button', className: 'dic-ghost', autoFocus: true, disabled: busy, onClick: () => setAsking(false) }, t('cancel'))]
          : h('button', { type: 'button', className: 'dic-ghost', onClick: () => setAsking(true) }, tf(t, 'mediaClean', { n: unused.length, size: sizeText(sumOf(unused)) }))));
    }

    function Library({ t, boards, tabsState, running, onClose }) {
      const lib = useSyncExternalStore(boards.library.subscribe, () => boards.library.get());
      const trash = useSyncExternalStore(boards.trash.subscribe, () => boards.trash.get());
      const [trashOpen, setTrashOpen] = useState(false);
      const [query, setQuery] = useState('');
      const [error, setError] = useState(null);
      const [notice, setNotice] = useState(null);
      const [media, setMedia] = useState(false);
      const came = useSyncExternalStore(boards.importing.subscribe, () => boards.importing.get());
      const importing = !!came.busy;
      const here = useRef(true);
      const seen = () => { if (!boards.importing.get().busy) boards.importing.set({}); };
      useEffect(() => { here.current = true; return () => { here.current = false; seen(); }; }, []);
      const fileRef = useRef(null);
      const q = query.trim().toLowerCase();
      const list = lib.boards.filter((b) => !q || String(b.name).toLowerCase().includes(q))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      /** Run something and say what came of it. What it resolves to, if it is text, is for the person. */
      const guard = (fn) => async () => { setError(null); setNotice(null); seen(); try { const said = await fn(); if (typeof said === 'string') setNotice(said); } catch (e) { setError(String(e.message || e)); } };
      const names = new Map(lib.boards.map((b) => [b.id, b.name]));
      return h('div', { className: 'dic-lib', role: 'dialog', 'aria-label': t('library'), onKeyDown: (e) => { if (e.key === 'Escape') onClose(); } },
        h('div', { className: 'dic-lib-head' },
          h('strong', null, t('library')),
          h('span', { className: 'dic-meta' }, tf(t, 'boardCount', { n: lib.boards.length })),
          h('span', { style: { flex: 1 } }),
          h('button', { type: 'button', className: 'dic-tab-lib' + (media ? ' dic-on' : ''), 'aria-pressed': media, onClick: () => { setMedia(!media); setNotice(null); setError(null); seen(); } }, t('media')),
          iconBtn(t('closeLibrary'), onClose, ICON_X(14))),
        media ? null : h('input', { className: 'dic-input dic-lib-search', autoFocus: true, placeholder: t('searchBoards'), value: query, onChange: (e) => setQuery(e.target.value) }),
        media ? null : h('div', { className: 'dic-row', style: { padding: '0 12px' } },
          h('button', { type: 'button', className: 'dic-primary', onClick: guard(async () => { await boards.create(); onClose(); }) }, t('newBoard')),
          h('button', { type: 'button', className: 'dic-ghost', disabled: importing, onClick: () => fileRef.current && fileRef.current.click() }, t(importing ? 'importing' : 'importBoard')),
          h('button', { type: 'button', className: 'dic-ghost', title: lib.dir, onClick: guard(() => boards.reveal()) }, t('revealFolder')),
          h('input', {
            ref: fileRef, type: 'file', accept: '.json,.zip,application/json,application/zip', style: { display: 'none' },
            onChange: (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) guard(async () => { if (await boards.takeIn(f) && here.current) onClose(); })(); },
          })),
        notice || came.notice ? h('div', { className: 'dic-meta', role: 'status', style: { padding: '0 12px' } }, notice || came.notice) : null,
        error || came.error ? h('div', { className: 'dic-err', style: { padding: '0 12px' } }, error || came.error) : null,
        lib.status === 'error' ? h('div', { className: 'dic-err', style: { padding: '0 12px' } }, lib.error) : null,
        media ? h(MediaPane, { t, boards, names, guard }) : h('div', { className: 'dic-lib-list' },
          lib.status === 'loading' ? h('div', { className: 'dic-out-empty' }, t('loading')) : null,
          lib.status !== 'loading' && !list.length ? h('div', { className: 'dic-out-empty' }, q ? t('noMatches') : t('noBoards')) : null,
          list.map((b) => h(LibraryRow, {
            key: b.id, board: b, t, boards, guard, running: !!running[b.id], isOpen: tabsState.open.includes(b.id),
            onOpen: (id) => { boards.open(id); onClose(); },
          }))),
        trash.length && !media ? h('div', { className: 'dic-lib-trash' },
          h('button', { type: 'button', className: 'dic-tab-lib', 'aria-expanded': trashOpen, onClick: () => setTrashOpen(!trashOpen) }, ICONS.trash(13), tf(t, 'trashN', { n: trash.length })),
          trashOpen ? h('div', { className: 'dic-lib-list' }, trash.map((b) => h('div', { key: b.file, className: 'dic-lib-row' },
            h('div', { className: 'dic-lib-main' },
              h('div', { className: 'dic-lib-name' }, b.name || b.hint || t('unnamedBoard')),
              h('div', { className: 'dic-meta' }, `${tf(t, 'deletedAt', { when: relTime(b.deletedAt, t) })} · ${tf(t, 'nodeCount', { n: b.nodes || 0 })}`)),
            h('button', { type: 'button', className: 'dic-ghost', onClick: guard(async () => { await boards.restore(b.file, b.name); onClose(); }) }, t('restore'))))) : null) : null,
        lib.dir ? h('div', { className: 'dic-lib-foot', title: lib.dir }, tf(t, 'savedIn', { dir: lib.dir })) : null);
    }

    /** Keeps the tabs and the library usable when a canvas cannot be drawn, such as one from a damaged file. */
    class Guard extends (React.Component || Object) {
      constructor(props) { super(props); this.state = { error: null }; }
      static getDerivedStateFromError(error) { return { error }; }
      render() {
        const { t, onClose, children } = this.props;
        if (!this.state.error) return children;
        return h('div', { className: 'dic-empty-state' }, h('div', { className: 'dic-err' }, String(this.state.error.message || this.state.error)),
          h('button', { type: 'button', className: 'dic-ghost', onClick: onClose }, t('closeTab')));
      }
    }

    /** This canvas is another one in the folder by now: which is to stay? */
    function Clash({ id, clash, t, boards }) {
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState(null);
      const act = (fn) => async () => { setBusy(true); setError(null); try { await fn(id); } catch (e) { setError(String(e.message || e)); } finally { setBusy(false); } };
      return h('div', { className: 'dic-clash', role: 'alert' },
        h('span', null, t(clash === 'gone' ? 'clashGone' : 'clashChanged'), error ? h('span', { className: 'dic-err' }, ` ${error}`) : null),
        h('button', { type: 'button', className: 'dic-primary', disabled: busy, onClick: act(boards.keepMine) }, t('clashCopy')),
        h('button', { type: 'button', className: 'dic-ghost', disabled: busy, onClick: act(boards.takeTheirs) }, t(clash === 'gone' ? 'clashClose' : 'clashTake')));
    }

    function BoardsPage({ t, boards, modelStore }) {
      const tabsState = useSyncExternalStore(boards.tabs.subscribe, () => boards.tabs.get());
      const lib = useSyncExternalStore(boards.library.subscribe, () => boards.library.get());
      const running = useSyncExternalStore(boards.running.subscribe, () => boards.running.get());
      const [libOpen, setLibOpen] = useState(false);
      useEffect(() => { boards.start(); }, [boards]);
      useEffect(() => { // somebody may have changed a canvas in another window since this one was looked at
        const back = () => { if (document.visibilityState !== 'hidden') boards.checkAll(); };
        const leave = (e) => { if (boards.unsaved()) e.preventDefault(); };
        window.addEventListener('focus', back);
        document.addEventListener('visibilitychange', back);
        window.addEventListener('beforeunload', leave);
        return () => { window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back); window.removeEventListener('beforeunload', leave); };
      }, [boards]);
      const metaOf = (id) => lib.boards.find((b) => b.id === id) || { id, name: '…' };
      const active = tabsState.active && tabsState.open.includes(tabsState.active) ? tabsState.active : tabsState.open[0];
      const inst = active ? boards.instance(active) : null;
      const instState = useSyncExternalStore(
        useCallback((f) => (inst ? inst.state.subscribe(f) : () => {}), [inst]),
        () => (inst ? inst.state.get() : null),
      );
      const runningElsewhere = Object.entries(running).filter(([id, r]) => r && !tabsState.open.includes(id)).length;
      const onKeyDown = (e) => {
        if (!(e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))) return;
        if (e.target instanceof Element && e.target.closest('textarea,input,select')) return;
        const i = tabsState.open.indexOf(active);
        const next = tabsState.open[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabsState.open.length) % tabsState.open.length];
        if (next) { e.preventDefault(); boards.select(next); }
      };
      let body;
      if (!inst) {
        body = h('div', { className: 'dic-empty-state' },
          h('div', null, lib.status === 'loading' ? t('loading') : t('noOpenBoards')),
          lib.status === 'error' ? h('div', { className: 'dic-err' }, lib.error) : null,
          h('div', { className: 'dic-row', style: { justifyContent: 'center' } },
            h('button', { type: 'button', className: 'dic-primary', onClick: () => boards.create() }, t('newBoard')),
            h('button', { type: 'button', className: 'dic-ghost', onClick: () => setLibOpen(true) }, t('openLibrary'))));
      } else if (!instState || instState.status === 'loading') {
        body = h('div', { className: 'dic-empty-state' }, t('loading'));
      } else if (instState.status === 'error') {
        body = h('div', { className: 'dic-empty-state' }, h('div', { className: 'dic-err' }, instState.error),
          h('button', { type: 'button', className: 'dic-ghost', onClick: () => boards.close(active) }, t('closeTab')));
      } else {
        body = h(Guard, { key: inst.key, t, onClose: () => boards.close(active) }, h(CanvasPage, { t, store: inst.store, modelStore, toastStore: inst.toastStore, engine: inst.engine }));
      }
      return h('div', { className: 'dic-shell', onKeyDown },
        h('style', null, CSS),
        h('div', { className: 'dic-tabs', role: 'tablist', 'aria-label': t('boards') },
          h('button', {
            type: 'button', className: 'dic-tab-lib' + (libOpen ? ' dic-on' : ''), 'aria-expanded': libOpen, title: t('library'),
            onClick: () => { if (!libOpen) boards.refresh(); setLibOpen(!libOpen); },
          }, ICON_LIB(15), t('library'), runningElsewhere ? h('span', { className: 'dic-spin', title: t('boardRunning') }) : null),
          h('span', { className: 'dic-sep' }),
          tabsState.open.map((id) => h(BoardTab, { key: id, board: metaOf(id), active: id === active, running: !!running[id], t, boards })),
          h('button', { type: 'button', className: 'dic-tab-add', title: t('newBoard'), 'aria-label': t('newBoard'), onClick: () => boards.create() }, ICONS.plus(14))),
        instState && instState.clash ? h(Clash, { key: active, id: active, clash: instState.clash, t, boards }) : null,
        h('div', { className: 'dic-stage' },
          body,
          libOpen ? h(Library, { t, boards, tabsState, running, onClose: () => setLibOpen(false) }) : null));
    }

    // ------------------------------------------------------------ plugin

    if (typeof window !== 'undefined' && window.__IC_TEST__) {
      window.__IC_TEST__ = { createEngine, createStore, createBoards, migrate, MODULES, outputsOf, inputsOf, compatible, setLimits, withoutRuns, normalizeDoc, standing, outline, summary, POLL, HISTORY, FETCHED, changesIn, copyNodes, readNodes, resultsOf, chosenOf, Pictures, ConfirmRun, nameOf, flowType, misfit, portFor, viewOf, matching, firstOf, modulesFor, hasShown, briefOf, choicesOf, titleOf };
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => {
          const offZh = ctx.locale.register(NS, 'zh', DICTS.zh);
          const offEn = ctx.locale.register(NS, 'en', DICTS.en);
          return () => { offZh(); offEn(); };
        }, 'infinite-canvas: dictionaries');
        const translate = ctx.locale.bind(NS);
        const modelStore = createStore(() => ({ status: 'idle' }));
        const boards = createBoards(translate, modelStore);

        ctx.effect(() => {
          const flushAll = () => { boards.disposeAll(); };
          window.addEventListener('pagehide', flushAll);
          return () => { window.removeEventListener('pagehide', flushAll); boards.disposeAll(); };
        }, 'infinite-canvas: boards and persistence');

        function Page(props) {
          const t = typeof props.t === 'function' ? props.t : translate;
          return h(BoardsPage, { t, boards, modelStore });
        }

        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS }, Page));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 30, locale: NS,
          label: () => translate('panel'),
        }, PanelIcon));
      },
    };
  },
});
