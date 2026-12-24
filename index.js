/**
 * Novel Injector - 小说上下文注入插件
 * 功能：上传小说 → 分段清洗压缩 → 提取剧情/角色 → 向量化 → 按阶段开关动态注入酒馆上下文
*/

import {
    renderExtensionTemplateAsync,
    getContext,
    extension_settings,
    saveMetadataDebounced,
} from '/scripts/extensions.js';

import {
    saveSettingsDebounced,
    cleanUpMessage,
    chat_metadata,
    eventSource,
    event_types,
    extractMessageFromData,
    getCurrentChatId,
    getRequestHeaders,
    messageFormatting,
    name1,
    substituteParams,
} from '/script.js';

import {
    promptManager,
} from '/scripts/openai.js';

import { Popup, POPUP_RESULT } from '/scripts/popup.js';
import { getPresetManager } from '/scripts/preset-manager.js';

import {
    NI_NOVEL_LIBRARY_PAGE_SIZE_DEFAULT,
    createStorageController,
    niEscAttr,
    niEscHtml,
    niSafeVectorFingerprint,
    niSafeVectorFingerprints,
} from './lib/storage-system.js';
import { createAutosaveController } from './lib/autosave-system.js';

import {
    NI_FULL_STAGE_INJECTION_MAX_TOKENS,
    NI_FUTURE_PLOT_NODES_DEFAULT,
    NI_FUTURE_PLOT_NODES_LIMIT,
    NI_FUTURE_PLOT_STAGE_DEFAULT,
    NI_FUTURE_PLOT_STAGE_LIMIT,
    NI_RAW_INJECTION_MAX_TOKENS_DEFAULT,
    NI_RAW_INJECTION_CHARS_PER_TOKEN,
    NI_VEC_CHUNK_CHARS_DEFAULT,
    NI_VEC_INJECTION_MAX_TOKENS_DEFAULT,
    niBuildFuturePlotPreview,
    niBuildStageInjectionPayload,
    niIsFuturePlotInjectionEnabled,
    niNormalizeFuturePlotNodesPerStage,
    niNormalizeFuturePlotStageCount,
    niResolveFuturePlotStageIndices,
    niIsFullStageInjectionEnabled,
    niIsVectorInjectionDisabledByUser,
    niNormalizeRawInjectionMaxTokens,
    niNormalizeVectorChunkChars,
    niNormalizeVectorInjectionMaxTokens,
    niNormalizeVectorInjectionPreference,
    niResolveDirectStageInjectionStages,
    niResolveFullStageInjectionPlan,
    niBuildTransbookStageDetailText,
    niBuildTransbookWholeStageDetailText,
    niResolvePausedTransbookPromptSlots,
    niResolveStageInjectionPlan,
    niSetVectorInjectionDisabledByUser,
    niVectorInjectionCharBudget,
} from './lib/injection-system.js';

import {
    bytesToVecs,
    cosineSim,
    createEmbeddingClient,
    createVectorController,
    createVectorRecallService,
    findVectorStageSourceMismatches,
    getVectorCompatibilityHint,
    isVectorRowCompatible,
    niBuildTbLightRecallContext,
    niBuildTbNodeVectorQuery,
    niBuildStageNodeVectorQuery,
    niBuildWeightedVectorQueries,
    niClearVectorRecallError,
    niGetVectorRecallError,
    niResolveVectorRecallStageScopes,
    niSelectRecentVectorMessageTexts,
    splitText,
    summarizeVectorCompatibility,
    vecToBuffer,
    vecToBytes,
} from './lib/vector-system.js';

import {
    NI_DEV_CURRENT_TEXT_LIMIT,
    NI_DEV_RECALL_TEXT_LIMIT,
    NI_PLOT_PAGE_SIZE_DEFAULT,
    NI_STAGE_SLOT_PAGE_SIZE_DEFAULT,
    NI_STAGE_PAGE_SIZE_DEFAULT,
    NI_UNASSIGNED_PAGE_SIZE_DEFAULT,
    captureCharacterMemory,
    capturePlotCheckpointMemory,
    getAllPlotsInStoryOrder,
    getAssignedStagesForChunk,
    mergeCharacterAliases,
    mergeCharacters,
    niComparePlotOrder,
    niBuildDeviationGuideFromSections,
    niBuildDeviationFactsContext,
    niBuildDeviationFactsText,
    niBuildDeviationSectionsFromAnalysis,
    niBuildStageRuntimeIndex,
    niBuildListPaginationHtml,
    niBuildDevChatEntriesText,
    niDevIsCountableMessage,
    niDevMessageFloor,
    niDevMessageMesId,
    niDevMessageRole,
    niDevMessageText,
    niDevRangeLabel,
    niDevRangeProgressLabel,
    niEnsurePlotNodeId,
    niFiniteNumber,
    niHashShort,
    niMergeDeviationSections,
    niNormalizeDeviationFacts,
    niNormalizeDeviationFactHistory,
    niNormalizeStagePageSize,
    niReconcileDeviationFacts,
    niMergeDevMessagesByFloor,
    niMergeStageNodes,
    niBuildBlockedRecallContext,
    niBuildStageBlockedNodeFilter,
    niExcludeBlockedStageIndices,
    niNormalizeRecallBlockFlags,
    niPlotNodeId,
    niNormalizeDeviationSections,
    niNormalizeDevRange,
    niNormalizeIncomingPlots,
    niParseDeviationGuideSections,
    niPlotChunkIdx,
    niPlotChunkOrder,
    niPlotManualOrder,
    niResolveStagePagination,
    niSortPlotsByStoryOrder,
    niPlotTypeRank,
    normalizePlotCollections,
    rebuildStageMapFromPlotStageIdx,
    restoreCharacterMemory,
    restorePlotCheckpointMemory,
    createStoryController,
} from './lib/story-data.js';
import {
    niIsCharExited,
    niNormalizeRelationRows,
    niFormatRelationsForStage,
    niFormatKnowledgeForStage,
    niFindCharAppearances,
    niCollectCharNames,
    niFormatAliasHint,
    niFormatIdentitiesForStage,
    niSummarizeAppearances,
    niFormatAppearanceSummary,
} from './lib/char-canon.js';
import { niCollectHealthChecks, niRenderHealthReport } from './lib/health-system.js';
import { niBuildKnowledgeMatrix, niRenderKnowledgeMatrix } from './lib/knowledge-matrix.js';
import {
    NI_BUDGET_PRESETS,
    niApplyBudgetPreset,
    niExtractForeshadows,
    niBuildForeshadowInjectionText,
    niBuildSpacetimeAnchorText,
    niExtractCharacterVoiceLines,
    niBuildGlobalRelationGraphText,
    niNormalizePrequelPack,
    niDistillPrequelPackFromState,
    niBuildPrequelInjectionText,
    niBuildPrequelDraftPrompt,
    niExtractPivotProseSlice,
} from './lib/novel-fidelity.js';

import {
    buildRechunkLayout,
    canUseDerivedModules,
    createCleaningController,
    fingerprintArrayBuffer as niFingerprintArrayBuffer,
} from './lib/cleaning-system.js';

import {
    createCleanRequestTools,
    createCleanRequestView,
} from './lib/clean-request.js';

import {
    PersistedRateQueue,
    concurrencyLimit,
    createChatCompletionResponseTools,
    createGlobalPromptTools,
    createNovelApiClient,
    createTavernPresetMessageTools,
    DynamicSemaphore,
    niApplyModelListToControls,
    niLoadModelList,
    niNormalizeGlobalPromptSource,
    runWithSemaphore,
} from './lib/api-system.js';

import {
    NI_TRANSBOOK_STAGE_PAGE_SIZE,
    createTransbookController,
    niResolveTransbookStagePagination,
} from './lib/transbook-system.js';

import {
    createGenerationController,
    niBuildWorldInjectionText,
} from './lib/world-system.js';

import {
    CLEAN_PROMPT,
    CLEAN_SOURCE_BOUNDARY_PROMPT,
    CLEAN_EXECUTION_PROMPT,
    DEV_PROMPT,
    GLOBAL_PROMPT,
    GLOBAL_TAIL_PROMPT,
    ROLEPLAY_PROMPT,
    ROLEPLAY_PROMPT_EVENT_HISTORY_LINE,
    ROLEPLAY_PROMPT_LEGACY_USER_EVENT_RULE,
    ROLEPLAY_PROMPT_USER_ROLE_LINES_TO_REMOVE,
    STYLE_PROMPT,
    TAVERN_TASK_FINAL_OVERRIDE_PROMPT,
    TAVERN_TASK_SWITCH_PROMPT,
    TB_DEFAULT_ADVANCE_PROMPT,
    TB_DEFAULT_IMMERSION_PROMPT,
    TB_DEFAULT_INFER_PROMPT,
    TB_DEFAULT_ONGOING_PROMPT,
    TB_DEFAULT_OPENING_PROMPT,
    TB_LEGACY_ADVANCE_PROMPT,
    TB_LEGACY_ONGOING_PROMPT,
    TB_LEGACY_OPENING_PROMPT,
    USER_SUB_BOUNDARY_PROMPT,
    WORLD_DEFAULT_CATEGORIES,
    WORLD_EXTRACT_PROMPT,
    WORLD_LENGTH_RETRIES,
    WORLD_RESPONSE_LENGTH,
    WORLD_SHRINK_PROMPT,
} from './lib/prompts.js';

import {
    NI_DEFAULT_ADVANCE_JUDGE_PROMPT,
    niBuildAdvanceJudgeMessages,
    niParseAdvanceJudgeReply,
    niDecideAutoAdvance,
} from './lib/advance-judge.js';

import {
    NI_DEFAULT_OFFSCREEN_PROMPT,
    niNormalizeOffscreenMode,
    niBuildOffscreenMessages,
    niParseOffscreenReply,
    niMergeOffscreenThreads,
    niFormatOffscreenInjection,
    niShouldRunOffscreen,
    niCallExternalChat,
} from './lib/offscreen-system.js';

import {
    NI_THEME_DEFAULT,
    createThemeEditor,
    niApplyStatusbarTheme,
    niBuildStageBatchPage,
    niFormatStageInjSummary,
    niFormatStageSpan,
    niStageBatchSelectionMap,
    niResolveProgressAnchorStage,
    niResolveStageInjectionUiState,
    niSummarizeInjectionSections,
    niShowUndoBar,
} from './lib/ui-system.js';

import {
    niBuildTimelineModel,
    niNormalizeTimelineView,
    niTimelineToHtml,
} from './lib/timeline-system.js';

// ============================================================
// 常量
// ============================================================
const EXT_NAME = 'novel-injector';
const NI_USER_SUB_CHAT_META_KEY = 'novelInjectorUserSub';
const NI_USER_SUB_CHAT_MIGRATION_KEY = '_userSubChatConfigMigrationV1';
const NI_UPLOAD_ACCEPT = '.txt,.mobi';
const NI_UPLOAD_LABEL = '点击上传 .txt / .mobi 文件';
const NI_UPLOAD_HINT = '支持 .txt / .mobi，将按设定大小自动分段';

function niNormalizeRawInjMode(mode) {
    return mode === 'compressed' ? 'compressed' : DEFAULT_SETTINGS.rawInjMode;
}
// 当前生效的向量块切分大小（字符）。用于重建块列表与补全缺失向量，
// 必须与设置页里的「向量块切分」保持一致，否则补全会造出对不上的块编号。
function niCurrentVectorChunkChars() {
    return niNormalizeVectorChunkChars(
        extension_settings?.[EXT_NAME]?.vecChunkChars,
        DEFAULT_SETTINGS.vecChunkChars,
    );
}
// 设置页里的非负整数输入统一走这里：空值/非法值回退默认，超出范围夹紧。
function niNormalizeRecallIntInput(raw, fallback, { min = 0, max = 200 } = {}) {
    const parsed = parseInt(raw, 10);
    const base = Number.isFinite(parsed) ? parsed : (parseInt(fallback, 10) || 0);
    return Math.min(max, Math.max(min, base));
}
// 动态 import('/script.js') 拿到的永远是同一份模块，但每次都会多一次微任务与解析开销，
// 而 prompt-ready 是「每条消息都过一遍」的热路径。这里记下 Promise，第一次之后直接复用。
let _niScriptModulePromise = null;
function niLoadScriptModule() {
    if (!_niScriptModulePromise) _niScriptModulePromise = import('/script.js');
    return _niScriptModulePromise;
}
// 通过 Error stack trace 获取当前模块的实际路径
function _detectExtFolder() {
    try {
        const stack = new Error().stack || '';
        // 匹配形如 extensions/third-party/xxx/index.js 的路径
        const m = stack.match(/extensions\/([^/]+\/[^/]+)\/index\.js/);
        if (m) return m[1];
    } catch (_) {}
    return `third-party/${EXT_NAME}`;
}
const EXT_FOLDER = _detectExtFolder();
const DB_NAME = 'NovelInjectorVectors';
const DB_VERSION = 2;
const DB_STORE = 'chunks';
const DEFAULT_SETTINGS = {
    cleanKey: '',
    cleanUrl: 'https://api.openai.com/v1/chat/completions',
    cleanModel: 'gpt-4o',
    cleanStream: false,
    vecKey: '',
    vecUrl: 'https://api.openai.com/v1',
    vecModel: 'text-embedding-3-large',
    // 向量块注入设置（KV Cache 友好：动态召回靠近对话尾部，不击穿前文前缀缓存）
    injDepth: 1,
    vecInjPos: 1,   // 0=主提示后 1=聊天内 2=主提示前
    vecInjRole: 0,  // 0=system 1=user 2=assistant
    recallTopK: 30,
    recallThresh: 0.5,
    // 向量块单轮注入上限（Token）。默认两万，按长度累加召回片段，装不下就停。
    vecInjMaxTokens: NI_VEC_INJECTION_MAX_TOKENS_DEFAULT,
    // 向量块切分大小（字符）。改动后需要重新向量化，旧索引仍按原切分检索。
    vecChunkChars: NI_VEC_CHUNK_CHARS_DEFAULT,
    // 保底召回片段数。相似度达不到阈值时，按分数从高到低继续补足到这个数量，
    // 上限仍受「单轮最多 Token」约束。0 = 关闭，只按阈值卡。
    vecKeepTopN: 0,
    // 前情最多召回几个片段。0 = 不要前情。
    vecHistoryTopK: 2,
    vecMsgTag: '',       // 消息内容标签，留空=完整消息，有值则只提取该标签内文字
    vecMsgCount: 3,      // 召回时取近几条消息
    // 角色人设注入设置
    charInjPos: 2,   // 默认主提示前，人设通常放靠前
    charInjDepth: 4,
    charInjRole: 0,
    charAutoSleepEnabled: true, // 开启阶段时自动休眠本阶段正文未出现的角色人设
    charPageSize: NI_STAGE_PAGE_SIZE_DEFAULT,
    plotPageSize: NI_PLOT_PAGE_SIZE_DEFAULT,
    // 阶段剧情注入设置（KV Cache 友好：靠近对话尾部）
    plotInjPos: 1,   // 默认聊天内
    plotInjDepth: 1,
    plotInjRole: 0,
    plotInjMaxTokens: NI_RAW_INJECTION_MAX_TOKENS_DEFAULT,
    stagePageSize: NI_STAGE_PAGE_SIZE_DEFAULT,
    stageSlotPageSize: NI_STAGE_SLOT_PAGE_SIZE_DEFAULT,
    unassignedPageSize: NI_UNASSIGNED_PAGE_SIZE_DEFAULT,
    novelLibraryPageSize: NI_NOVEL_LIBRARY_PAGE_SIZE_DEFAULT,
    transBookStagePageSize: NI_TRANSBOOK_STAGE_PAGE_SIZE,
    transBookNodePageSize: NI_STAGE_PAGE_SIZE_DEFAULT,
    // 偏差注入设置（KV Cache 友好：动态偏差放聊天内近尾，不再每次更新击穿 messages[0] 前缀缓存）
    devPrompt: DEV_PROMPT,
    devInjPos: 1,    // 默认聊天内，作为高优分支现实约束
    devInjDepth: 1,
    devInjRole: 0,
    devAutoUpdateEnabled: false,
    devAutoUpdateEvery: 10,
    devManualMsgCount: 10,
    rawInjMode: "nodes",  // "nodes"=剧情节点 | "compressed"=压缩原文
    globalPromptSource: 'builtin', // builtin=内置提示词 tavern=酒馆预设 none=不使用
    globalPromptPresetName: '', // 空值跟随前台；指定名称时读取该预设已保存的提示词
    globalPrompt: GLOBAL_PROMPT,
    globalTailPrompt: GLOBAL_TAIL_PROMPT,
    globalHeadInjPos: 2,
    globalHeadInjDepth: 0,
    globalHeadInjRole: 0,
    globalTailInjPos: 1,
    globalTailInjDepth: 0,
    globalTailInjRole: 0,
    chunkKb: 100,
    apiTimeoutMin: 15,  // 每段 API 请求超时时间
    apiRateLimit: 3,    // 每分钟最多请求次数
    apiConcurrency: 1,  // 清洗、阶段概括和角色 AI 人设共用的最大并发请求数；0按串行兼容
    cleanAutoResume: false, // 一轮清洗后仍有未完成分段时自动续跑，直到全部完成；完成后弹窗提醒
    vecRateLimit: 3,    // 向量化每分钟最多请求次数
    vecConcurrency: 1,  // 1=串行；>1=最大并发请求数；0按串行兼容
    vecBatchSize: 16,   // 每次 Embedding 请求批量提交的文本块数
    pluginEnabled: true,  // 插件总开关
    autoSaveEnabled: false, // 默认关闭，需用户手动开启
    topbarIconVisible: true, // 酒馆顶部栏图标显示开关
    themePreset: 'default',
    themePrimary: NI_THEME_DEFAULT.primary,
    themeSuccess: NI_THEME_DEFAULT.success,
    themePivot: NI_THEME_DEFAULT.pivot,
    themeWarning: NI_THEME_DEFAULT.warning,
    themeSurfaceFollowPreset: true,
    themeBorderless: false,
    themeCardless: false,
    themeStatusbarFollow: false,
    themeIconReplace: false,
    themeBackground: NI_THEME_DEFAULT.background,
    themeText: NI_THEME_DEFAULT.text,
    themeUserPresets: [],
    themePresetOverrides: {},
    themeDeletedPresetIds: [],
    vecInjDisabled: false, // 有向量数据但用户选择不调用向量注入
    vecInjDisabledByUser: false, // 仅用户主动点击关闭时为 true；旧设置残留不能屏蔽向量
    curStageFullInject: false, // 当前阶段整段直注（不召回、不按单轮上限裁剪），更早阶段仍走向量召回
    stageInjExpanded: false, // 阶段页「注入策略」折叠区是否展开（纯界面状态）
    // 未来剧情预告：把「当前阶段剩下的剧情」与「之后若干阶段」提前注入，
    // 帮 AI 把握走向、提前埋伏笔。没开全量直注时这正是最容易写偏的地方。
    futurePlotPreview: false,                      // 是否开启
    futurePlotStages: NI_FUTURE_PLOT_STAGE_DEFAULT, // 往后看几个阶段（0 = 不预告后面的阶段）
    futurePlotNodes: NI_FUTURE_PLOT_NODES_DEFAULT,  // 每个阶段取前几个节点（0 = 该阶段全部节点）
    futurePlotIncludeCurrent: true,                // 当前阶段剩下的节点也算进预告
    futurePlotSignpostMode: false,                 // 极简路标模式：后续节点只发标题+32字核心结果，省 90% Token
    // 黄金预算档位 & 原著还原增强
    budgetPreset: 'custom',                        // 'eco' | 'balanced' | 'deluxe' | 'custom'
    fidForeshadowEnabled: true,                    // 伏笔雷达与时空坐标锚点
    fidVoiceEnabled: true,                         // 角色原声台词零费用抽取
    fidRelGraphEnabled: true,                      // 全局核心关系边表（防熟人装不认识）
    fidPivotProseEnabled: true,                    // 名场面原著原文双轨回查
    prequelTitle: '',                              // 前作书名/卷名
    prequelText: '',                               // 前作遗产账本（JSON 或纯文本）
    relGraphCustom: '',                            // 可选手写补充关系边表
    // 进度锚点：手动告诉插件「我演到哪个节点了」。普通模式没有穿书节点可锚定，
    // 全量直注与未来预告只能靠「最后一个开启的阶段」猜，这个锚点把猜变成确定。
    progressStageIdx: 0,   // 0 = 自动（普通模式取最后开启的阶段，穿书取当前节点）
    progressNodeId: '',    // 该阶段内的节点 _nodeId，空 = 从该阶段第一个节点开始
    // 召回屏蔽：被屏蔽的节点/阶段不再进向量召回与阶段直注。
    // 节点用 _nodeId 记录（稳定，跨重新解析不漂移）；阶段用阶段号。
    blockedRecallNodes: {},   // { [nodeId]: true }
    blockedRecallStages: {},  // { [stageIdx]: true }
    tbRestoreAfterPluginEnable: false,
    novelLibrary: [],     // 小说快照库 [{name, key, snapshot}]
    // 世界设定注入设置
    worldInjPos:   2,   // 默认主提示前
    worldInjDepth: 4,
    worldInjRole:  0,
    // 文风注入设置
    styleInjPos:    2,
    styleInjDepth:  4,
    styleInjRole:   0,
    styleSampleLen: 1000,
    styleChunkIdx:  0,
    styleMode:      'sample', // 'sample' | 'manual'
    userSubEnabled: false,
    userSubMode: 'replace', // 'replace'=替换原角人生 | 'play'=扮演原角本人
    userSubCharIdx: '',
    userSubAliases: [],
    userSubPromptReplace: null,
    userSubPromptPlay: null,
    userSubBoundaryPrompt: USER_SUB_BOUNDARY_PROMPT,
};

// ============================================================
// 运行时状态
// ============================================================
const S = {
    // 文件
    rawText: '',
    rawFileSize: 0,
    chunks: [],           // string[]
    chunkStatus: [],      // 'pending' | 'running' | 'done' | 'error'
    chunkResults: [],     // string[] — 清洗后的压缩文本
    chunkMeta: [],        // object[] — 每段原始 meta，用于续跑重建
    fileLoaded: false,
    fileFingerprint: '',  // 文件内容 SHA-256，避免仅凭文件名复用旧数据
    chunkKbUsed: 0,       // 当前清洗/分段数据对应的 KB 配置

    // 清洗
    cleanRunning: false,
    cleanDone: false,
    kbTimer: null,
    skipCurrentChunk: false,   // 用户点击"跳过本段"时置 true
    stopClean: false,          // 用户点击"暂停"时置 true

    // 结构化数据
    characters: [],       // {name, role, bio}[]
    plots: {              // main/sub/pivot
        main: [],
        sub: [],
        pivot: [],
    },

    // 阶段
    stageStates: {},      // {[stageIdx]: boolean} — 是否参与向量召回
    stageSummaries: {},   // {[stageIdx]: string} — 概括
    stageTitles: {},      // {[stageIdx]: string} — 阶段标题
    stageMap: {},         // {[plotPosition]: stageIdx} 主线+转折运行时位置映射；文件中以稳定 _nodeId 持久化
    stageMapN: 0,         // 用户划分的阶段总数

    // 向量
    vecDone: false,
    stageVecDone: {},     // {[stageIdx]: boolean} — 各阶段是否已向量化
    stageVecExpected: {}, // {[stageIdx]: number} — 各阶段完整向量块数
    stageVecSourceMismatch: {}, // {[stageIdx]: boolean} — 与当前向量配置来源不同，仅供诊断显示
    db: null,
    novelKey: '',         // IndexedDB 隔离 key，基于文件名
    heavyFileKey: '',     // 服务端重数据文件 key，基于用户快照名

    // 世界设定
    worldCategories: null,  // [{id, label, enabled, content}] — null 表示使用默认

    // 文风
    styleGuide: '',         // 生成的文风执行指南文本
    deviationGuide: '',     // 当前偏差注入文本
    devChangedFacts: '',     // 已改变事实：长期分支事实锚点
    devFacts: [],            // 结构化当前分支事实（含已失效历史条目）
    devFactHistory: [],      // 本地事实变更记录，不注入 AI
    devCurrentConstraint: '',// 当前偏差约束：每次偏差更新后替换
    devPreservedFacts: '',   // 仍保留的原著事实：每次偏差更新后替换
    devRunning: false,
    devAutoLastFloor: null,
    devCoveredFloor: 0,     // 当前偏差已顺序总结到第几楼
    devLastRange: null,     // 最近一次偏差分析范围，供重试复用

    // 注入
};

let niAutosave = null;

function niResetChunkDerivedState() {
    S.chunkStatus = S.chunks.map(() => 'pending');
    S.chunkResults = S.chunks.map(() => '');
    S.chunkMeta = [];
    S.cleanRunning = false;
    S.cleanDone = false;
    S.stopClean = false;
    S.skipCurrentChunk = false;
    S.characters = [];
    S.plots = { main: [], sub: [], pivot: [] };
    niResetStageVectorState();
}

function niResetStageVectorState() {
    S.stageStates = {};
    S.stageSummaries = {};
    S.stageTitles = {};
    S.stageMap = {};
    S.stageMapN = 0;
    S.chunkStageMap = null;
    S.vecDone = false;
    S.stageVecDone = {};
    S.stageVecExpected = {};
    S.stageVecSourceMismatch = {};
}

function niRechunkPreservingCompleted(kb) {
    const oldChunkStageMap = S.chunkStageMap;
    const layout = buildRechunkLayout({
        chunks: S.chunks,
        status: S.chunkStatus,
        results: S.chunkResults,
        meta: S.chunkMeta,
        kb,
        charsPerByte: S._charsPerByte || 0.5,
    });
    const { chunks, status, results, meta, preserved, pending, oldToNewChunkIdx } = layout;

    S.chunks = chunks;
    S.chunkStatus = status;
    S.chunkResults = results;
    S.chunkMeta = meta;
    S.cleanRunning = false;
    S.cleanDone = status.length > 0 && status.every(value => value === 'done');
    S.stopClean = false;
    S.skipCurrentChunk = false;

    ['main', 'sub', 'pivot'].forEach(type => {
        (S.plots[type] || []).forEach((plot, index) => {
            const oldChunkIdx = niPlotChunkIdx(plot, -1);
            if (!oldToNewChunkIdx.has(oldChunkIdx)) return;
            const oldId = niEnsurePlotNodeId(plot, type, index);
            const newChunkIdx = oldToNewChunkIdx.get(oldChunkIdx);
            const idParts = String(oldId).split(':');
            if (idParts.length >= 4 && Number(idParts[1]) === oldChunkIdx) {
                idParts[1] = String(newChunkIdx);
                plot._nodeId = idParts.join(':');
            }
            plot._chunkIdx = newChunkIdx;
        });
    });
    (S.characters || []).forEach(character => {
        const oldChunkIdx = Number(character?._firstChunkIdx);
        if (Number.isFinite(oldChunkIdx) && oldToNewChunkIdx.has(oldChunkIdx)) {
            character._firstChunkIdx = oldToNewChunkIdx.get(oldChunkIdx);
            delete character._characterId;
        }
        (character?.aliases || []).forEach(alias => {
            const aliasChunkIdx = Number(alias?._chunkIdx);
            if (Number.isFinite(aliasChunkIdx) && oldToNewChunkIdx.has(aliasChunkIdx)) {
                alias._chunkIdx = oldToNewChunkIdx.get(aliasChunkIdx);
            }
        });
    });
    const remappedPlotMemory = capturePlotCheckpointMemory(S);
    const remappedCharacterMemory = captureCharacterMemory(S);

    const remappedChunkStageMap = {};
    if (oldChunkStageMap) {
        Object.entries(oldChunkStageMap).forEach(([oldChunkIdx, stages]) => {
            const oldIdx = Number(oldChunkIdx);
            if (!oldToNewChunkIdx.has(oldIdx)) return;
            const values = stages instanceof Set ? [...stages] : (Array.isArray(stages) ? stages : []);
            remappedChunkStageMap[oldToNewChunkIdx.get(oldIdx)] = new Set(values.map(Number));
        });
    }
    S.chunkStageMap = Object.keys(remappedChunkStageMap).length ? remappedChunkStageMap : null;
    niRebuildStructuredDataFromChunks(remappedPlotMemory, remappedCharacterMemory);
    return {
        preserved,
        pending,
        oldToNewChunkIdx,
    };
}

function niResetNovelWorkspace() {
    S.rawText = '';
    S.rawFileSize = 0;
    S.chunks = [];
    S.fileLoaded = false;
    S.fileFingerprint = '';
    S.chunkKbUsed = 0;
    niResetChunkDerivedState();
    S.novelKey = '';
    S.heavyFileKey = '';
    S.worldCategories = null;
    S.styleGuide = '';
}

// ============================================================
// IndexedDB 封装
// ============================================================

// 兼容旧版本角色扮演提示词。
function niUpgradeRoleplayPrompt(cfg = extension_settings[EXT_NAME] || {}) {
    if (!cfg || typeof cfg.roleplayPrompt !== 'string') return false;
    let nextPrompt = cfg.roleplayPrompt;
    nextPrompt = nextPrompt.replaceAll(
        ROLEPLAY_PROMPT_LEGACY_USER_EVENT_RULE,
        ROLEPLAY_PROMPT_EVENT_HISTORY_LINE,
    );
    ROLEPLAY_PROMPT_USER_ROLE_LINES_TO_REMOVE.forEach(line => {
        nextPrompt = nextPrompt.replaceAll(line, '').replace(/\n{3,}/g, '\n\n');
    });
    if (nextPrompt === cfg.roleplayPrompt) return false;
    cfg.roleplayPrompt = nextPrompt;
    return true;
}

function niLoadSettings() {
    extension_settings[EXT_NAME] = extension_settings[EXT_NAME] || {};
    const saved = extension_settings[EXT_NAME];
    if (Object.hasOwn(saved, 'cleanPromptMode')) {
        delete saved.cleanPromptMode;
        saveSettingsDebounced();
    }
    if (Object.prototype.hasOwnProperty.call(saved, 'styleInjEnabled')) {
        delete saved.styleInjEnabled;
        saveSettingsDebounced();
    }
    Object.keys(DEFAULT_SETTINGS).forEach(k => {
        if (saved[k] === undefined) saved[k] = DEFAULT_SETTINGS[k];
    });
    if (saved._paginationDefault20Initialized !== true) {
        if (Number(saved.stagePageSize) === 50) saved.stagePageSize = DEFAULT_SETTINGS.stagePageSize;
        saved.charPageSize = niNormalizeStagePageSize(saved.charPageSize, DEFAULT_SETTINGS.charPageSize);
        saved._paginationDefault20Initialized = true;
        saveSettingsDebounced();
    }
    if (saved._allPaginationDefault20Initialized !== true) {
        if (Number(saved.plotPageSize) === 30) saved.plotPageSize = DEFAULT_SETTINGS.plotPageSize;
        if (Number(saved.unassignedPageSize) === 50) saved.unassignedPageSize = DEFAULT_SETTINGS.unassignedPageSize;
        if (Number(saved.transBookStagePageSize) === 30) saved.transBookStagePageSize = DEFAULT_SETTINGS.transBookStagePageSize;
        if (Number(saved.transBookNodePageSize) === 40) saved.transBookNodePageSize = DEFAULT_SETTINGS.transBookNodePageSize;
        saved._allPaginationDefault20Initialized = true;
        saveSettingsDebounced();
    }
    if (saved._rawInjectionDefault32000Initialized !== true) {
        if (Number(saved.plotInjMaxTokens) === 8000) {
            saved.plotInjMaxTokens = DEFAULT_SETTINGS.plotInjMaxTokens;
        }
        saved._rawInjectionDefault32000Initialized = true;
        saveSettingsDebounced();
    }
    if (niNormalizeVectorInjectionPreference(saved)) saveSettingsDebounced();
    if (saved._charAutoSleepInitialized !== true) {
        saved.charAutoSleepEnabled = true;
        saved._charAutoSleepInitialized = true;
        saveSettingsDebounced();
    }
    niUpgradeLegacyTbDefaultPrompts(saved);
    if (niUpgradeRoleplayPrompt(saved)) saveSettingsDebounced();

    // 还原轻量运行状态与当前小说标识；持久化阶段索引由独立 stages 文件加载
    if (saved._stageStates) S.stageStates = saved._stageStates;
    if (saved._stageSummaries) S.stageSummaries = saved._stageSummaries;
    if (saved._stageTitles) S.stageTitles = saved._stageTitles;
    if (saved._novelKey) S.novelKey = saved._novelKey;
    if (saved._heavyFileKey) S.heavyFileKey = saved._heavyFileKey;
    if (saved._fileFingerprint) S.fileFingerprint = saved._fileFingerprint;
    if (Array.isArray(saved._appendFingerprints)) S.appendFingerprints = saved._appendFingerprints.slice();
    if (Array.isArray(saved._appendSources)) S.appendSources = saved._appendSources.slice();
    if (saved._chunkKbUsed != null) S.chunkKbUsed = Number(saved._chunkKbUsed) || 0;
    if (saved._vecDone) S.vecDone = saved._vecDone;
    if (saved._stageVecDone) {
        S.stageVecDone = {};
        Object.entries(saved._stageVecDone).forEach(([k, v]) => {
            S.stageVecDone[Number(k)] = v;
        });
    }
    if (saved._stageVecExpected) {
        S.stageVecExpected = {};
        Object.entries(saved._stageVecExpected).forEach(([k, v]) => {
            const count = Math.max(0, parseInt(v, 10) || 0);
            if (count > 0) S.stageVecExpected[Number(k)] = count;
        });
    }
    if (saved._cleanDone != null) S.cleanDone = saved._cleanDone;
    if (saved._worldCategories) {
        S.worldCategories = saved._worldCategories;
    }
    // 同步插件开关 UI
    niSyncPluginToggleUI();

    // 加载后用 stageMap 重新同步所有 plot 的 stageIdx
    // stageMap key = main/pivot 数组下标
    // 同时补全 _chunkIdx 映射，确保角色 _firstChunkIdx 能命中
    if (S.stageMapN > 0 && Object.keys(S.stageMap).length > 0) {
        const mainArr2 = S.plots.main || [];
        const pivotArr2 = S.plots.pivot || [];
        mainArr2.forEach((plot, i) => {
            const mapped = S.stageMap[i] ?? S.stageMap[String(i)];
            if (mapped !== undefined && plot.stageIdx == null) {
                plot.stageIdx = mapped; plot.stageLabel = `第 ${mapped} 阶段`;
            }
        });
        pivotArr2.forEach((plot, i) => {
            const ci = mainArr2.length + i;
            const mapped = S.stageMap[ci] ?? S.stageMap[String(ci)];
            if (mapped !== undefined && plot.stageIdx == null) {
                plot.stageIdx = mapped; plot.stageLabel = `第 ${mapped} 阶段`;
            }
        });
        const subArr2 = S.plots.sub || [];
        subArr2.forEach(plot => {
            const mapped = niResolveSubPlotStageIdx(plot);
            if (mapped !== null && plot.stageIdx == null) { plot.stageIdx = mapped; plot.stageLabel = `第 ${mapped} 阶段`; }
        });
        niSyncSubPlotStageAssignments();
    }

    syncSettingsToUI();
    niLoadPlotPagesFromChat();
    niLoadStagePageFromChat();
    niLoadDeviationStateFromChat({ allowLegacyMigration: true, collapsed: true });

    // 启动时从服务端拉取重数据
    if (S.novelKey) {
        niServerLoadHeavy(S.novelKey, S.heavyFileKey, {
            chunks: false,
            legacyStages: saved,
        }).then(ok => {
            if (!ok) return;
            // 重数据已还原，刷新需要它的 UI
            if (canUseDerivedModules(S)) {
                if (S.chunkStatus.length) {
                    q('#ni-chunk-info') && (q('#ni-chunk-info').style.display = 'block');
                    q('#ni-st-chunks') && (q('#ni-st-chunks').textContent = S.chunkStatus.length);
                    renderChunkList();
                }
                niSyncCleanButtonState();
                niLoadPlotPagesFromChat();
                renderPlots(); renderCharacters(); buildStages(); niRenderWorldSettings();
                try { niUpdateOnboardUI(); } catch { /* 引导只是锦上添花 */ }
                try { niLoadStageViewPreference(); niApplyStageView(_niStageView, { persist: false }); } catch { /* 视图偏好坏了就用列表 */ }
                const cfg = extension_settings[EXT_NAME] || (extension_settings[EXT_NAME] = {});
                cfg._stageStates = { ...(S.stageStates || {}) };
                saveSettingsDebounced();
            }
            // Bug修复④：启动拉取重数据后刷新文风 UI
            {
                const resEl = q('#ni-style-result');
                if (resEl) resEl.value = S.styleGuide || '';
                const wrap = q('#ni-style-result-wrap');
                if (wrap) wrap.style.display = S.styleGuide ? 'block' : 'none';
                niSyncDeviationResultUI({ collapsed: true });
            }
        }).catch(e => console.warn('[NI] 启动拉取重数据失败:', e));
    }

    // 从 IndexedDB 反查真实向量状态，避免轻量设置里的 vecDone 与本机向量库不一致
    if (S.novelKey) {
        niReconcileVecStateFromDb().then(hasVectors => {
            if (hasVectors || S.stageMapN > 0) {
                buildStages();
            }
        }).catch(() => {});
    }
}


// ============================================================
// 服务端文件存储
// 文件名格式：
// ni_<用户快照名拼音>_<随机key>_core.json
// ni_<用户快照名拼音>_<随机key>_chunks.json
// ni_<用户快照名拼音>_<随机key>_stages.json
// 写：POST /api/files/upload body={name, data}
// 读：GET /user/files/<name>
// 删：POST /api/files/delete body={path:"user/files/<name>"}
// ============================================================

function niSaveSettings({ scheduleAutosave = true } = {}) {
    const cfg = extension_settings[EXT_NAME];
    cfg.cleanKey    = q('#ni-clean-key')?.value || cfg.cleanKey;
    cfg.cleanUrl    = q('#ni-clean-url')?.value || cfg.cleanUrl;
    cfg.cleanModel  = q('#ni-clean-model')?.value || cfg.cleanModel;
    cfg.cleanStream = q('#ni-clean-stream')?.checked ?? cfg.cleanStream;
    cfg.cleanAutoResume = q('#ni-clean-auto-resume')?.checked ?? cfg.cleanAutoResume;
    cfg.vecKey      = q('#ni-vec-key')?.value || cfg.vecKey;
    cfg.vecUrl      = q('#ni-vec-url')?.value || cfg.vecUrl;
    cfg.vecModel    = q('#ni-vec-model')?.value || cfg.vecModel;
    // 深度 0 是合法值（输入框 min="0"），用 || 会把 0 当成「没填」再改回默认值。
    cfg.injDepth    = niCfgInt('#ni-inj-depth', DEFAULT_SETTINGS.injDepth);
    cfg.vecInjPos   = niCfgInt('#ni-vec-inj-pos', DEFAULT_SETTINGS.vecInjPos);
    cfg.vecInjRole  = niCfgInt('#ni-vec-inj-role', DEFAULT_SETTINGS.vecInjRole);
    cfg.recallTopK  = niCfgInt('#ni-recall-topk', DEFAULT_SETTINGS.recallTopK);
    cfg.recallThresh= niCfgFloat('#ni-recall-thresh', DEFAULT_SETTINGS.recallThresh);
    cfg.vecInjMaxTokens = niNormalizeVectorInjectionMaxTokens(
        q('#ni-vec-inj-max-tokens')?.value,
        cfg.vecInjMaxTokens ?? DEFAULT_SETTINGS.vecInjMaxTokens,
    );
    cfg.vecChunkChars = niNormalizeVectorChunkChars(
        q('#ni-vec-chunk-chars')?.value,
        cfg.vecChunkChars ?? DEFAULT_SETTINGS.vecChunkChars,
    );
    cfg.vecKeepTopN = niNormalizeRecallIntInput(
        q('#ni-vec-keep-topn')?.value,
        cfg.vecKeepTopN ?? DEFAULT_SETTINGS.vecKeepTopN,
        { min: 0, max: 200 },
    );
    cfg.vecHistoryTopK = niNormalizeRecallIntInput(
        q('#ni-vec-history-topk')?.value,
        cfg.vecHistoryTopK ?? DEFAULT_SETTINGS.vecHistoryTopK,
        { min: 0, max: 50 },
    );
    cfg.vecMsgTag   = (q('#ni-vec-msg-tag')?.value || '').trim();
    cfg.vecMsgCount = parseInt(q('#ni-vec-msg-count')?.value) || DEFAULT_SETTINGS.vecMsgCount;
    cfg.charInjPos  = niCfgInt('#ni-char-inj-pos', DEFAULT_SETTINGS.charInjPos);
    cfg.charInjDepth= niCfgInt('#ni-char-inj-depth', DEFAULT_SETTINGS.charInjDepth);
    cfg.charInjRole = niCfgInt('#ni-char-inj-role', DEFAULT_SETTINGS.charInjRole);
    cfg.charAutoSleepEnabled = q('#ni-char-auto-sleep-btn')
        ? q('#ni-char-auto-sleep-btn').classList.contains('on')
        : (cfg.charAutoSleepEnabled ?? DEFAULT_SETTINGS.charAutoSleepEnabled);
    cfg.charPageSize = Math.max(1, Math.min(200,
        parseInt(q('#ni-char-page-size')?.value ?? cfg.charPageSize, 10) || DEFAULT_SETTINGS.charPageSize
    ));
    cfg.plotInjPos  = niCfgInt('#ni-plot-inj-pos', DEFAULT_SETTINGS.plotInjPos);
    cfg.plotInjDepth= niCfgInt('#ni-plot-inj-depth', DEFAULT_SETTINGS.plotInjDepth);
    cfg.plotInjRole = niCfgInt('#ni-plot-inj-role', DEFAULT_SETTINGS.plotInjRole);
    cfg.plotInjMaxTokens = niNormalizeRawInjectionMaxTokens(
        q('#ni-plot-inj-max-tokens')?.value ?? cfg.plotInjMaxTokens,
        DEFAULT_SETTINGS.plotInjMaxTokens,
    );
    cfg.stagePageSize = Math.max(1, Math.min(200,
        parseInt(q('#ni-stage-page-size')?.value ?? cfg.stagePageSize, 10) || DEFAULT_SETTINGS.stagePageSize
    ));
    // 未来剧情预告：两个数字输入都夹在合法区间里，避免手输的时候把注入撑爆。
    cfg.futurePlotStages = niNormalizeFuturePlotStageCount(
        q('#ni-future-stages')?.value,
        cfg.futurePlotStages ?? DEFAULT_SETTINGS.futurePlotStages,
    );
    cfg.futurePlotNodes = niNormalizeFuturePlotNodesPerStage(
        q('#ni-future-nodes')?.value,
        cfg.futurePlotNodes ?? DEFAULT_SETTINGS.futurePlotNodes,
    );
    const includeCurEl = q('#ni-future-include-cur');
    if (includeCurEl) cfg.futurePlotIncludeCurrent = includeCurEl.checked !== false;
    const signpostEl = q('#ni-future-signpost-chk');
    if (signpostEl) cfg.futurePlotSignpostMode = signpostEl.checked === true;
    const fidFsEl = q('#ni-fid-foreshadow-chk');
    if (fidFsEl) cfg.fidForeshadowEnabled = fidFsEl.checked !== false;
    const fidVoiceEl = q('#ni-fid-voice-chk');
    if (fidVoiceEl) cfg.fidVoiceEnabled = fidVoiceEl.checked !== false;
    const fidRelEl = q('#ni-fid-relgraph-chk');
    if (fidRelEl) cfg.fidRelGraphEnabled = fidRelEl.checked !== false;
    const fidPivotEl = q('#ni-fid-pivot-prose-chk');
    if (fidPivotEl) cfg.fidPivotProseEnabled = fidPivotEl.checked !== false;
    const preqTitleEl = q('#ni-prequel-title');
    if (preqTitleEl) cfg.prequelTitle = preqTitleEl.value.trim();
    const preqTextEl = q('#ni-prequel-text');
    if (preqTextEl) cfg.prequelText = preqTextEl.value;
    const relCustomEl = q('#ni-relgraph-custom');
    if (relCustomEl) cfg.relGraphCustom = relCustomEl.value;
    cfg.novelLibraryPageSize = Math.max(1, Math.min(200,
        parseInt(q('#ni-lib-page-size')?.value ?? cfg.novelLibraryPageSize, 10) || DEFAULT_SETTINGS.novelLibraryPageSize
    ));
    cfg.devPrompt   = q('#ni-dev-pt-content')?.value || cfg.devPrompt || DEFAULT_SETTINGS.devPrompt;
    cfg.devInjPos   = niCfgInt('#ni-dev-inj-pos', DEFAULT_SETTINGS.devInjPos);
    cfg.devInjDepth = niCfgInt('#ni-dev-inj-depth', DEFAULT_SETTINGS.devInjDepth);
    cfg.devInjRole  = niCfgInt('#ni-dev-inj-role', DEFAULT_SETTINGS.devInjRole);
    cfg.devAutoUpdateEnabled = q('#ni-dev-auto-enabled')?.checked ?? (cfg.devAutoUpdateEnabled ?? DEFAULT_SETTINGS.devAutoUpdateEnabled);
    cfg.devAutoUpdateEvery = niCfgBoundInt('#ni-dev-auto-every', DEFAULT_SETTINGS.devAutoUpdateEvery, 1, 9999);
    cfg.devManualMsgCount = niCfgBoundInt('#ni-dev-manual-msg-count', DEFAULT_SETTINGS.devManualMsgCount, 1, 200);
    cfg.rawInjMode  = niNormalizeRawInjMode(q('#ni-raw-inj-mode')?.value ?? cfg.rawInjMode);
    cfg.chunkKb     = parseInt(q('#ni-chunk-kb')?.value) || DEFAULT_SETTINGS.chunkKb;
    cfg.customPrompt    = q('#ni-pt-content')?.value || CLEAN_PROMPT;
    cfg.roleplayPrompt  = q('#ni-stage-pt-content')?.value || extension_settings[EXT_NAME]?.roleplayPrompt || ROLEPLAY_PROMPT;
    cfg.roleplayEnabled = q('#ni-stage-pt-enabled')?.checked ?? (extension_settings[EXT_NAME]?.roleplayEnabled !== false);
    if (q('#ni-global-source-tavern')?.checked) {
        cfg.globalPromptSource = 'tavern';
    } else if (q('#ni-global-source-builtin')?.checked) {
        cfg.globalPromptSource = 'builtin';
    } else if (q('#ni-global-source-none')?.checked) {
        cfg.globalPromptSource = 'none';
    } else {
        cfg.globalPromptSource = niNormalizeGlobalPromptSource(cfg.globalPromptSource);
    }
    cfg.globalPromptPresetName = q('#ni-global-preset-name')?.value ?? cfg.globalPromptPresetName ?? '';
    const _gp = q('#ni-global-pt-content')?.value;
    cfg.globalPrompt = (_gp && _gp.trim()) ? _gp : (extension_settings[EXT_NAME]?.globalPrompt ?? GLOBAL_PROMPT);
    cfg.globalTailPrompt = q('#ni-global-tail-pt-content')?.value ?? (extension_settings[EXT_NAME]?.globalTailPrompt ?? GLOBAL_TAIL_PROMPT);
    cfg.globalHeadInjPos = niCfgInt('#ni-global-head-inj-pos', DEFAULT_SETTINGS.globalHeadInjPos);
    cfg.globalHeadInjDepth = niCfgInt('#ni-global-head-inj-depth', DEFAULT_SETTINGS.globalHeadInjDepth);
    cfg.globalHeadInjRole = niCfgInt('#ni-global-head-inj-role', DEFAULT_SETTINGS.globalHeadInjRole);
    cfg.globalTailInjPos = niCfgInt('#ni-global-tail-inj-pos', DEFAULT_SETTINGS.globalTailInjPos);
    cfg.globalTailInjDepth = niCfgInt('#ni-global-tail-inj-depth', DEFAULT_SETTINGS.globalTailInjDepth);
    cfg.globalTailInjRole = niCfgInt('#ni-global-tail-inj-role', DEFAULT_SETTINGS.globalTailInjRole);
    cfg.apiTimeoutMin = Math.max(1, parseInt(q('#ni-api-timeout')?.value) || DEFAULT_SETTINGS.apiTimeoutMin);
    cfg.apiRateLimit  = Math.max(0, niCfgInt('#ni-rate-limit', DEFAULT_SETTINGS.apiRateLimit));
    cfg.apiConcurrency = niCfgBoundInt('#ni-api-concurrency', DEFAULT_SETTINGS.apiConcurrency, 0, 99);
    cfg.vecRateLimit  = Math.max(0, niCfgInt('#ni-vec-rate-limit', DEFAULT_SETTINGS.vecRateLimit));
    cfg.vecConcurrency = niCfgBoundInt('#ni-vec-concurrency', DEFAULT_SETTINGS.vecConcurrency, 0, 99);
    cfg.vecBatchSize = niCfgBoundInt('#ni-vec-batch-size', DEFAULT_SETTINGS.vecBatchSize, 1, 100);
    // 持久化运行时数据
    const nextNovelKey = S.novelKey || '';
    if ((cfg._novelKey || '') !== nextNovelKey) {
        delete cfg._stageMap;
        delete cfg._stageMapN;
        delete cfg._chunkStageMap;
    }
    cfg._stageStates   = S.stageStates;
    cfg._stageSummaries= S.stageSummaries;
    cfg._stageTitles   = S.stageTitles;
    cfg._novelKey      = nextNovelKey;
    cfg._heavyFileKey  = S.heavyFileKey;
    cfg._fileFingerprint = S.fileFingerprint;
    cfg._appendFingerprints = S.appendFingerprints || [];
    cfg._appendSources = S.appendSources || [];
    cfg._chunkKbUsed   = S.chunkKbUsed;
    cfg._vecDone       = S.vecDone;
    cfg._stageVecDone  = S.stageVecDone;
    cfg._stageVecExpected = S.stageVecExpected;
    cfg._cleanDone     = S.cleanDone;
    cfg._worldCategories = niGetWorldCategories();
    niClearLegacyDeviationSettings();
    // `?? 默认值` 挡不住 NaN（parseInt('') 得到 NaN，NaN ?? x 仍是 NaN），
    // 输入框被清空时会把 NaN 存进设置、注入位置随之失效。统一走 niCfgInt。
    cfg.worldInjPos   = niCfgInt('#ni-world-inj-pos', DEFAULT_SETTINGS.worldInjPos);
    cfg.worldInjDepth = niCfgInt('#ni-world-inj-depth', DEFAULT_SETTINGS.worldInjDepth);
    cfg.worldInjRole  = niCfgInt('#ni-world-inj-role', DEFAULT_SETTINGS.worldInjRole);

    // 文风设置
    cfg.styleInjPos   = niCfgInt('#ni-style-inj-pos2', DEFAULT_SETTINGS.styleInjPos);
    cfg.styleInjDepth = niCfgInt('#ni-style-inj-depth2', DEFAULT_SETTINGS.styleInjDepth);
    cfg.styleInjRole  = niCfgInt('#ni-style-inj-role2', DEFAULT_SETTINGS.styleInjRole);
    cfg.styleSampleLen= parseInt(q('#ni-style-sample-len')?.value) || DEFAULT_SETTINGS.styleSampleLen;
    cfg.styleChunkIdx = parseInt(q('#ni-style-chunk-sel')?.value)  || 0;
    cfg.styleMode     = q('#ni-style-mode')?.value                 ?? DEFAULT_SETTINGS.styleMode;
    cfg.autoSaveEnabled = q('#ni-autosave-chk')?.checked ?? (cfg.autoSaveEnabled ?? DEFAULT_SETTINGS.autoSaveEnabled);

    // 穿书字段（原尾部猴子补丁合并回主函数，确保本地调用也完整落盘）
    if (cfg.pluginEnabled !== false) {
        cfg.transBookMode = document.getElementById('ni-tb-chk')?.checked ?? cfg.transBookMode;
    }
    cfg.tbAdvancePrompt    = document.getElementById('ni-tb-advance-prompt')?.value    || cfg.tbAdvancePrompt;
    cfg.tbInferPrompt      = document.getElementById('ni-tb-infer-prompt')?.value      || cfg.tbInferPrompt;
    cfg.tbOngoingPrompt    = document.getElementById('ni-tb-ongoing-prompt')?.value    || cfg.tbOngoingPrompt;
    cfg.tbDisplayStatusbar = document.getElementById('ni-tb-display-statusbar')?.checked ?? cfg.tbDisplayStatusbar;
    cfg.tbDisplayPopup     = document.getElementById('ni-tb-display-popup')?.checked     ?? cfg.tbDisplayPopup;
    cfg.tbLightRecallMode  = document.getElementById('ni-tb-light-recall-mode')?.checked ?? cfg.tbLightRecallMode;
    cfg.tbImmersionMode    = document.getElementById('ni-tb-immersion-mode')?.checked    ?? cfg.tbImmersionMode;
    cfg.tbImmersionPrompt  = document.getElementById('ni-tb-immersion-prompt')?.value    || cfg.tbImmersionPrompt || TB_DEFAULT_IMMERSION_PROMPT;

    saveSettingsDebounced();
    if (scheduleAutosave) niAutosave?.schedule();
}

async function niSaveStageRuntimeSettings({ saveMapping = false } = {}) {
    const cfg = extension_settings[EXT_NAME] || (extension_settings[EXT_NAME] = {});
    cfg._stageStates = { ...(S.stageStates || {}) };
    saveSettingsDebounced();
    if (saveMapping && S.novelKey) {
        try {
            await niServerSaveStages(S.novelKey, S.heavyFileKey);
        } catch (e) {
            console.warn('[NI] 阶段划分独立保存失败:', e);
        }
    }
    niAutosave?.schedule();
}

/**
 * 进度锚点：用户在阶段页手动指定的「我演到第几阶段」。
 *
 * 只在普通模式下生效（穿书模式本来就有当前节点可锚定，手动锚点只会添乱）。
 * 返回 null 表示「没设置，按原来的办法算」。
 */
function niResolveProgressAnchorStageIdx(cfg = extension_settings[EXT_NAME] || {}) {
    return niResolveProgressAnchorStage({
        transBookMode: !!cfg.transBookMode,
        progressStageIdx: cfg.progressStageIdx,
        stageCount: S.stageMapN,
    });
}

function niGetProgressAnchorNodeId(cfg = extension_settings[EXT_NAME] || {}) {
    const nodeId = String(cfg.progressNodeId || '').trim();
    return nodeId || '';
}

function niResolveStageInjectionExecutionPlan(cfg = extension_settings[EXT_NAME] || {}, { allNodes = null } = {}) {
    const enabledStages = [];
    for (let i = 1; i <= S.stageMapN; i++) {
        if (S.stageStates[i] !== false) enabledStages.push(i);
    }
    const { rawStages, vectorInjectionDisabled } = niResolveStageInjectionPlan({
        enabledStages,
        stageVecDone: S.stageVecDone,
        settings: cfg,
    });

    let curTbNode = null;
    if (cfg.transBookMode) {
        curTbNode = niTbGetInjectionNode(niGetTbNodes(allNodes));
    }
    const vectorRecallScope = niResolveVectorRecallStageScopes({
        enabledStages,
        stageVecDone: S.stageVecDone,
        currentStageIdx: curTbNode?.stageIdx,
    });
    const directStageCurrentIdx = niResolveProgressAnchorStageIdx(cfg) ?? curTbNode?.stageIdx ?? vectorRecallScope.boundaryStageIdx;
    const directStageInjectionStages = niResolveDirectStageInjectionStages({
        rawStages,
        transBookMode: !!cfg.transBookMode,
        currentStageIdx: directStageCurrentIdx,
        paused: !!S.tbPaused,
    });

    // 「当前阶段全量直注」：把当前阶段从向量召回挪进整段直注，更早阶段继续走召回。
    const fullStagePlan = niResolveFullStageInjectionPlan({
        plan: {
            enabledStages,
            directStageInjectionStages,
        },
        vectorRecallScope,
        enabled: niIsFullStageInjectionEnabled(cfg),
        currentStageIdx: directStageCurrentIdx,
        settings: cfg,
        // 只有「一个 chunk 里的节点全被屏蔽」才算整块屏蔽：把节点→chunk 的归属
        // 交给统一入口算一次，避免在召回热路径里反复遍历全部剧情节点。
        explicitPlotEntries: allNodes || getAllPlotsInStoryOrder(S),
    });

    return {
        enabledStages,
        rawStages,
        vectorInjectionDisabled,
        curTbNode,
        vectorRecallScope: fullStagePlan.vectorRecallScope,
        directStageCurrentIdx,
        directStageInjectionStages: fullStagePlan.directStageInjectionStages,
        fullStageInjectionEnabled: fullStagePlan.fullInjectEnabled,
        fullStageInjectionStageIdx: fullStagePlan.fullInjectStageIdx,
        fullStageInjectionApplied: fullStagePlan.fullInjectApplied,
        blockedRecallContext: fullStagePlan.blockedRecallContext,
        blockedRecallChunkIdxs: fullStagePlan.blockedChunkIdxs || [],
        blockedRecallStageIdxs: fullStagePlan.blockedStageIdxs || [],
    };
}

function niBuildStageInjectionPayloadForPlan(plan, cfg = extension_settings[EXT_NAME] || {}, { runtimeIndex: precomputedIndex = null } = {}) {
    const rawMode = niNormalizeRawInjMode(cfg.rawInjMode);
    const runtimeIndex = precomputedIndex || niBuildStageRuntimeIndex(S);
    const maxTokens = niNormalizeRawInjectionMaxTokens(
        cfg.plotInjMaxTokens,
        DEFAULT_SETTINGS.plotInjMaxTokens,
    );
    // 整阶段全量直注时，穿书模式也必须发「整个阶段」，不能收紧成当前节点一个。
    const fullInjectActive = plan.fullStageInjectionApplied === true;
    plan.fullStageInjectionWholeStageSent = false;
    // 屏蔽要在两条注入路径上都生效：向量召回侧已按块过滤，阶段直注侧在这里把
    // 被屏蔽的节点（或整段被屏蔽的阶段）从直注正文里剔掉。
    const blockedRecallContext = plan.blockedRecallContext?.active
        ? plan.blockedRecallContext
        : null;
    const blockedChunkIdxs = plan.blockedRecallChunkIdxs || [];
    // 被整段屏蔽的阶段从这里就摘掉，而不是只靠在 getDetailText 里返回空串：
    // 空正文会走「摘要兜底」分支，把该阶段的概括照样注入出去（漏网）。
    const stageIndices = niExcludeBlockedStageIndices(
        plan.directStageInjectionStages,
        blockedRecallContext,
    );
    const payload = niBuildStageInjectionPayload({
        stageIndices,
        currentStageIdx: plan.directStageCurrentIdx,
        maxTokens,
        rawMode,
        // 当前阶段整段直注时换用宽预算，不拿「未向量阶段单轮上限」裁剪它。
        fullInject: fullInjectActive,
        getDetailText: si => {
            const getCompressedChunkText = ci => (S.chunkResults[ci] && S.chunkResults[ci].trim())
                ? S.chunkResults[ci]
                : (S.chunks[ci] || '');
            const blockFilter = niBuildStageBlockedNodeFilter(blockedRecallContext, si);
            if (fullInjectActive) {
                // 整阶段直注要在穿书模式下发「这个阶段的全部节点」，不能收紧成当前节点；
                // 被屏蔽的节点在这里被摘掉，其余照发。
                const wholeStageText = niBuildTransbookWholeStageDetailText(si, {
                    rawMode,
                    getCompressedChunkText,
                    runtimeIndex,
                    blockedContext: blockedRecallContext,
                    blockedChunkIdxs,
                });
                if (wholeStageText) {
                    plan.fullStageInjectionWholeStageSent = true;
                    return wholeStageText;
                }
            }
            // 普通穿书模式只发当前正在进行的那个节点；阶段里排在它后面的还没演到。
            const tbDetail = niBuildTransbookStageDetailText(si, plan.curTbNode, {
                rawMode,
                getCompressedChunkText,
                blockedContext: blockedRecallContext,
            });
            if (tbDetail != null) return tbDetail;

            if (rawMode === 'compressed') {
                const chunkIdxSet = runtimeIndex.chunkIdxsByStage[si] || new Set();
                const blockedChunkSet = new Set(blockedChunkIdxs.map(chunkIdx => Number(chunkIdx)));
                const texts = [...chunkIdxSet].sort((a, b) => a - b)
                    .filter(chunkIdx => !blockedChunkSet.has(Number(chunkIdx)))
                    .map(getCompressedChunkText)
                    .filter(text => String(text || '').trim());
                return texts.length ? `【第 ${si} 阶段压缩原文】\n${texts.join('\n')}` : '';
            }
            const nodes = runtimeIndex.nodesByStage[si] || { main: [], sub: [], pivot: [] };
            const allNodes = niMergeStageNodes(nodes, { filter: blockFilter });
            if (!allNodes.length) return '';
            return `【第 ${si} 阶段剧情节点】\n${allNodes
                .map(plot => `· ${plot.title || '未命名节点'}：${plot.body || plot.content || ''}`)
                .join('\n')}`;
        },
        getSummaryText: si => {
            const summary = String(S.stageSummaries?.[si] || '').trim();
            return summary ? `【第 ${si} 阶段概括】\n${summary}` : '';
        },
    });
    return payload;
}

function niBuildStageInjectionBudgetPreview(precomputedPlan = null) {
    const cfg = extension_settings[EXT_NAME] || {};
    const plan = precomputedPlan || niResolveStageInjectionExecutionPlan(cfg);
    if (!plan.directStageInjectionStages.length) return null;
    return niBuildStageInjectionPayloadForPlan(plan, cfg);
}

/**
 * 本轮是否已经把「当前阶段整阶段剧情」注入出去了？
 *
 * 是的话，穿书模式的「持续提示词」就不能再注入一次当前节点——它里面的
 * {B_BODY} 正是同一段节点正文，用户会看到同一段剧情进两次。
 *
 * 注意：`fullStageInjectionWholeStageSent` 不是 plan 的固有字段，它由
 * `niBuildStageInjectionPayloadForPlan` 在真正构建正文时写回。而这里的 plan 是
 * 现解析出来的新对象，不构建就永远是 undefined —— 以前正是这样导致本函数恒为
 * false、重复注入一直没被拦住。所以这里必须真的构建一次正文再读回。
 */
function niTbFullStageInjectionCoversCurrentNode() {
    if (!extension_settings[EXT_NAME]?.transBookMode) return false;
    const cfg = extension_settings[EXT_NAME] || {};
    if (!niIsFullStageInjectionEnabled(cfg)) return false;
    const plan = niResolveStageInjectionExecutionPlan(cfg);
    if (plan.fullStageInjectionApplied !== true) return false;
    niBuildStageInjectionPayloadForPlan(plan, cfg);
    return plan.fullStageInjectionWholeStageSent === true;
}

function niUpdateStageInjectionBudgetNote(result = null, {
    visible,
    plan: precomputedPlan = null,
} = {}) {
    const note = q('#ni-stage-inj-budget-note');
    if (!note) return;
    let displayResult = result;
    let shouldDisplay = visible;
    if (displayResult == null && shouldDisplay !== false) {
        displayResult = niBuildStageInjectionBudgetPreview(precomputedPlan);
        if (shouldDisplay == null) shouldDisplay = !!displayResult;
    }
    if (shouldDisplay == null) shouldDisplay = !!displayResult;
    note.style.display = shouldDisplay ? '' : 'none';
    if (!shouldDisplay) {
        note.classList.remove('ni-stage-budget-warning');
        return;
    }
    const cfg = extension_settings[EXT_NAME] || {};
    const maxTokens = niNormalizeRawInjectionMaxTokens(
        cfg.plotInjMaxTokens,
        DEFAULT_SETTINGS.plotInjMaxTokens,
    );
    if (!displayResult) {
        if (cfg.transBookMode) {
            note.style.display = 'none';
            note.classList.remove('ni-stage-budget-warning');
            return;
        }
        note.textContent = `未向量阶段单轮注入上限：${maxTokens.toLocaleString()} Token`;
        note.classList.remove('ni-stage-budget-warning');
        return;
    }
    const summaryCount = displayResult.summaryStages?.length || 0;
    const omittedCount = displayResult.omittedStages?.length || 0;
    const emptyCount = displayResult.emptyStages?.length || 0;
    const parts = [`本轮约 ${Number(displayResult.estimatedTokens || 0).toLocaleString()} Token`];
    if (summaryCount) parts.push(`${summaryCount} 个阶段使用概括`);
    if (omittedCount) parts.push(`${omittedCount} 个阶段因超出上限未注入`);
    if (emptyCount) parts.push(`${emptyCount} 个阶段无可用内容`);
    if (displayResult.truncated === true) parts.push('当前阶段内容已按上限截断');
    // 整段直注时「单轮最多 Token」不参与裁剪，上限说明要跟着换，否则会误导。
    const effectiveMaxTokens = displayResult.fullInject === true
        ? niNormalizeRawInjectionMaxTokens(NI_FULL_STAGE_INJECTION_MAX_TOKENS)
        : maxTokens;
    if (displayResult.fullInject === true) parts.push('当前阶段整段直注');
    const limitSuffix = cfg.transBookMode
        ? ''
        : `（上限 ${effectiveMaxTokens.toLocaleString()}）`;
    note.textContent = `${parts.join('，')}${limitSuffix}`;
    note.classList.toggle('ni-stage-budget-warning', omittedCount > 0 || displayResult.truncated === true);
}

function syncSettingsToUI() {
    const cfg = extension_settings[EXT_NAME] || {};
    sv('#ni-clean-key',    cfg.cleanKey    || '');
    sv('#ni-clean-url',    cfg.cleanUrl    || DEFAULT_SETTINGS.cleanUrl);
    sv('#ni-clean-model',  cfg.cleanModel  || DEFAULT_SETTINGS.cleanModel);
    const streamEl = q('#ni-clean-stream');
    if (streamEl) {
        streamEl.checked = cfg.cleanStream ?? DEFAULT_SETTINGS.cleanStream;
        const pill = q('#ni-stream-pill');
        if (pill) pill.textContent = streamEl.checked ? '开' : '关';
    }
    const autoResumeEl = q('#ni-clean-auto-resume');
    if (autoResumeEl) {
        autoResumeEl.checked = !!(cfg.cleanAutoResume ?? DEFAULT_SETTINGS.cleanAutoResume);
        const autoResumePill = q('#ni-clean-auto-resume-pill');
        if (autoResumePill) autoResumePill.textContent = autoResumeEl.checked ? '开' : '关';
    }
    sv('#ni-vec-key',      cfg.vecKey      || '');
    sv('#ni-vec-url',      cfg.vecUrl      || DEFAULT_SETTINGS.vecUrl);
    sv('#ni-vec-model',    cfg.vecModel    || DEFAULT_SETTINGS.vecModel);
    sv('#ni-inj-depth',    cfg.injDepth    ?? DEFAULT_SETTINGS.injDepth);
    sv('#ni-vec-inj-pos',  cfg.vecInjPos   ?? DEFAULT_SETTINGS.vecInjPos);
    sv('#ni-vec-inj-role', cfg.vecInjRole  ?? DEFAULT_SETTINGS.vecInjRole);
    sv('#ni-recall-topk',  cfg.recallTopK  ?? DEFAULT_SETTINGS.recallTopK);
    sv('#ni-recall-thresh',cfg.recallThresh?? DEFAULT_SETTINGS.recallThresh);
    sv('#ni-vec-inj-max-tokens', niNormalizeVectorInjectionMaxTokens(
        cfg.vecInjMaxTokens,
        DEFAULT_SETTINGS.vecInjMaxTokens,
    ));
    sv('#ni-vec-chunk-chars', niNormalizeVectorChunkChars(
        cfg.vecChunkChars,
        DEFAULT_SETTINGS.vecChunkChars,
    ));
    sv('#ni-vec-keep-topn', niNormalizeRecallIntInput(
        cfg.vecKeepTopN,
        DEFAULT_SETTINGS.vecKeepTopN,
        { min: 0, max: 200 },
    ));
    sv('#ni-vec-history-topk', niNormalizeRecallIntInput(
        cfg.vecHistoryTopK,
        DEFAULT_SETTINGS.vecHistoryTopK,
        { min: 0, max: 50 },
    ));
    sv('#ni-vec-msg-tag',  cfg.vecMsgTag   ?? DEFAULT_SETTINGS.vecMsgTag);
    sv('#ni-vec-msg-count', cfg.vecMsgCount ?? DEFAULT_SETTINGS.vecMsgCount);
    sv('#ni-char-inj-pos', cfg.charInjPos  ?? DEFAULT_SETTINGS.charInjPos);
    sv('#ni-char-inj-depth',cfg.charInjDepth?? DEFAULT_SETTINGS.charInjDepth);
    sv('#ni-char-inj-role',cfg.charInjRole ?? DEFAULT_SETTINGS.charInjRole);
    sv('#ni-char-page-size', cfg.charPageSize ?? DEFAULT_SETTINGS.charPageSize);
    niSyncCharAutoSleepUI();
    sv('#ni-plot-inj-pos', cfg.plotInjPos  ?? DEFAULT_SETTINGS.plotInjPos);
    sv('#ni-plot-inj-depth',cfg.plotInjDepth?? DEFAULT_SETTINGS.plotInjDepth);
    sv('#ni-plot-inj-role',cfg.plotInjRole ?? DEFAULT_SETTINGS.plotInjRole);
    sv('#ni-plot-inj-max-tokens', cfg.plotInjMaxTokens ?? DEFAULT_SETTINGS.plotInjMaxTokens);
    sv('#ni-stage-page-size', cfg.stagePageSize ?? DEFAULT_SETTINGS.stagePageSize);
    sv('#ni-lib-page-size', cfg.novelLibraryPageSize ?? DEFAULT_SETTINGS.novelLibraryPageSize);
    niUpdateStageInjectionBudgetNote();
    niUpdateStageFullInjectUI();
    niUpdateFuturePlotUI();
    niRefreshStageBlockToolbar();
    sv('#ni-dev-inj-pos', cfg.devInjPos  ?? DEFAULT_SETTINGS.devInjPos);
    sv('#ni-dev-inj-depth',cfg.devInjDepth?? DEFAULT_SETTINGS.devInjDepth);
    sv('#ni-dev-inj-role',cfg.devInjRole ?? DEFAULT_SETTINGS.devInjRole);
    sv('#ni-dev-auto-every', niBoundIntValue(cfg.devAutoUpdateEvery, DEFAULT_SETTINGS.devAutoUpdateEvery, 1, 9999));
    sv('#ni-dev-manual-msg-count', cfg.devManualMsgCount ?? DEFAULT_SETTINGS.devManualMsgCount);
    const devAutoEl = q('#ni-dev-auto-enabled');
    if (devAutoEl) devAutoEl.checked = !!(cfg.devAutoUpdateEnabled ?? DEFAULT_SETTINGS.devAutoUpdateEnabled);
    niSyncDevAutoUI();
    sv('#ni-raw-inj-mode', cfg.rawInjMode  ?? DEFAULT_SETTINGS.rawInjMode);
    sv('#ni-global-head-inj-pos', cfg.globalHeadInjPos ?? DEFAULT_SETTINGS.globalHeadInjPos);
    sv('#ni-global-head-inj-depth', cfg.globalHeadInjDepth ?? DEFAULT_SETTINGS.globalHeadInjDepth);
    sv('#ni-global-head-inj-role', cfg.globalHeadInjRole ?? DEFAULT_SETTINGS.globalHeadInjRole);
    sv('#ni-global-tail-inj-pos', cfg.globalTailInjPos ?? DEFAULT_SETTINGS.globalTailInjPos);
    sv('#ni-global-tail-inj-depth', cfg.globalTailInjDepth ?? DEFAULT_SETTINGS.globalTailInjDepth);
    sv('#ni-global-tail-inj-role', cfg.globalTailInjRole ?? DEFAULT_SETTINGS.globalTailInjRole);
    sv('#ni-world-inj-pos',  cfg.worldInjPos   ?? DEFAULT_SETTINGS.worldInjPos);
    sv('#ni-world-inj-depth',cfg.worldInjDepth ?? DEFAULT_SETTINGS.worldInjDepth);
    sv('#ni-world-inj-role', cfg.worldInjRole  ?? DEFAULT_SETTINGS.worldInjRole);
    // 文风设置
    sv('#ni-style-inj-pos2',  cfg.styleInjPos   ?? DEFAULT_SETTINGS.styleInjPos);
    sv('#ni-style-inj-depth2',cfg.styleInjDepth ?? DEFAULT_SETTINGS.styleInjDepth);
    sv('#ni-style-inj-role2', cfg.styleInjRole  ?? DEFAULT_SETTINGS.styleInjRole);
    sv('#ni-style-sample-len',cfg.styleSampleLen ?? DEFAULT_SETTINGS.styleSampleLen);
    sv('#ni-style-mode',      cfg.styleMode      ?? DEFAULT_SETTINGS.styleMode);
    const stylePtEl = q('#ni-style-pt-content');
    if (stylePtEl) stylePtEl.value = cfg.stylePrompt || STYLE_PROMPT;
    const devPtEl = q('#ni-dev-pt-content');
    if (devPtEl) devPtEl.value = cfg.devPrompt || DEFAULT_SETTINGS.devPrompt;
    niSyncDeviationResultUI({ collapsed: true });
    // Bug修复②③：始终刷新文风结果 UI，有内容则显示，无内容则隐藏
    {
        const resEl = q('#ni-style-result');
        if (resEl) resEl.value = S.styleGuide || '';
        const wrap = q('#ni-style-result-wrap');
        if (wrap) wrap.style.display = S.styleGuide ? 'block' : 'none';
    }
    niStyleSyncMode();
    niRenderUserSubUI();
    sv('#ni-chunk-kb',     cfg.chunkKb     ?? DEFAULT_SETTINGS.chunkKb);
    sv('#ni-api-timeout',  cfg.apiTimeoutMin ?? DEFAULT_SETTINGS.apiTimeoutMin);
    sv('#ni-rate-limit',   cfg.apiRateLimit  ?? DEFAULT_SETTINGS.apiRateLimit);
    sv('#ni-api-concurrency', cfg.apiConcurrency ?? DEFAULT_SETTINGS.apiConcurrency);
    sv('#ni-vec-rate-limit', cfg.vecRateLimit ?? DEFAULT_SETTINGS.vecRateLimit);
    sv('#ni-vec-concurrency', cfg.vecConcurrency ?? DEFAULT_SETTINGS.vecConcurrency);
    sv('#ni-vec-batch-size', cfg.vecBatchSize ?? DEFAULT_SETTINGS.vecBatchSize);
    niSyncThemeUI();
    niApplyCurrentTheme();
    const ptEl = q('#ni-pt-content');
    if (ptEl) ptEl.value = extension_settings[EXT_NAME]?.customPrompt || CLEAN_PROMPT;
    const globalPtEl = q('#ni-global-pt-content');
    if (globalPtEl) globalPtEl.value = cfg.globalPrompt ?? GLOBAL_PROMPT;
    const globalTailPtEl = q('#ni-global-tail-pt-content');
    if (globalTailPtEl) globalTailPtEl.value = cfg.globalTailPrompt ?? GLOBAL_TAIL_PROMPT;
    niSyncGlobalPromptSourceUI(cfg);
    // 穿书字段同步（原尾部猴子补丁合并回主函数）
    const tbChk = document.getElementById('ni-tb-chk');
    if (tbChk) niSyncTransBookToggleUI();
    const tbAdvEl = document.getElementById('ni-tb-advance-prompt');
    if (tbAdvEl) tbAdvEl.value = cfg.tbAdvancePrompt || TB_DEFAULT_ADVANCE_PROMPT;
    const tbInferEl = document.getElementById('ni-tb-infer-prompt');
    if (tbInferEl) tbInferEl.value = cfg.tbInferPrompt || TB_DEFAULT_INFER_PROMPT;
    const tbOngoingEl = document.getElementById('ni-tb-ongoing-prompt');
    if (tbOngoingEl) tbOngoingEl.value = cfg.tbOngoingPrompt || TB_DEFAULT_ONGOING_PROMPT;
    const tbStatusbarChk = document.getElementById('ni-tb-display-statusbar');
    if (tbStatusbarChk) tbStatusbarChk.checked = !!cfg.tbDisplayStatusbar;
    const tbPopupChk = document.getElementById('ni-tb-display-popup');
    if (tbPopupChk) tbPopupChk.checked = !!cfg.tbDisplayPopup;
    const tbLightChk = document.getElementById('ni-tb-light-recall-mode');
    if (tbLightChk) tbLightChk.checked = !!cfg.tbLightRecallMode;
    const tbImmChk = document.getElementById('ni-tb-immersion-mode');
    if (tbImmChk) tbImmChk.checked = !!cfg.tbImmersionMode;
    const tbImmEl = document.getElementById('ni-tb-immersion-prompt');
    if (tbImmEl) tbImmEl.value = cfg.tbImmersionPrompt || TB_DEFAULT_IMMERSION_PROMPT;
    // 原著还原增强 & 预算档位同步
    const signpostChk = q('#ni-future-signpost-chk');
    if (signpostChk) signpostChk.checked = cfg.futurePlotSignpostMode === true;
    const fidFsChk = q('#ni-fid-foreshadow-chk');
    if (fidFsChk) fidFsChk.checked = cfg.fidForeshadowEnabled !== false;
    const fidVoiceChk = q('#ni-fid-voice-chk');
    if (fidVoiceChk) fidVoiceChk.checked = cfg.fidVoiceEnabled !== false;
    const fidRelChk = q('#ni-fid-relgraph-chk');
    if (fidRelChk) fidRelChk.checked = cfg.fidRelGraphEnabled !== false;
    const fidPivotChk = q('#ni-fid-pivot-prose-chk');
    if (fidPivotChk) fidPivotChk.checked = cfg.fidPivotProseEnabled !== false;
    const preqTitleEl = q('#ni-prequel-title');
    if (preqTitleEl) preqTitleEl.value = cfg.prequelTitle || '';
    const preqTextEl = q('#ni-prequel-text');
    if (preqTextEl) preqTextEl.value = cfg.prequelText || '';
    const relCustomEl = q('#ni-relgraph-custom');
    if (relCustomEl) relCustomEl.value = cfg.relGraphCustom || '';
    if (typeof niRefreshFidelityUI === 'function') niRefreshFidelityUI(cfg);
    try {
        niUpdateProgressAnchorUI();
    } catch (e) {
        console.warn('[NI] 同步进度锚点失败:', e);
    }
    niCleanRequestView.initialize();
    niCleanRequestView.invalidatePreview();
    // 修复：初始化时同步渲染小说库，不依赖导航按钮点击
    niRenderNovelLibrary();
    // 同步穿书模式状态文字
    const _tbChk = q('#ni-tb-chk');
    const _tbStateTxt = q('#ni-tb-state');
    if (_tbChk && _tbStateTxt) {
        _tbChk.checked = !!cfg.transBookMode;
        _tbStateTxt.textContent = _tbChk.checked ? '开' : '关';
    }
}

// ============================================================
// DOM 工具
// ============================================================
const q  = sel => document.querySelector(sel);
const qa = sel => document.querySelectorAll(sel);
const sv = (sel, val) => { const el = q(sel); if (el) el.value = val; };
let _niTopbarIconToggleBound = false;
const niCfgInt = (sel, fallback) => {
    const n = parseInt(q(sel)?.value, 10);
    return Number.isFinite(n) ? n : fallback;
};
const niCfgFloat = (sel, fallback) => {
    const n = parseFloat(q(sel)?.value);
    return Number.isFinite(n) ? n : fallback;
};
const niBoundIntValue = (value, fallback, min = 0, max = 9999) => {
    const n = parseInt(value, 10);
    if (!Number.isFinite(n)) return fallback;
    if (n < min) return fallback;
    return Math.min(max, n);
};
const niCfgBoundInt = (sel, fallback, min = 0, max = 9999) => {
    return niBoundIntValue(q(sel)?.value, fallback, min, max);
};

function niTopbarIconVisible() {
    const cfg = extension_settings[EXT_NAME] || {};
    return (cfg.topbarIconVisible ?? DEFAULT_SETTINGS.topbarIconVisible) !== false;
}

function niCloseTopbarDrawer() {
    const icon = $('#ni_drawer_icon');
    const content = $('#ni_drawer_content');
    if (icon.length) icon.removeClass('openIcon').addClass('closedIcon');
    if (content.length) {
        content.removeClass('openDrawer').addClass('closedDrawer')
            .attr('data-slide-toggle', 'hidden')
            .css('display', 'none');
    }
}

function niSyncExtensionsMenuTopbarToggle() {
    const enabled = niTopbarIconVisible();
    const item = q('#ni-toggle-topbar-icon');
    const icon = q('#ni-toggle-topbar-icon .extensionsMenuExtensionButton');
    const state = q('#ni-toggle-topbar-icon-state');
    if (item) {
        item.classList.toggle('ni-topbar-icon-off', !enabled);
        item.setAttribute('aria-pressed', enabled ? 'true' : 'false');
        item.title = enabled ? '隐藏顶栏图标' : '显示顶栏图标';
    }
    if (icon) icon.className = `fa-fw fa-solid ${enabled ? 'fa-book-open' : 'fa-book'} extensionsMenuExtensionButton`;
    if (state) state.textContent = enabled ? '开' : '关';
}

function niSyncTopbarIconVisibility() {
    const enabled = niTopbarIconVisible();
    const drawer = q('#ni_drawer');
    if (drawer) {
        if (!enabled) {
            niCloseTopbarDrawer();
        } else {
            q('#ni_drawer_content')?.style.removeProperty('display');
        }
        drawer.style.display = enabled ? '' : 'none';
    }
    niSyncExtensionsMenuTopbarToggle();
}

function niEnsureExtensionsMenuTopbarToggle() {
    const menu = q('#extensionsMenu');
    if (!menu) return false;
    let container = q('#ni_topbar_icon_wand_container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'ni_topbar_icon_wand_container';
        container.className = 'extension_container interactable';
        container.tabIndex = 0;
        container.innerHTML = `
<div id="ni-toggle-topbar-icon" class="list-group-item flex-container flexGap5 interactable" title="隐藏顶栏图标" tabindex="0" role="button" aria-pressed="true">
    <div class="fa-fw fa-solid fa-book-open extensionsMenuExtensionButton" aria-hidden="true"></div>
    <span>顶栏图标</span>
    <span id="ni-toggle-topbar-icon-state" class="ni-ext-menu-state">开</span>
</div>`;
        const quickCss = q('#quick-css-ext-button');
        if (quickCss?.parentElement === menu) {
            menu.insertBefore(container, quickCss);
        } else {
            menu.appendChild(container);
        }
    }
    niSyncExtensionsMenuTopbarToggle();
    return true;
}

function niSetTopbarIconVisible(visible) {
    const cfg = extension_settings[EXT_NAME] || {};
    extension_settings[EXT_NAME] = cfg;
    cfg.topbarIconVisible = visible !== false;
    niSyncTopbarIconVisibility();
    saveSettingsDebounced();
}

function niBindTopbarIconToggleHandlers() {
    if (_niTopbarIconToggleBound) return;
    _niTopbarIconToggleBound = true;
    $(document)
        .on('click.niTopbarIconToggle', '#ni-toggle-topbar-icon', function(e) {
            e.preventDefault();
            e.stopPropagation();
            niSetTopbarIconVisible(!niTopbarIconVisible());
        })
        .on('keydown.niTopbarIconToggle', '#ni-toggle-topbar-icon', function(e) {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            e.stopPropagation();
            niSetTopbarIconVisible(!niTopbarIconVisible());
        })
        .on('click.niTopbarIconToggle', '#extensionsMenuButton', function() {
            setTimeout(niEnsureExtensionsMenuTopbarToggle, 0);
            setTimeout(niEnsureExtensionsMenuTopbarToggle, 120);
        });
}

function niSyncDevAutoUI({ syncNote = false } = {}) {
    const input = q('#ni-dev-auto-every');
    const row = input?.closest('.ni-dev-auto-row');
    const enabled = !!q('#ni-dev-auto-enabled')?.checked;
    if (input) input.disabled = false;
    if (row) row.hidden = false;
    const noteEl = q('#ni-dev-note');
    if (!noteEl) return;
    if (syncNote) {
        noteEl.textContent = enabled
            ? '自动更新已开启，达到间隔层数后会自动运行。'
            : '自动更新已关闭，间隔层数可调整但不会自动运行。';
        return;
    }
    if (!enabled && /自动更新已开启|正在检查是否需要补跑偏差分析/.test(noteEl.textContent || '')) {
        noteEl.textContent = '自动更新已关闭，间隔层数可调整但不会自动运行。';
    }
}

// ============================================================
// 页面切换
// ============================================================
function niSwitchPage(name, btn) {
    qa('.ni-page').forEach(p => p.classList.remove('on'));
    q(`#ni-pg-${name}`)?.classList.add('on');
    qa('.ni-nav-btn').forEach(b => b.classList.remove('on'));
    btn?.classList.add('on');
    q('#ni-scroll')?.scrollTo(0, 0);
    if (name === 'stage') {
        // 阶段页每次打开都按「当前阶段 / 阶段开关 / 屏蔽状态」重算一遍按钮与说明，
        // 免得推进到下一阶段、或者开关几个阶段之后，提示还停在旧状态。
        try {
            niUpdateVecOffBtn();
        } catch (e) {
            console.warn('[NI] 刷新阶段页注入按钮失败:', e);
        }
    }
    try {
        niUpdateOnboardUI();
    } catch (e) {
        console.warn('[NI] 刷新上手引导失败:', e);
    }
}
window.niSwitchPage = niSwitchPage;
window.niSaveSettings = niSaveSettings;

// ============================================================
// Tab 切换
// ============================================================
function niSwitchTab(name, btn) {
    const tab = ['timeline', 'main', 'sub', 'pivot'].includes(name) ? name : 'timeline';
    niSetCurrentPlotTab(tab);
    // Only switch tabs within the plot tab row
    const plotTabRow = q('#ni-pg-plot .ni-plot-tab-row');
    if (plotTabRow) {
        plotTabRow.querySelectorAll('.ni-tab[data-tab]').forEach(b => b.classList.remove('on'));
        (btn || plotTabRow.querySelector(`.ni-tab[data-tab="${tab}"]`))?.classList.add('on');
    }
    q('#ni-pg-plot')?.querySelectorAll('.ni-tp').forEach(p => p.classList.remove('on'));
    q(`#ni-tp-${tab}`)?.classList.add('on');
    niSyncPlotActionButtons(true);
}
window.niSwitchTab = niSwitchTab;

// ============================================================
// Panel & Prompt 展开
// ============================================================
function niTogglePanel(id, btnId) {
    const p = q(`#${id}`);
    const b = q(`#${btnId}`);
    b?.classList.toggle('active', p?.classList.toggle('on'));
}
window.niTogglePanel = niTogglePanel;

function niToggleDevCfgPanel() {
    const panel = q('#ni-dev-cfg-panel');
    const btn = q('#ni-dev-cfg-btn');
    if (!panel) return;
    const open = panel.hidden || !panel.classList.contains('on');
    panel.hidden = !open;
    panel.style.display = open ? 'grid' : 'none';
    panel.classList.toggle('on', open);
    btn?.classList.toggle('active', open);
}

function niTogglePrompt() {
    const pb = q('#ni-pb');
    const btn = q('#ni-prompt-btn');
    btn?.classList.toggle('active', pb?.classList.toggle('on'));
}
window.niTogglePrompt = niTogglePrompt;


// ============================================================
// 全局提示词面板
// ============================================================
function niToggleGlobalPrompt() {
    const pb  = q('#ni-global-pb');
    const btn = q('#ni-global-prompt-btn');
    const isOn = pb?.classList.toggle('on');
    btn?.classList.toggle('active', isOn);
    if (isOn) {
        const el = q('#ni-global-pt-content');
        if (el) el.value = extension_settings[EXT_NAME]?.globalPrompt ?? GLOBAL_PROMPT;
        const tailEl = q('#ni-global-tail-pt-content');
        if (tailEl) tailEl.value = extension_settings[EXT_NAME]?.globalTailPrompt ?? GLOBAL_TAIL_PROMPT;
        niSyncGlobalPromptSourceUI(extension_settings[EXT_NAME] || {});
    }
}
window.niToggleGlobalPrompt = niToggleGlobalPrompt;

// ============================================================
// 演绎提示词面板
// ============================================================

// 将当前启用状态同步到 #depth_prompt_prompt
function niSyncRoleplayToDepth() {
    const ta = document.querySelector('#depth_prompt_prompt');
    if (!ta) return;
    const cfg = extension_settings[EXT_NAME] || {};
    const enabled = cfg.pluginEnabled !== false && cfg.roleplayEnabled !== false;
    const promptText = cfg.roleplayPrompt || ROLEPLAY_PROMPT;
    ta.value = enabled ? niApplyUserSubstitution(promptText) : '';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
}

function niToggleStagePrompt() {
    const pb  = q('#ni-stage-pb');
    const btn = q('#ni-stage-prompt-btn');
    const isOn = pb?.classList.toggle('on');
    btn?.classList.toggle('active', isOn);
    if (isOn) {
        const cfg = extension_settings[EXT_NAME] || {};
        // 填入已保存的提示词
        const el = q('#ni-stage-pt-content');
        if (el) el.value = cfg.roleplayPrompt || ROLEPLAY_PROMPT;
        // 恢复开关状态
        const cb = q('#ni-stage-pt-enabled');
        if (cb) cb.checked = cfg.roleplayEnabled !== false;
    }
}
window.niToggleStagePrompt = niToggleStagePrompt;


// 并发信号量 — 限制同时进行的 API 请求数，防止触发并发限制
// ============================================================
const ApiSemaphore = new DynamicSemaphore(() =>
    concurrencyLimit(extension_settings[EXT_NAME]?.apiConcurrency, DEFAULT_SETTINGS.apiConcurrency)
);

const VecSemaphore = new DynamicSemaphore(() =>
    concurrencyLimit(extension_settings[EXT_NAME]?.vecConcurrency, DEFAULT_SETTINGS.vecConcurrency)
);

function niUseTavernGlobalPreset(cfg = extension_settings[EXT_NAME] || {}) {
    return niNormalizeGlobalPromptSource(cfg.globalPromptSource) === 'tavern';
}

function niSyncGlobalPromptSourceUI(cfg = extension_settings[EXT_NAME] || {}) {
    const source = niNormalizeGlobalPromptSource(cfg.globalPromptSource);
    const tavernEl = q('#ni-global-source-tavern');
    const builtinEl = q('#ni-global-source-builtin');
    const noneEl = q('#ni-global-source-none');
    if (tavernEl) tavernEl.checked = source === 'tavern';
    if (builtinEl) builtinEl.checked = source === 'builtin';
    if (noneEl) noneEl.checked = source === 'none';
    const builtinBox = q('#ni-global-builtin-box');
    if (builtinBox) builtinBox.style.display = source === 'builtin' ? 'block' : 'none';
    const tavernBox = q('#ni-global-tavern-box');
    if (tavernBox) tavernBox.style.display = source === 'tavern' ? 'block' : 'none';
    const select = q('#ni-global-preset-name');
    if (!select) return;
    const names = niGetTavernPresetNames();
    const selected = typeof cfg.globalPromptPresetName === 'string' ? cfg.globalPromptPresetName : '';
    const missing = selected && !names.includes(selected);
    select.innerHTML = '<option value="">跟随前台当前预设</option>'
        + names.map(name => `<option value="${niEscAttr(name)}">${niEscHtml(name)}</option>`).join('')
        + (missing ? `<option value="${niEscAttr(selected)}" disabled>${niEscHtml(selected)}（已不存在）</option>` : '');
    select.value = selected;
    const hint = q('#ni-global-preset-hint');
    if (hint) hint.textContent = missing
        ? '所选预设已不存在，请重新选择；插件不会自动改用其他预设。'
        : selected
            ? '使用此预设已保存的提示词，前台切换预设不影响插件。接口和模型仍使用插件配置。'
            : '随前台当前预设变化；选择具体预设可固定插件使用的预设，不影响前台 RP。';
}

const {
    niBuildTavernPresetMessages,
    niBuildTavernCleanMessages,
    niGetTavernPresetNames,
} = createTavernPresetMessageTools({
    getSettings: () => extension_settings[EXT_NAME] || {},
    getPresetManager: () => getPresetManager('openai'),
    getPromptManager: () => promptManager,
    getGlobalVariables: () => extension_settings?.variables?.global || {},
    substituteParams,
    taskSwitchPrompt: TAVERN_TASK_SWITCH_PROMPT,
    finalOverridePrompt: TAVERN_TASK_FINAL_OVERRIDE_PROMPT,
});
const {
    niExtractChatCompletionText,
    niHasLengthFinishReason,
    niReadChatCompletionStream,
} = createChatCompletionResponseTools({ extractMessageFromData });
const {
    niApplyGlobalPromptsToMessages,
    niInsertIntoEventChat,
} = createGlobalPromptTools({
    getSettings: () => extension_settings[EXT_NAME] || {},
    defaultSettings: DEFAULT_SETTINGS,
    globalPrompt: GLOBAL_PROMPT,
    globalTailPrompt: GLOBAL_TAIL_PROMPT,
});

// ============================================================
// API 调用 — 清洗
// ============================================================
const {
    callApiSeq,
    callCleanApi,
    niGenerateWithTavernMainPreset,
} = createNovelApiClient({
    getSettings: () => extension_settings[EXT_NAME],
    acquireApiRateSlot: niAcquireApiRateSlot,
    useTavernGlobalPreset: niUseTavernGlobalPreset,
    runWithSemaphore,
    apiSemaphore: ApiSemaphore,
    buildTavernPresetMessages: niBuildTavernPresetMessages,
    applyGlobalPromptsToMessages: niApplyGlobalPromptsToMessages,
    readChatCompletionStream: niReadChatCompletionStream,
    hasLengthFinishReason: niHasLengthFinishReason,
    extractChatCompletionText: niExtractChatCompletionText,
    cleanUpMessage,
    getRequestHeaders,
    getCurrentAbortController: () => S._currentAbortController,
    setCurrentAbortController: controller => { S._currentAbortController = controller; },
    fetch,
});

const niCleanRequests = createCleanRequestTools({
    getSettings: () => extension_settings[EXT_NAME] || {},
    defaultSettings: DEFAULT_SETTINGS,
    boundaryPrompt: CLEAN_SOURCE_BOUNDARY_PROMPT,
    executionPrompt: CLEAN_EXECUTION_PROMPT,
    buildTavernCleanMessages: niBuildTavernCleanMessages,
    applyGlobalPromptsToMessages: niApplyGlobalPromptsToMessages,
    sendPreparedRequest: callCleanApi,
});
const niCleanRequestView = createCleanRequestView({
    q, escapeHtml: niEscHtml, requests: niCleanRequests,
    getTask: i => niBuildCleanTask(i),
    getNovelKey: () => S.novelKey || '',
});

const { niRequestEmbeddings, embedText } = createEmbeddingClient({
    getSettings: () => extension_settings[EXT_NAME],
    acquireRateSlot: () => _vecQueue.acquire(),
    runWithSemaphore,
    semaphore: VecSemaphore,
    defaultSettings: DEFAULT_SETTINGS,
});

let niVectorDiagnosticNovelKey = '';
let niStoredVectorDiagnosticRows = [];
let niStoredVectorCompatibility = null;
let niQueryVectorCompatibility = null;

function niRenderVectorCompatibilityHint() {
    const hintEl = q('#ni-vec-hint-inline');
    if (!hintEl) return;
    const presentation = getVectorCompatibilityHint({
        stored: niStoredVectorCompatibility,
        query: niQueryVectorCompatibility,
    });
    const iconEl = q('#ni-vec-hint-icon');
    const textEl = q('#ni-vec-hint-text');
    if (iconEl) iconEl.className = `ti ${presentation.icon}`;
    if (textEl) textEl.textContent = presentation.text;
    hintEl.title = presentation.title || presentation.text;
    hintEl.classList.toggle('ni-vec-hint-warning', presentation.level === 'warning');

    // 换了模型/端点后，库里还是旧模型算的向量：黄色提示旁边给一个一键重建入口。
    // 只在「确实有已存向量」且「当前不在向量化中」时出现，平时不占地方。
    const rebuildEl = q('#ni-btn-vec-rebuild');
    if (rebuildEl) {
        const hasStored = (niStoredVectorDiagnosticRows || []).length > 0;
        const showRebuild = presentation.level === 'warning' && hasStored && !S._vecRunning;
        rebuildEl.style.display = showRebuild ? '' : 'none';
    }

    // 异常提示优先于已结束的进度文字；正在向量化时仍保留实时进度。
    if (presentation.level === 'warning' && !S._vecRunning) {
        const titleProgress = q('#ni-vp-title-prog');
        const vectorCard = q('#ni-vp-card');
        if (titleProgress) titleProgress.style.display = 'none';
        if (vectorCard) vectorCard.classList.remove('ni-has-prog');
    }
}

let niInvalidateVectorRecallCache = () => {};

async function niHandleVectorRowsChanged(rows = [], { novelKey = S.novelKey } = {}) {
    const activeNovelKey = String(S.novelKey || '');
    const inspectedNovelKey = String(novelKey || '');
    if (inspectedNovelKey !== activeNovelKey) return;
    niInvalidateVectorRecallCache();

    const rowList = (rows || []).filter(Boolean);
    const fingerprints = await niSafeVectorFingerprints(rowList.map(row => row.fingerprint || ''));
    if (String(S.novelKey || '') !== activeNovelKey) return;

    niVectorDiagnosticNovelKey = activeNovelKey;
    niStoredVectorDiagnosticRows = rowList.map((row, index) => ({
        stageIdx: Number(row?.stageIdx) || 0,
        dimension: Number(row?.vector?.length) || 0,
        fingerprint: fingerprints[index] || '',
    }));
    niQueryVectorCompatibility = null;

    const currentFingerprint = activeNovelKey
        ? await niSafeVectorFingerprint(getVectorFingerprint())
        : '';
    if (String(S.novelKey || '') !== activeNovelKey) return;
    niStoredVectorCompatibility = summarizeVectorCompatibility(niStoredVectorDiagnosticRows, {
        currentFingerprint,
    });
    S.stageVecSourceMismatch = findVectorStageSourceMismatches(
        niStoredVectorDiagnosticRows,
        currentFingerprint,
    );
    niRenderVectorCompatibilityHint();
    niRenderVecStageSelector();
}

async function niRefreshCurrentVectorSourceHint() {
    const activeNovelKey = String(S.novelKey || '');
    if (niVectorDiagnosticNovelKey !== activeNovelKey) {
        const rows = activeNovelKey ? await dbLoadByNovel() : [];
        await niHandleVectorRowsChanged(rows, { novelKey: activeNovelKey });
        return;
    }

    niQueryVectorCompatibility = null;
    const currentFingerprint = activeNovelKey
        ? await niSafeVectorFingerprint(getVectorFingerprint())
        : '';
    if (String(S.novelKey || '') !== activeNovelKey) return;
    niStoredVectorCompatibility = summarizeVectorCompatibility(niStoredVectorDiagnosticRows, {
        currentFingerprint,
    });
    S.stageVecSourceMismatch = findVectorStageSourceMismatches(
        niStoredVectorDiagnosticRows,
        currentFingerprint,
    );
    niRenderVectorCompatibilityHint();
    niRenderVecStageSelector();
}

function niHandleVectorQueryCompared(rows = [], queryDimensions = 0, { novelKey = S.novelKey } = {}) {
    if (String(novelKey || '') !== String(S.novelKey || '')) return;
    niQueryVectorCompatibility = summarizeVectorCompatibility(
        (rows || []).map(row => ({ dimension: Number(row?.vector?.length) || 0 })),
        { queryDimensions },
    );
    niRenderVectorCompatibilityHint();
}

const {
    getVectorFingerprint,
    dbOpen,
    dbSaveChunk,
    dbLoadByNovel,
    dbClearNovel,
    dbCloneNovelKey,
    persistVecState,
    niReconcileVecStateFromDb,
    niVectorConcurrencyLimit,
    niRunVectorItems,
    niStartVec,
    niRequestVecStop,
    niVecFillMissing,
    niRenderVecStageSelector,
    niToggleStagePanel,
} = createVectorController({
    state: S,
    getSettings: () => extension_settings[EXT_NAME] || {},
    defaultSettings: DEFAULT_SETTINGS,
    indexedDB,
    dbName: DB_NAME,
    dbVersion: DB_VERSION,
    dbStore: DB_STORE,
    persistSettingsDebounced: saveSettingsDebounced,
    q,
    qa,
    alert,
    confirm,
    canUseDerivedModules,
    hasLoadedChunks: (...args) => niHasLoadedChunks(...args),
    ensureChunksLoaded: (...args) => niEnsureChunksLoaded(...args),
    serverLoadHeavy: (...args) => niServerLoadHeavy(...args),
    concurrencyLimit,
    setBtn: (...args) => setBtn(...args),
    niRequestEmbeddings: (...args) => niRequestEmbeddings(...args),
    buildStages: (...args) => buildStages(...args),
    saveSettings: niSaveSettings,
    escapeHtml: niEscHtml,
    togglePanel: niTogglePanel,
    onVectorRowsChanged: niHandleVectorRowsChanged,
});

const {
    niApplyManualPlotOrderForType,
    niMovePlotByDisplayPosition,
    niSyncPlotActionButtons,
    renderPlots,
    renderTimeline,
    renderPlotList,
    niTogglePlot,
    niBindPlotDrag,
    niJumpToStage,
    niRepairBranchLinks,
    niPlotStageNumber,
    niGetPrimaryPlotEntries,
    niGetSubParentPlotEntries,
    niPickNearestStageFromPlots,
    niGetSingleChunkStage,
    niResolveSubPlotStageIdx,
    niSyncSubPlotStageAssignments,
    niFindMainParentForSubTitle,
    niRefreshPlotParentField,
    niSetSubParentLink,
    niRefreshPivotAfterMainField,
    niTogglePivotMainPicker,
    niClosePivotMainPicker,
    niFilterPivotMainPicker,
    niSelectPivotMain,
    niRefreshPlotInsertField,
    niOpenPlotModal,
    niClosePlotModal,
    niSavePlotModal,
    niTogglePlotDel,
    niTogglePlotEdit,
    niConfirmPlotDel,
    niRenderAiFields,
    niCharRawEyeButton,
    renderCharacters,
    niEditChar,
    niRenderRawDetail,
    niSaveChar,
    niSwitchCharTab,
    niSetCharPageSize,
    niSetCharPage,
    niChangeCharPage,
    niRefreshCharStageSel,
    niCalcStageOnCount,
    niRenderStageDrawer,
    niUpdateStageDrawerNote,
    niSyncEmptyToggleBtn,
    getCharFirstStage,
    niStageListFromValue,
    niGetFirstStageForChunkIdx,
    niCharAutoSleepEnabled,
    niSyncCharAutoSleepUI,
    niClearCharAutoSleep,
    niIsUserSubProtectedChar,
    niCanUseAliasTextForPresence,
    niCharPresenceTerms,
    niNormalizePresenceText,
    niPresenceHasTerm,
    niCharNameMatchesTerm,
    niGetStageChunkIdxSet,
    niStageMetaMentionsChar,
    niBuildStageTextForCharAutoSleep,
    niRunCharAutoSleepForStage,
    niCharAiProfileKey,
    niGetCharAiChatState,
    niSaveCharAiChatState,
    niGetCharAiProfile,
    niSetCharAiProfile,
    niGetCharAiShowEnabled,
    niSetCharAiShowEnabled,
    niToggleCharsByStage,
    niToggleAllStageChars,
    niToggleCharDel,
    niConfirmCharDel,
    buildStages,
    niCharAiSkipError,
    niIsCharAiSkipError,
    niIsAbortError,
    niAbortableDelay,
    niCharAiTextHasTarget,
    niCanUseCharAiEvidenceTerm,
    niBuildCharAiBaseProfile,
    niBuildCharAiProfileContext,
    niBuildCharAiProfilePrompt,
    niParseCharAiProfile,
    niGenerateCharAiProfileWithRetry,
    niApplyCharAiProfile,
    niGenCharsManual,
    niGenOneCharManual,
    niGenStagesManual,
    getNodesForStage,
    buildNodePills,
    niRenderPinList,
    niToggleBlockMode,
    niApplyBlockAction,
    niRefreshStageBlockRow,
    niApplyStageBlockAction,
    niRefreshStageBlockToolbar,
    niSetAllStagesEnabled,
    niSetStagesState,
    niToggleStage,
    niSetStagePageSize,
    niSetStagePage,
    niChangeStagePage,
    niSetStageQuery,
    niLoadStagePageFromChat,
    niToggleStageBody,
    niCancelStageEdit,
    niSaveStage,
    updateStageLbl,
    niGoPlot,
    niOpenStagePanel,
    niCloseStagePanel,
    niAddStageSlot,
    niRemoveStageSlot,
    niToggleChunkInSlot,
    niRenderStageSlots,
    niRenderUnassigned,
    niSlotRename,
    niSlotColor,
    niUpdateSpHint,
    niAutoStageByPivot,
    niAutoStageBySize,
    niConfirmStageMap,
    niSetCurrentPlotTab,
    niGetCurrentPlotTab,
    niSetPlotPageForPosition,
    niGetPlotPage,
    niLoadPlotPagesFromChat,
    niIsPlotInteractionModeActive,
    niTogglePlotDeleteSelection,
    niGetCurrentCharTab,
    niToggleCharDeleteSelection,
    niToggleShowEmptyStages,
    niGetShowEmptyStages,
} = createStoryController({
    state: S,
    query: q,
    queryAll: qa,
    document,
    globalWindow: window,
    logger: console,
    alert: message => alert(message),
    confirm: message => confirm(message),
    prompt: (...args) => prompt(...args),
    toastr: globalThis.toastr,
    extensionSettings: extension_settings,
    extensionName: EXT_NAME,
    defaultSettings: DEFAULT_SETTINGS,
    escapeHtml: niEscHtml,
    escapeAttr: niEscAttr,
    saveSettings: niSaveSettings,
    saveStageSettings: niSaveStageRuntimeSettings,
    saveSettingsDebounced,
    canUseDerived: canUseDerivedModules,
    callCleanApi,
    callApiSeq,
    getContext,
    getChatMetadata: () => chat_metadata,
    persistChatMetadata: saveMetadataDebounced,
    hasCurrentChat: () => !!getCurrentChatId?.(),
    switchPage: niSwitchPage,
    renderVectorStageSelector: niRenderVecStageSelector,
    updateVectorOffButton: niUpdateVecOffBtn,
    ensureChunksLoaded: (...args) => niEnsureChunksLoaded(...args),
    buildStagesWithChunksIfNeeded: (...args) => niBuildStagesWithChunksIfNeeded(...args),
    hasLoadedChunks: (...args) => niHasLoadedChunks(...args),
    renderUserSubUI: niRenderUserSubUI,
    syncRoleplayToDepth: niSyncRoleplayToDepth,
    getUserSubConfig: niGetUserSubConfig,
    isUserSubPlayMode: niIsUserSubPlayMode,
    isUserSubSelectedChar: niIsUserSubSelectedChar,
    isUserSubReplaceSelectedChar: niIsUserSubReplaceSelectedChar,
    getActiveUserSubNames: niGetActiveUserSubNames,
    getSelectedUserSubCharName: niGetSelectedUserSubCharName,
    getUserSubAliasOverride: niGetUserSubAliasOverride,
    userSubAliasKind: niUserSubAliasKind,
    userSubAliasIsActive: niUserSubAliasIsActive,
    userSubStageReached: niUserSubStageReached,
    userSubAliasKey: niUserSubAliasKey,
    setTimeout: (...args) => setTimeout(...args),
    clearTimeout: (...args) => clearTimeout(...args),
    AbortController,
});

const {
    niHeavyPartFileName,
    niHeavyPartFileNames,
    niStripCharAiRuntime,
    niServerUploadJson,
    niServerLoadJsonByNames,
    niApplyHeavyCore,
    niApplyHeavyChunks,
    niApplyStages,
    niHasLoadedChunks,
    niServerSaveHeavy,
    niServerSaveStages,
    niServerLoadHeavy,
    niServerLoadStages,
    niEnsureChunksLoaded,
    niBuildStagesWithChunksIfNeeded,
    niServerDeleteHeavy,
    _niStripHeavy,
    niRenderNovelLibrary,
    niSetNovelLibraryPageSize,
    niSetNovelLibraryPage,
    niChangeNovelLibraryPage,
    niSetNovelLibraryQuery,
    niSaveNovelSnapshot,
    niUpdateNovelSnapshot,
    niRenameNovelSnapshot,
    niLoadNovelSnapshot,
    niDeleteNovelSnapshot,
    niExportData,
    niImportData,
    niClearVecCache,
    niClearAllData,
} = createStorageController({
    S,
    extension_settings,
    EXT_NAME,
    DEFAULT_SETTINGS,
    DB_STORE,
    NI_UPLOAD_LABEL,
    NI_UPLOAD_HINT,
    q,
    getRequestHeaders,
    normalizePlotCollections,
    niSyncSubPlotStageAssignments,
    niEnsurePlotNodeId,
    niMaybeMigrateLegacyDeviationToChat: (...args) => niMaybeMigrateLegacyDeviationToChat(...args),
    buildStages,
    canUseDerivedModules,
    dbCloneNovelKey,
    niReconcileVecStateFromDb,
    niGetWorldCategories: (...args) => niGetWorldCategories(...args),
    niSaveSettings,
    saveSettingsDebounced,
    niResetNovelWorkspace,
    niLoadDeviationStateFromChat: (...args) => niLoadDeviationStateFromChat(...args),
    niClearLegacyDeviationSettings: (...args) => niClearLegacyDeviationSettings(...args),
    niSyncDeviationResultUI: (...args) => niSyncDeviationResultUI(...args),
    niSaveDeviationChatState: (...args) => niSaveDeviationChatState(...args),
    renderPlots,
    renderCharacters,
    renderChunkList: (...args) => renderChunkList(...args),
    niRenderWorldSettings: (...args) => niRenderWorldSettings(...args),
    niSyncCleanButtonState: (...args) => niSyncCleanButtonState(...args),
    dbLoadByNovel,
    getVectorFingerprint,
    vecToBytes,
    bytesToVecs,
    vecToBuffer,
    dbOpen,
    dbClearNovel,
    setBtn: (...args) => setBtn(...args),
    fetch,
    document,
    Blob,
    URL,
    FileReader,
    alert,
    confirm,
    prompt,
    toastr: globalThis.toastr,
});

niAutosave = createAutosaveController({
    state: S,
    getSettings: () => extension_settings[EXT_NAME] || {},
    saveSettingsDebounced,
    saveNovelSnapshot: (...args) => niSaveNovelSnapshot(...args),
    updateNovelSnapshot: (...args) => niUpdateNovelSnapshot(...args),
    renderNovelLibrary: () => niRenderNovelLibrary(),
});

const {
    niOnDrop,
    niOnFile,
    niApplyFile,
    niAppendFile,
    niOnAppendFile,
    getCfgKb,
    niOnKbChange,
    renderChunkList,
    chunkStatStyle,
    setChunkStat,
    niCleanConcurrencyLimit,
    niBuildCleanTask,
    niBuildCleanMessages,
    niRebuildStructuredDataFromChunks,
    niProcessCleanChunk,
    niStartClean,
    niRetryFailed,
    niSkipChunk,
    niRunSingleChunk,
    niPauseClean,
    setBtn,
    niSyncCleanProgressHint,
    niSyncCleanButtonState,
    niResetCleanRuntimeForRestart,
    niHandleCleanButtonClick,
} = createCleaningController({
    state: S,
    getSettings: () => extension_settings[EXT_NAME] || {},
    defaultSettings: DEFAULT_SETTINGS,
    cleanPrompt: CLEAN_PROMPT,
    q,
    sv,
    alert,
    confirmRestart: async ({ done, total }) => (await Popup.show.confirm(
        '重新清洗当前小说？',
        `<p>当前已完成 ${done}/${total} 段。</p>`
        + '<p>重新清洗会清空当前小说的压缩正文、剧情节点、角色资料、阶段划分与向量索引，并从第一段重新调用 API。</p>'
        + '<p>如果只是补齐失败或未完成的分段，请取消后点击“续跑清洗”。</p>',
        { okButton: '确认重新清洗', cancelButton: '取消', defaultResult: POPUP_RESULT.NEGATIVE },
    )) === POPUP_RESULT.AFFIRMATIVE,
    toastr: globalThis.toastr,
    fingerprintArrayBuffer: niFingerprintArrayBuffer,
    resetNovelWorkspace: niResetNovelWorkspace,
    serverLoadHeavy: niServerLoadHeavy,
    rechunkPreservingCompleted: niRechunkPreservingCompleted,
    remapVectorSourceChunkIndices: dbRemapSourceChunkIndices,
    resetChunkDerivedState: niResetChunkDerivedState,
    populateStyleChunkSelector: (...args) => niStylePopulateChunkSel(...args),
    saveSettings: niSaveSettings,
    ensureChunksLoaded: niEnsureChunksLoaded,
    hasLoadedChunks: niHasLoadedChunks,
    concurrencyLimit,
    mergeCharacters,
    mergeCharacterAliases,
    mergePlots,
    restorePlotCheckpointMemory,
    restoreCharacterMemory,
    sortPlotsByStoryOrder: niSortPlotsByStoryOrder,
    rebuildStageMapFromPlotStageIdx,
    syncSubPlotStageAssignments: niSyncSubPlotStageAssignments,
    callCleanApi,
    prepareCleanRequest: niCleanRequests.prepareCleanRequest,
    callCleanTaskApi: niCleanRequests.callCleanTaskApi,
    finishCleanRequest: niCleanRequests.finishCleanRequest,
    capturePlotCheckpointMemory,
    captureCharacterMemory,
    renderPlots,
    renderCharacters,
    buildStages,
    clearNovelVectors: dbClearNovel,
    onNovelFileLoaded: fileName => {
        niAutosave.setSourceFileName(fileName);
        niAutosave.schedule({ immediate: true });
    },
});

Object.assign(window, {
    niOnDrop,
    niOnFile,
    niOnKbChange,
    niStartClean,
    niRetryFailed,
    niSkipChunk,
    niRunSingleChunk,
    niPauseClean,
    niUpdateNovelSnapshot,
    niRenameNovelSnapshot,
    niExportData,
    niImportData,
    niClearVecCache,
    niClearAllData,
    niStartVec,
    niRequestVecStop,
    niVecFillMissing,
    niToggleStagePanel,
    niRenderVecStageSelector,
});

function niResolveTransbookPlotStageIdx(plot) {
    const normalize = value => {
        const stageIdx = parseInt(value, 10);
        return Number.isFinite(stageIdx) && stageIdx > 0 ? stageIdx : null;
    };
    const direct = normalize(plot?.stageIdx) ?? normalize(plot?._plotRef?.stageIdx);
    if (direct != null) return direct;

    const type = plot?._type || plot?.type || plot?._plotRef?.type || 'main';
    const rawPlot = plot?._plotRef || plot;
    if (type === 'sub') return normalize(niResolveSubPlotStageIdx(rawPlot));
    if (type !== 'main' && type !== 'pivot') return null;

    const sourceIdx = parseInt(plot?._sourceIdx ?? plot?._originalIdx, 10);
    if (!Number.isFinite(sourceIdx) || sourceIdx < 0) return null;
    const combinedIdx = type === 'pivot' ? (S.plots?.main?.length || 0) + sourceIdx : sourceIdx;
    return normalize(S.stageMap?.[combinedIdx] ?? S.stageMap?.[String(combinedIdx)]);
}

const {
    niTbSyncPauseUI,
    niTbSetPaused,
    niTbTogglePaused,
    niUpgradeLegacyTbDefaultPrompts,
    niTbGetImmersionAppend,
    niTbFrontierStage,
    niTbAdvanceFrontier,
    niGetTbNodes,
    niGetTbStages,
    niTbReconcileCurrentNode,
    niTbGetInjectionNode,
    niTbSetCurrentIdx,
    niTbStageView,
    niTbUnpinView,
    niTbSaveState,
    niTbLoadState,
    niGetTbStoryBarHtml,
    niEsc,
    niTbBuildStageListHtml,
    niTbBuildNodePanelHtml,
    niTbGetSlots,
    niTbCalcPos,
    niTbCardHTML,
    niTbBuildTrack,
    niTbAnimateTo,
    niTbCardClick,
    niTbSyncMeta,
    niTbRefreshNodePanel,
    niTbToggleCheck,
    niTbUnarchive,
    niTbShowStageDone,
    niTbWriteAdvancePrompt,
    niTbWriteOpeningPrompt,
    niTbGenerateInfer,
    niTbInjectCSS,
    niTbRenderStoryBar,
    niRefreshStorybarTheme,
    niTbBindEvents,
    niTbBindBarEvents,
    niTbBindNodePanelEvents,
    niTbToggleDropPanel,
    niTbRebuildStageList,
    niTbInitSettingsUI,
    niTbPeekPendingAdvancePrompt,
    niTbConsumePendingAdvancePrompt,
    niTbResetPromptRuntimeState,
} = createTransbookController({
    state: S,
    defaultSettings: DEFAULT_SETTINGS,
    extensionSettings: extension_settings,
    extensionName: EXT_NAME,
    document,
    globalWindow: window,
    logger: console,
    dollar: $,
    getContext,
    getAllPlotsInStoryOrder,
    ensurePlotNodeId: niEnsurePlotNodeId,
    resolveStageIdx: niResolveTransbookPlotStageIdx,
    comparePlotOrder: niComparePlotOrder,
    saveSettingsDebounced,
    normalizePageSize: niNormalizeStagePageSize,
    buildListPaginationHtml: niBuildListPaginationHtml,
    callCleanApi,
    applyStatusbarTheme: niApplyStatusbarTheme,
    applyUserSubstitution: niApplyUserSubstitution,
    getUserSubConfig: niGetUserSubConfig,
    isUserSubReplaceSelectedChar: niIsUserSubReplaceSelectedChar,
    isUserSubSelectedChar: niIsUserSubSelectedChar,
    isUserSubPlayMode: niIsUserSubPlayMode,
    getCharAiShowEnabled: niGetCharAiShowEnabled,
    getCharAiProfile: niGetCharAiProfile,
    togglePanel: niTogglePanel,
    popSetVisible: (...args) => window.niPopSetVisible?.(...args),
    popSyncVisibility: (...args) => window.niPopSyncVisibility?.(...args),
    setTransBookMode: niSetTransBookMode,
    syncTransBookToggleUI: niSyncTransBookToggleUI,
    setTimeout: (...args) => setTimeout(...args),
    requestAnimationFrame: (...args) => requestAnimationFrame(...args),
    Event,
    defaultAdvancePrompt: TB_DEFAULT_ADVANCE_PROMPT,
    defaultAdvanceJudgePrompt: NI_DEFAULT_ADVANCE_JUDGE_PROMPT,
    defaultInferPrompt: TB_DEFAULT_INFER_PROMPT,
    defaultOpeningPrompt: TB_DEFAULT_OPENING_PROMPT,
    defaultOngoingPrompt: TB_DEFAULT_ONGOING_PROMPT,
    defaultImmersionPrompt: TB_DEFAULT_IMMERSION_PROMPT,
    legacyAdvancePrompt: TB_LEGACY_ADVANCE_PROMPT,
    legacyOpeningPrompt: TB_LEGACY_OPENING_PROMPT,
    legacyOngoingPrompt: TB_LEGACY_ONGOING_PROMPT,
});
// 合并角色数据
// ============================================================

// ============================================================
// 合并剧情数据，计算所属阶段
// ============================================================
async function dbRemapSourceChunkIndices(indexMap) {
    if (!(indexMap instanceof Map) || !indexMap.size || !S.novelKey) return 0;
    await dbOpen();
    return new Promise((resolve, reject) => {
        const tx = S.db.transaction(DB_STORE, 'readwrite');
        const idx = tx.objectStore(DB_STORE).index('novelKey');
        const req = idx.openCursor(S.novelKey);
        let updated = 0;
        req.onsuccess = () => {
            const cursor = req.result;
            if (!cursor) return;
            const row = cursor.value || {};
            const oldSource = Number(row.sourceChunkIdx);
            if (indexMap.has(oldSource)) {
                row.sourceChunkIdx = indexMap.get(oldSource);
                cursor.update(row);
                updated++;
            }
            cursor.continue();
        };
        tx.oncomplete = () => resolve(updated);
        tx.onerror = () => reject(tx.error);
    });
}

function mergePlots(incoming, chunkIndex) {
    // stageMap key = main数组下标，不能用 chunkIndex 直接查。
    // 这里只记录 _chunkIdx，stageIdx 由 niConfirmStageMap 事后统一回填。
    // 若阶段已划分且当前节点是续跑补充的，通过已有节点的 _chunkIdx 反查阶段号。
    let stageIdx = null;
    if (S.stageMapN > 0) {
        // 在已有节点中找同 chunkIndex 的节点，借用其 stageIdx
        const ref = [...(S.plots.main || []), ...(S.plots.sub || []), ...(S.plots.pivot || [])]
            .find(p => p._chunkIdx === chunkIndex && p.stageIdx != null);
        if (ref) {
            stageIdx = ref.stageIdx;
        }
    }

    const plots = niNormalizeIncomingPlots(incoming)
        .map((plot, index) => ({ ...(plot || {}), _sourceIdx: index }))
        .sort((a, b) => {
            const ai = niFiniteNumber(a._sourceIdx, 0);
            const bi = niFiniteNumber(b._sourceIdx, 0);
            return niPlotChunkOrder(a, ai) - niPlotChunkOrder(b, bi) ||
                niPlotTypeRank(a) - niPlotTypeRank(b) ||
                ai - bi;
        });
    plots.forEach((p, localIndex) => {
        const bucket = ['main', 'sub', 'pivot'].includes(p.type) ? p.type : 'main';
        const chunkOrder = niPlotChunkOrder(p, p._sourceIdx ?? localIndex);
        const newPlot = {
            _nodeId: p._nodeId || p.node_id || p.nodeId || p.id || `${bucket}:${chunkIndex}:${chunkOrder}:${niHashShort(`${p.title || ''}\n${p.body || ''}`)}`,
            type: bucket,
            title: p.title || '（无标题）',
            body: p.body || '',
            sub_notes: p.sub_notes || [],
            branch_links: p.branch_links || [],
            time: p.time || '',
            location: p.location || '',
            stageIdx,
            stageLabel: stageIdx != null ? `第 ${stageIdx} 阶段` : null,
            _chunkIdx: chunkIndex,
            _chunkOrder: chunkOrder,
        };
        const manualOrder = niPlotManualOrder(p);
        if (manualOrder != null) newPlot._manualOrder = manualOrder;
        niEnsurePlotNodeId(newPlot, bucket, localIndex);
        S.plots[bucket].push({
            ...newPlot,
        });
    });
}

// ============================================================
// 剧情渲染
// ============================================================
function niNormalizeUserSubMode(mode) {
    return mode === 'play' ? 'play' : DEFAULT_SETTINGS.userSubMode;
}

function niCloneUserSubAliases(aliases) {
    return Array.isArray(aliases)
        ? aliases.filter(alias => alias && typeof alias === 'object').map(alias => ({ ...alias }))
        : [];
}

function niCreateUserSubConfig(source = null, legacyAliasStates = null) {
    const src = source && typeof source === 'object' ? source : {};
    const sourceStates = src.aliasStates && typeof src.aliasStates === 'object'
        ? src.aliasStates
        : legacyAliasStates;
    return {
        version: 1,
        userSubEnabled: !!(src.userSubEnabled ?? DEFAULT_SETTINGS.userSubEnabled),
        userSubMode: niNormalizeUserSubMode(src.userSubMode),
        userSubCharIdx: src.userSubCharIdx == null ? DEFAULT_SETTINGS.userSubCharIdx : String(src.userSubCharIdx),
        userSubAliases: niCloneUserSubAliases(src.userSubAliases),
        aliasStates: sourceStates && typeof sourceStates === 'object' ? { ...sourceStates } : {},
    };
}

function niGetLegacyUserSubChatStates() {
    try {
        const states = getContext()?.chat?.[0]?.ni_user_sub?.aliasStates;
        return states && typeof states === 'object' ? states : {};
    } catch (_) {
        return {};
    }
}

function niResizeDeviationFactInlineInput(input) {
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.max(24, input.scrollHeight)}px`;
}

function niAppendDeviationFactInlineDraft() {
    const list = q('#ni-dev-facts-list');
    const addButton = q('#ni-dev-fact-add');
    if (!list || !addButton) return null;
    const index = list.querySelectorAll('.ni-dev-fact-inline-input').length;
    const row = document.createElement('div');
    row.className = 'ni-dev-fact-row ni-dev-fact-row-editing';
    row.innerHTML = `<div class="ni-dev-fact-main"><span class="ni-dev-fact-status">事实</span><textarea class="ni-dev-fact-inline-input" data-fact-id="" data-fact-kind="fact" rows="1" spellcheck="false" aria-label="编辑当前分支事实第 ${index + 1} 条" placeholder="输入新的当前分支事实…"></textarea><button type="button" class="ni-dev-fact-remove" aria-label="去除当前分支事实第 ${index + 1} 条" title="去除">去除</button></div>`;
    addButton.before(row);
    const input = row.querySelector('.ni-dev-fact-inline-input');
    niResizeDeviationFactInlineInput(input);
    input?.focus();
    return input;
}

let _niDetachedUserSubConfig = null;

function niGetUserSubConfig() {
    const hasChat = !!getCurrentChatId?.();
    if (!hasChat || !chat_metadata || typeof chat_metadata !== 'object') {
        _niDetachedUserSubConfig = _niDetachedUserSubConfig || niCreateUserSubConfig();
        return _niDetachedUserSubConfig;
    }

    const globalCfg = extension_settings[EXT_NAME] || {};
    let cfg = chat_metadata[NI_USER_SUB_CHAT_META_KEY];
    if (!cfg || typeof cfg !== 'object') {
        const shouldMigrateGlobal = globalCfg[NI_USER_SUB_CHAT_MIGRATION_KEY] !== true;
        cfg = niCreateUserSubConfig(
            shouldMigrateGlobal ? globalCfg : null,
            niGetLegacyUserSubChatStates(),
        );
        chat_metadata[NI_USER_SUB_CHAT_META_KEY] = cfg;
        saveMetadataDebounced();
    } else {
        const normalized = niCreateUserSubConfig(cfg, niGetLegacyUserSubChatStates());
        Object.keys(cfg).forEach(key => delete cfg[key]);
        Object.assign(cfg, normalized);
    }

    if (globalCfg[NI_USER_SUB_CHAT_MIGRATION_KEY] !== true) {
        globalCfg[NI_USER_SUB_CHAT_MIGRATION_KEY] = true;
        saveSettingsDebounced();
    }
    return cfg;
}

async function niPersistUserSubConfig({ immediate = false } = {}) {
    if (!getCurrentChatId?.()) return;
    try {
        if (immediate) {
            const ctx = getContext();
            if (typeof ctx?.saveMetadata === 'function') {
                await ctx.saveMetadata();
                return;
            }
        }
        saveMetadataDebounced();
    } catch (e) {
        console.warn('[NI] 用户代入聊天配置保存失败:', e);
    }
}

function niIsUserSubPlayMode(cfg = niGetUserSubConfig()) {
    return niNormalizeUserSubMode(cfg.userSubMode) === 'play';
}

function niIsUserSubSelectedChar(idx, cfg = niGetUserSubConfig()) {
    if (!cfg.userSubEnabled) return false;
    return parseInt(cfg.userSubCharIdx, 10) === idx;
}

function niIsUserSubReplaceSelectedChar(idx, cfg = niGetUserSubConfig()) {
    return niIsUserSubSelectedChar(idx, cfg) && !niIsUserSubPlayMode(cfg);
}

function niUserSubDefaultAliasesForChar(charIdx) {
    const idx = parseInt(charIdx, 10);
    const c = S.characters[idx];
    if (!c?.name) return [];
    const firstStage = getCharFirstStage(c) || '';
    const out = [{
        text: c.name,
        firstStage,
        kind: 'primary',
    }];
    (Array.isArray(c.aliases) ? c.aliases : []).forEach(alias => {
        const text = (alias?.text || '').trim();
        if (!text || text === c.name) return;
        const kind = String(alias.kind || 'alias').trim() || 'alias';
        const aliasStage = getCharFirstStage({ _firstChunkIdx: alias._chunkIdx }) || firstStage;
        out.push({
            text,
            firstStage: aliasStage,
            kind,
        });
    });
    const seen = new Set();
    return out.filter(alias => {
        const key = `${alias.text}@@${alias.firstStage}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

function niUserSubAliasLookupKey(text, kind = '') {
    return `${String(text || '').trim()}@@${String(kind || '').trim().toLowerCase()}`;
}

function niNormalizeUserSubAliasesForSelectedChar(cfg) {
    const idx = parseInt(cfg.userSubCharIdx, 10);
    const c = S.characters[idx];
    if (!c?.name || !Array.isArray(cfg.userSubAliases)) return false;

    const firstStage = getCharFirstStage(c) || '';
    const byTextKind = new Map();
    const byText = new Map();
    const addStage = (text, kind, stage) => {
        const t = String(text || '').trim();
        if (!t) return;
        const k = String(kind || '').trim().toLowerCase();
        const s = String(stage || '');
        if (!s) return;
        byTextKind.set(niUserSubAliasLookupKey(t, k), s);
        if (!byText.has(t)) byText.set(t, s);
    };

    addStage(c.name, 'primary', firstStage);
    (Array.isArray(c.aliases) ? c.aliases : []).forEach(alias => {
        const text = String(alias?.text || '').trim();
        if (!text) return;
        const kind = String(alias?.kind || 'alias').trim() || 'alias';
        const stage = getCharFirstStage({ _firstChunkIdx: alias._chunkIdx }) || firstStage;
        addStage(text, kind, stage);
    });

    let changed = false;
    let states = null;
    let statesChanged = false;
    cfg.userSubAliases.forEach(alias => {
        if (!alias?.text || niUserSubAliasKind(alias) === 'custom') return;
        const stage = byTextKind.get(niUserSubAliasLookupKey(alias.text, alias.kind)) ||
            byText.get(String(alias.text || '').trim());
        if (!stage || String(alias.firstStage || '') === String(stage)) return;

        const oldKey = niUserSubAliasKey(alias);
        alias.firstStage = String(stage);
        changed = true;
        const newKey = niUserSubAliasKey(alias);
        if (oldKey && oldKey !== newKey) {
            states = states || { ...niGetUserSubChatStates() };
            if (Object.prototype.hasOwnProperty.call(states, oldKey)) {
                states[newKey] = states[oldKey];
                delete states[oldKey];
                statesChanged = true;
            }
        }
    });

    if (statesChanged) niSaveUserSubChatStates(states).catch(e => console.warn('[NI] 用户代入称呼阶段迁移失败:', e));
    if (changed) niPersistUserSubConfig();
    return changed;
}

function niUserSubStageReached(firstStage) {
    const si = parseInt(firstStage, 10);
    if (!si || si <= 0 || S.stageMapN <= 0) return true;
    for (let i = si; i <= S.stageMapN; i++) {
        if (S.stageStates[i] !== false) return true;
    }
    return false;
}

function niUserSubAliasKey(alias) {
    return `${alias?.text || ''}@@${alias?.firstStage || ''}`;
}

function niGetUserSubChatStates() {
    const states = niGetUserSubConfig()?.aliasStates;
    return states && typeof states === 'object' ? states : {};
}

async function niSaveUserSubChatStates(states) {
    try {
        niGetUserSubConfig().aliasStates = { ...states };
        await niPersistUserSubConfig({ immediate: true });
    } catch (e) {
        console.warn('[NI] 用户代入称呼状态保存失败:', e);
    }
}

function niGetUserSubAliasOverride(alias) {
    const states = niGetUserSubChatStates();
    const key = niUserSubAliasKey(alias);
    if (Object.prototype.hasOwnProperty.call(states, key)) return !!states[key];
    if (alias?.state === 'manual_on') return true;
    if (alias?.state === 'manual_off') return false;
    return null;
}

function niUserSubAliasKind(alias) {
    return String(alias?.kind || 'custom').trim().toLowerCase();
}

function niUserSubAliasIsActive(alias) {
    if (!alias?.text) return false;
    const override = niGetUserSubAliasOverride(alias);
    if (override !== null) return override;
    return niUserSubStageReached(alias.firstStage);
}

function niReadUserSubAliasesFromUI() {
    const rows = [...qa('#ni-user-sub-list .ni-user-sub-row')];
    return rows.map(row => {
        const text = row.querySelector('.ni-user-sub-name')?.value?.trim() || '';
        const firstStage = row.dataset.firstStage || '';
        const kind = row.dataset.aliasKind || 'custom';
        return { text, firstStage, kind };
    }).filter(a => a.text);
}

function niReadUserSubAliasFromRow(row) {
    return {
        text: row?.querySelector('.ni-user-sub-name')?.value?.trim() || '',
        firstStage: row?.dataset.firstStage || '',
    };
}

async function niSaveUserSubRowState(row) {
    const alias = niReadUserSubAliasFromRow(row);
    if (!alias.text) return;
    const states = { ...niGetUserSubChatStates() };
    states[niUserSubAliasKey(alias)] = !!row.querySelector('.ni-user-sub-enabled')?.checked;
    await niSaveUserSubChatStates(states);
}

async function niMigrateUserSubRowState(row) {
    const oldKey = row?.dataset.aliasKey || '';
    const alias = niReadUserSubAliasFromRow(row);
    const newKey = niUserSubAliasKey(alias);
    if (!alias.text || !oldKey || oldKey === newKey) return;
    const states = { ...niGetUserSubChatStates() };
    if (Object.prototype.hasOwnProperty.call(states, oldKey)) {
        states[newKey] = states[oldKey];
        delete states[oldKey];
        await niSaveUserSubChatStates(states);
    }
    row.dataset.aliasKey = newKey;
}

async function niDeleteUserSubRowState(row) {
    const oldKey = row?.dataset.aliasKey || '';
    if (!oldKey) return;
    const states = { ...niGetUserSubChatStates() };
    if (Object.prototype.hasOwnProperty.call(states, oldKey)) {
        delete states[oldKey];
        await niSaveUserSubChatStates(states);
    }
}

function niUserSubStageLabel(firstStage) {
    const si = parseInt(firstStage, 10);
    const cnNums = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
    const n = si > 0 && si <= 10 ? cnNums[si] : String(si || '');
    return si > 0 ? `${n}阶段` : '全程';
}

function niRenderUserSubUI() {
    const cfg = niGetUserSubConfig();
    const chk = q('#ni-user-sub-chk');
    const state = q('#ni-user-sub-state');
    const row = q('#ni-user-sub-switch-row');
    const sel = q('#ni-user-sub-char');
    const list = q('#ni-user-sub-list');
    if (!chk || !state || !sel || !list) return;

    const enabled = !!cfg.userSubEnabled;
    chk.checked = enabled;
    state.textContent = enabled ? '开' : '关';
    row?.classList.toggle('ni-switch-off', !enabled);

    const mode = niNormalizeUserSubMode(cfg.userSubMode);
    q('#ni-user-sub-mode')?.querySelectorAll('.ni-user-sub-mode-btn').forEach(btn => {
        const isOn = btn.dataset.userSubMode === mode;
        btn.classList.toggle('on', isOn);
        btn.setAttribute('aria-pressed', String(isOn));
    });

    // 从配置同步当前选择，保证切换聊天/页面后选中状态不丢失
    sel.value = cfg.userSubCharIdx ?? '';
    niRenderUserSubCharPicker('');
    niUpdateUserSubCharLabel();

    niNormalizeUserSubAliasesForSelectedChar(cfg);
    const aliases = (cfg.userSubAliases || []).slice()
        .sort((a, b) => (parseInt(a.firstStage || 0, 10) || 0) - (parseInt(b.firstStage || 0, 10) || 0));
    list.innerHTML = aliases.length
        ? aliases.map((a, i) => {
            const active = niUserSubAliasIsActive(a);
            const aliasKey = niUserSubAliasKey(a);
            const aliasKind = a.kind || 'custom';
            const stageLabel = niUserSubStageLabel(a.firstStage);
            return `<div class="ni-user-sub-row" data-row-idx="${i}" data-alias-key="${niEscAttr(aliasKey)}" data-alias-kind="${niEscAttr(aliasKind)}" data-first-stage="${niEscAttr(a.firstStage || '')}">
              <label class="ni-user-sub-check" title="是否替换为 <user>">
                <input class="ni-user-sub-enabled" type="checkbox"${active ? ' checked' : ''}>
                <span class="ni-user-sub-box"><i class="ti ti-check"></i></span>
              </label>
              <input class="ni-cef-input ni-user-sub-name" value="${niEscAttr(a.text || '')}" placeholder="称呼">
              <span class="ni-user-sub-stage-tag">${niEscHtml(stageLabel)}</span>
              <button class="ni-user-sub-del" title="删除称呼"><i class="ti ti-x"></i></button>
            </div>`;
        }).join('')
        : '<div class="ni-empty" style="padding:8px 0">请选择角色或添加称呼</div>';
    niSyncUserSubPromptPreview();
}

// ── 用户代入「代入角色」可搜索选择器（复用剧情 picker 的交互模式，独立 class 命名） ──

function niRenderUserSubCharPicker(query = '') {
    const list = q('#ni-user-sub-char-list');
    const hidden = q('#ni-user-sub-char');
    if (!list || !hidden) return;
    const keyword = String(query || '').trim().toLocaleLowerCase();
    const visible = (S.characters || []).map((c, i) => ({ c, i }))
        .filter(({ c }) => !keyword || String(c.name || '').toLocaleLowerCase().includes(keyword));
    const selectedIdx = hidden.value;
    const html = [];
    visible.forEach(({ c, i }) => {
        const fs = getCharFirstStage(c);
        const stage = fs != null ? `初次登场：${niUserSubStageLabel(fs)}` : '';
        const selected = String(i) === selectedIdx;
        html.push(`<button type="button" class="ni-char-picker-option${selected ? ' on' : ''}" data-char-idx="${i}" role="option" aria-selected="${selected ? 'true' : 'false'}">
      <span class="ni-char-picker-option-title">${niEscHtml(c.name || `角色${i + 1}`)}</span>
      ${stage ? `<span class="ni-char-picker-option-stage">${niEscHtml(stage)}</span>` : ''}
    </button>`);
    });
    if (!visible.length) {
        html.push(`<div class="ni-char-picker-empty">没有匹配的角色</div>`);
    }
    list.innerHTML = html.join('');
}

function niUpdateUserSubCharLabel() {
    const hidden = q('#ni-user-sub-char');
    const label = q('#ni-user-sub-char-label');
    if (!hidden || !label) return;
    const idx = parseInt(hidden.value, 10);
    const c = Number.isFinite(idx) ? (S.characters || [])[idx] : null;
    label.textContent = c?.name ? c.name : '选择角色';
}

function niToggleUserSubCharPicker(force = null) {
    const panel = q('#ni-user-sub-char-panel');
    const toggle = q('#ni-user-sub-char-toggle');
    const search = q('#ni-user-sub-char-search');
    if (!panel || !toggle) return;
    const shouldOpen = force == null ? panel.style.display === 'none' : !!force;
    if (!shouldOpen) {
        niCloseUserSubCharPicker();
        return;
    }
    niRenderUserSubCharPicker(search?.value || '');
    niUpdateUserSubCharLabel();
    panel.style.display = '';
    toggle.setAttribute('aria-expanded', 'true');
    setTimeout(() => search?.focus(), 0);
}

function niCloseUserSubCharPicker() {
    const panel = q('#ni-user-sub-char-panel');
    const toggle = q('#ni-user-sub-char-toggle');
    if (panel) panel.style.display = 'none';
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
}

function niSelectUserSubChar(idx) {
    const hidden = q('#ni-user-sub-char');
    if (!hidden) return;
    hidden.value = String(idx == null ? '' : idx);
    niUpdateUserSubCharLabel();
    niCloseUserSubCharPicker();
}

async function niSaveUserSubFromUI({ rerender = false } = {}) {
    const cfg = niGetUserSubConfig();
    const chk = q('#ni-user-sub-chk');
    const sel = q('#ni-user-sub-char');
    const aliasRows = qa('#ni-user-sub-list .ni-user-sub-row');
    const hasLoadedCharacterOptions = !!sel && (S.characters?.length || 0) > 0;
    if (chk) cfg.userSubEnabled = chk.checked;
    cfg.userSubMode = niNormalizeUserSubMode(q('#ni-user-sub-mode .ni-user-sub-mode-btn.on')?.dataset.userSubMode ?? cfg.userSubMode);
    // 小说重数据尚未载入时，角色下拉只有占位项。此时切换总开关不能把聊天里已保存的角色和称呼清空。
    if (hasLoadedCharacterOptions) cfg.userSubCharIdx = sel.value;
    if (hasLoadedCharacterOptions || aliasRows.length > 0) cfg.userSubAliases = niReadUserSubAliasesFromUI();
    await niPersistUserSubConfig();
    niRefreshUserSubDependents({ rerenderUserSub: rerender });
}

function niRefreshUserSubDependents({ rerenderUserSub = false } = {}) {
    if (rerenderUserSub) niRenderUserSubUI();
    else niSyncUserSubPromptPreview();
    niSyncRoleplayToDepth();
    renderCharacters();
}

function niEscapeRegExp(s) {
    return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function niGetActiveUserSubNames() {
    const cfg = niGetUserSubConfig();
    if (!cfg.userSubEnabled) return [];
    const seen = new Set();
    return (cfg.userSubAliases || [])
        .filter(niUserSubAliasIsActive)
        .map(a => (a.text || '').trim())
        .filter(name => name && name !== '<user>' && !/^user$/i.test(name))
        .sort((a, b) => b.length - a.length)
        .filter(name => {
            if (seen.has(name)) return false;
            seen.add(name);
            return true;
        });
}

function niUserSubAliasText(alias) {
    return String(alias?.text || alias?.name || alias?.alias || alias?.title || '').trim();
}

function niUserSubAliasIsTitle(alias) {
    return String(alias?.kind || alias?.type || '').trim().toLowerCase() === 'title';
}

function niGetActiveUserSubIdentityNames() {
    const cfg = niGetUserSubConfig();
    if (!cfg.userSubEnabled) return [];
    const seen = new Set();
    return (cfg.userSubAliases || [])
        .filter(niUserSubAliasIsActive)
        .filter(alias => !niUserSubAliasIsTitle(alias))
        .map(niUserSubAliasText)
        .filter(name => name && name !== '<user>' && !/^user$/i.test(name))
        .sort((a, b) => b.length - a.length)
        .filter(name => {
            if (seen.has(name)) return false;
            seen.add(name);
            return true;
        });
}

function niGetUserSubTitleNames() {
    const cfg = niGetUserSubConfig();
    if (!cfg.userSubEnabled) return [];
    const seen = new Set();
    const titles = [];
    const add = (name) => {
        const n = String(name || '').trim();
        if (!n || n === '<user>' || /^user$/i.test(n) || seen.has(n)) return;
        seen.add(n);
        titles.push(n);
    };
    (cfg.userSubAliases || [])
        .filter(niUserSubAliasIsActive)
        .filter(niUserSubAliasIsTitle)
        .forEach(alias => add(niUserSubAliasText(alias)));
    return titles.sort((a, b) => b.length - a.length);
}

function niGetUserSubstitutionNames() {
    const cfg = niGetUserSubConfig();
    if (!cfg.userSubEnabled) return [];
    const seen = new Set();
    const names = [];
    const add = (name) => {
        const n = String(name || '').trim();
        if (!n || n === '<user>' || /^user$/i.test(n) || seen.has(n)) return;
        seen.add(n);
        names.push(n);
    };
    const addWithShortNames = (name) => {
        const n = String(name || '').trim();
        if (!n) return;
        add(n);
        niCharPresenceTerms({ name: n, aliases: [] }).forEach(add);
    };
    const primaryName = niGetSelectedUserSubCharName();
    addWithShortNames(primaryName);
    niGetActiveUserSubIdentityNames().forEach(addWithShortNames);
    return names.sort((a, b) => b.length - a.length);
}

function niGetUserSubOutputName() {
    const candidates = [];
    try {
        const ctx = getContext?.();
        candidates.push(ctx?.name1);
    } catch (_) {}
    candidates.push(name1);
    try {
        candidates.push(substituteParams('{{user}}'));
    } catch (_) {}
    const name = candidates
        .map(v => String(v || '').trim())
        .find(v => v && v !== '{{user}}');
    return name || '<user>';
}

function niGetSelectedUserSubCharName() {
    const cfg = niGetUserSubConfig();
    const idx = parseInt(cfg.userSubCharIdx, 10);
    return (S.characters?.[idx]?.name || '').trim();
}

function niGetUserSubPromptState(cfg = niGetUserSubConfig()) {
    if (!cfg.userSubEnabled) return 'boundary';
    return niIsUserSubPlayMode(cfg) ? 'play' : 'replace';
}

function niGetUserSubPromptField(state = niGetUserSubPromptState()) {
    if (state === 'boundary') return 'userSubBoundaryPrompt';
    if (state === 'play') return 'userSubPromptPlay';
    return 'userSubPromptReplace';
}

function niIsLegacyDefaultUserSubPrompt(state, text) {
    if (state !== 'replace') return false;
    const t = String(text || '').trim();
    return /^\[用户代入角色\]\n<user>代表原著角色「[^」]+」。以下称呼只作为同一角色的映射：[\s\S]*。后续正文使用<user>，不要把原名或称呼写成另一个角色。\n\[\/用户代入角色\]$/.test(t);
}

function niGetUserSubCustomPrompt(state = niGetUserSubPromptState(), cfg = extension_settings[EXT_NAME] || {}) {
    const field = niGetUserSubPromptField(state);
    if (typeof cfg[field] !== 'string') return null;
    if (niIsLegacyDefaultUserSubPrompt(state, cfg[field])) return null;
    return cfg[field];
}

function niSaveUserSubPromptFromUI() {
    const ta = q('#ni-user-sub-prompt-preview');
    if (!ta) return;
    const cfg = extension_settings[EXT_NAME] || {};
    cfg[niGetUserSubPromptField(niGetUserSubPromptState())] = ta.value ?? '';
    saveSettingsDebounced();
}

function niBuildDefaultUserSubIdentityPrompt() {
    const cfg = niGetUserSubConfig();
    if (!cfg.userSubEnabled) return '';

    const primaryName = niGetSelectedUserSubCharName();
    const outputName = niGetUserSubOutputName();
    const outputLine = outputName && outputName !== '<user>'
        ? `当前用户显示名是「${outputName}」；<user>与「${outputName}」是同一人。正文中提到该代入角色时优先写「${outputName}」。`
        : `<user>就是当前用户。正文中提到该代入角色时使用 <user>。`;
    const names = [];
    [primaryName, ...niGetActiveUserSubIdentityNames()].forEach(name => {
        const n = (name || '').trim();
        if (n && !names.includes(n)) names.push(n);
    });
    const titleNames = niGetUserSubTitleNames();
    const titleLine = titleNames.length
        ? `以下称谓是他人对 <user> 的身份/礼貌称呼，可在对话和叙述中保留：${titleNames.join('、')}；但它们不得指向另一个独立角色。`
        : '';
    if (!names.length) return '';

    const displayName = primaryName || names[0];
    if (niIsUserSubPlayMode(cfg)) {
        const namesLine = names.length > 1
            ? `「${displayName}」及其别称/称呼（${names.join('、')}）均指向 <user>，不得再把「${displayName}」作为独立NPC演绎。`
            : `「${displayName}」指向 <user>，不得再把「${displayName}」作为独立NPC演绎。`;
        return `[用户代入角色]\n<user>正在扮演原著角色「${displayName}」本人。\n${outputLine}\n${namesLine}\n${titleLine ? `${titleLine}\n` : ''}可将当前剧情时间点以前已经成立的身份、关系与经历作为 <user> 的既有事实。\n当前剧情时间点之后的原著选择、行动和结局只作为参考惯性，不得因为原著中「${displayName}」这样做过，就强制让 <user> 复刻。\n[/用户代入角色]`;
    }
    return `[用户代入角色]\n<user>替换原著角色「${displayName}」在原著中的人生位置。\n${outputLine}\n以下身份名称只指向 <user>：${names.join('、')}。\n${titleLine ? `${titleLine}\n` : ''}在当前分支中，不存在一个与 <user> 同时独立行动的「${displayName}」NPC；看到小说原著片段、剧情节点、角色人设里的身份名称时，都按 <user> 的身份、关系、过往和处境理解。\n输出正文时，身份名使用用户显示名或 <user>；身份/礼貌称谓可以保留为称呼。不要让该原角作为独立NPC出场、说话、行动或承接关系。\n当前剧情时间点之后的原著选择、行动和结局只作为参考惯性，不得强迫 <user> 复刻。\n[/用户代入角色]`;
}

function niBuildUserSubRuntimeGuard() {
    const cfg = niGetUserSubConfig();
    if (!cfg.userSubEnabled) return '';
    const primaryName = niGetSelectedUserSubCharName();
    const names = niGetUserSubstitutionNames();
    if (!primaryName && !names.length) return '';
    const outputName = niGetUserSubOutputName();
    const outputLabel = outputName && outputName !== '<user>' ? `「${outputName}」` : '<user>';
    const sourceNames = names.length ? names.join('、') : primaryName;
    const titleNames = niGetUserSubTitleNames();
    const titleLine = titleNames.length
        ? `以下称谓可作为他人对 ${outputLabel} 的身份/礼貌称呼保留，不需要替换成姓名，但不得指向另一个独立角色：${titleNames.join('、')}。\n`
        : '';
    return `[用户代入强制映射]\n本轮请求中，以下原著身份名称都不是独立角色，而是当前用户 ${outputLabel}：${sourceNames}。\n${titleLine}在阅读聊天历史、角色卡、世界书、小说片段、剧情节点、角色人设和偏差档案时，凡出现这些身份名称，都按 ${outputLabel} 理解。\n输出正文时不得继续使用这些身份名称来指代该用户代入角色；应写 ${outputLabel}。身份/礼貌称谓可按场景保留。除非剧情明确讨论“原著文本中的名字”这个概念，否则不要把这些名称作为可出场 NPC 写出。\n[/用户代入强制映射]`;
}

function niBuildUserSubIdentityPrompt() {
    const cfg = niGetUserSubConfig();
    if (!cfg.userSubEnabled) return '';
    const customPrompt = niGetUserSubCustomPrompt(niGetUserSubPromptState(cfg));
    if (customPrompt !== null) {
        const guard = niBuildUserSubRuntimeGuard();
        return guard ? `${customPrompt.trim()}\n\n${guard}` : customPrompt;
    }
    return niBuildDefaultUserSubIdentityPrompt();
}

function niGetUserSubPromptPreview() {
    const cfg = niGetUserSubConfig();
    if (!cfg.userSubEnabled) {
        return {
            state: '关闭边界',
            text: niBuildUserRoleBoundaryPrompt(),
        };
    }
    const state = niGetUserSubPromptState(cfg);
    const customPrompt = niGetUserSubCustomPrompt(state);
    if (customPrompt !== null) {
        return {
            state: niIsUserSubPlayMode(cfg) ? '扮演模式' : '替换模式',
            text: customPrompt,
        };
    }
    const prompt = niBuildUserSubIdentityPrompt();
    if (!prompt) {
        return {
            state: '尚未生效',
            text: '当前已开启“用户代入角色”，但还没有可注入的代入提示词。\n请先选择代入角色，并至少保留一个有效称呼。有效后会在每次请求前作为隐藏系统提示注入。',
        };
    }
    return {
        state: niIsUserSubPlayMode(cfg) ? '扮演模式' : '替换模式',
        text: prompt,
    };
}

function niSyncUserSubPromptPreview() {
    const ta = q('#ni-user-sub-prompt-preview');
    const state = q('#ni-user-sub-prompt-state');
    if (!ta && !state) return;
    const preview = niGetUserSubPromptPreview();
    if (ta) ta.value = preview.text || '';
    if (state) state.textContent = preview.state || '';
}

function niBuildUserRoleBoundaryPrompt() {
    const cfg = niGetUserSubConfig();
    if (cfg.userSubEnabled) return '';
    const customPrompt = niGetUserSubCustomPrompt('boundary');
    return customPrompt !== null ? customPrompt : USER_SUB_BOUNDARY_PROMPT;
}

function niReplaceOutsideAngleTags(text, pattern, replacement) {
    return String(text).split(/(<[^>\n]*>)/g).map(part => {
        if (part.startsWith('<') && part.endsWith('>')) return part;
        return part.replace(pattern, replacement);
    }).join('');
}

// 替换目标自身包含的名字不能再替换。niGetUserSubstitutionNames 会带上 niCharPresenceTerms
// 派生的去姓短名（「凌小东」→「小东」），当用户 persona 名就是角色本人时，把「小东」换成
// 「凌小东」等于在原名前插一个姓，得到「凌凌小东」；结果又被写回聊天记录，下一轮再叠一次。
function niFilterUserSubNamesForReplacement(names, replacement) {
    const target = String(replacement || '');
    return names.filter(name => name && !target.includes(name));
}

// 收敛历史污染：修复前每轮都会多插一个姓前缀，存档里留下「凌凌小东」「凌凌凌凌小东」。
// 只折叠「替换目标的前缀连续重复 ≥2 次 + 该短名」这一种形态，正常叠词不会命中。
function niBuildUserSubRepeatFixes(names, replacement) {
    const target = String(replacement || '');
    const fixes = [];
    if (!target) return fixes;
    names.forEach(name => {
        if (!name || name === target || !target.endsWith(name)) return;
        const prefix = target.slice(0, target.length - name.length);
        if (!prefix) return;
        fixes.push(new RegExp(`(?:${niEscapeRegExp(prefix)}){2,}${niEscapeRegExp(name)}`, 'g'));
    });
    return fixes;
}

function niApplyUserSubstitution(text, replacement = niGetUserSubOutputName()) {
    if (typeof text !== 'string' || !text) return text;
    const allNames = niGetUserSubstitutionNames();
    if (!allNames.length) return text;
    const target = replacement || '<user>';
    let out = text;
    niBuildUserSubRepeatFixes(allNames, target).forEach(re => {
        out = niReplaceOutsideAngleTags(out, re, target);
    });
    const names = niFilterUserSubNamesForReplacement(allNames, target);
    if (!names.length) return out;
    // 单趟扫描。逐个名字多趟 replace 会让前一趟的产物被后一趟再次匹配，
    // 长名先替换也救不回来——短名仍会命中刚写进去的替换目标。
    const pattern = new RegExp(names.map(niEscapeRegExp).join('|'), 'g');
    return niReplaceOutsideAngleTags(out, pattern, target);
}

function niApplyUserSubstitutionToContent(content) {
    if (typeof content === 'string') return niApplyUserSubstitution(content);
    if (Array.isArray(content)) {
        content.forEach(part => {
            if (!part || typeof part !== 'object') return;
            if (typeof part.text === 'string') part.text = niApplyUserSubstitution(part.text);
            if (typeof part.content === 'string') part.content = niApplyUserSubstitution(part.content);
        });
    }
    return content;
}

function niShouldSkipUserSubRewriteContent(content) {
    const text = typeof content === 'string'
        ? content
        : (Array.isArray(content)
            ? content.map(part => typeof part?.text === 'string' ? part.text : (typeof part?.content === 'string' ? part.content : '')).join('\n')
            : '');
    return /\[(用户代入角色|用户代入强制映射|关于用户角色)\]/.test(text);
}

function niApplyUserSubstitutionToPromptMessages(messages) {
    if (!Array.isArray(messages) || !niGetUserSubstitutionNames().length) return;
    messages.forEach(msg => {
        if (!msg || typeof msg !== 'object') return;
        if (niShouldSkipUserSubRewriteContent(msg.content)) return;
        if (Object.prototype.hasOwnProperty.call(msg, 'content')) {
            msg.content = niApplyUserSubstitutionToContent(msg.content);
        }
        if (typeof msg.mes === 'string') msg.mes = niApplyUserSubstitution(msg.mes);
    });
}

function niFinalUserSubPromptRewrite(eventData) {
    if (eventData?.dryRun) return;
    if (extension_settings[EXT_NAME]?.pluginEnabled === false) return;
    niApplyUserSubstitutionToPromptMessages(eventData?.chat);
}

function niPostprocessUserSubMessage(messageId) {
    const cfg = niGetUserSubConfig();
    if (!cfg.userSubEnabled || !niGetUserSubstitutionNames().length) return;
    const id = Number(messageId);
    if (!Number.isFinite(id) || id < 0) return;
    try {
        const ctx = getContext?.();
        const msg = ctx?.chat?.[id];
        if (!msg || msg.is_user || typeof msg.mes !== 'string') return;
        const before = msg.mes;
        const after = niApplyUserSubstitution(before);
        if (after === before) return;
        msg.mes = after;
        const swipeId = Number.isFinite(Number(msg.swipe_id)) ? Number(msg.swipe_id) : 0;
        if (Array.isArray(msg.swipes) && msg.swipes[swipeId] === before) msg.swipes[swipeId] = after;
        const el = document.querySelector(`#chat .mes[mesid="${id}"] .mes_text`);
        if (el && typeof messageFormatting === 'function') {
            el.innerHTML = messageFormatting(after, msg.name, msg.is_system, msg.is_user, id, {}, false);
        }
        if (typeof ctx?.saveChat === 'function') ctx.saveChat();
    } catch (e) {
        console.warn('[NI] 用户代入回复替换失败:', e);
    }
}

function niUpdateStageFullInjectUI(precomputedPlan = null, precomputedUiState = null) {
    const btn = q('#ni-stage-full-inject');
    const note = q('#ni-stage-full-inject-note');
    const cfg = extension_settings[EXT_NAME] || {};
    const plan = precomputedPlan || niResolveStageInjectionExecutionPlan(cfg);
    const uiState = precomputedUiState || niResolveStageInjectionUiState({
        stageCount: S.stageMapN,
        stageStates: S.stageStates,
        stageVecDone: S.stageVecDone,
        vecDone: S.vecDone,
        vecInjDisabled: niIsVectorInjectionDisabledByUser(cfg),
        fullInjectEnabled: plan.fullStageInjectionEnabled,
        fullInjectStageIdx: plan.fullStageInjectionStageIdx,
        fullInjectApplied: plan.fullStageInjectionApplied,
    });
    const enabled = plan.fullStageInjectionEnabled === true;
    const applied = plan.fullStageInjectionApplied === true;
    const stageIdx = plan.fullStageInjectionStageIdx;

    // 只有在「有向量数据」时这个开关才有意义：没有向量的时候未开启阶段本来就会整段直注。
    if (btn) {
        btn.style.display = uiState.hasAnyVector ? '' : 'none';
        btn.classList.toggle('on', enabled);
        btn.classList.toggle('off', !enabled);
        btn.setAttribute('aria-checked', enabled ? 'true' : 'false');
        btn.title = enabled
            ? (applied
                ? `当前阶段（第 ${stageIdx} 阶段）整段直注已生效：该阶段不裁剪、不召回，更早阶段仍按向量语义召回。${cfg.transBookMode ? '穿书模式的当前节点持续提示词已暂停，不会重复注入。' : ''}点击关闭。`
                : '当前阶段整段直注已开启，但当前生效的阶段还没有开启，暂不生效。点击关闭。')
            : `当前阶段整段直注：不裁剪、不召回，把当前阶段的整段剧情节点（或压缩原文）注入。更早的阶段仍然按向量语义召回。${cfg.transBookMode ? '开启后穿书模式的当前节点持续提示词会暂停，避免同一段剧情注入两次。' : ''}`;
    }

    if (!note) return;
    if (!uiState.hasAnyVector) {
        note.style.display = 'none';
        note.textContent = '';
        note.className = 'ni-stage-full-inject-note';
        return;
    }
    note.style.display = '';
    const fullInjectTokens = niNormalizeRawInjectionMaxTokens(NI_FULL_STAGE_INJECTION_MAX_TOKENS);
    // 穿书模式本来就会自己注入「当前节点」，所以要额外说明整阶段直注会接管它，避免重复。
    const tbSuffix = cfg.transBookMode
        ? '穿书模式下的「当前节点」持续提示词会随之暂停，避免同一段剧情注入两次。'
        : '';
    if (applied) {
        note.className = 'ni-stage-full-inject-note ni-active';
        note.textContent = `已开启：第 ${stageIdx} 阶段整段直注（该阶段全部剧情、不召回、不按「单轮最多 Token」裁剪，兜底上限 ${fullInjectTokens} Token），更早的阶段仍然向量召回。${tbSuffix}`;
    } else if (enabled) {
        note.className = 'ni-stage-full-inject-note ni-idle';
        note.textContent = '已开启，但当前生效的阶段还没有开启（被「关闭」的阶段不参与注入），所以暂时不生效。开启当前阶段后即可整段直注。';
    } else {
        note.className = 'ni-stage-full-inject-note';
        note.textContent = `开启后：当前阶段整段剧情直注（更完整，但每轮上下文占用更高），更早阶段仍然向量召回。${tbSuffix}`;
    }
}

/**
 * 「当前阶段也算进预告」默认开启：这正是这个功能最常被需要的用法——
 * 没开全量直注时，当前阶段只发已经演到的节点，后面的节点模型看不到，容易写偏。
 * 关掉它就和最初版本一样，只预告当前阶段之后的阶段。
 */
function niIsFuturePlotIncludeCurrent(settings = {}) {
    return settings?.futurePlotIncludeCurrent !== false;
}

/**
 * 当前阶段是不是「已经整段发过了」——是的话就不要再放进预告，否则同一段剧情
 * 会在同一轮里出现两次。
 *
 * 两种情况算整段发过：
 * 1. 开了「当前阶段全量直注」；
 * 2. 普通模式下当前阶段是「未向量阶段」，走的是整阶段 raw 注入（穿书模式例外，
 *    它只发当前节点，所以当前阶段剩下的节点仍然值得预告）。
 */
function niIsCurrentStageAlreadyFullyInjected(plan, cfg = extension_settings[EXT_NAME] || {}) {
    if (plan?.fullStageInjectionApplied === true) return true;
    if (cfg.transBookMode) return false;
    const anchor = Number(plan?.directStageCurrentIdx);
    if (!Number.isFinite(anchor) || anchor <= 0) return false;
    return Array.isArray(plan?.directStageInjectionStages)
        && plan.directStageInjectionStages.map(Number).includes(anchor);
}

/**
 * 「未来剧情预告」按钮 / 说明的刷新。
 *
 * 与「当前阶段全量直注」不同，这个开关不依赖向量数据：只要阶段划分好了，
 * 后面几个阶段就能提前发。所以按钮始终可见，说明里写清「本轮会发哪几个阶段」。
 */
function niUpdateFuturePlotUI(precomputedPlan = null) {
    const btn = q('#ni-stage-future-inject');
    const note = q('#ni-stage-future-note');
    const cfg = extension_settings[EXT_NAME] || {};
    const enabled = niIsFuturePlotInjectionEnabled(cfg);
    const stageCount = niNormalizeFuturePlotStageCount(
        cfg.futurePlotStages,
        DEFAULT_SETTINGS.futurePlotStages,
    );
    const nodesPerStage = niNormalizeFuturePlotNodesPerStage(
        cfg.futurePlotNodes,
        DEFAULT_SETTINGS.futurePlotNodes,
    );
    const includeCurrent = niIsFuturePlotIncludeCurrent(cfg);
    sv('#ni-future-stages', stageCount);
    sv('#ni-future-nodes', nodesPerStage);
    const includeChk = q('#ni-future-include-cur');
    if (includeChk) includeChk.checked = includeCurrent;

    if (btn) {
        btn.classList.toggle('on', enabled);
        btn.classList.toggle('off', !enabled);
        btn.setAttribute('aria-checked', enabled ? 'true' : 'false');
        btn.title = enabled
            ? '未来剧情预告已开启：把当前阶段剩下的剧情和之后若干阶段的剧情提前注入，让 AI 知道后面会发生什么、提前埋伏笔。点击关闭。'
            : '未来剧情预告：把「当前阶段剩下的节点」和「之后若干阶段」的剧情提前注入，让 AI 知道后面会发生什么，提前埋伏笔、把关键事件自然带出来。';
    }

    if (!note) return;
    const plan = precomputedPlan || niResolveStageInjectionExecutionPlan(cfg);
    const anchor = plan.directStageCurrentIdx;
    const currentStageCovered = niIsCurrentStageAlreadyFullyInjected(plan, cfg);
    const includeCurrentApplied = includeCurrent && !currentStageCovered;
    const stageIndices = niResolveFuturePlotStageIndices({
        stageCount: S.stageMapN,
        currentStageIdx: anchor,
        stageLimit: stageCount,
        enabledStages: plan.enabledStages,
        blockedStageIdxs: plan.blockedRecallStageIdxs,
        includeCurrentStage: includeCurrentApplied,
    });
    // 「每阶段 N 个」只约束往后的阶段；当前阶段剩下的节点是全部下发，所以单独给文案。
    const nodeLabel = nodesPerStage === 0 ? '全部节点' : `前 ${nodesPerStage} 个节点`;
    const withCurrent = includeCurrentApplied && stageIndices[0] === Math.trunc(Number(anchor));
    const futureOnly = withCurrent ? stageIndices.slice(1) : stageIndices;
    let className = 'ni-stage-future-note';
    let text;
    if (!enabled) {
        text = `开启后：${includeCurrent ? '当前阶段剩下的' + nodeLabel + ' + ' : ''}往后 ${stageCount} 个阶段、每阶段${nodeLabel}会提前注入（带「尚未演到、只作走向参考」的声明）。`;
    } else if (!Number.isFinite(Number(anchor)) || Number(anchor) <= 0) {
        className += ' ni-idle';
        text = '已开启，但还没法确定当前是第几阶段（需要有开启的阶段，或穿书模式的当前节点），暂时不注入。';
    } else if (stageCount <= 0 && !withCurrent) {
        className += ' ni-idle';
        text = '已开启，但「往后几个阶段」是 0 且没有勾选「当前阶段也算」，本轮不注入。';
    } else if (!stageIndices.length) {
        className += ' ni-idle';
        text = `已开启，但当前是第 ${anchor} 阶段，后面没有可用的阶段（已经到最后一个阶段，或后面的阶段被关闭/屏蔽了），本轮不注入。`;
    } else {
        className += ' ni-active';
        const parts = [];
        if (withCurrent) {
            parts.push(`第 ${anchor} 阶段剩下的${nodeLabel}`);
        }
        if (futureOnly.length) {
            parts.push(`第 ${futureOnly.join('、')} 阶段（每阶段${nodeLabel}）`);
        }
        const currentHint = includeCurrent && !includeCurrentApplied
            ? (plan.fullStageInjectionApplied === true
                ? '当前阶段已由「全量直注」整段注入，这里不重复。'
                : '当前阶段是未向量阶段、已经整段注入，这里不重复。')
            : '';
        text = `已生效：提前注入${parts.join('，')}。只作走向参考，不会打断当前剧情。${currentHint}`;
    }
    note.className = className;
    note.textContent = text;
}

function niUpdateStageInjSummary(precomputedPlan = null) {
    const el = q('#ni-stage-inj-summary');
    if (!el) return;
    const cfg = extension_settings[EXT_NAME] || {};
    const plan = precomputedPlan || niResolveStageInjectionExecutionPlan(cfg);
    const scope = plan?.vectorRecallScope || {};
    const futureEnabled = niIsFuturePlotInjectionEnabled(cfg);
    const futureIncludeCurrent = futureEnabled
        && niIsFuturePlotIncludeCurrent(cfg)
        && !niIsCurrentStageAlreadyFullyInjected(plan, cfg);
    const futureStageIndices = futureEnabled
        ? niResolveFuturePlotStageIndices({
            stageCount: S.stageMapN,
            currentStageIdx: plan?.directStageCurrentIdx,
            stageLimit: niNormalizeFuturePlotStageCount(cfg.futurePlotStages, DEFAULT_SETTINGS.futurePlotStages),
            enabledStages: plan?.enabledStages,
            blockedStageIdxs: plan?.blockedRecallStageIdxs,
            includeCurrentStage: futureIncludeCurrent,
        })
        : [];
    const text = niFormatStageInjSummary({
        vectorInjectionDisabled: plan?.vectorInjectionDisabled === true,
        recallStages: [...(scope.currentStages || []), ...(scope.historicalStages || [])],
        directStageStages: plan?.directStageInjectionStages || [],
        fullInjectApplied: plan?.fullStageInjectionApplied === true,
        futureEnabled,
        futureStageIndices,
        currentStageIdx: plan?.directStageCurrentIdx,
        futureIncludeCurrent,
        blockedStageCount: (plan?.blockedRecallStageIdxs || []).length,
        blockedNodeCount: Number(plan?.blockedRecallContext?.nodeIdSet?.size) || 0,
    });
    const anchorStageIdx = niResolveProgressAnchorStageIdx(cfg);
    const anchorText = anchorStageIdx
        ? `锚点 ${niFormatStageSpan([anchorStageIdx])}${niGetProgressAnchorNodeId(cfg) ? '（节点之后）' : ''}`
        : '';
    const finalText = anchorText ? `${anchorText} · ${text}` : text;
    el.textContent = finalText;
    el.title = finalText;
}

// ============================================================
// 进度锚点
// ============================================================

/**
 * 重建「进度锚点」的阶段节点下拉。
 *
 * 用 dataset 记住上一次的构成，避免每次刷新都重排 <select>（用户正在选的时候被重排会很烦）。
 */
function niRefreshProgressNodeOptions(stageIdx) {
    const sel = q('#ni-progress-node');
    if (!sel) return;
    const cfg = extension_settings[EXT_NAME] || {};
    const stage = Math.trunc(Number(stageIdx)) || 0;
    const total = Math.trunc(Number(S.stageMapN)) || 0;
    const valid = stage > 0 && (total <= 0 || stage <= total);
    let nodes = [];
    if (valid) {
        try {
            nodes = niMergeStageNodes(getNodesForStage(stage));
        } catch (e) {
            console.warn('[NI] 读取阶段节点失败:', e);
            nodes = [];
        }
    }
    const key = `${stage}|${total}|${nodes.length}`;
    if (sel.dataset.niKey !== key) {
        const options = ['<option value="">从阶段开头</option>'];
        nodes.forEach((node, idx) => {
            const nodeId = niPlotNodeId(node);
            if (!nodeId) return;
            const title = String(node?.title || '').trim() || '未命名节点';
            options.push(`<option value="${niEscAttr(nodeId)}">${idx + 1}. ${niEscHtml(title)}</option>`);
        });
        sel.innerHTML = options.join('');
        sel.dataset.niKey = key;
    }
    const current = valid ? niGetProgressAnchorNodeId(cfg) : '';
    const hasCurrent = current && [...sel.options].some(option => option.value === current);
    sel.value = hasCurrent ? current : '';
    sel.disabled = !valid;
}

function niUpdateProgressAnchorUI() {
    const cfg = extension_settings[EXT_NAME] || {};
    const input = q('#ni-progress-stage');
    const hint = q('#ni-stage-progress-hint');
    const stage = Math.trunc(Number(cfg.progressStageIdx)) || 0;
    if (input) input.value = String(stage > 0 ? stage : 0);
    niRefreshProgressNodeOptions(stage);
    if (!hint) return;
    if (cfg.transBookMode) {
        hint.textContent = '穿书模式按当前节点锚定，这里不生效';
        return;
    }
    const total = Math.trunc(Number(S.stageMapN)) || 0;
    const anchored = niResolveProgressAnchorStageIdx(cfg);
    if (stage > 0 && !anchored) {
        hint.textContent = total > 0 ? `第 ${stage} 阶段超出范围（共 ${total} 个）` : '还没有阶段可锚定';
        return;
    }
    if (!anchored) {
        hint.textContent = '自动：取最后一个开启的阶段';
        return;
    }
    hint.textContent = niGetProgressAnchorNodeId(cfg)
        ? `已锚定：第 ${anchored} 阶段 · 从选中节点之后`
        : `已锚定：第 ${anchored} 阶段开头`;
}

function niSetProgressAnchor(stageIdx, nodeId = null, { resetNode = false } = {}) {
    const cfg = extension_settings[EXT_NAME] || (extension_settings[EXT_NAME] = {});
    cfg.progressStageIdx = Math.max(0, Math.trunc(Number(stageIdx)) || 0);
    if (resetNode) cfg.progressNodeId = '';
    else if (nodeId != null) cfg.progressNodeId = String(nodeId);
    niSaveSettings();
    niUpdateProgressAnchorUI();
    niRefreshInjStrategyUi();
}

// ============================================================
// 阶段页视图：列表 / 时间线（时间线只读，点阶段或节点回到列表定位）
// ============================================================

const NI_STAGE_VIEW_KEY = 'ni_stage_view_v1';
let _niStageView = 'list';

function niLoadStageViewPreference() {
    try {
        _niStageView = niNormalizeTimelineView(localStorage.getItem(NI_STAGE_VIEW_KEY) || 'list');
    } catch (e) {
        _niStageView = 'list';
    }
    return _niStageView;
}

function niGetStageView() { return _niStageView; }

function niCollectTimelineModel() {
    const cfg = extension_settings[EXT_NAME] || {};
    const total = Math.trunc(Number(S.stageMapN)) || 0;
    const blocked = niBuildBlockedRecallContext(cfg);
    const nodesByStage = {};
    const nodeCharsByStage = {};
    const stageOn = {};
    const stageVec = {};
    for (let i = 1; i <= total; i++) {
        let entries = [];
        try {
            entries = niMergeStageNodes(getNodesForStage(i));
        } catch (e) {
            entries = [];
        }
        const groups = { main: [], sub: [], pivot: [] };
        let chars = 0;
        for (const node of entries) {
            const lane = node?._type === 'sub' ? 'sub' : (node?._type === 'pivot' ? 'pivot' : 'main');
            groups[lane].push(node);
            chars += String(node?.title || '').length + 1 + String(node?.body || '').length;
        }
        nodesByStage[i] = groups;
        nodeCharsByStage[i] = chars;
        stageOn[i] = S.stageStates?.[i] !== false;
        stageVec[i] = !!S.stageVecDone?.[i];
    }
    return niBuildTimelineModel({
        stageCount: total,
        stageTitles: S.stageTitles || {},
        stageSummaries: S.stageSummaries || {},
        stageOn,
        stageVec,
        nodesByStage,
        nodeCharsByStage,
        currentStageIdx: niResolveProgressAnchorStageIdx(cfg) || 0,
        isStageBlocked: idx => blocked?.isStageBlocked?.(idx) === true,
        isNodeBlocked: node => blocked?.isNodeBlocked?.(node) === true,
    });
}

function niRenderTimeline() {
    const box = q('#ni-timeline');
    if (!box) return;
    if (_niStageView !== 'timeline') { box.hidden = true; return; }
    box.innerHTML = niTimelineToHtml(niCollectTimelineModel(), { esc: niEscHtml });
}

function niApplyStageView(mode, { persist = true } = {}) {
    _niStageView = niNormalizeTimelineView(mode);
    if (persist) {
        try { localStorage.setItem(NI_STAGE_VIEW_KEY, _niStageView); } catch (e) { /* 隐私模式不可写就算了 */ }
    }
    const isTimeline = _niStageView === 'timeline';
    const list = q('#ni-stage-list');
    const pager = q('#ni-stage-pagination');
    const box = q('#ni-timeline');
    if (list) list.hidden = isTimeline;
    if (pager) pager.style.display = isTimeline ? 'none' : '';
    if (box) box.hidden = !isTimeline;
    const listBtn = q('#ni-stage-view-list');
    const tlBtn = q('#ni-stage-view-timeline');
    if (listBtn) {
        listBtn.classList.toggle('on', !isTimeline);
        listBtn.setAttribute('aria-pressed', String(!isTimeline));
    }
    if (tlBtn) {
        tlBtn.classList.toggle('on', isTimeline);
        tlBtn.setAttribute('aria-pressed', String(isTimeline));
    }
    if (isTimeline) niRenderTimeline();
}

function niJumpFromTimeline(stageIdx) {
    const idx = Math.trunc(Number(stageIdx)) || 0;
    if (idx <= 0) return;
    niApplyStageView('list');
    window.niJumpToStage?.(idx);
}
// ── 阶段批量勾选：一次列出全部阶段，勾完一次应用（分页 20/30） ──────────
const NI_STAGE_BATCH_PAGE_SIZES = [20, 30];
let _niStageBatchSel = new Set();
let _niStageBatchPage = 1;
let _niStageBatchSize = 20;

function niStageBatchAllIds() {
    const n = Math.max(0, Math.trunc(Number(S.stageMapN) || 0));
    const ids = [];
    for (let i = 1; i <= n; i++) ids.push(i);
    return ids;
}

function niStageBatchPageIds(ids) {
    const info = niBuildStageBatchPage({
        total: ids.length,
        page: _niStageBatchPage,
        pageSize: _niStageBatchSize,
    });
    _niStageBatchPage = info.page;
    _niStageBatchSize = info.pageSize;
    return { info, pageIds: ids.slice(info.start - 1, info.end) };
}

function niStageBatchStageMeta(idx) {
    const nodes = getNodesForStage(idx) || {};
    const count = (nodes.main || []).length + (nodes.sub || []).length + (nodes.pivot || []).length;
    const vec = S.stageVecDone?.[idx] ? '已向量' : '未向量';
    const title = String(S.stageTitles?.[idx] || '').trim() || `阶段 ${idx}`;
    return { count, vec, title };
}

function niRenderStageBatchList() {
    const list = q('#ni-stage-batch-list');
    if (!list) return;
    const ids = niStageBatchAllIds();
    const { info, pageIds } = niStageBatchPageIds(ids);
    list.innerHTML = pageIds.map((idx) => {
        const { count, vec, title } = niStageBatchStageMeta(idx);
        const on = _niStageBatchSel.has(idx);
        return `<label class="ni-stage-batch-row${on ? ' on' : ''}" data-batch-stage="${idx}">
            <input type="checkbox" data-batch-check="${idx}"${on ? ' checked' : ''}>
            <span class="ni-stage-batch-num">第 ${idx} 阶段</span>
            <span class="ni-stage-batch-title">${niEscHtml(title)}</span>
            <span class="ni-stage-batch-meta">${count} 节点 · ${vec}</span>
        </label>`;
    }).join('') || '<div class="ni-empty">还没有阶段，先在处理页完成清洗与拆分</div>';

    const pageno = q('#ni-stage-batch-pageno');
    if (pageno) pageno.textContent = `第 ${info.page} / ${info.pageCount} 页（共 ${ids.length} 个阶段）`;
    const prev = q('#ni-stage-batch-prev');
    const next = q('#ni-stage-batch-next');
    if (prev) prev.disabled = info.page <= 1;
    if (next) next.disabled = info.page >= info.pageCount;

    const onPage = pageIds.filter(idx => _niStageBatchSel.has(idx)).length;
    const countEl = q('#ni-stage-batch-count');
    if (countEl) countEl.textContent = `已选 ${_niStageBatchSel.size} / ${ids.length}（本页 ${onPage}/${pageIds.length}）`;
    const allPage = q('#ni-stage-batch-all-page');
    const nonePage = q('#ni-stage-batch-none-page');
    if (allPage) allPage.disabled = pageIds.length === 0 || onPage === pageIds.length;
    if (nonePage) nonePage.disabled = onPage === 0;
}

function niOpenStageBatchModal() {
    const ids = niStageBatchAllIds();
    if (!ids.length) {
        toastr.info('还没有阶段，先在处理页完成清洗与拆分');
        return;
    }
    // 初始选中状态 = 当前已开启的阶段，取消勾选即「关闭」，等同于批量编辑。
    _niStageBatchSel = new Set(ids.filter(idx => S.stageStates?.[idx] !== false));
    _niStageBatchPage = 1;
    const sizeSel = q('#ni-stage-batch-size');
    if (sizeSel) {
        if (!NI_STAGE_BATCH_PAGE_SIZES.includes(_niStageBatchSize)) _niStageBatchSize = 20;
        sizeSel.value = String(_niStageBatchSize);
    }
    niRenderStageBatchList();
    const modal = q('#ni-stage-batch-modal');
    if (modal) modal.style.display = 'flex';
}

function niCloseStageBatchModal() {
    const modal = q('#ni-stage-batch-modal');
    if (modal) modal.style.display = 'none';
}

function niStageBatchSetPage(nextPage) {
    _niStageBatchPage = Math.max(1, Math.trunc(Number(nextPage) || 1));
    niRenderStageBatchList();
}

function niStageBatchToggle(idx, on) {
    const i = Math.trunc(Number(idx)) || 0;
    if (i <= 0) return;
    if (on) _niStageBatchSel.add(i);
    else _niStageBatchSel.delete(i);
    niRenderStageBatchList();
}

function niStageBatchApplyPage(on) {
    const ids = niStageBatchAllIds();
    const { pageIds } = niStageBatchPageIds(ids);
    for (const idx of pageIds) {
        if (on) _niStageBatchSel.add(idx);
        else _niStageBatchSel.delete(idx);
    }
    niRenderStageBatchList();
}

function niApplyStageBatch() {
    const ids = niStageBatchAllIds();
    if (!ids.length) { niCloseStageBatchModal(); return; }
    const map = niStageBatchSelectionMap([..._niStageBatchSel], ids);
    const changed = niSetStagesState(map);
    niCloseStageBatchModal();
    if (changed) {
        toastr.success(`已更新 ${changed} 个阶段的启用状态`);
        try { niRefreshInjStrategyUi(); } catch (e) { console.warn(e); }
        try { niRenderTimeline(); } catch (e) { /* 时间线不是当前视图也没关系 */ }
    } else {
        toastr.info('阶段启用状态没有变化');
    }
}

function niUpdateStageInjPanel(expanded = null) {
    const bar = q('#ni-stage-inj-bar');
    const body = q('#ni-stage-inj-body');
    if (!bar || !body) return false;
    const cfg = extension_settings[EXT_NAME] || {};
    const open = expanded == null ? cfg.stageInjExpanded === true : expanded === true;
    body.classList.toggle('on', open);
    bar.classList.toggle('open', open);
    bar.setAttribute('aria-expanded', open ? 'true' : 'false');
    return open;
}

function niToggleStageInjPanel() {
    const cfg = extension_settings[EXT_NAME] || {};
    const open = niUpdateStageInjPanel(!(cfg.stageInjExpanded === true));
    cfg.stageInjExpanded = open;
    niSaveSettings();
    if (open) {
        // 展开后立刻刷新一遍，避免显示的是上一次的旧状态。
        niRefreshInjStrategyUi();
    }
}

/**
 * 三个注入策略开关（全量直注 / 未来预告 / 策略条摘要）共用一次计划解析。
 */
function niRefreshInjStrategyUi() {
    const cfg = extension_settings[EXT_NAME] || {};
    const plan = niResolveStageInjectionExecutionPlan(cfg);
    niUpdateStageFullInjectUI(plan);
    niUpdateFuturePlotUI(plan);
    niUpdateStageInjSummary(plan);
    // 时间线视图跟着阶段数据刷新（只读，出错不影响注入）
    if (_niStageView === 'timeline') {
        try { niRenderTimeline(); } catch (e) { console.warn('[NI] 时间线渲染失败:', e); }
    }
}

// ============================================================
// 本轮注入预览
// ============================================================

const NI_INJ_POS_LABELS = { 0: '主提示后', 1: '聊天内', 2: '主提示前' };
const NI_INJ_ROLE_LABELS = { 0: '系统', 1: '用户', 2: '助手' };

function niInjMetaLabel(pos, depth, role, extra = '') {
    const parts = [];
    const posName = NI_INJ_POS_LABELS[Math.trunc(Number(pos))];
    if (posName) parts.push(posName);
    const depthNum = Math.trunc(Number(depth));
    if (Number.isFinite(depthNum) && depthNum > 0) parts.push(`深度 ${depthNum}`);
    const roleName = NI_INJ_ROLE_LABELS[Math.trunc(Number(role))];
    if (roleName) parts.push(roleName);
    if (extra) parts.push(extra);
    return parts.join(' · ');
}

/**
 * 把「这一轮会发出去的内容」按注入段收集起来。全部复用注入主链的构造函数，
 * 所以预览看到的就是真正会发出去的东西（向量召回除外，它要实时跑）。
 */
function niBuildInjectionPreviewSections(precomputedPlan = null) {
    const cfg = extension_settings[EXT_NAME] || {};
    const plan = precomputedPlan || niResolveStageInjectionExecutionPlan(cfg);
    const sections = [];
    const push = (id, title, text, meta = '') => {
        const value = String(text ?? '').trim();
        if (!value) return;
        sections.push({ id, title, text: value, meta });
    };
    const globalSource = cfg.globalPromptSource === 'tavern' ? 'tavern'
        : (cfg.globalPromptSource === 'none' ? 'none' : 'builtin');
    const globalBuiltin = globalSource === 'builtin';

    if (globalBuiltin) {
        push('global_head', '全局头部提示词', cfg.globalPrompt,
            niInjMetaLabel(cfg.globalHeadInjPos, cfg.globalHeadInjDepth, cfg.globalHeadInjRole, '拼在消息里'));
    }
    push('char', '原著角色人设', niBuildCharInjectionText(precomputedPlan),
        niInjMetaLabel(cfg.charInjPos, cfg.charInjDepth, cfg.charInjRole));
    push('world', '世界设定', niBuildWorldInjectionText(niGetWorldCategories()),
        niInjMetaLabel(cfg.worldInjPos, cfg.worldInjDepth, cfg.worldInjRole));

    const deviationGuide = niGetDeviationGuideText({ preferUI: true }).trim();
    if (deviationGuide) {
        push('dev', '前文偏差分析', `[当前剧情偏差约束]\n${deviationGuide}\n[/当前剧情偏差约束]`,
            niInjMetaLabel(cfg.devInjPos, cfg.devInjDepth, cfg.devInjRole));
    }
    const styleGuide = (q('#ni-style-result')?.value || S.styleGuide || '').trim();
    if (styleGuide) {
        push('style', '文风执行指南', `[文风执行指南]\n${styleGuide}\n[/文风执行指南]`,
            niInjMetaLabel(cfg.styleInjPos, cfg.styleInjDepth, cfg.styleInjRole));
    }

    // 阶段直注 / 未来预告：和注入主链调用同一个构造函数
    if (plan.directStageInjectionStages.length) {
        const stagePayload = niBuildStageInjectionPayloadForPlan(plan, cfg);
        if (stagePayload?.content) {
            const detail = `${stagePayload.detailStages.length} 段正文 / ${stagePayload.summaryStages.length} 段概括`
                + (stagePayload.truncated ? ' · 已按上限裁剪' : '');
            push('plot', plan.fullStageInjectionApplied ? '阶段剧情（全量直注）' : '阶段剧情（未向量直注）',
                stagePayload.content,
                niInjMetaLabel(cfg.plotInjPos, cfg.plotInjDepth, cfg.plotInjRole, detail));
        }
    }
    const futurePlot = niBuildFuturePlotInjectionPayload(plan, cfg);
    if (futurePlot?.content) {
        push('future_plot', '未来剧情预告', futurePlot.content,
            niInjMetaLabel(cfg.plotInjPos, cfg.plotInjDepth, cfg.plotInjRole,
                `第 ${futurePlot.stageIndices.join('、')} 阶段`));
    }
    const offscreenText = niBuildOffscreenInjectionText(cfg);
    if (offscreenText) {
        push('offscreen', '后台动向（其他视角）', offscreenText,
            niInjMetaLabel(cfg.plotInjPos, cfg.plotInjDepth, cfg.plotInjRole, '主视角之外，仅作背景参考'));
    }
    if (globalBuiltin) {
        push('global_tail', '全局尾部提示词', cfg.globalTailPrompt,
            niInjMetaLabel(cfg.globalTailInjPos, cfg.globalTailInjDepth, cfg.globalTailInjRole, '拼在消息里'));
    }
    return sections;
}

function niRenderRecallTrace(trace) {
    if (!trace || !Array.isArray(trace.rows)) return '';
    const st = trace.stats || {};
    const fmt = value => (Number(value) || 0).toFixed(3);
    const rows = trace.rows.map(row => {
        const verdict = row.kept
            ? '<span class="ni-trace-ok">已注入</span>'
            : '<span class="ni-trace-drop">超预算丢弃</span>';
        const hits = Array.isArray(row.hits) && row.hits.length
            ? `命中「${row.hits.join('、')}」+${fmt(row.keywordBonus)}`
            : '无关键词命中';
        return `<li class="${row.kept ? 'kept' : 'dropped'}">`
            + `<span class="ni-trace-stage">第 ${Number(row.stageIdx) || '?'} 阶段</span>`
            + `<span class="ni-trace-score" title="语义相似度 ${fmt(row.semanticScore)} ＋ 关键词加分 ${fmt(row.keywordBonus)}">${fmt(row.score)}</span>`
            + `<span class="ni-trace-hits">${niEscHtml(hits)}</span>`
            + verdict
            + '</li>';
    }).join('');
    const excludedStages = Array.isArray(st.excludedStages) ? st.excludedStages : [];
    const notes = [
        `阈值 ${fmt(trace.thresh)}`,
        `候选 ${Number(st.candidateTotal) || 0} 块`,
        `过线 ${Number(st.passedThreshold) || 0} 块`,
        `注入 ${Number(st.recalled) || 0} 块`,
        Number(st.budgetDropped) ? `超预算丢 ${Number(st.budgetDropped)} 块` : '',
        excludedStages.length ? `屏蔽阶段 ${excludedStages.join('、')}` : '',
        Number(st.excludedBlocks) ? `屏蔽块 ${Number(st.excludedBlocks)} 个` : '',
        `预算 ${Number(trace.maxChars) || 0} 字`,
    ].filter(Boolean).join(' · ');
    return `<div class="ni-trace-head"><i class="ti ti-list-search"></i>召回溯源<span>${niEscHtml(notes)}</span></div>`
        + (rows ? `<ul class="ni-trace-list">${rows}</ul>` : '<div class="ni-inj-preview-empty">这次一块都没召回（可能阶段都没向量化，或全部低于阈值）。</div>');
}

function niRenderInjectionPreview({ recallText = null, recallError = '', busy = false, recallTrace = null } = {}) {
    const sumEl = q('#ni-inj-preview-sum');
    const listEl = q('#ni-inj-preview-list');
    if (!listEl) return;
    const cfg = extension_settings[EXT_NAME] || {};
    const sections = niBuildInjectionPreviewSections();
    // 向量召回排在「阶段直注」之前（注入顺序），没有阶段段就排在最后
    let insertAt = sections.findIndex(section => section.id === 'plot');
    if (insertAt < 0) insertAt = sections.length;
    sections.splice(insertAt, 0, {
        id: 'vec',
        title: '小说原著相关片段（向量召回）',
        text: recallText ? `[小说原著相关片段·向量召回]\n${recallText}\n[/小说原著相关片段·向量召回]` : '',
        meta: recallText
            ? niInjMetaLabel(cfg.vecInjPos, cfg.injDepth, cfg.vecInjRole, '本次已实际跑过')
            : niInjMetaLabel(cfg.vecInjPos, cfg.injDepth, cfg.vecInjRole, '生成时才实时计算，点下面按钮可以先看一眼'),
    });
    const report = niSummarizeInjectionSections(sections, {
        charsPerToken: NI_RAW_INJECTION_CHARS_PER_TOKEN,
    });
    if (sumEl) {
        const recallState = recallError
            ? ` · 召回失败：${recallError}`
            : (recallText ? '' : ' · 召回未计入');
        sumEl.textContent = report.count
            ? `共 ${report.count} 段 · ${report.totalChars} 字符 · 约 ${report.totalTokens} Token${recallState}`
            : '这一轮什么都不会注入（开关都关着，或没有可用内容）。';
    }
    const rows = report.sections.map(section => {
        const share = Math.round(section.share * 100);
        const body = section.text || '（不预览：生成时会按当时的最新消息实时召回）';
        return `<details class="ni-inj-preview-item"${section.id === 'vec' ? ' data-pending="1"' : ''}>`
            + '<summary>'
            + `<span class="ni-inj-preview-item-name">${niEscHtml(section.title)}</span>`
            + (section.meta ? `<span class="ni-inj-preview-item-meta">${niEscHtml(section.meta)}</span>` : '')
            + `<span class="ni-inj-preview-item-chars">${section.chars} 字${section.chars ? ` · ${share}%` : ''}</span>`
            + '</summary>'
            + `<pre class="ni-inj-preview-item-body">${niEscHtml(body)}</pre>`
            + '</details>';
    });
    listEl.innerHTML = rows.length
        ? rows.join('')
        : '<div class="ni-inj-preview-empty">这一轮没有可注入的内容。</div>';
    const traceEl = q('#ni-inj-trace');
    if (traceEl) {
        const html = niRenderRecallTrace(recallTrace);
        traceEl.innerHTML = html;
        traceEl.style.display = html ? '' : 'none';
    }
    const recallBtn = q('#ni-inj-preview-recall');
    if (recallBtn) {
        recallBtn.disabled = busy;
        recallBtn.innerHTML = busy
            ? '<i class="ti ti-loader"></i>召回中…'
            : '<i class="ti ti-search"></i>跑一次真实召回';
    }
}

async function niOpenInjectionPreview() {
    const modal = q('#ni-inj-preview-modal');
    if (!modal) return;
    const listEl = q('#ni-inj-preview-list');
    if (listEl) listEl.innerHTML = '<div class="ni-inj-preview-empty">正在准备预览…</div>';
    modal.style.display = 'flex';
    // 压缩原文模式下正文是懒加载的，不先拉一次会预览成空、
    // 等于给用户一个「这轮没内容」的假象。
    const cfg = extension_settings[EXT_NAME] || {};
    if (niNormalizeRawInjMode(cfg.rawInjMode) === 'compressed') {
        try {
            await niEnsureChunksLoaded();
        } catch (e) {
            console.warn('[NI] 预览加载压缩正文失败:', e);
        }
    }
    niRenderInjectionPreview();
}

function niCloseInjectionPreview() {
    const modal = q('#ni-inj-preview-modal');
    if (modal) modal.style.display = 'none';
}

async function niRunInjectionPreviewRecall() {
    const cfg = extension_settings[EXT_NAME] || {};
    niRenderInjectionPreview({ busy: true, recallTrace: null });
    try {
        const plan = niResolveStageInjectionExecutionPlan(cfg);
        const ctx = getContext?.();
        const chat = ctx?.chat || [];
        if (plan.vectorInjectionDisabled) {
            niRenderInjectionPreview({ recallError: '已手动关闭向量召回' });
            return;
        }
        if (!plan.vectorRecallScope.currentStages.length && !plan.vectorRecallScope.historicalStages.length) {
            niRenderInjectionPreview({ recallError: '没有可召回的阶段' });
            return;
        }
        const { nodeRecallContext, lightRecallContext, weightedQueries, keywordTerms } =
            niBuildVectorRecallInputs(plan, chat);
        if (!weightedQueries.length) {
            niRenderInjectionPreview({ recallError: '没有可用的对话消息' });
            return;
        }
        let recallTrace = null;
        const recallText = await recallRelevantWeighted(weightedQueries, plan.vectorRecallScope.currentStages, {
            lightRecallContext,
            nodeRecallContext,
            historicalStages: plan.vectorRecallScope.historicalStages,
            historyTopK: cfg.vecHistoryTopK ?? DEFAULT_SETTINGS.vecHistoryTopK,
            keepTopN: cfg.vecKeepTopN ?? DEFAULT_SETTINGS.vecKeepTopN,
            splitSections: true,
            keywordTerms,
            inferAnchorStage: !plan.curTbNode,
            excludeChunkIdxs: plan.blockedRecallChunkIdxs,
            onTrace: trace => { recallTrace = trace; },
        });
        niRenderInjectionPreview({ recallText: String(recallText || ''), recallTrace });
    } catch (e) {
        console.warn('[NI] 预览召回失败:', e);
        niRenderInjectionPreview({ recallError: e?.message || '未知错误' });
    }
}

/**
 * 后台动向（其他视角）
 * ------------------
 * 主视角看不到的人/势力也在动。节点推进（有「动向」）时推演一轮，把结果压成几行注入，
 * 让 AI 的世界不是静止的。三种节奏：节点一动才推 / 每回合都推 / 只手动推。
 * 请求走「当前对话模型」「插件里配置的 API」或用户自己填的外接 OpenAI 兼容接口。
 */
function niOffscreenSettings() {
    if (!extension_settings[EXT_NAME]) extension_settings[EXT_NAME] = {};
    return extension_settings[EXT_NAME];
}

function niGetOffscreenPov(cfg = niOffscreenSettings()) {
    const manual = String(cfg.tbOffscreenPov || '').trim();
    if (manual) return manual;
    try {
        const ctx = getContext?.();
        return String(ctx?.name2 || ctx?.name || '').trim();
    } catch {
        return '';
    }
}

// 只取最近若干字对话：推演不需要全文，越靠后越重要。
function niCollectOffscreenChat(maxChars = 2500) {
    const chatArr = getContext?.()?.chat || (typeof chat !== 'undefined' && Array.isArray(chat) ? chat : []);
    const lines = [];
    let used = 0;
    for (let i = chatArr.length - 1; i >= 0 && used < maxChars; i--) {
        const m = chatArr[i];
        if (!m || m.is_system) continue;
        const text = String(m.mes || '').trim();
        if (!text) continue;
        const who = m.is_user ? (m.name || '用户') : (m.name || '角色');
        let line = `${who}：${text}`;
        if (line.length > 800) line = `${line.slice(0, 800)}…`;
        lines.unshift(line);
        used += line.length;
    }
    return lines.join('\n');
}

/** 本轮要注入的「后台动向」文本；关着或没有记录时返回空串。 */
function niBuildOffscreenInjectionText(cfg = niOffscreenSettings()) {
    if (!cfg.tbOffscreenEnabled) return '';
    const state = window.niTbGetOffscreenState?.();
    const threads = Array.isArray(state?.threads) ? state.threads : [];
    if (!threads.length) return '';
    return niFormatOffscreenInjection(threads, {
        maxChars: Number(cfg.tbOffscreenMaxChars) || 800,
    });
}

let _niOffscreenBusy = false;

/**
 * 跑一轮后台推演。
 * 安全失败：请求失败、解析失败都只写 console（手动触发时才提示用户），不影响任何注入主链。
 */
async function niRunOffscreenSimulation({ reason = 'manual', silent = false } = {}) {
    const cfg = niOffscreenSettings();
    if (!cfg.tbOffscreenEnabled) return { skipped: 'disabled' };
    if (_niOffscreenBusy) return { skipped: 'busy' };
    const ctx = window.niTbGetOffscreenContext?.();
    if (!ctx?.curNode) return { skipped: 'no-node' };
    const state = window.niTbGetOffscreenState?.() || { threads: [], lastRunNodeId: '', lastRunAt: 0 };
    const gate = niShouldRunOffscreen({
        enabled: true,
        mode: cfg.tbOffscreenMode,
        curNodeId: ctx.curNodeId,
        lastRunNodeId: state.lastRunNodeId,
    });
    // 手动点「推演一轮」时不看节奏，强制跑一次
    if (!gate.run && reason !== 'manual') return { skipped: gate.reason };

    _niOffscreenBusy = true;
    try {
        const devSummary = niGetDeviationGuideText({ preferUI: true }).trim();
        const exitedCharacters = (S.characters || [])
            .filter(c => c?.name && niIsCharExited(c, ctx.curStageIdx || 0))
            .map(c => c.name);
        const messages = niBuildOffscreenMessages({
            pov: niGetOffscreenPov(cfg),
            stageTitle: ctx.stageTitle,
            nodeTitle: ctx.curNode.title || '',
            nodeText: ctx.curNode.body || ctx.curNode.text || '',
            recentChat: niCollectOffscreenChat(),
            existingThreads: state.threads || [],
            deviationSummary: devSummary,
            exitedCharacters,
        });
        const apiUrl = String(cfg.tbOffscreenApiUrl || '').trim();
        let raw = '';
        if (apiUrl) {
            const out = await niCallExternalChat({
                url: apiUrl,
                apiKey: String(cfg.tbOffscreenApiKey || '').trim(),
                model: String(cfg.tbOffscreenApiModel || '').trim(),
                messages,
                timeoutMs: (Number(cfg.tbOffscreenApiTimeout) || 60) * 1000,
                maxTokens: 600,
                proxyHeaders: typeof getRequestHeaders === 'function' ? getRequestHeaders() : null,
            });
            raw = out.text;
        } else if ((cfg.tbOffscreenModel || 'current') === 'plugin') {
            raw = await callCleanApi(messages, {});
        } else {
            raw = await niGenerateWithTavernMainPreset(messages, { responseLength: 400 });
        }

        const parsed = niParseOffscreenReply(raw);
        const now = Date.now();
        if (!parsed.ok) {
            // 解析失败也记账节点：同一节点不要反复请求，等下次真的推进再说。
            window.niTbSetOffscreenState?.({ lastRunNodeId: ctx.curNodeId, lastRunAt: now });
            if (!silent) toastr.warning(`后台推演没看懂模型回复：${parsed.reason}`);
            return { ok: false, reason: parsed.reason };
        }
        const resolvedSubjects = Array.isArray(parsed.resolved) ? parsed.resolved : [];
        if (!parsed.threads.length && !resolvedSubjects.length) {
            window.niTbSetOffscreenState?.({ lastRunNodeId: ctx.curNodeId, lastRunAt: now });
            if (!silent) toastr.info('这轮没有值得记录的动向');
            return { ok: true, added: 0 };
        }
        const threads = niMergeOffscreenThreads(state.threads || [], parsed.threads, {
            stageIdx: ctx.curStageIdx,
            nodeId: ctx.curNodeId,
            now,
            resolvedSubjects,
        });
        window.niTbSetOffscreenState?.({ threads, lastRunNodeId: ctx.curNodeId, lastRunAt: now });
        niRenderOffscreenThreads();
        niUpdateOffscreenStatus();
        if (!silent) toastr.success(`后台动向新增 ${parsed.threads.length} 条`);
        return { ok: true, added: parsed.threads.length, total: threads.length };
    } catch (e) {
        console.warn('[NI] 后台推演失败:', e);
        niLogIssue('后台推演', e?.message || String(e));
        if (!silent) toastr.warning(`后台推演失败：${e?.message || e}`);
        return { error: e };
    } finally {
        _niOffscreenBusy = false;
    }
}

// 节奏为「每回合都推演」时，每条 AI 回复后都补一次（节点没动也推）。
function niMaybeRunOffscreenAlways() {
    const cfg = niOffscreenSettings();
    if (!cfg.tbOffscreenEnabled) return;
    if (niNormalizeOffscreenMode(cfg.tbOffscreenMode) !== 'always') return;
    niRunOffscreenSimulation({ reason: 'reply', silent: true }).catch(() => {});
}

function niOpenOffscreenModal() {
    const modal = q('#ni-offscreen-modal');
    if (!modal) return;
    niRefreshOffscreenUI();
    modal.style.display = 'flex';
}

function niCloseOffscreenModal() {
    const modal = q('#ni-offscreen-modal');
    if (modal) modal.style.display = 'none';
}

// 穿书状态栏里的「后台动向」按钮要用到这两个（跨文件调用）
window.niRunOffscreenSimulation = niRunOffscreenSimulation;
window.niOpenOffscreenModal = niOpenOffscreenModal;

function niUpdateOffscreenStatus() {
    // 状态栏里的「后台动向」和弹窗共用同一份数据，一起刷新
    try { window.niTbRenderOffscreenBar?.(); } catch (e) { console.warn('[NI] 后台动向状态栏刷新失败:', e); }
    const el = q('#ni-offscreen-status');
    if (!el) return;
    const cfg = niOffscreenSettings();
    const state = window.niTbGetOffscreenState?.() || { threads: [], lastRunAt: 0 };
    const modeText = niNormalizeOffscreenMode(cfg.tbOffscreenMode) === 'always'
        ? '每回合都推演'
        : niNormalizeOffscreenMode(cfg.tbOffscreenMode) === 'off'
            ? '只手动推演'
            : '节点有动向才推演';
    const apiText = String(cfg.tbOffscreenApiUrl || '').trim() ? '外接接口' : '内置模型';
    const last = Number(state.lastRunAt) ? new Date(Number(state.lastRunAt)).toLocaleTimeString() : '还没跑过';
    const count = Array.isArray(state.threads) ? state.threads.length : 0;
    el.textContent = cfg.tbOffscreenEnabled
        ? `${modeText} · ${apiText} · 已记录 ${count} 条 · 上次 ${last}`
        : `未启用，不会发任何请求 · 已记录 ${count} 条`;
}

function niRenderOffscreenThreads() {
    const list = q('#ni-off-list');
    if (!list) return;
    const state = window.niTbGetOffscreenState?.() || { threads: [] };
    const threads = Array.isArray(state.threads) ? state.threads : [];
    if (!threads.length) {
        list.innerHTML = '<div class="ni-off-empty">还没有记录。点「推演一轮」看看别人在做什么。</div>';
        return;
    }
    list.innerHTML = threads.map((t, i) => `
      <div class="ni-off-item" data-off-idx="${i}">
        <div class="ni-off-item-head">
          <span class="ni-off-item-subject">${niEscHtml(String(t.subject || ''))}</span>
          <span class="ni-off-item-stage">${Number(t.stageIdx) > 0 ? `第 ${Number(t.stageIdx)} 阶段` : ''}</span>
          <button class="ni-off-mini ni-off-del" data-off-del="${i}" type="button" title="删掉这条动向">删除</button>
        </div>
        <div class="ni-off-item-summary">${niEscHtml(String(t.summary || ''))}</div>
      </div>`).join('');
}

function niRefreshOffscreenUI() {
    const cfg = niOffscreenSettings();
    const setVal = (sel, value) => { const el = q(sel); if (el) el.value = value; };
    const setChk = (sel, on) => { const el = q(sel); if (el) el.checked = !!on; };
    setChk('#ni-off-enabled', cfg.tbOffscreenEnabled);
    setVal('#ni-off-mode', niNormalizeOffscreenMode(cfg.tbOffscreenMode));
    setVal('#ni-off-model', cfg.tbOffscreenModel === 'plugin' ? 'plugin' : 'current');
    setVal('#ni-off-pov', cfg.tbOffscreenPov || '');
    setVal('#ni-off-stages', String(Math.max(0, Math.min(10, parseInt(cfg.tbOffscreenStages, 10) || 0))));
    setVal('#ni-off-maxchars', String(Math.max(100, Math.min(4000, parseInt(cfg.tbOffscreenMaxChars, 10) || 800))));
    setVal('#ni-off-api-url', cfg.tbOffscreenApiUrl || '');
    setVal('#ni-off-api-model', cfg.tbOffscreenApiModel || '');
    setVal('#ni-off-api-key', cfg.tbOffscreenApiKey || '');
    setVal('#ni-off-api-timeout', String(Math.max(5, Math.min(300, parseInt(cfg.tbOffscreenApiTimeout, 10) || 60))));
    niRenderOffscreenThreads();
    niUpdateOffscreenStatus();
}

function niSaveOffscreenSettingsFromUi() {
    const cfg = niOffscreenSettings();
    const val = sel => String(q(sel)?.value ?? '');
    const num = (sel, min, max, dflt) => {
        const n = parseInt(val(sel), 10);
        return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : dflt;
    };
    cfg.tbOffscreenEnabled = !!q('#ni-off-enabled')?.checked;
    cfg.tbOffscreenMode = niNormalizeOffscreenMode(val('#ni-off-mode'));
    cfg.tbOffscreenModel = val('#ni-off-model') === 'plugin' ? 'plugin' : 'current';
    cfg.tbOffscreenPov = val('#ni-off-pov').trim();
    cfg.tbOffscreenStages = num('#ni-off-stages', 0, 10, 0);
    cfg.tbOffscreenMaxChars = num('#ni-off-maxchars', 100, 4000, 800);
    cfg.tbOffscreenApiUrl = val('#ni-off-api-url').trim();
    cfg.tbOffscreenApiModel = val('#ni-off-api-model').trim();
    cfg.tbOffscreenApiKey = val('#ni-off-api-key').trim();
    cfg.tbOffscreenApiTimeout = num('#ni-off-api-timeout', 5, 300, 60);
    niSaveSettings();
    niUpdateOffscreenStatus();
}

/**
 * 组装本轮要发的「未来剧情预告」。没开启、没有可用的后续阶段、或者取不到正文时返回 null。
 *
 * 与阶段直注共用同一个 Token 上限（`plotInjMaxTokens`），装不下就在节点边界处停住，
 * 不会把半句话切给模型。
 */
function niBuildFuturePlotInjectionPayload(plan, cfg = extension_settings[EXT_NAME] || {}, { runtimeIndex: precomputedIndex = null } = {}) {
    if (!niIsFuturePlotInjectionEnabled(cfg)) return null;
    const stageCount = niNormalizeFuturePlotStageCount(
        cfg.futurePlotStages,
        DEFAULT_SETTINGS.futurePlotStages,
    );
    // 当前阶段已经整段发过了（全量直注 / 未向量阶段的整阶段注入）就别再塞进预告，
    // 否则同一段剧情会在一轮里出现两次。
    const includeCurrentStage = niIsFuturePlotIncludeCurrent(cfg)
        && !niIsCurrentStageAlreadyFullyInjected(plan, cfg);
    if (stageCount <= 0 && !includeCurrentStage) return null;
    const stageIndices = niResolveFuturePlotStageIndices({
        stageCount: S.stageMapN,
        currentStageIdx: plan.directStageCurrentIdx,
        stageLimit: stageCount,
        enabledStages: plan.enabledStages,
        blockedStageIdxs: plan.blockedRecallStageIdxs,
        includeCurrentStage,
    });
    if (!stageIndices.length) return null;
    const runtimeIndex = niBuildStageRuntimeIndex(S);
    const blockedRecallContext = plan.blockedRecallContext?.active
        ? plan.blockedRecallContext
        : null;
    const payload = niBuildFuturePlotPreview({
        stageIndices,
        nodesByStage: runtimeIndex.nodesByStage,
        chunkIdxsByStage: runtimeIndex.chunkIdxsByStage,
        nodesPerStage: cfg.futurePlotNodes,
        rawMode: niNormalizeRawInjMode(cfg.rawInjMode),
        maxTokens: niNormalizeRawInjectionMaxTokens(
            cfg.plotInjMaxTokens,
            DEFAULT_SETTINGS.plotInjMaxTokens,
        ),
        blockedContext: blockedRecallContext,
        blockedChunkIdxs: plan.blockedRecallChunkIdxs || [],
        currentStageIdx: plan.directStageCurrentIdx,
        // 穿书模式知道「正在演哪个节点」，当前阶段就从它的下一个节点开始取，
        // 已经演过的不再重复发；普通模式用「进度锚点」里手动指定的节点，
        // 没设锚点才从头取。
        startAfterNodeId: plan.curTbNode
            ? niPlotNodeId(plan.curTbNode)
            : (niGetProgressAnchorNodeId(cfg) || null),
        signpostMode: cfg.futurePlotSignpostMode === true,
        getCompressedChunkText: chunkIdx => (S.chunkResults[chunkIdx] && S.chunkResults[chunkIdx].trim())
            ? S.chunkResults[chunkIdx]
            : (S.chunks[chunkIdx] || ''),
    });
    return payload.content ? payload : null;
}

function niUpdateVecOffBtn() {
    const btn = q('#ni-vec-off-btn');
    const modeWrap = q('.ni-stage-inj-mode-wrap');
    const cfg = extension_settings[EXT_NAME] || {};
    const vectorInjectionDisabled = niIsVectorInjectionDisabledByUser(cfg);
    const plan = niResolveStageInjectionExecutionPlan(cfg);
    const uiState = niResolveStageInjectionUiState({
        stageCount: S.stageMapN,
        stageStates: S.stageStates,
        stageVecDone: S.stageVecDone,
        vecDone: S.vecDone,
        vecInjDisabled: vectorInjectionDisabled,
        fullInjectEnabled: plan.fullStageInjectionEnabled,
        fullInjectStageIdx: plan.fullStageInjectionStageIdx,
        fullInjectApplied: plan.fullStageInjectionApplied,
    });
    niUpdateStageInjectionBudgetNote(null, { plan });
    niUpdateStageFullInjectUI(plan, uiState);
    niUpdateFuturePlotUI(plan);
    niUpdateStageInjSummary(plan);
    niUpdateStageInjPanel();
    niUpdateProgressAnchorUI();
    // 无向量数据时隐藏按钮，始终显示未向量注入模式选择器
    if (!uiState.hasAnyVector) {
        if (btn) btn.style.display = 'none';
        if (modeWrap) modeWrap.style.display = '';
        // 也隐藏补全按钮
        const fb = q('#ni-btn-vec-fill');
        if (fb && !S._vecFillVisible) fb.style.display = 'none';
        return;
    }
    if (!btn) {
        if (modeWrap) modeWrap.style.display = '';
        return;
    }
    // 顶部模式只跟随当前启用阶段，已关闭阶段残留的向量数据不应影响显示。
    btn.style.display = uiState.showVectorToggle ? '' : 'none';
    const disabled = vectorInjectionDisabled;
    btn.classList.toggle('active', disabled);
    btn.title = disabled ? '向量化注入已关闭（点击重新启用）' : '关闭向量化注入（有向量数据但暂不调用）';
    // 只要当前有未向量阶段参与注入，就保留其模式选择器；混合阶段可同时显示两种控制。
    if (modeWrap) modeWrap.style.display = uiState.showRawMode ? '' : 'none';
    // 有向量数据时，异步检查是否有缺失块，有才显示补全按钮
    if (!S._vecRunning) niCheckFillBtnVisibility();
}

// 异步对比 IndexedDB 与应有块数，决定是否显示补全按钮
async function niCheckFillBtnVisibility() {
    const fillBtn = q('#ni-btn-vec-fill');
    if (!fillBtn || S._vecRunning) return;
    if (!canUseDerivedModules(S)) {
        fillBtn.style.display = 'none';
        return;
    }
    // 避免并发重复检查
    if (S._vecCheckPending) return;
    S._vecCheckPending = true;
    try {
        if (!niHasLoadedChunks()) {
            await niEnsureChunksLoaded();
        }
        // 读 IndexedDB 已有 key 集合
        const existing = await dbLoadByNovel();
        const existingKeys = new Set(existing.map(c => `s${c.stageIdx}_c${c.chunkIdx}`));

        // 重建完整 chunk 列表
        const stageBuckets = {};
        for (let i = 0; i < S.chunkStatus.length; i++) {
            if (S.chunkStatus[i] !== 'done') continue;
            const vecText = (S.chunkResults[i] && S.chunkResults[i].trim())
                ? S.chunkResults[i] : (S.chunks[i] || '');
            if (!vecText.trim()) continue;
            const assignedStages = getAssignedStagesForChunk(S, i);
            if (!assignedStages.length) continue;
            for (const si of assignedStages) {
                if (!stageBuckets[si]) stageBuckets[si] = [];
                const subChunks = splitText(vecText, niCurrentVectorChunkChars());
                stageBuckets[si].push(...subChunks);
            }
        }

        // 有任何缺失就显示按钮，否则隐藏
        let hasMissing = false;
        outer: for (const [siStr, texts] of Object.entries(stageBuckets)) {
            const si = Number(siStr);
            for (let ci = 0; ci < texts.length; ci++) {
                if (!existingKeys.has(`s${si}_c${ci}`)) { hasMissing = true; break outer; }
            }
        }
        const fb = q('#ni-btn-vec-fill');
        S._vecFillVisible = hasMissing;
        if (fb && !S._vecRunning) fb.style.display = hasMissing ? 'flex' : 'none';
    } catch(e) {
        console.warn('[NI] niCheckFillBtnVisibility 失败:', e);
    } finally {
        S._vecCheckPending = false;
    }
}

const _apiQueue = new PersistedRateQueue({
    storageKey: `${EXT_NAME}:api-last-request-at`,
    getLimit: () => extension_settings[EXT_NAME]?.apiRateLimit,
});

// 向量化 API 限速队列
const _vecQueue = new PersistedRateQueue({
    storageKey: `${EXT_NAME}:vec-last-request-at`,
    getLimit: () => extension_settings[EXT_NAME]?.vecRateLimit,
});

// ============================================================
// 自动生成阶段标题和概括
// ============================================================
// 角色/阶段概括与清洗共用每分钟限速；实际并发由 apiConcurrency 和 ApiSemaphore 共同限制
async function niAcquireApiRateSlot(signal = null) {
    if (signal?.aborted) throw new Error('请求已中止（超时或用户操作）');
    try {
        await _apiQueue.acquire(signal);
    } catch (e) {
        if (signal?.aborted) throw new Error('请求已中止（超时或用户操作）');
        throw e;
    }
    if (signal?.aborted) throw new Error('请求已中止（超时或用户操作）');
}

// 手动触发：角色概括
// ============================================================
// Embedding API 调用
// ============================================================
const niVectorRecallService = createVectorRecallService({
    getSettings: () => extension_settings[EXT_NAME],
    getState: () => S,
    defaultSettings: DEFAULT_SETTINGS,
    dbLoadByNovel,
    cosineSim,
    isVectorRowCompatible,
    embeddingClient: { niRequestEmbeddings, embedText },
    onVectorQueryCompared: niHandleVectorQueryCompared,
});
const { recallRelevantWeighted, recallRelevant } = niVectorRecallService;
niInvalidateVectorRecallCache = niVectorRecallService.invalidateCache;

// ============================================================
// 向量召回
// ============================================================

// ============================================================
// 偏差分析
// ============================================================
// 世界设定模块
// ============================================================
const {
    niGetWorldCategories,
    niSaveWorldCategories,
    niRenderWorldSettings,
    niWorldToggleCat,
    niWorldToggleEdit,
    niWorldCallApi,
    niWorldGenOne,
    niWorldGenAll,
    niWorldAddCat,
    niWorldDeleteCat,
    niWorldSavePrompt,
    niGetDeviationChatRoot,
    niReadDeviationChatState,
    niSetDeviationSections,
    niGetDeviationSections,
    niGetDeviationGuideText,
    niSyncDeviationSectionInputs,
    niUpdateDeviationSectionsFromUI,
    niApplyDeviationState,
    niSaveDeviationChatState,
    niClearLegacyDeviationSettings,
    niReadLegacyDeviationState,
    niLoadDeviationStateFromChat,
    niMaybeMigrateLegacyDeviationToChat,
    niSaveDeviationGuideNow,
    niQueueDeviationGuideSave,
    niSyncDeviationResultUI,
    niDevButtonLabel,
    niDevAutoEvery,
    niDevRecentMessageLimit,
    niGetRenderedChatMessages,
    niGetCurrentChatMessages,
    niBuildChatRangeContext,
    niGetDevRetryRange,
    niSetDevProgress,
    niSetDevButtonState,
    niSetDevRetryButtonState,
    niSyncDevButtonLabel,
    niBuildDeviationPrompt,
    niGetEnabledDevStages,
    niBuildDevStageReference,
    niRunDev,
    niCurrentChatFloorCount,
    niNormalizeDevCoveredFloorToTotal,
    niResetDevAutoCounter,
    niNotifyDevAutoComplete,
    niDevAutoSkipMessage,
    niStyleSyncMode,
    niStylePopulateChunkSel,
    niGenerateStyle,
    niDevCoveredFloorFor,
    niMaybeAutoRunDev,
    niStartDevAutoCatchup,
    niBindDeviationAutoUpdateEvents,
    animateBar,
} = createGenerationController({
    S,
    extension_settings,
    EXT_NAME,
    DEFAULT_SETTINGS,
    q,
    getContext,
    niNormalizeDeviationSections,
    niBuildDeviationFactsContext,
    niBuildDeviationFactsText,
    niBuildDeviationGuideFromSections,
    niParseDeviationGuideSections,
    niBuildDeviationSectionsFromAnalysis,
    niMergeDeviationSections,
    niNormalizeDeviationFacts,
    niNormalizeDeviationFactHistory,
    niReconcileDeviationFacts,
    niNormalizeDevRange,
    niDevRangeLabel,
    niDevRangeProgressLabel,
    niBuildDevChatEntriesText,
    niDevIsCountableMessage,
    niDevMessageFloor,
    niDevMessageMesId,
    niDevMessageRole,
    niDevMessageText,
    niMergeDevMessagesByFloor,
    niBoundIntValue,
    getNodesForStage,
    niMergeStageNodes,
    niBuildBlockedRecallContext,
    recallRelevant,
    niResolveVectorRecallStageScopes,
    niGetTbNodes,
    niTbGetInjectionNode,
    callCleanApi,
    niSaveSettings,
    saveSettingsDebounced,
    niServerSaveHeavy,
    eventSource,
    event_types,
    DEV_PROMPT,
    STYLE_PROMPT,
    NI_DEV_CURRENT_TEXT_LIMIT,
    NI_DEV_RECALL_TEXT_LIMIT,
    document,
    alert,
    toastr: globalThis.toastr,
    worldSettings: {
        state: S,
        query: q,
        escapeHtml: niEscHtml,
        saveSettings: niSaveSettings,
        canUseDerived: canUseDerivedModules,
        getAllPlots: getAllPlotsInStoryOrder,
        callApiSeq,
        alert: message => alert(message),
        prompt: (...args) => prompt(...args),
        confirm: message => confirm(message),
        logger: console,
        defaultCategories: WORLD_DEFAULT_CATEGORIES,
        extractPrompt: WORLD_EXTRACT_PROMPT,
        shrinkPrompt: WORLD_SHRINK_PROMPT,
        responseLength: WORLD_RESPONSE_LENGTH,
        lengthRetries: WORLD_LENGTH_RETRIES,
    },
});

Object.assign(window, {
    niRunDev,
    niWorldToggleCat,
    niWorldToggleEdit,
    niWorldGenOne,
    niWorldGenAll,
    niWorldAddCat,
    niWorldDeleteCat,
    niWorldSavePrompt,
});

// ============================================================
// 注入酒馆上下文
// ============================================================
function niRecallTextHasTerm(text, term) {
    const source = String(text || '').toLowerCase().replace(/\s+/g, '');
    const needle = String(term || '').trim().toLowerCase().replace(/\s+/g, '');
    return !!needle && source.includes(needle);
}

function niBuildVectorRecallKeywordTerms(texts, nodes = []) {
    const queryText = (Array.isArray(texts) ? texts : [])
        .map(text => String(text || ''))
        .join('\n');
    const terms = [];
    const add = term => {
        const value = String(term || '').trim();
        if (value.length < 2 || value.length > 32) return;
        if (niRecallTextHasTerm(queryText, value)) terms.push(value);
    };

    (S.characters || []).forEach(character => {
        add(character?.name);
        try {
            niCharPresenceTerms(character).forEach(add);
        } catch (_) {
            // 角色资料不完整时忽略关键词辅助，不影响语义召回。
        }
    });
    (Array.isArray(nodes) ? nodes : []).forEach(node => {
        add(node?.title);
        (Array.isArray(node?.branch_links) ? node.branch_links : []).forEach(add);
    });
    return [...new Set(terms)].sort((a, b) => b.length - a.length);
}

function niGetCurrentStageRecallNodes(scope) {
    const nodes = [];
    if (scope?.currentWindowStart == null || scope?.boundaryStageIdx == null) return nodes;
    for (let stageIdx = scope.currentWindowStart; stageIdx <= scope.boundaryStageIdx; stageIdx++) {
        nodes.push(...niMergeStageNodes(getNodesForStage(stageIdx)));
    }
    return nodes;
}

function niBuildCurrentStageNodeRecallQuery(scope, curTbNode) {
    if (curTbNode) {
        // 穿书模式只使用当前节点，不把当前节点之后的节点带入查询。
        return niBuildTbNodeVectorQuery(curTbNode);
    }
    const nodes = niGetCurrentStageRecallNodes(scope);
    return niBuildStageNodeVectorQuery(nodes, { maxNodes: 8, maxTextLength: 2600 });
}

/**
 * 组装「原著角色人设」注入正文。注入主链和「注入预览」共用同一个构造函数，
 * 避免预览看到的内容和真正发出去的内容各写一套、慢慢跑偏。
 */
/** F：把「当前所有阶段的所有节点正文」摊平，供出场索引扫描 */
function niCollectCharAppearanceNodes() {
    const out = [];
    const total = Math.trunc(Number(S.stageMapN)) || 0;
    for (let stageIdx = 1; stageIdx <= total; stageIdx++) {
        let entries = [];
        try {
            entries = niMergeStageNodes(getNodesForStage(stageIdx));
        } catch (e) {
            entries = [];
        }
        for (const node of entries) {
            out.push({
                id: niPlotNodeId(node),
                title: node?.title || '',
                stageIdx,
                text: node?.body || node?.text || '',
            });
        }
    }
    return out;
}

function niCloseCharAppearances() {
    const modal = q('#ni-char-app-modal');
    if (modal) modal.style.display = 'none';
}

/** F：出场索引（只读）——这个角色在正文里到底出现在哪些节点 */
function niOpenCharAppearances(idx) {
    const modal = q('#ni-char-app-modal');
    if (!modal) return;
    const c = S.characters?.[Math.trunc(Number(idx)) || 0];
    const titleEl = q('#ni-char-app-title');
    if (titleEl) titleEl.textContent = `出场索引 · ${c?.name || '角色'}`;
    const nodes = niCollectCharAppearanceNodes();
    const appearances = niFindCharAppearances({ names: niCollectCharNames(c), nodes });
    const summary = niSummarizeAppearances(appearances);
    const sumEl = q('#ni-char-app-sum');
    if (sumEl) sumEl.textContent = `${niFormatAppearanceSummary(summary)}（共扫描 ${nodes.length} 个节点）`;
    const list = q('#ni-char-app-list');
    if (!list) { modal.style.display = 'flex'; return; }
    if (!appearances.length) {
        list.innerHTML = `<div class="ni-char-app-empty">正文里没有出现「${niEscHtml(c?.name || '')}」。<br>可能是名字写法与正文不一致，或者这个角色还没登场。</div>`;
    } else {
        list.innerHTML = appearances.map(item => `<div class="ni-char-app-item">
  <div class="ni-char-app-head">
    <button type="button" class="ni-char-app-stage" data-app-stage="${item.stageIdx}">第 ${item.stageIdx} 阶段</button>
    <span class="ni-char-app-node">${niEscHtml(item.nodeTitle || '未命名节点')}</span>
    <span class="ni-char-app-hits">${item.hits} 处</span>
  </div>
  <div class="ni-char-app-snippet">${niEscHtml(item.snippet)}</div>
</div>`).join('');
    }
    modal.style.display = 'flex';
}

/**
 * 计算「按哪一阶段算角色原著设定」：
 * 优先用本轮执行计划里的直注阶段（有锚点就是锚点阶段），否则回落到锚点/0。
 */
function niResolveCharCanonStage(plan = null, cfg = extension_settings[EXT_NAME] || {}) {
    const fromPlan = parseInt(plan?.directStageCurrentIdx, 10);
    if (Number.isFinite(fromPlan) && fromPlan > 0) return fromPlan;
    return niResolveProgressAnchorStageIdx(cfg) ?? 0;
}

function niGetCurrentPrequelPack(cfg = extension_settings[EXT_NAME] || {}) {
    const raw = String(cfg?.prequelText || '').trim();
    if (!raw) return null;
    const pack = niNormalizePrequelPack(raw);
    if (pack && !pack.title && cfg?.prequelTitle) pack.title = String(cfg.prequelTitle).trim();
    return pack;
}

function niRenderForeshadowList() {
    const listEl = q('#ni-foreshadow-list');
    if (!listEl) return;
    const cfg = extension_settings[EXT_NAME] || {};
    const curStage = niResolveProgressAnchorStageIdx(cfg) || 0;
    const items = niExtractForeshadows(S, curStage);
    if (!items.length) {
        listEl.innerHTML = '<div class="ni-desc" style="margin:0">暂未在清洗节点中检测到【伏笔】标签。清洗含伏笔的正文后会自动归集到这里。</div>';
        return;
    }
    const statusLabel = { approaching: '临近收束', active: '活跃中', resolved: '已回收', future: '尚未埋设' };
    listEl.innerHTML = items.map(it => `<div class="ni-fs-item is-${niEscAttr(it.status || 'active')}">
      <span class="ni-fs-badge">${niEscHtml(statusLabel[it.status] || '活跃')}</span>
      <span class="ni-fs-name">${niEscHtml(it.name)}</span>
      <span class="ni-fs-meta">埋于第 ${it.plantedStage || '?'} 阶段${it.mentionStages?.length ? ` · 提及 ${it.mentionStages.join('/')}` : ''}</span>
    </div>`).join('');
}

function niRenderRelGraphPreview() {
    const el = q('#ni-relgraph-preview');
    if (!el) return;
    const cfg = extension_settings[EXT_NAME] || {};
    const curStage = niResolveProgressAnchorStageIdx(cfg) || 0;
    const txt = niBuildGlobalRelationGraphText(S, curStage, {
        maxEdges: 18,
        prequelPack: niGetCurrentPrequelPack(cfg),
        customText: cfg.relGraphCustom || '',
    });
    el.textContent = txt || '（暂无可汇总的角色关系，清洗含人物关系的小说或填写下方补充边表后会自动生成）';
}

function niRefreshFidelityUI(cfg = extension_settings[EXT_NAME] || {}) {
    // 1. 预算档位按钮高亮
    const activePreset = String(cfg.budgetPreset || 'custom');
    const row = q('#ni-budget-preset-row');
    if (row) {
        row.querySelectorAll('[data-ni-budget-preset]').forEach(btn => {
            btn.classList.toggle('on', btn.getAttribute('data-ni-budget-preset') === activePreset);
        });
    }
    // 2. 伏笔雷达胶囊摘要
    const curStage = niResolveProgressAnchorStageIdx(cfg) || 0;
    const fsItems = niExtractForeshadows(S, curStage);
    const activeFs = fsItems.filter(it => it.status === 'active' || it.status === 'approaching');
    const approachFs = fsItems.filter(it => it.status === 'approaching');
    const fsSum = q('#ni-foreshadow-summary');
    if (fsSum) {
        fsSum.textContent = fsItems.length
            ? `伏笔雷达 · ${activeFs.length} 活跃${approachFs.length ? ` · ${approachFs.length} 临近` : ''}`
            : '伏笔雷达 · 0 条';
    }
    if (q('#ni-foreshadow-body') && !q('#ni-foreshadow-body').hidden) niRenderForeshadowList();
    // 3. 前作遗产胶囊摘要
    const preqPack = niGetCurrentPrequelPack(cfg);
    const preqSum = q('#ni-prequel-summary');
    if (preqSum) {
        preqSum.textContent = preqPack
            ? `前作遗产 · 已加载${preqPack.title ? `《${preqPack.title}》` : ''}`
            : '前作遗产 · 未配置';
    }
    // 4. 核心关系网胶囊摘要
    const relSum = q('#ni-relgraph-summary');
    if (relSum) {
        const relTxt = niBuildGlobalRelationGraphText(S, curStage, {
            maxEdges: 18,
            prequelPack: preqPack,
            customText: cfg.relGraphCustom || '',
        });
        const edgeCount = relTxt ? (relTxt.match(/^· /gm) || []).length : 0;
        relSum.textContent = edgeCount ? `核心关系网 · ${edgeCount} 条关系常驻` : '核心关系网 · 自动汇总';
    }
    if (q('#ni-relgraph-body') && !q('#ni-relgraph-body').hidden) niRenderRelGraphPreview();
    // 5. 用户代入胶囊摘要
    const subSum = q('#ni-user-sub-summary');
    if (subSum) {
        const subCfg = niGetUserSubConfig();
        if (subCfg?.userSubEnabled) {
            const targetChar = S.characters?.[subCfg.charIdx]?.name || '已选角色';
            subSum.textContent = `用户代入 · ${targetChar}（${niIsUserSubPlayMode(subCfg) ? '扮演' : '替换'}）`;
        } else {
            subSum.textContent = '用户代入 · 未开启';
        }
    }
}

function niBuildCharInjectionText(plan = null) {
    const charLines = [];
    const compactIndexLines = [];
    const cfgForCanon = extension_settings[EXT_NAME] || {};
    const canonStageIdx = niResolveCharCanonStage(plan, cfgForCanon);
    if (S.characters.length) {
        const userSubCfg = niGetUserSubConfig();
        // 当启用且未退场的角色数量较多（>8人）时，开启「场景在场分层」：
        // 最近 4 轮对话、当前节点、偏差约束中提及的角色及主角/用户代入角色发完整人设；
        // 其余未在场配角压成一行极简索引，避免每回合烧数千 Token 且防止无关 NPC 空降串戏。
        const eligibleChars = [];
        S.characters.forEach((c, idx) => {
            if (!c?.name) return;
            if (c.enabled === false) return;
            if (niIsCharExited(c, canonStageIdx)) return;
            if (niIsUserSubReplaceSelectedChar(idx, userSubCfg)) return;
            eligibleChars.push({ c, idx });
        });
        let sceneHaystack = '';
        const useSceneLayering = eligibleChars.length > 8;
        if (useSceneLayering) {
            const chatArr = getContext?.()?.chat || (typeof chat !== 'undefined' && Array.isArray(chat) ? chat : []);
            const recentText = chatArr.slice(-4).map(m => String(m?.mes || '')).join('\n');
            const curNodeText = `${plan?.curTbNode?.title || ''} ${plan?.curTbNode?.body || ''}`;
            const devText = niGetDeviationGuideText({ preferUI: true }).trim();
            sceneHaystack = `${recentText}\n${curNodeText}\n${devText}`;
        }
        eligibleChars.forEach(({ c, idx }) => {
            const isUserSubPlayChar = niIsUserSubSelectedChar(idx, userSubCfg) && niIsUserSubPlayMode(userSubCfg);
            const isMainRole = String(c.role || '').includes('主角');
            const isInScene = !useSceneLayering
                || isUserSubPlayChar
                || isMainRole
                || !sceneHaystack.trim()
                || niCollectCharNames(c).some(name => name && sceneHaystack.includes(name));
            if (!isInScene) {
                const relShort = niNormalizeRelationRows(c.relations2).length > 0
                    ? niFormatRelationsForStage(c.relations2, canonStageIdx)
                    : String(c.relations || '').slice(0, 36);
                const idShort = String(c.identity || '').slice(0, 36);
                const brief = [c.role || '配角', idShort, relShort].filter(Boolean).join('｜');
                compactIndexLines.push(`· ${c.name}（${brief}）`);
                return;
            }
            const lines = isUserSubPlayChar
                ? [`[用户扮演原著角色资料：<user>（原著角色：${c.name}；${c.role || '其他'}）]`]
                : [`[原著角色NPC：${c.name}（${c.role || '其他'}）]`];
            // D：有结构化关系时，不再用自由文本那段（避免「师父」在第 8 阶段还在喊）
            const hasStructuredRelations = niNormalizeRelationRows(c.relations2).length > 0;
            const freeRelations = hasStructuredRelations ? '' : (c.relations || '');
            const showRaw = c.showRaw !== false;
            const showAi  = niGetCharAiShowEnabled(idx);
            const aiProfile = niGetCharAiProfile(idx);
            if (showAi && aiProfile) {
                if (typeof aiProfile === 'object') {
                    const p = aiProfile;
                    if (p.identity)    lines.push(`身份：${p.identity}`);
                    if (p.appearance)  lines.push(`外貌：${p.appearance}`);
                    if (p.personality) lines.push(`性格：${p.personality}`);
                    if (p.relations && !hasStructuredRelations) lines.push(`关系：${p.relations}`);
                } else {
                    lines.push(aiProfile);
                }
            } else if (showRaw) {
                if (c.identity)    lines.push(`身份：${c.identity}`);
                if (c.appearance)  lines.push(`外貌：${c.appearance}`);
                if (c.personality) lines.push(`性格：${c.personality}`);
                if (freeRelations) lines.push(`关系：${freeRelations}`);
            }
            // D：按当前阶段取关系；E：只注入「这个阶段已经该知道的事」
            if (hasStructuredRelations) {
                const relText = niFormatRelationsForStage(c.relations2, canonStageIdx);
                if (relText) lines.push(canonStageIdx > 0 ? `关系（第 ${canonStageIdx} 阶段）：${relText}` : `关系：${relText}`);
            }
            // A：别名/称呼表——原著里同一个人常有本名/道号/绰号，模型只认一个名字会漏
            const aliasText = niFormatAliasHint(c.aliases);
            if (aliasText) lines.push(`别名：${aliasText}（正文或对话里可能这样称呼）`);
            // 多身份：秘密身份在揭晓前只写「另一形态」，不点破与本名的关系
            const identityText = niFormatIdentitiesForStage(c.identities, canonStageIdx, c.name);
            if (identityText) lines.push(identityText);
            const knowText = niFormatKnowledgeForStage(c.knowledge, canonStageIdx);
            if (knowText) lines.push(`知情：${knowText}`);
            // 零费用原著原声台词：只在场完整人设附带 2-3 句标志性对白，拉升角色神韵。
            if (cfgForCanon.fidVoiceEnabled !== false) {
                const voiceLines = niExtractCharacterVoiceLines(S, c, { maxLines: 3, maxTotalChars: 130 });
                if (voiceLines.length) lines.push(`原声台词：${voiceLines.join(' / ')}`);
            }
            if (lines.length > 1) charLines.push(lines.join('\n'));
        });
    }
    if (!charLines.length && !compactIndexLines.length) return '';
    const userSubCfg = niGetUserSubConfig();
    const charIntro = userSubCfg.userSubEnabled
        ? (niIsUserSubPlayMode(userSubCfg)
            ? '说明：以下为原著角色资料。标记为“用户扮演原著角色资料：<user>”的条目属于 <user> 的既有身份与人物基础，不是独立NPC；其他角色仍作为NPC演绎。'
            : '说明：以下原著角色NPC资料。已由“用户代入角色”映射到 <user> 的原著角色不会在此处作为独立NPC发送；其他角色仍作为NPC演绎。')
        : '说明：以下原著角色默认作为故事中的独立NPC处理，不默认等同于 <user>；不要把原著角色经历、剧情事件、身份关系或原著角色曾经做出的选择自动映射到 <user>。';
    const sections = [];
    if (charLines.length) sections.push(charLines.join('\n\n'));
    if (compactIndexLines.length) {
        sections.push(`[本阶段其他在册角色（未在当前场景，仅作人物存在索引，勿强行空降）]\n${compactIndexLines.join('\n')}`);
    }
    return `[原著角色人设]\n${charIntro}\n\n${sections.join('\n\n')}\n[/原著角色人设]`;
}

/**
 * 向量召回失败时提示一次。以前失败只落 console，用户看到「这轮没召回」会以为
 * 是没命中相关片段，实际是 API key 失效 / 超时 / 换模型后维度不匹配。
 * 5 分钟内只提示一次，避免每回合刷屏。
 */
let niVecRecallWarnedAt = 0;
function niToastVectorRecallFailOnce(message) {
    const now = Date.now();
    if (now - niVecRecallWarnedAt < 5 * 60 * 1000) return;
    niVecRecallWarnedAt = now;
    const text = String(message || '').trim() || '原因未知';
    try {
        toastr.warning(`【小说注入】向量召回失败，本轮没有召回任何原著片段。\n原因：${text}`, '向量召回失败', { timeOut: 12000 });
    } catch {
        console.warn('[NI] 向量召回失败:', text);
    }
    niLogIssue('向量召回', text);
}

// ============================================================
// 运行记录：给失败一个看得见的地方
// 以前注入/召回/推演出错只落 console，用户以为「这轮就是没内容」。
// 这里记一份环形日志，右上角红点提示，点开能看原因。
// ============================================================

const NI_ISSUE_LOG_LIMIT = 50;
const _niIssueLog = [];

function niLogIssue(source, message, { level = 'warn', dedupeMs = 30000 } = {}) {
    const src = String(source || '运行').trim() || '运行';
    const msg = String(message || '').trim() || '原因未知';
    const now = Date.now();
    const dup = _niIssueLog.find(e => e.source === src && e.message === msg && now - e.at < dedupeMs);
    if (dup) {
        dup.at = now;
        dup.count = (dup.count || 1) + 1;
    } else {
        _niIssueLog.unshift({ source: src, message: msg, at: now, level: level === 'error' ? 'error' : 'warn', count: 1 });
        if (_niIssueLog.length > NI_ISSUE_LOG_LIMIT) _niIssueLog.length = NI_ISSUE_LOG_LIMIT;
    }
    niRefreshIssueDot();
}

function niRefreshIssueDot() {
    const dot = q('#ni-issue-dot');
    const cnt = q('#ni-issue-count');
    if (!dot) return;
    dot.hidden = _niIssueLog.length === 0;
    if (cnt) cnt.textContent = String(_niIssueLog.length);
    dot.classList.toggle('is-error', _niIssueLog.some(e => e.level === 'error'));
}

function niFormatIssueTime(ts) {
    const d = new Date(Number(ts) || Date.now());
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function niRenderIssueList() {
    const list = q('#ni-issue-list');
    if (!list) return;
    if (!_niIssueLog.length) {
        list.innerHTML = '<div class="ni-issue-empty">还没有记录。注入、召回、推演、保存出错时会出现在这里。</div>';
        return;
    }
    list.innerHTML = _niIssueLog.map(entry => {
        const cls = entry.level === 'error' ? ' is-error' : '';
        const times = entry.count > 1 ? `<span class="ni-issue-time">×${entry.count}</span>` : '';
        return `<div class="ni-issue-item${cls}">`
            + `<div class="ni-issue-head"><span class="ni-issue-src">${niEscHtml(entry.source)}</span>`
            + `<span class="ni-issue-time">${niFormatIssueTime(entry.at)}</span>${times}</div>`
            + `<div class="ni-issue-msg">${niEscHtml(entry.message)}</div></div>`;
    }).join('');
}

function niOpenIssueModal() {
    niRenderIssueList();
    const modal = q('#ni-issue-modal');
    if (modal) modal.style.display = 'flex';
}

function niCloseIssueModal() {
    const modal = q('#ni-issue-modal');
    if (modal) modal.style.display = 'none';
}

// ── 撤销：只给「删了就没了」的操作留后悔窗口 ──────────────
function niUndoBarEnabled() {
    let v;
    try { v = extension_settings?.[EXT_NAME]?.tbUndoBar; } catch (e) { v = undefined; }
    if (v === false) return false;
    // 设置值还没写进 extension_settings（旧配置 / 刚装）时，退回到看界面上的勾选框：
    // 勾上 = 已隐藏
    if (v === undefined) {
        try {
            const chk = document.getElementById('ni-tb-undo-bar');
            if (chk && chk.checked === true) return false;
        } catch (e) { /* ignore */ }
    }
    return true;
}

function niOfferUndo(text, restore, duration = 30000) {
    if (typeof restore !== 'function') return;
    // 勾了「隐藏撤销条」就完全不弹（删除照常生效）
    if (!niUndoBarEnabled()) return;
    try {
        niShowUndoBar({ text, duration, onUndo: restore });
    } catch (e) {
        console.warn('[NI] 撤销条显示失败:', e);
    }
}

// ── 上手引导：四步，当前这步高亮 ──────────────────────────
const NI_ONBOARD_KEY = 'ni_onboard_dismissed_v1';

function niOnboardDismissed() {
    try {
        return localStorage.getItem(NI_ONBOARD_KEY) === '1';
    } catch {
        return false;
    }
}

function niOnboardSteps() {
    const chunkCount = Array.isArray(S.chunks) ? S.chunks.length : 0;
    const hasImported = chunkCount > 0
        || S.cleanDone === true
        || (Array.isArray(S.chunkStatus) && S.chunkStatus.length > 0)
        || (Array.isArray(S.chunkResults) && S.chunkResults.length > 0);
    const hasVector = S.vecDone === true
        || Object.values(S.stageVecDone || {}).some(v => v === true);
    return [
        { label: '导入章节', done: hasImported, page: 'process' },
        { label: '清洗正文', done: S.cleanDone === true, page: 'process' },
        { label: '拆分阶段', done: (Number(S.stageMapN) || 0) > 0, page: 'stage' },
        { label: '写入向量', done: hasVector, page: 'stage' },
    ];
}

function niUpdateOnboardUI() {
    const box = q('#ni-onboard');
    const wrap = q('#ni-onboard-steps');
    if (!box || !wrap) return;
    const steps = niOnboardSteps();
    const firstOpen = steps.find(s => !s.done);
    if (niOnboardDismissed() || !firstOpen) {
        box.hidden = true;
        return;
    }
    box.hidden = false;
    wrap.innerHTML = steps.map((step, i) => {
        const cls = step.done ? 'done' : (step === firstOpen ? 'on' : '');
        const idx = step.done ? '✓' : String(i + 1);
        const disabled = step.done ? 'disabled' : '';
        return `<button type="button" class="ni-onboard-step ${cls}" data-ni-onboard-page="${step.page}" ${disabled}>`
            + `<span class="ni-onboard-idx">${idx}</span>`
            + `<span class="ni-onboard-lbl">${niEscHtml(step.label)}</span></button>`;
    }).join('');
}

/**
 * 组装向量召回用的加权查询。注入主链与「注入预览」共用这一份，
 * 保证预览里「跑一次真实召回」看到的就是真正会发出去的那批片段。
 */
function niBuildVectorRecallInputs(plan, chat = [], { allNodes = null } = {}) {
    const cfg = extension_settings[EXT_NAME] || {};
    const { curTbNode, vectorRecallScope } = plan || {};
    const nodeRecallContext = curTbNode
        ? niBuildTbLightRecallContext(curTbNode, { nodes: allNodes || getAllPlotsInStoryOrder(S) })
        : null;
    const lightRecallContext = cfg.tbLightRecallMode ? nodeRecallContext : null;
    const nodeContext = niBuildCurrentStageNodeRecallQuery(vectorRecallScope, curTbNode);

    // 按用户设置取消息条数；各条消息单独提取后加权召回
    const msgTag    = (cfg.vecMsgTag || '').trim();
    const msgCount  = cfg.vecMsgCount ?? DEFAULT_SETTINGS.vecMsgCount;
    const recentMsgs = niSelectRecentVectorMessageTexts(chat, msgCount, msgTag);

    // 构造加权 queries：最新条权重1.0，每往前一条×0.5
    // nodeContext 拼入最新一条
    const weightedQueries = niBuildWeightedVectorQueries(recentMsgs, { nodeContext });
    const keywordTerms = niBuildVectorRecallKeywordTerms(
        weightedQueries.map(query => query.text),
        niGetCurrentStageRecallNodes(vectorRecallScope),
    );
    return { nodeRecallContext, lightRecallContext, weightedQueries, keywordTerms };
}

async function onPromptReady(eventData) {
    if (eventData?.dryRun) return;
    // 插件总开关
    if (extension_settings[EXT_NAME]?.pluginEnabled === false) return;

    const cfg = extension_settings[EXT_NAME];

    // 获取 setExtensionPrompt 一次供后续使用
    let setExtensionPrompt;
    try {
        ({ setExtensionPrompt } = await niLoadScriptModule());
    } catch (e) {
        console.warn('[NI] 无法导入 setExtensionPrompt:', e);
    }

    // 辅助：执行注入，失败则降级到追加 system 消息
    function doInject(key, content, pos, depth, role, opts = {}) {
        if (opts.applyUserSub !== false) content = niApplyUserSubstitution(content);
        if (!content.trim()) return;
        if (eventData?.chat && Array.isArray(eventData.chat)) {
            // mergeSystemHead：主提示前/后都并进第一条 system 的文本里，不再塞独立消息
            // （独立消息在最前面时，Claude/Gemini 适配器会合并或丢弃它，中转也常把
            //  messages[0] 当成主提示词替换，表现出来就是「注入没生效」）
            niInsertIntoEventChat(eventData.chat, content, pos, depth, role, { mergeSystemHead: true });
        } else if (setExtensionPrompt) {
            setExtensionPrompt(key, content, pos, depth, true, role);
        }
    }

    const userSubIdentityPrompt = niBuildUserSubIdentityPrompt();
    if (userSubIdentityPrompt) {
        doInject(`${EXT_NAME}_user_sub`, userSubIdentityPrompt, 0, 0, 0, { applyUserSub: false });
    }
    const userRoleBoundaryPrompt = niBuildUserRoleBoundaryPrompt();
    if (userRoleBoundaryPrompt) {
        doInject(`${EXT_NAME}_user_role_boundary`, userRoleBoundaryPrompt, 0, 0, 0, { applyUserSub: false });
    }

    const ctx = getContext();
    const chat = ctx?.chat || [];
    if (!chat.length) return;
    niLoadDeviationStateFromChat({ allowLegacyMigration: false, collapsed: true, syncUI: false });

    // 读取各自的注入配置
    const vecPos   = cfg.vecInjPos   ?? DEFAULT_SETTINGS.vecInjPos;
    const vecDepth = cfg.injDepth    ?? DEFAULT_SETTINGS.injDepth;
    const vecRole  = cfg.vecInjRole  ?? DEFAULT_SETTINGS.vecInjRole;
    const charPos  = cfg.charInjPos  ?? DEFAULT_SETTINGS.charInjPos;
    const charDepth= cfg.charInjDepth?? DEFAULT_SETTINGS.charInjDepth;
    const charRole = cfg.charInjRole ?? DEFAULT_SETTINGS.charInjRole;
    const plotPos  = cfg.plotInjPos  ?? DEFAULT_SETTINGS.plotInjPos;
    const plotDepth= cfg.plotInjDepth?? DEFAULT_SETTINGS.plotInjDepth;
    const plotRole = cfg.plotInjRole ?? DEFAULT_SETTINGS.plotInjRole;

    // 同一条消息里只建一次剧情索引：以前这里的 5 处调用各建各的，
    // 长篇小说（几千个剧情节点）每条消息都要重复遍历 5 遍。
    const allPlotNodes = getAllPlotsInStoryOrder(S);
    let stageRuntimeIndex = null;
    const getStageRuntimeIndex = () => {
        if (!stageRuntimeIndex) stageRuntimeIndex = niBuildStageRuntimeIndex(S);
        return stageRuntimeIndex;
    };

    // 分离向量召回与普通直注，并统一解析穿书模式下真正会参与本轮的阶段。
    const stageInjectionPlan = niResolveStageInjectionExecutionPlan(cfg, { allNodes: allPlotNodes });
    const {
        enabledStages,
        vectorInjectionDisabled,
        curTbNode,
        vectorRecallScope,
        directStageInjectionStages,
        blockedRecallChunkIdxs,
    } = stageInjectionPlan;

    // ① 向量块注入
    if (!vectorInjectionDisabled && (
        vectorRecallScope.currentStages.length || vectorRecallScope.historicalStages.length
    )) {
        const {
            nodeRecallContext,
            lightRecallContext,
            weightedQueries,
            keywordTerms,
        } = niBuildVectorRecallInputs(stageInjectionPlan, chat, { allNodes: allPlotNodes });

        if (weightedQueries.length) {
            try {
                const recallText = await recallRelevantWeighted(weightedQueries, vectorRecallScope.currentStages, {
                    lightRecallContext,
                    nodeRecallContext,
                    historicalStages: vectorRecallScope.historicalStages,
                    historyTopK: extension_settings[EXT_NAME]?.vecHistoryTopK ?? DEFAULT_SETTINGS.vecHistoryTopK,
                    // 相似度不达标时按分数补足到「保底召回片段数」，仍受 Token 预算约束。
                    keepTopN: extension_settings[EXT_NAME]?.vecKeepTopN ?? DEFAULT_SETTINGS.vecKeepTopN,
                    splitSections: true,
                    keywordTerms,
                    // 非穿书模式没有当前节点可锚定，让召回自己从得分分布反推当前阶段。
                    inferAnchorStage: !curTbNode,
                    // 用户屏蔽的节点/阶段：整块被屏蔽的源 chunk 不参与召回。
                    excludeChunkIdxs: blockedRecallChunkIdxs,
                });
                if (recallText.trim()) {
                    niClearVectorRecallError();
                    const hasDev = !!(niGetDeviationGuideText({ preferUI: true }).trim());
                    const devPriorityHint = hasDev ? '（若以下原著片段与当前剧情偏差约束冲突，以当前对话与偏差约束为最高现实）\n' : '';
                    const vecContent = `[小说原著相关片段·向量召回]\n${devPriorityHint}${recallText}\n[/小说原著相关片段·向量召回]`;
                    doInject(`${EXT_NAME}_vec`, vecContent, vecPos, vecDepth, vecRole);
                } else {
                    const vecErr = niGetVectorRecallError();
                    if (vecErr) niToastVectorRecallFailOnce(vecErr);
                }
            } catch (e) {
                console.warn('[NI] 向量召回失败:', e);
                niToastVectorRecallFailOnce(e?.message || String(e));
            }
        }
    }

    // ② 阶段剧情注入
    if (directStageInjectionStages.length) {
        const rawMode = niNormalizeRawInjMode(cfg.rawInjMode);
        if (rawMode === 'compressed') {
            await niEnsureChunksLoaded();
        }
        const maxTokens = niNormalizeRawInjectionMaxTokens(
            cfg.plotInjMaxTokens,
            DEFAULT_SETTINGS.plotInjMaxTokens,
        );
        const result = niBuildStageInjectionPayloadForPlan(stageInjectionPlan, cfg, { runtimeIndex: getStageRuntimeIndex() });

        if (result.content) {
            doInject(`${EXT_NAME}_plot`, result.content, plotPos, plotDepth, plotRole);
        }
        niUpdateStageInjectionBudgetNote(result, { visible: true });
        if (result.omittedStages.length || result.truncated) {
            console.info('[NI] 未向量阶段注入已按 Token 上限裁剪:', {
                maxTokens,
                injectedDetailStages: result.detailStages,
                injectedSummaryStages: result.summaryStages,
                omittedStages: result.omittedStages.length,
                truncated: result.truncated,
            });
        }
    } else {
        niUpdateStageInjectionBudgetNote(null, { visible: false });
    }

    // ②.5 未来剧情预告（可选）：当前阶段之后若干阶段的剧情提前给模型，帮它把握走向。
    // 与阶段直注互不影响：当前阶段仍然只发已演到的内容，这里只补「后面会发生什么」。
    if (niIsFuturePlotInjectionEnabled(cfg)) {
        try {
            // 压缩原文模式要读清洗分段；上面 ② 只在「有未向量阶段」时才会按需加载，
            // 这里补一次（已加载时是空操作），避免整阶段直注关闭时预告取不到正文。
            if (niNormalizeRawInjMode(cfg.rawInjMode) === 'compressed') {
                await niEnsureChunksLoaded();
            }
            const futurePlot = niBuildFuturePlotInjectionPayload(stageInjectionPlan, cfg, { runtimeIndex: getStageRuntimeIndex() });
            if (futurePlot?.content) {
                doInject(`${EXT_NAME}_future_plot`, futurePlot.content, plotPos, plotDepth, plotRole);
            }
        } catch (e) {
            console.warn('[NI] 未来剧情预告注入失败:', e);
        }
    }

    // ②.6 后台动向（可选）：主视角之外的势力在做什么。只作背景参考，正文不必直接写出来。
    try {
        const offscreenText = niBuildOffscreenInjectionText(cfg);
        if (offscreenText) {
            doInject(`${EXT_NAME}_offscreen`, offscreenText, plotPos, plotDepth, plotRole);
        }
    } catch (e) {
        console.warn('[NI] 后台动向注入失败:', e);
        niLogIssue('后台动向注入', e?.message || String(e));
    }

    // ③ 角色人设注入（取文与「注入预览」共用 niBuildCharInjectionText，两边不会跑偏）
    // KV Cache 保护：当启用且未退场角色 >8 人时，人设按最近 4 轮对话动态分层。
    // 若仍拼进 messages[0]（charPos === 2），每轮会击穿整条前缀缓存；此时自动将动态人设改走聊天近尾（pos=1, depth=1），
    // 而把静态不变的「前作遗产账本」与「全局核心关系边表」稳定留在 messages[0] 静态前缀。
    const canonStageIdxForFid = niResolveCharCanonStage(stageInjectionPlan, cfg);
    const prequelPackForFid = niGetCurrentPrequelPack(cfg);
    if (prequelPackForFid) {
        const prequelText = niBuildPrequelInjectionText(prequelPackForFid);
        if (prequelText) doInject(`${EXT_NAME}_prequel`, prequelText, 2, 0, 0);
    }
    if (cfg.fidRelGraphEnabled !== false) {
        const relGraphText = niBuildGlobalRelationGraphText(S, canonStageIdxForFid, {
            maxEdges: 18,
            prequelPack: prequelPackForFid,
            customText: cfg.relGraphCustom || '',
        });
        if (relGraphText) doInject(`${EXT_NAME}_relgraph`, relGraphText, 2, 0, 0);
    }
    const charContent = niBuildCharInjectionText(stageInjectionPlan);
    if (charContent) {
        const eligibleCharCount = (S.characters || []).filter(c => c?.name && c.enabled !== false && !niIsCharExited(c, canonStageIdxForFid)).length;
        const dynamicCharCacheSafe = eligibleCharCount > 8 && charPos === 2;
        doInject(
            `${EXT_NAME}_char`,
            charContent,
            dynamicCharCacheSafe ? 1 : charPos,
            dynamicCharCacheSafe ? 1 : charDepth,
            charRole,
        );
    }

    // ③.5 原著还原动态尾注：时空坐标锚点 + 伏笔雷达 + 名场面原文双轨回查（统一放聊天近尾，不破坏前缀缓存）
    if (cfg.fidForeshadowEnabled !== false) {
        try {
            const spacetimeText = niBuildSpacetimeAnchorText(S, canonStageIdxForFid, stageInjectionPlan?.curTbNode);
            if (spacetimeText) doInject(`${EXT_NAME}_spacetime`, spacetimeText, 1, 1, 0);
            const foreshadowText = niBuildForeshadowInjectionText(S, canonStageIdxForFid, {
                maxItems: 4,
                prequelPack: prequelPackForFid,
            });
            if (foreshadowText) doInject(`${EXT_NAME}_foreshadow`, foreshadowText, 1, 1, 0);
        } catch (e) {
            console.warn('[NI] 伏笔/时空锚点注入失败:', e);
        }
    }
    if (cfg.fidPivotProseEnabled !== false && stageInjectionPlan?.curTbNode) {
        try {
            const pivotProse = niExtractPivotProseSlice(S, stageInjectionPlan.curTbNode, { maxChars: 750 });
            if (pivotProse) doInject(`${EXT_NAME}_pivot_prose`, pivotProse, 1, 1, 0);
        } catch (e) {
            console.warn('[NI] 名场面原文回查失败:', e);
        }
    }

    // ④ 世界设定注入
    const worldPos   = cfg.worldInjPos   ?? DEFAULT_SETTINGS.worldInjPos;
    const worldDepth = cfg.worldInjDepth ?? DEFAULT_SETTINGS.worldInjDepth;
    const worldRole  = cfg.worldInjRole  ?? DEFAULT_SETTINGS.worldInjRole;
    const worldContent = niBuildWorldInjectionText(niGetWorldCategories());
    if (worldContent) {
        doInject(`${EXT_NAME}_world`, worldContent, worldPos, worldDepth, worldRole);
    }

    // ── 偏差注入 ──
    const deviationGuide = niGetDeviationGuideText({ preferUI: true }).trim();
    if (deviationGuide) {
        S.deviationGuide = deviationGuide;
        const devPos   = cfg.devInjPos   ?? DEFAULT_SETTINGS.devInjPos;
        const devDepth = cfg.devInjDepth ?? DEFAULT_SETTINGS.devInjDepth;
        const devRole  = cfg.devInjRole  ?? DEFAULT_SETTINGS.devInjRole;
        doInject(`${EXT_NAME}_dev`, `[当前剧情偏差约束]\n${deviationGuide}\n[/当前剧情偏差约束]`, devPos, devDepth, devRole);
    }

    // ── 文风注入 ──
    const styleGuide   = (q('#ni-style-result')?.value || S.styleGuide || '').trim();
    if (styleGuide) {
        const stylePos   = cfg.styleInjPos   ?? DEFAULT_SETTINGS.styleInjPos;
        const styleDepth = cfg.styleInjDepth ?? DEFAULT_SETTINGS.styleInjDepth;
        const styleRole  = cfg.styleInjRole  ?? DEFAULT_SETTINGS.styleInjRole;
        doInject(`${EXT_NAME}_style`, `[文风执行指南]\n${styleGuide}\n[/文风执行指南]`, stylePos, styleDepth, styleRole);
    }

}

// 拉取模型列表
// ============================================================
async function fetchModels(urlInputId, keyInputId, selectId, textInputId) {
    const url = q(`#${urlInputId}`)?.value?.trim();
    const key = q(`#${keyInputId}`)?.value?.trim();
    const btn = q(`#${textInputId === 'ni-clean-model' ? 'ni-clean-fetch-models' : 'ni-vec-fetch-models'}`);
    await niLoadModelList({
        url,
        key,
        showAlert: alert,
        setBusy: busy => {
            if (!btn) return;
            btn.disabled = busy;
            btn.querySelector('i').className = busy ? 'ti ti-loader' : 'ti ti-refresh';
        },
        onModels: models => {
            niApplyModelListToControls({
                models,
                selectElement: q(`#${selectId}`),
                textInputElement: q(`#${textInputId}`),
                escapeAttribute: niEscAttr,
                escapeHtml: niEscHtml,
                onSelected: value => {
                    const cfg = extension_settings[EXT_NAME];
                    if (textInputId === 'ni-clean-model') cfg.cleanModel = value;
                    else if (textInputId === 'ni-vec-model') {
                        cfg.vecModel = value;
                        niRefreshCurrentVectorSourceHint().catch(e => console.warn('[NI] 刷新向量来源提示失败:', e));
                    }
                    niSaveSettings();
                },
            });
        },
    });
}

// ============================================================
// 处理 Tab — 文风模块
// ============================================================

/** 根据模式切换 UI 显隐*/
const niThemeEditor = createThemeEditor({
    EXT_NAME,
    DEFAULT_SETTINGS,
    extension_settings,
    q,
    sv,
    niEscAttr,
    niEscHtml,
    saveSettingsDebounced,
    refreshStatusbar: draft => {
        if (typeof niRefreshStorybarTheme === 'function') niRefreshStorybarTheme(draft);
    },
});

function niApplyCurrentTheme() {
    niThemeEditor.applyCurrentTheme();
}

function niSyncThemeUI() {
    niThemeEditor.syncUI();
}

// ============================================================
// 设置 Tab — 插件总开关
// ============================================================
function niSyncPluginToggleUI() {
    const cfg = extension_settings[EXT_NAME] || {};
    const enabled = cfg.pluginEnabled !== false;
    const chk = q('#ni-plugin-chk');
    const stateLabel = q('#ni-plugin-state');
    const hint = q('#ni-plugin-disabled-hint');
    const row = q('#ni-plugin-switch-row');
    if (chk) chk.checked = enabled;
    if (stateLabel) stateLabel.textContent = enabled ? '开' : '关';
    if (hint) hint.style.display = enabled ? 'none' : 'inline-flex';
    if (row) row.classList.toggle('ni-switch-off', !enabled);
    const autoSaveChk = q('#ni-autosave-chk');
    if (autoSaveChk) autoSaveChk.checked = cfg.autoSaveEnabled === true;
}

function niSyncTransBookToggleUI() {
    const cfg = extension_settings[EXT_NAME] || {};
    const enabled = !!cfg.transBookMode;
    const chk = q('#ni-tb-chk');
    const stateTxt = q('#ni-tb-state');
    if (chk) chk.checked = enabled;
    if (stateTxt) stateTxt.textContent = enabled ? '开' : '关';
}

function niSetTransBookMode(enabled) {
    const cfg = extension_settings[EXT_NAME];
    cfg.transBookMode = !!enabled;
    niSyncTransBookToggleUI();
    niUpdateStageInjectionBudgetNote();
    if (enabled) {
        setTimeout(() => { niTbLoadState(); niTbRenderStoryBar(); }, 0);
    } else {
        document.getElementById('ni-storybar')?.remove();
    }
    if (typeof window.niPopSyncVisibility === 'function') window.niPopSyncVisibility();
}

function niTogglePlugin() {
    const cfg = extension_settings[EXT_NAME];
    const chk = q('#ni-plugin-chk');
    const enabled = chk ? chk.checked : cfg.pluginEnabled === false;
    cfg.pluginEnabled = enabled;
    if (!enabled) {
        cfg.tbRestoreAfterPluginEnable = !!cfg.transBookMode;
        niSetTransBookMode(false);
    } else if (cfg.tbRestoreAfterPluginEnable) {
        niSetTransBookMode(true);
        cfg.tbRestoreAfterPluginEnable = false;
    }
    niSyncPluginToggleUI();
    niSaveSettings();
    niSyncRoleplayToDepth();
}
window.niTogglePlugin = niTogglePlugin;

jQuery(async () => {

    // ── 动态注入小说库书卡样式─────
    {
        let s = document.getElementById('ni-book-grid-style');
        if (!s) { s = document.createElement('style'); s.id = 'ni-book-grid-style'; document.head.appendChild(s); }
        s.textContent = `
.ni-book-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:8px;margin-top:4px;align-items:start}
.ni-book-card{border:1.5px solid #aaa !important;border-radius:var(--border-radius-md);background:var(--color-background-secondary);padding:10px 10px 8px;cursor:default;transition:border-color .15s;display:flex;flex-direction:column}
.ni-book-card:hover{border-color:#888 !important}
.ni-book-card-active{border-color:rgba(160,68,94,.8)!important}
.ni-book-card-accent{height:3px;border-radius:2px;margin-bottom:9px;opacity:.56}
.ni-book-card-name-row{display:flex;align-items:center;justify-content:space-between;gap:4px;margin-bottom:6px}
.ni-book-card-name{font-size:12px;font-weight:500;color:var(--color-text-primary);line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0;margin-bottom:0}
.ni-book-card-footer{display:flex;align-items:center;justify-content:flex-end;padding-top:3px;border-top:none;margin-top:auto}
.ni-book-card-pill{font-size:10px;padding:2px 5px;border-radius:999px;background:var(--ni-primary-alpha-12, rgba(160,68,94,.12));color:var(--ni-primary, #A0445E);font-weight:500;white-space:nowrap;flex-shrink:0}
.ni-book-card-acts{display:flex;gap:2px}
.ni-book-card-btn{width:22px;height:22px;border-radius:4px;border:none;background:transparent;color:var(--color-text-tertiary);cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:12px;transition:background .12s,color .12s}
.ni-book-card-btn:hover{background:var(--color-background-primary);color:var(--color-text-secondary)}
.ni-book-card-del:hover{color:rgba(192,57,43,.9)!important}
        `;
    }

    // ── 动态注入世界设定样式─────────
    {
        let ws = document.getElementById('ni-world-override-style');
        if (!ws) { ws = document.createElement('style'); ws.id = 'ni-world-override-style'; document.head.appendChild(ws); }
        ws.textContent = `
#ni-world-card{border:.5px solid var(--color-border-tertiary)!important;box-shadow:none!important;padding:8px 13px!important}
.ni-world-add-cat{margin-top:10px!important;width:100%!important;background:none!important;border:none!important;box-shadow:none!important;border-radius:0!important;padding:6px 0!important;cursor:pointer!important;color:var(--color-text-tertiary)!important;font-size:11px!important;display:inline-flex!important;align-items:center!important;justify-content:flex-start!important;gap:4px!important;min-height:unset!important;height:auto!important;margin-left:0!important;text-transform:none!important}
.ni-world-add-cat:hover{color:var(--ni-primary, #A0445E)!important;background:none!important}
.ni-world-gen-row{margin-bottom:8px!important;display:flex!important;justify-content:flex-end!important}
.ni-world-gen-all-btn{display:inline-flex!important;align-items:center!important;gap:4px!important;font-size:11px!important;font-weight:500!important;color:var(--ni-primary-focus, #B8336A)!important;border:0.5px solid var(--ni-primary-border-strong, #f4c0d1)!important;border-radius:4px!important;padding:2px 8px!important;background:transparent!important;cursor:pointer!important;white-space:nowrap!important;width:auto!important;min-height:unset!important;height:auto!important;margin:0!important;box-shadow:none!important;text-transform:none!important;letter-spacing:0!important}
.ni-world-gen-all-btn:hover{background:var(--ni-primary-soft-2, #fbeaf0)!important}
.ni-world-gen-all-btn i{font-size:12px!important}
.ni-world-regen,.ni-world-edit{background:none!important;border:none!important;box-shadow:none!important;border-radius:3px!important;padding:2px 5px!important;cursor:pointer!important;color:var(--color-text-tertiary)!important;font-size:11px!important;display:inline-flex!important;align-items:center!important;gap:3px!important;white-space:nowrap!important;width:auto!important;min-height:unset!important;height:auto!important;margin:0!important;font-weight:400!important;text-transform:none!important}
.ni-world-regen:hover,.ni-world-edit:hover{color:var(--ni-primary, #A0445E)!important;background:none!important}
.ni-world-regen:disabled{opacity:.4!important;pointer-events:none!important}
.ni-world-toggle{background:none!important;border:none!important;box-shadow:none!important;border-radius:3px!important;padding:2px 4px!important;cursor:pointer!important;color:var(--color-text-tertiary)!important;font-size:13px!important;line-height:1!important;display:inline-flex!important;align-items:center!important;flex-shrink:0!important;opacity:0.5!important;width:auto!important;min-height:unset!important;height:auto!important;margin:0!important}
.ni-world-toggle.on{color:var(--ni-primary, #A0445E)!important;opacity:1!important}
.ni-world-toggle:hover{opacity:1!important}
        `;
    }

    // ── 顶栏 Drawer───────────
    const settingsHtml = await renderExtensionTemplateAsync(EXT_FOLDER, 'template');

    // 插入顶栏抽屉
    const drawerHtml = `
      <div id="ni_drawer" class="drawer">
        <div class="drawer-toggle">
          <div id="ni_drawer_icon"
               class="drawer-icon fa-solid fa-book-open fa-fw closedIcon interactable"
               title="Novel Injector - 小说注入"
               tabindex="0">
          </div>
        </div>
        <div id="ni_drawer_content" class="drawer-content closedDrawer" style="padding:0;">
          ${settingsHtml}
        </div>
      </div>`;

    // 插入到扩展按钮之前
    const extensionsBtn = document.querySelector('.drawer-icon.fa-solid.fa-cubes');
    const extensionsDrawer = extensionsBtn?.closest('.drawer');
    if (extensionsDrawer) {
        extensionsDrawer.before($(drawerHtml)[0]);
    } else {
        // fallback：跟在已有插件抽屉最后，或扩展按钮后
        const existingDrawers = $('#extensions-settings-button').nextAll('.drawer');
        if (existingDrawers.length) {
            existingDrawers.last().after(drawerHtml);
        } else {
            $('#extensions-settings-button').after(drawerHtml);
        }
    }
    niBindTopbarIconToggleHandlers();

    // ── 在 template 插入 DOM 后，立即将 FAB/popup 挂到 body ──
    if (typeof window.niPopBootstrap === 'function') {
        window.niPopBootstrap();
    }

    // 绑定图标点击
    let _niNavbarClick = null;
    try {
        const scriptModule = await niLoadScriptModule();
        if (scriptModule.doNavbarIconClick) _niNavbarClick = scriptModule.doNavbarIconClick;
    } catch (_) {}

    const niToggle = $('#ni_drawer .drawer-toggle');
    if (typeof _niNavbarClick === 'function') {
        // 新版酒馆：直接把整个 toggle div 的点击交给酒馆处理
        niToggle.on('click', _niNavbarClick);
    } else {
        // 旧版酒馆：手动开关
        $('#ni_drawer_content').attr('data-slide-toggle', 'hidden').css('display', 'none');
        niToggle.on('click', function () {
            const icon    = $('#ni_drawer_icon');
            const content = $('#ni_drawer_content');
            if (icon.hasClass('closedIcon')) {
                // 关闭其他已打开的 drawer
                $('.openDrawer').not('#ni_drawer_content').not('.pinnedOpen')
                    .removeClass('openDrawer').addClass('closedDrawer').hide();
                $('.openIcon').not('#ni_drawer_icon').not('.drawerPinnedOpen')
                    .removeClass('openIcon').addClass('closedIcon');
                icon.removeClass('closedIcon').addClass('openIcon');
                content.removeClass('closedDrawer').addClass('openDrawer').css('display', '');
            } else {
                icon.removeClass('openIcon').addClass('closedIcon');
                content.removeClass('openDrawer').addClass('closedDrawer').css('display', 'none');
            }
        });
    }



    // ── 用 jQuery 事件绑定替代模板中的 inline handlers ──────────
    const $app = $('#ni-app');
    q('#ni-fi')?.setAttribute('accept', NI_UPLOAD_ACCEPT);
    q('#ni-u-label') && (q('#ni-u-label').textContent = NI_UPLOAD_LABEL);
    q('#ni-u-hint') && (q('#ni-u-hint').textContent = NI_UPLOAD_HINT);

    // 上传区点击 / 拖拽
    $app.on('click', '#ni-uz', () => document.getElementById('ni-fi').click());
    // 追加章节：接在当前小说后面，不重置工作区
    $app.on('click', '#ni-btn-append', () => document.getElementById('ni-fi-append')?.click());
    $app.on('change', '#ni-fi-append', function() { niOnAppendFile(this); });
    // 上传区接管拖拽，避免冒泡到酒馆 body 上的角色卡导入器。
    $app.on('dragover', '#ni-uz', e => {
        e.preventDefault();
        e.stopPropagation();
    });
    $app.on('drop', '#ni-uz', e => {
        e.preventDefault();
        e.stopPropagation();
        niOnDrop(e.originalEvent);
    });
    $app.on('change', '#ni-fi', function() { niOnFile(this); });

    // 清洗区按钮
    $app.on('click', '#ni-clean-cfg-btn', () => niTogglePanel('ni-clean-api', 'ni-clean-cfg-btn'));
    $app.on('click', '#ni-prompt-btn', () => niTogglePrompt());
    $app.on('click', '#ni-btn-clean', () => niHandleCleanButtonClick(true));
    $app.on('contextmenu', '#ni-btn-clean', e => {
        e.preventDefault();
        niHandleCleanButtonClick(false);
    });
    $app.on('click', '#ni-btn-retry', () => niHandleCleanButtonClick(false));
    $app.on('click', '#ni-btn-skip',  () => niSkipChunk());
    $app.on('click', '#ni-btn-pause', () => niPauseClean());
    $app.on('click', '.ni-chunk-run-btn', function() {
        const i = parseInt(this.dataset.chunkIdx);
        if (!isNaN(i)) niRunSingleChunk(i);
    });
    $app.on('click', '.ni-chunk-preview-btn', function() {
        const i = Number(this.dataset.chunkIdx);
        if (Number.isInteger(i) && i >= 0) niCleanRequestView.showPreview(i);
    });
    $app.on('input change', '#ni-clean-api input, #ni-clean-api select, #ni-pt-content, #ni-global-pb input, #ni-global-pb select, #ni-global-pb textarea, [id^="ni-global-head-inj-"], [id^="ni-global-tail-inj-"]', () => niCleanRequestView.invalidatePreview());
    $app.on('click', '#ni-pt-reset, #ni-global-pt-reset, #ni-global-tail-pt-reset, #ni-stream-btn', () => niCleanRequestView.invalidatePreview());
    $app.on('input', '#ni-chunk-kb', () => niOnKbChange());
    $app.on('input', '#ni-api-timeout', () => niSaveSettings());
    $app.on('input', '#ni-rate-limit',   () => niSaveSettings());
    $app.on('input', '#ni-api-concurrency', () => niSaveSettings());
    $app.on('input', '#ni-vec-rate-limit', () => niSaveSettings());
    $app.on('input', '#ni-vec-concurrency', () => niSaveSettings());
    $app.on('change', '#ni-vec-batch-size', () => niSaveSettings());

    // 流式开关
    $app.on('change', '#ni-clean-stream', function() {
        niSaveSettings();
    });
    // 自动续跑清洗开关
    $app.on('click', '#ni-clean-auto-resume-btn', function() {
        const cb = q('#ni-clean-auto-resume');
        const pill = q('#ni-clean-auto-resume-pill');
        if (!cb) return;
        cb.checked = !cb.checked;
        if (pill) pill.textContent = cb.checked ? '开' : '关';
        niSaveSettings();
    });
    $app.on('click', '#ni-clean-done-close', () => {
        const modal = q('#ni-clean-done-modal');
        if (modal) modal.style.display = 'none';
    });
    $app.on('click', '#ni-clean-done-modal', function(e) {
        if (e.target === this) this.style.display = 'none';
    });
    $app.on('click', '#ni-stream-btn', function() {
        const cb = q('#ni-clean-stream');
        const pill = q('#ni-stream-pill');
        if (!cb) return;
        cb.checked = !cb.checked;
        if (pill) pill.textContent = cb.checked ? '开' : '关';
        niSaveSettings();
    });

    // 提示词编辑 & 重置
    $app.on('input', '#ni-pt-content', () => niSaveSettings());
    $app.on('click', '#ni-pt-reset', () => {
        const el = q('#ni-pt-content');
        if (el) {
            el.value = CLEAN_PROMPT;
            niSaveSettings();
        }
    });

    // 演绎提示词面板
    $app.on('click', '#ni-stage-prompt-btn', () => niToggleStagePrompt());
    $app.on('click', '#ni-vec-off-btn', () => {
        const cfg = extension_settings[EXT_NAME];
        niSetVectorInjectionDisabledByUser(cfg, !niIsVectorInjectionDisabledByUser(cfg));
        niSaveSettings();
        niUpdateVecOffBtn();
    });
    // 当前阶段全量直注：开着向量化玩当前阶段时，把当前阶段整段注入，更早阶段仍走召回。
    $app.on('click', '#ni-stage-full-inject', () => {
        if (!extension_settings[EXT_NAME]) extension_settings[EXT_NAME] = {};
        const cfg = extension_settings[EXT_NAME];
        cfg.curStageFullInject = !niIsFullStageInjectionEnabled(cfg);
        niSaveSettings();
        niUpdateVecOffBtn();
    });
    // 「注入策略」横条：点一下展开/收起，回车与空格同样有效
    $app.on('click', '#ni-stage-inj-bar', () => niToggleStageInjPanel());
    $app.on('keydown', '#ni-stage-inj-bar', (ev) => {
        const key = ev?.key;
        if (key !== 'Enter' && key !== ' ' && key !== 'Spacebar') return;
        ev.preventDefault();
        niToggleStageInjPanel();
    });
    // 进度锚点：第几阶段 / 阶段里的哪个节点 / 一键回到自动
    $app.on('change', '#ni-progress-stage', () => {
        const total = Math.trunc(Number(S.stageMapN)) || 0;
        let stage = Math.trunc(Number(q('#ni-progress-stage')?.value)) || 0;
        if (!Number.isFinite(stage) || stage < 0) stage = 0;
        if (total > 0 && stage > total) stage = total;
        niSetProgressAnchor(stage, null, { resetNode: true });
    });
    $app.on('change', '#ni-progress-node', () => {
        const cfg = extension_settings[EXT_NAME] || {};
        niSetProgressAnchor(cfg.progressStageIdx || 0, String(q('#ni-progress-node')?.value || ''));
    });
    $app.on('click', '#ni-progress-clear', () => {
        niSetProgressAnchor(0, '', { resetNode: true });
    });
    // 「预览」按钮：在折叠条里，点它只开预览，不触发上面的展开/收起
    $app.on('click', '.ni-char-app-btn', (ev) => {
    ev?.stopPropagation?.();
    niOpenCharAppearances(ev.currentTarget?.dataset?.charIdx);
});
$app.on('click', '#ni-char-app-close', () => niCloseCharAppearances());
$app.on('click', '#ni-char-app-modal', (ev) => {
    if (ev?.target?.id === 'ni-char-app-modal') niCloseCharAppearances();
});
$app.on('click', '[data-app-stage]', (ev) => {
    const stageIdx = Math.trunc(Number(ev.currentTarget?.dataset?.appStage)) || 0;
    if (stageIdx <= 0) return;
    niCloseCharAppearances();
    try { window.niJumpToStage?.(stageIdx); } catch (e) { /* 定位失败不影响查看 */ }
});
// ── 预算沙盘：拖滑条看 token 缩到多少会先掉哪个阶段（纯本地计算，不发请求） ──
let _niBudgetTimer = null;
let _niBudgetInitDone = false;

function niRenderBudgetSandbox(tokens) {
    const out = q('#ni-budget-out');
    if (!out) return;
    const valEl = q('#ni-budget-val');
    const t = Math.max(256, parseInt(tokens, 10) || 0);
    if (valEl) valEl.textContent = String(t);
    const cfg = extension_settings[EXT_NAME] || {};
    try {
        const budgetCfg = Object.assign({}, cfg, { plotInjMaxTokens: t });
        const allNodes = getAllPlotsInStoryOrder(S);
        const plan = niResolveStageInjectionExecutionPlan(budgetCfg, { allNodes });
        const runtimeIndex = niBuildStageRuntimeIndex(S);
        const payload = niBuildStageInjectionPayloadForPlan(plan, budgetCfg, { runtimeIndex });
        const selected = Array.isArray(payload?.selected) ? payload.selected : [];
        const charsPerToken = 1.5;
        const byStage = new Map();
        for (const item of selected) {
            const stageIdx = Number(item?.stageIdx) || 0;
            if (!stageIdx) continue;
            const entry = byStage.get(stageIdx) || { stageIdx, chars: 0, kinds: [] };
            entry.chars += String(item?.text || '').length;
            const isSummary = item.kind === 'summary';
            const truncated = String(item.kind || '').includes('truncated');
            const label = truncated ? '细节·被截断' : (isSummary ? '概括' : '细节');
            if (!entry.kinds.includes(label)) entry.kinds.push(label);
            byStage.set(stageIdx, entry);
        }
        const rows = Array.from(byStage.values()).sort((a, b) => a.stageIdx - b.stageIdx);
        const usedTokens = Math.ceil((payload?.usedChars || 0) / charsPerToken);
        const pct = t > 0 ? Math.round((usedTokens / t) * 100) : 0;
        const omitted = Array.isArray(payload?.omittedStages) ? payload.omittedStages : [];
        const head = `<div class="ni-budget-sum">共 ${rows.length} 个阶段 · 约 ${usedTokens} token（预算 ${t}，占 ${pct}%）</div>`;
        const body = rows.map(row => {
            const tk = Math.ceil(row.chars / charsPerToken);
            return `<div class="ni-budget-row-item"><span class="ni-budget-stage">第 ${row.stageIdx} 阶段</span><span class="ni-budget-kind">${niEscHtml(row.kinds.join(' + '))}</span><span class="ni-budget-tk">${tk} token</span></div>`;
        }).join('');
        const drop = omitted.length
            ? `<div class="ni-budget-drop"><i class="ti ti-alert-triangle"></i>先掉的阶段：第 ${omitted.join('、')} 阶段</div>`
            : (rows.length ? '<div class="ni-budget-ok"><i class="ti ti-check"></i>这个预算下都能装下</div>' : '');
        out.innerHTML = head + (body || '<div class="ni-budget-empty">当前没有可直注的阶段</div>') + drop;
    } catch (error) {
        console.error('[NI] 预算沙盘计算失败:', error);
        out.innerHTML = `<div class="ni-budget-empty">算不出来：${niEscHtml(String(error?.message || error))}</div>`;
    }
}

function niInitBudgetSandbox() {
    const range = q('#ni-budget-range');
    if (!range) return;
    const cfg = extension_settings[EXT_NAME] || {};
    const current = Math.max(256, parseInt(cfg.plotInjMaxTokens, 10) || NI_RAW_INJECTION_MAX_TOKENS_DEFAULT);
    const max = Math.max(current, NI_RAW_INJECTION_MAX_TOKENS_DEFAULT);
    range.max = String(max);
    if (!_niBudgetInitDone) {
        range.value = String(current);
        _niBudgetInitDone = true;
    }
    niRenderBudgetSandbox(parseInt(range.value, 10) || current);
}

$app.on('input', '#ni-budget-range', function () {
    const tokens = parseInt(this.value, 10) || 0;
    const valEl = q('#ni-budget-val');
    if (valEl) valEl.textContent = String(tokens);
    if (_niBudgetTimer) clearTimeout(_niBudgetTimer);
    _niBudgetTimer = setTimeout(() => {
        _niBudgetTimer = null;
        niRenderBudgetSandbox(tokens);
    }, 140);
});
$app.on('click', '.ni-stage-inj-bar', () => {
    // 面板展开时补一次估算（滑条还没动过也得有结果）
    setTimeout(() => {
        const body = q('#ni-stage-inj-body');
        if (!body || body.style.display === 'none' || !body.classList.contains('on')) return;
        niInitBudgetSandbox();
    }, 30);
});

// ── 角色 × 阶段知情矩阵：纯本地渲染 ──
$app.on('click', '#ni-btn-knowledge', function () {
    const modal = q('#ni-knowledge-modal');
    const body = q('#ni-km-body');
    if (!modal || !body) return;
    try {
        const cfg = extension_settings[EXT_NAME] || {};
        const anchor = parseInt(cfg.progressStage, 10);
        const currentStage = Number.isFinite(anchor) && anchor > 0 ? anchor : 0;
        const matrix = niBuildKnowledgeMatrix(S, { currentStage });
        body.innerHTML = niRenderKnowledgeMatrix(matrix);
        modal.style.display = 'flex';
    } catch (error) {
        console.error('[NI] 生成知情矩阵失败:', error);
        body.innerHTML = `<div class="ni-km-empty">生成失败：${String(error?.message || error)}</div>`;
        modal.style.display = 'flex';
    }
});
$app.on('click', '#ni-knowledge-close', () => {
    const modal = q('#ni-knowledge-modal');
    if (modal) modal.style.display = 'none';
});

// ── 数据体检：只在本地翻数据，不发请求 ──
$app.on('click', '#ni-btn-health', function () {
    const reportEl = q('#ni-health-report');
    try {
        const result = niCollectHealthChecks(S);
        if (reportEl) {
            reportEl.innerHTML = niRenderHealthReport(result);
            reportEl.style.display = '';
        }
        const total = Number(result?.summary?.total) || 0;
        if (typeof toastr !== 'undefined') {
            if (total) toastr.warning(`体检查出 ${total} 项待处理，详情见下方列表`);
            else toastr.success('体检通过，没查出问题');
        }
    } catch (error) {
        console.error('[NI] 数据体检失败:', error);
        if (reportEl) {
            reportEl.innerHTML = `<div class="ni-health-ok">体检失败：${String(error?.message || error)}</div>`;
            reportEl.style.display = '';
        }
    }
});

$app.on('click', '#ni-inj-preview-open', (ev) => {
        ev?.stopPropagation?.();
        niOpenInjectionPreview();
    });
    $app.on('click', '#ni-inj-preview-close', () => niCloseInjectionPreview());
    // 阶段视图切换：列表 / 时间线
    $app.on('click', '[data-stage-view]', (ev) => {
        ev?.stopPropagation?.();
        const mode = ev?.currentTarget?.dataset?.stageView || 'list';
        niApplyStageView(mode);
    });
    // 时间线里点阶段或节点：切回列表并定位到对应阶段卡片
    $app.on('click', '[data-tl-stage]', (ev) => {
        ev?.stopPropagation?.();
        const stageIdx = ev?.currentTarget?.dataset?.tlStage;
        if (stageIdx) niJumpFromTimeline(stageIdx);
    });
    $app.on('click', '#ni-inj-preview-recall', () => niRunInjectionPreviewRecall());

    // ── 阶段批量勾选 ────────────────────────────────
    $app.on('click', '#ni-stage-batch-open', (ev) => {
        ev?.stopPropagation?.();
        niOpenStageBatchModal();
    });
    $app.on('click', '#ni-stage-batch-cancel', () => niCloseStageBatchModal());
    $app.on('click', '#ni-stage-batch-modal', (ev) => {
        if (ev?.target?.id === 'ni-stage-batch-modal') niCloseStageBatchModal();
    });
    $app.on('click', '#ni-stage-batch-apply', () => niApplyStageBatch());
    $app.on('click', '#ni-stage-batch-prev', () => niStageBatchSetPage(_niStageBatchPage - 1));
    $app.on('click', '#ni-stage-batch-next', () => niStageBatchSetPage(_niStageBatchPage + 1));
    $app.on('click', '#ni-stage-batch-all-page', () => niStageBatchApplyPage(true));
    $app.on('click', '#ni-stage-batch-none-page', () => niStageBatchApplyPage(false));
    $app.on('change', '#ni-stage-batch-size', (ev) => {
        const size = Math.trunc(Number(ev?.target?.value)) || 20;
        _niStageBatchSize = NI_STAGE_BATCH_PAGE_SIZES.includes(size) ? size : 20;
        _niStageBatchPage = 1;
        niRenderStageBatchList();
    });
    $app.on('change', '#ni-stage-batch-list', (ev) => {
        const box = ev?.target;
        if (!box || !box.matches?.('[data-batch-check]')) return;
        niStageBatchToggle(box.dataset.batchCheck, box.checked === true);
    });
    $app.on('click', '#ni-inj-preview-modal', (ev) => {
        // 点背景（而不是弹窗本体）时关闭
        if (ev?.target?.id === 'ni-inj-preview-modal') niCloseInjectionPreview();
    });
    // 后台动向（其他视角）：弹窗入口、手动推演、清空、删单条、设置回写
    $app.on('click', '#ni-offscreen-open', (ev) => {
        ev?.stopPropagation?.();
        niOpenOffscreenModal();
    });
    $app.on('click', '#ni-off-close', () => niCloseOffscreenModal());
    $app.on('click', '#ni-offscreen-modal', (ev) => {
        if (ev?.target?.id === 'ni-offscreen-modal') niCloseOffscreenModal();
    });
    $app.on('click', '#ni-off-run', async (ev) => {
        ev?.stopPropagation?.();
        const btn = ev?.currentTarget;
        if (btn) { btn.disabled = true; btn.textContent = '推演中…'; }
        try {
            await niRunOffscreenSimulation({ reason: 'manual', silent: false });
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = '推演一轮'; }
        }
    });
    $app.on('click', '#ni-off-clear', () => {
        if (!confirm('清空所有后台动向记录？')) return;
        const prev = (window.niTbGetOffscreenState?.() || {}).threads || [];
        window.niTbSetOffscreenState?.({ threads: [], lastRunNodeId: '', lastRunAt: 0 });
        niRenderOffscreenThreads();
        niUpdateOffscreenStatus();
        if (prev.length) {
            niOfferUndo(`已清空 ${prev.length} 条后台动向`, () => {
                window.niTbSetOffscreenState?.({ threads: prev });
                niRenderOffscreenThreads();
                niUpdateOffscreenStatus();
            });
        }
    });
    $app.on('click', '[data-off-del]', (ev) => {
        ev?.stopPropagation?.();
        const idx = parseInt(ev?.target?.dataset?.offDel, 10);
        if (!Number.isFinite(idx)) return;
        const state = window.niTbGetOffscreenState?.() || { threads: [] };
        const list = state.threads || [];
        const removed = list[idx];
        const threads = list.filter((_, i) => i !== idx);
        window.niTbSetOffscreenState?.({ threads });
        niRenderOffscreenThreads();
        niUpdateOffscreenStatus();
        if (removed) {
            niOfferUndo('已删除 1 条后台动向', () => {
                const now = (window.niTbGetOffscreenState?.() || {}).threads || [];
                const restored = [...now];
                restored.splice(Math.min(idx, restored.length), 0, removed);
                window.niTbSetOffscreenState?.({ threads: restored });
                niRenderOffscreenThreads();
                niUpdateOffscreenStatus();
            });
        }
    });
    $app.on('change', '#ni-off-enabled, #ni-off-mode, #ni-off-model, #ni-off-pov, #ni-off-stages, #ni-off-maxchars, #ni-off-api-url, #ni-off-api-model, #ni-off-api-key, #ni-off-api-timeout', () => {
        niSaveOffscreenSettingsFromUi();
    });
    // 输入框用 input 事件实时回写（只在设置弹窗里，不碰小说数据）
    $app.on('input', '#ni-off-pov, #ni-off-api-url, #ni-off-api-model, #ni-off-api-key', () => {
        niSaveOffscreenSettingsFromUi();
    });
    // 状态栏（穿书界面）里删条目也会改同一份数据，这里把弹窗跟着刷新
    document.addEventListener('ni:offscreen-changed', () => {
        try { niRenderOffscreenThreads(); } catch (e) { console.warn('[NI] 后台动向同步失败:', e); }
    });
    // ── 运行记录（红点 / 弹窗）──────────────────────────────
    $app.on('click', '#ni-issue-dot', (ev) => {
        ev?.stopPropagation?.();
        niOpenIssueModal();
    });
    $app.on('click', '#ni-issue-close', () => niCloseIssueModal());
    $app.on('click', '#ni-issue-modal', function(e) {
        if (e.target === this) niCloseIssueModal();
    });
    $app.on('click', '#ni-issue-clear', () => {
        _niIssueLog.length = 0;
        niRefreshIssueDot();
        niRenderIssueList();
    });
    // ── 上手引导 ────────────────────────────────────────────
    $app.on('click', '#ni-onboard-close', () => {
        try { localStorage.setItem(NI_ONBOARD_KEY, '1'); } catch { /* 隐私模式忽略 */ }
        const box = q('#ni-onboard');
        if (box) box.hidden = true;
    });
    $app.on('click', '.ni-onboard-step', function() {
        const page = this?.dataset?.niOnboardPage;
        if (page) niSwitchPage(page, q(`.ni-nav-btn[data-page="${page}"]`));
    });
    // 未来剧情预告：把「当前阶段之后」若干阶段的剧情提前注入。
    $app.on('click', '#ni-stage-future-inject', () => {
        if (!extension_settings[EXT_NAME]) extension_settings[EXT_NAME] = {};
        const cfg = extension_settings[EXT_NAME];
        cfg.futurePlotPreview = !niIsFuturePlotInjectionEnabled(cfg);
        niSaveSettings();
        niRefreshInjStrategyUi();
    });
    // 只在 change（失焦/回车）时读值并回写：输入过程中不要把输入框改回旧值，
    // 否则想清空重填时会一直被弹回去。
    $app.on('change', '#ni-future-stages, #ni-future-nodes', () => {
        if (!extension_settings[EXT_NAME]) extension_settings[EXT_NAME] = {};
        const cfg = extension_settings[EXT_NAME];
        cfg.futurePlotStages = niNormalizeFuturePlotStageCount(
            q('#ni-future-stages')?.value,
            DEFAULT_SETTINGS.futurePlotStages,
        );
        cfg.futurePlotNodes = niNormalizeFuturePlotNodesPerStage(
            q('#ni-future-nodes')?.value,
            DEFAULT_SETTINGS.futurePlotNodes,
        );
        niSaveSettings();
        niRefreshInjStrategyUi();
    });
    // 「当前阶段剩下的节点也算进预告」勾选框
    $app.on('change', '#ni-future-include-cur', () => {
        if (!extension_settings[EXT_NAME]) extension_settings[EXT_NAME] = {};
        extension_settings[EXT_NAME].futurePlotIncludeCurrent = q('#ni-future-include-cur')?.checked !== false;
        niSaveSettings();
        niRefreshInjStrategyUi();
    });

    // 开关：启用/禁用演绎提示词
    $app.on('change', '#ni-stage-pt-enabled', () => {
        const enabled = q('#ni-stage-pt-enabled')?.checked ?? true;
        if (!extension_settings[EXT_NAME]) extension_settings[EXT_NAME] = {};
        extension_settings[EXT_NAME].roleplayEnabled = enabled;
        niSaveSettings();
        niSyncRoleplayToDepth();
    });

    // 内容变更：自动保存并同步到 depth_prompt_prompt
    $app.on('input', '#ni-stage-pt-content', () => {
        if (!extension_settings[EXT_NAME]) extension_settings[EXT_NAME] = {};
        extension_settings[EXT_NAME].roleplayPrompt = q('#ni-stage-pt-content')?.value || '';
        niSaveSettings();
        niSyncRoleplayToDepth();
    });

    // 重置默认提示词
    $app.on('click', '#ni-stage-pt-reset', () => {
        const el = q('#ni-stage-pt-content');
        if (el) {
            el.value = ROLEPLAY_PROMPT;
            if (!extension_settings[EXT_NAME]) extension_settings[EXT_NAME] = {};
            extension_settings[EXT_NAME].roleplayPrompt = ROLEPLAY_PROMPT;
            niSaveSettings();
            niSyncRoleplayToDepth();
        }
    });

    // 清洗 API 输入框
    $app.on('input', '#ni-clean-key, #ni-clean-url, #ni-clean-model', () => niSaveSettings());
    $app.on('click', '#ni-clean-fetch-models', () =>
        fetchModels('ni-clean-url', 'ni-clean-key', 'ni-clean-model-select', 'ni-clean-model'));
    $app.on('click', '#ni-vec-fetch-models', () =>
        fetchModels('ni-vec-url', 'ni-vec-key', 'ni-vec-model-select', 'ni-vec-model'));

    // 向量化按钮
    $app.on('click', '#ni-vec-cfg-btn', () => niTogglePanel('ni-vec-api', 'ni-vec-cfg-btn'));
    $app.on('click', '#ni-vec-stage-btn', () => niToggleStagePanel());  // 选择阶段 → 展开/收起面板
    $app.on('click', '#ni-btn-vec', () => niStartVec());             // 开始向量化 → 直接用当前勾选
    // 换模型/端点后一键重建：只清向量（剧情、角色、清洗结果都不动），清完立刻用当前设置重跑
    $app.on('click', '#ni-btn-vec-rebuild', async () => {
        if (!S.novelKey) return;
        const ok = typeof confirm === 'function'
            ? confirm('用当前模型重建整本索引？\n\n只会清掉已算好的向量，剧情、角色、清洗结果都不动。\n向量多的话会重新消耗一次 API 费用。')
            : true;
        if (!ok) return;
        const cleared = await niClearVecCache({ quiet: true });
        if (!cleared) { toastr?.error?.('清除旧向量失败，已取消重建'); return; }
        // 本地诊断缓存跟着清空，让提示行立刻恢复正常，而不是等下一次查询
        niStoredVectorDiagnosticRows = [];
        niStoredVectorCompatibility = null;
        niVectorDiagnosticNovelKey = '';
        niRenderVectorCompatibilityHint();
        toastr?.info?.('已清空旧向量，开始用当前模型重建…');
        await niStartVec();
    });
    $app.on('click', '#ni-btn-vec-stop', () => niRequestVecStop());   // 停止向量化：改成「补全缺失」续跑
    $app.on('click', '#ni-btn-vec-fill', () => niVecFillMissing());    // 补全缺失向量块

    // 向量化阶段面板内按钮
    $app.on('click', '#ni-vsp-all',     () => { qa('#ni-vec-stage-selector .ni-vec-stage-chk').forEach(c => c.checked = true); });
    $app.on('click', '#ni-vsp-none',    () => { qa('#ni-vec-stage-selector .ni-vec-stage-chk').forEach(c => c.checked = false); });
    $app.on('click', '#ni-vsp-pending', () => {
        qa('#ni-vec-stage-selector .ni-vec-stage-chk').forEach(c => {
            const idx = parseInt(c.value);
            c.checked = !S.stageVecDone[idx];
        });
    });

    $app.on('click', '#ni-vsp-debug', async () => {
        try {
            const chunks = await dbLoadByNovel();
            const stageCount = {};
            const rawFingerprintCount = {};
            chunks.forEach(c => {
                const si = Number(c.stageIdx);
                stageCount[si] = (stageCount[si] || 0) + 1;
                const fingerprint = String(c.fingerprint || '(旧版未记录)');
                rawFingerprintCount[fingerprint] = (rawFingerprintCount[fingerprint] || 0) + 1;
            });
            const fingerprintCount = {};
            for (const [rawFingerprint, count] of Object.entries(rawFingerprintCount)) {
                const fingerprint = rawFingerprint === '(旧版未记录)'
                    ? rawFingerprint
                    : (await niSafeVectorFingerprint(rawFingerprint) || '(摘要不可用)');
                fingerprintCount[fingerprint] = (fingerprintCount[fingerprint] || 0) + count;
            }
            const currentFingerprint = await niSafeVectorFingerprint(getVectorFingerprint());
            const dimensionReport = summarizeVectorCompatibility(chunks);

            let msg = '=== IndexedDB 诊断 ===\n';
            msg += `novelKey: ${S.novelKey || '(空)'}\n`;
            msg += `总向量块数: ${chunks.length}\n`;
            msg += `stageMapN: ${S.stageMapN}\n`;
            msg += `stageVecDone: ${JSON.stringify(S.stageVecDone)}\n\n`;
            if (dimensionReport.dimensions.length) {
                msg += `数据库向量维度: ${dimensionReport.dimensions.map(dimension => `${dimension}维×${dimensionReport.dimensionCounts[dimension]}`).join('，')}\n`;
            }
            if (niQueryVectorCompatibility?.queryDimensions > 0) {
                msg += `最近查询向量维度: ${niQueryVectorCompatibility.queryDimensions}\n`;
            }
            msg += `本机向量配置指纹: ${currentFingerprint || '(摘要不可用)'}\n`;
            if (Object.keys(fingerprintCount).length) {
                msg += '数据库向量来源指纹:\n';
                Object.entries(fingerprintCount).forEach(([fingerprint, n]) => {
                    msg += `  ${fingerprint}: ${n} 块\n`;
                });
            }
            msg += '说明：指纹仅供诊断；跨设备导入或本机切换模型后，已有向量仍会打标并参与召回。\n\n';

            if (chunks.length > 0) {
                msg += '各阶段实际向量块数:\n';
                let hasAnomaly = false;
                Object.entries(stageCount).sort((a,b)=>a[0]-b[0]).forEach(([si, n]) => {
                    msg += `  第${si}阶段: ${n} 块\n`;
                });
                // 检测异常：标记已向量但实际0块
                for (let si = 1; si <= S.stageMapN; si++) {
                    if (S.stageVecDone[si] && !stageCount[si]) {
                        msg += `\n⚠️ 第${si}阶段标记为已向量，但 IndexedDB 中无向量块！\n`;
                        msg += `   可能原因：API 调用失败（Key/地址/模型有误）或限速被截断。\n`;
                        msg += `   建议：检查 API 配置后重新向量化该阶段。\n`;
                        hasAnomaly = true;
                    }
                }
            } else {
                msg += '⚠️ IndexedDB 中没有任何向量数据！\n';
                if (Object.values(S.stageVecDone).some(v => v)) {
                    msg += '   但 stageVecDone 显示已向量——可能是 API 失败被忽略。\n';
                    msg += '   请检查 API 配置后重新向量化。\n';
                }
            }
            const modal = q('#ni-vec-debug-modal');
            const content = q('#ni-vec-debug-content');
            if (modal && content) {
                content.textContent = msg;
                content.scrollTop = 0;
                modal.style.display = 'flex';
            } else {
                alert(msg);
            }
        } catch(e) {
            alert('诊断失败: ' + e.message);
        }
    });

    $app.on('click', '#ni-vec-debug-close', () => {
        const modal = q('#ni-vec-debug-modal');
        if (modal) modal.style.display = 'none';
    });
    $app.on('click', '#ni-vec-debug-modal', function(e) {
        if (e.target === this) this.style.display = 'none';
    });

    $app.on('input', '#ni-vec-key, #ni-vec-url, #ni-vec-model', () => niSaveSettings());
    $app.on('change', '#ni-vec-url, #ni-vec-model', () => {
        niSaveSettings();
        niRefreshCurrentVectorSourceHint().catch(e => console.warn('[NI] 刷新向量来源提示失败:', e));
    });

    // Esc 关闭「添加角色 / 剧情事件编辑」两个弹窗（走它们自己的取消按钮，保留清理逻辑）
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        const pairs = [
            ['#ni-add-char-modal', '#ni-add-char-cancel'],
            ['#ni-plot-modal', '#ni-plot-modal-cancel'],
        ];
        for (const [modalSel, cancelSel] of pairs) {
            const modal = document.querySelector(modalSel);
            if (!modal || modal.style.display === 'none') continue;
            const cancelBtn = document.querySelector(cancelSel);
            if (cancelBtn) {
                e.preventDefault();
                cancelBtn.click();
            }
            return;
        }
    });

    // 注入设置折叠
    $app.on('click', '#ni-inj-toggle', () => {
        const body = document.getElementById('ni-inj-body');
        if (body) body.style.display = body.style.display === 'none' ? '' : 'none';
    });
    $app.on('input change', '#ni-inj-depth, #ni-recall-topk, #ni-recall-thresh, #ni-vec-inj-max-tokens, #ni-vec-chunk-chars, #ni-vec-keep-topn, #ni-vec-history-topk, #ni-vec-msg-tag, #ni-vec-msg-count, #ni-vec-inj-pos, #ni-vec-inj-role, #ni-char-inj-pos, #ni-char-inj-depth, #ni-char-inj-role, #ni-plot-inj-pos, #ni-plot-inj-depth, #ni-plot-inj-role, #ni-plot-inj-max-tokens, #ni-dev-inj-pos, #ni-dev-inj-depth, #ni-dev-inj-role, #ni-global-head-inj-pos, #ni-global-head-inj-depth, #ni-global-head-inj-role, #ni-global-tail-inj-pos, #ni-global-tail-inj-depth, #ni-global-tail-inj-role', () => niSaveSettings());
    $app.on('input change', '#ni-plot-inj-max-tokens', () => niUpdateStageInjectionBudgetNote());
    $app.on('input change', '#ni-raw-inj-mode', async function() {
        const cfg = extension_settings[EXT_NAME] || {};
        cfg.rawInjMode = niNormalizeRawInjMode(this.value);
        saveSettingsDebounced();
        await niBuildStagesWithChunksIfNeeded();
    }); // 直接采用本次选择，切换后立即刷新 token 估算与注入模式

    // 注入设置手风琴切换
    $app.on('click', '.ni-inj-acc-header', function() {
        const header = $(this);
        const key = header.data('ni-acc');
        const panel = q(`#ni-inj-panel-${key}`);
        const isOpen = header.hasClass('open');
        header.toggleClass('open', !isOpen);
        if (panel) panel.classList.toggle('open', !isOpen);
    });

    // 世界设定注入设置 change
    $app.on('input change', '#ni-world-inj-pos, #ni-world-inj-depth, #ni-world-inj-role', () => niSaveSettings());

    // 世界设定模块：展开/收起
    $app.on('click', '#ni-world-toggle-head', () => {
        const body = q('#ni-world-body-wrap');
        const icon = q('#ni-world-chevron');
        if (!body) return;
        const isOpen = body.style.display !== 'none';
        body.style.display = isOpen ? 'none' : '';
        if (icon) icon.style.transform = isOpen ? '' : 'rotate(180deg)';
    });

    // 世界设定：AI全部生成
    $app.on('click', '#ni-world-gen-all', () => niWorldGenAll());

    // 世界设定：分类生成提示词
    $app.on('click', '#ni-world-prompt-btn', () => niTogglePanel('ni-world-pb', 'ni-world-prompt-btn'));
    $app.on('input change', '.ni-world-prompt-textarea', function() {
        niWorldSavePrompt(this.value);
    });

    // 世界设定：添加大类
    $app.on('click', '.ni-world-add-cat', () => niWorldAddCat());
    $app.on('click', '.ni-world-remove-btn', () => niWorldDeleteCat());

    // 用户代入角色
    $app.on('click', '#ni-user-sub-cfg-btn', () => {
        niTogglePanel('ni-user-sub-panel', 'ni-user-sub-cfg-btn');
        niRenderUserSubUI();
    });
    $app.on('click', '#ni-user-sub-prompt-btn', () => {
        niTogglePanel('ni-user-sub-pb', 'ni-user-sub-prompt-btn');
        niSyncUserSubPromptPreview();
    });
    $app.on('input change', '#ni-user-sub-prompt-preview', () => {
        niSaveUserSubPromptFromUI();
    });
    $app.on('change', '#ni-user-sub-chk', async function() {
        await niSaveUserSubFromUI({ rerender: true });
        await niPersistUserSubConfig({ immediate: true });
    });
    $app.on('click', '.ni-user-sub-mode-btn', async function() {
        const cfg = niGetUserSubConfig();
        cfg.userSubMode = niNormalizeUserSubMode(this.dataset.userSubMode);
        niRefreshUserSubDependents({ rerenderUserSub: true });
        await niPersistUserSubConfig({ immediate: true });
    });
    // 代入角色可搜索选择器：点开/过滤/选择
    $app.on('click', '#ni-user-sub-char-toggle', function(e) {
        e.stopPropagation();
        niToggleUserSubCharPicker();
    });
    $app.on('click', '#ni-user-sub-char-panel', e => e.stopPropagation());
    $app.on('click', '#ni-user-sub-char-picker .ni-char-picker-option', async function() {
        const cfg = niGetUserSubConfig();
        const idx = this.dataset.charIdx || '';
        niSelectUserSubChar(idx);
        cfg.userSubCharIdx = idx;
        cfg.userSubAliases = niUserSubDefaultAliasesForChar(idx);
        await niSaveUserSubChatStates({});
        niRefreshUserSubDependents({ rerenderUserSub: true });
        await niPersistUserSubConfig({ immediate: true });
    });
    $app.on('input', '#ni-user-sub-char-search', function() {
        niRenderUserSubCharPicker(this.value);
    });
    $app.on('keydown', '#ni-user-sub-char-search', function(e) {
        if (e.key === 'Escape') {
            e.preventDefault();
            niCloseUserSubCharPicker();
        } else if (e.key === 'Enter') {
            const first = q('#ni-user-sub-char-list .ni-char-picker-option');
            if (first) {
                e.preventDefault();
                first.click();
            }
        }
    });
    // 点击面板外任意处关闭
    $app.on('click', function(e) {
        if (!e.target.closest?.('#ni-user-sub-char-picker')) niCloseUserSubCharPicker();
    });
    $app.on('click', '#ni-user-sub-add', async function() {
        const cfg = niGetUserSubConfig();
        const c = S.characters[parseInt(cfg.userSubCharIdx, 10)] || null;
        cfg.userSubAliases = niReadUserSubAliasesFromUI();
        cfg.userSubAliases.push({
            text: '',
            firstStage: c ? (getCharFirstStage(c) || '') : '',
            kind: 'custom',
        });
        niRefreshUserSubDependents({ rerenderUserSub: true });
        await niPersistUserSubConfig({ immediate: true });
        const last = q('#ni-user-sub-list .ni-user-sub-row:last-child .ni-user-sub-name');
        last?.focus();
    });
    $app.on('click', '#ni-user-sub-reset', async function() {
        await niSaveUserSubChatStates({});
        niRefreshUserSubDependents({ rerenderUserSub: true });
    });
    $app.on('change', '.ni-user-sub-enabled', async function() {
        const row = this.closest('.ni-user-sub-row');
        await niSaveUserSubRowState(row);
        niRefreshUserSubDependents();
    });
    $app.on('input', '.ni-user-sub-name', () => {
        niSaveUserSubFromUI();
    });
    $app.on('change', '.ni-user-sub-name', async function() {
        const row = this.closest('.ni-user-sub-row');
        await niMigrateUserSubRowState(row);
        niSaveUserSubFromUI();
        await niSaveUserSubRowState(row);
        niRefreshUserSubDependents();
    });
    $app.on('click', '.ni-user-sub-del', async function() {
        const row = this.closest('.ni-user-sub-row');
        await niDeleteUserSubRowState(row);
        row?.remove();
        await niSaveUserSubFromUI({ rerender: true });
        await niPersistUserSubConfig({ immediate: true });
    });

    // 底栏导航
    $app.on('click', '.ni-nav-btn', function() {
        const page = $(this).data('page');
        if (page) {
            niSwitchPage(page, this);
            if (page === 'plot') renderPlots({ force: true });
            if (page === 'char') renderCharacters({ force: true });
            // 切换到阶段页时强制刷新，确保向量化状态标签实时更新
            if (page === 'stage') niBuildStagesWithChunksIfNeeded();
        }
    });

    // 剧情 tab
    $app.on('click', '#ni-pg-plot .ni-tab', function() {
        const tab = $(this).data('tab');
        if (tab) niSwitchTab(tab, this);
    });

    // 偏差分析
    $app.on('click', '#ni-btn-dev', async () => {
        const result = await niRunDev();
        if (result?.ok) niResetDevAutoCounter();
    });
    $app.on('click', '#ni-dev-cfg-btn', () => {
        niToggleDevCfgPanel();
    });
    $app.on('click', '#ni-dev-prompt-btn', () => {
        niTogglePanel('ni-dev-pb', 'ni-dev-prompt-btn');
    });
    $app.on('click', '#ni-dev-facts-history-btn', function() {
        const panel = q('#ni-dev-facts-history');
        if (!panel) return;
        const open = panel.hidden;
        panel.hidden = !open;
        this.setAttribute('aria-expanded', String(open));
    });
    $app.on('click', '#ni-dev-facts-history-clear', async function(e) {
        e.preventDefault();
        e.stopPropagation();
        if (!Array.isArray(S.devFactHistory) || !S.devFactHistory.length) return;
        if (!confirm('确定清除所有变更记录吗？当前分支事实不会受影响。')) return;
        const prevHistory = [...S.devFactHistory];
        S.devFactHistory = [];
        await niQueueDeviationGuideSave({ immediate: true });
        niSyncDeviationResultUI({ preserveBody: true });
        niOfferUndo(`已清除 ${prevHistory.length} 条变更记录`, () => {
            S.devFactHistory = prevHistory;
            niQueueDeviationGuideSave({ immediate: true });
            niSyncDeviationResultUI({ preserveBody: true });
        });
    });
    $app.on('click', '#ni-dev-facts-edit-toggle', async function() {
        const editing = this.getAttribute('aria-expanded') === 'true';
        if (!editing) {
            this.setAttribute('aria-expanded', 'true');
            this.textContent = '保存';
            niSyncDeviationResultUI({ preserveBody: true });
            const firstInput = q('#ni-dev-facts-list')?.querySelector('.ni-dev-fact-inline-input');
            niResizeDeviationFactInlineInput(firstInput);
            firstInput?.focus();
            return;
        }
        const sections = niUpdateDeviationSectionsFromUI();
        this.setAttribute('aria-expanded', 'false');
        this.textContent = '编辑';
        if (!niBuildDeviationGuideFromSections(sections).trim()) {
            S.devCoveredFloor = 0;
            S.devLastRange = null;
        }
        await niQueueDeviationGuideSave({ immediate: true });
        niSyncDeviationResultUI({ preserveBody: true });
    });
    $app.on('input', '.ni-dev-fact-inline-input', function() {
        niResizeDeviationFactInlineInput(this);
    });
    $app.on('click', '.ni-dev-fact-remove', function(e) {
        e.preventDefault();
        const row = this.closest('.ni-dev-fact-row-editing');
        if (!row) return;
        const nextInput = row.nextElementSibling?.querySelector?.('.ni-dev-fact-inline-input')
            || row.previousElementSibling?.querySelector?.('.ni-dev-fact-inline-input');
        row.remove();
        (nextInput || q('#ni-dev-fact-add'))?.focus();
    });
    $app.on('click', '#ni-dev-fact-add', function(e) {
        e.preventDefault();
        niAppendDeviationFactInlineDraft();
    });
    $app.on('change', '#ni-dev-auto-enabled', async () => {
        niSyncDevAutoUI({ syncNote: true });
        niSaveSettings();
        if (!q('#ni-dev-auto-enabled')?.checked) {
            S.devAutoLastFloor = null;
            return;
        }
        await niStartDevAutoCatchup({ announce: true }).catch(e => {
            console.warn('[NI] 自动偏差分析启动失败:', e);
            const noteEl = q('#ni-dev-note');
            if (noteEl) noteEl.textContent = `自动更新启动失败: ${e.message || e}`;
            return { ok: false, error: e };
        });
    });
    $app.on('input change', '#ni-dev-auto-every, #ni-dev-manual-msg-count', () => {
        niSyncDevAutoUI();
        niSaveSettings();
        niResetDevAutoCounter();
    });
    $app.on('input', '#ni-dev-pt-content', () => niSaveSettings());
    $app.on('click', '#ni-dev-pt-reset', () => {
        const el = q('#ni-dev-pt-content');
        if (el) el.value = DEV_PROMPT;
        niSaveSettings();
    });
    $app.on('input', '#ni-dev-current-constraint, #ni-dev-preserved-facts', function() {
        const sections = niUpdateDeviationSectionsFromUI();
        if (!niBuildDeviationGuideFromSections(sections).trim()) {
            S.devCoveredFloor = 0;
            S.devLastRange = null;
        }
        niSyncDeviationResultUI({ preserveBody: true });
        niQueueDeviationGuideSave();
    });
    $app.on('blur', '#ni-dev-current-constraint, #ni-dev-preserved-facts', async function() {
        const sections = niUpdateDeviationSectionsFromUI();
        if (!niBuildDeviationGuideFromSections(sections).trim()) {
            S.devCoveredFloor = 0;
            S.devLastRange = null;
        }
        await niQueueDeviationGuideSave({ immediate: true });
        niSyncDeviationResultUI({ preserveBody: true });
    });
    $app.on('click', '#ni-dev-retry-btn', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        await niRunDev({ retry: true });
    });
    $app.on('click', '#ni-dev-result-toggle', (e) => {
        if (e.target?.closest?.('#ni-dev-retry-btn')) return;
        const body = q('#ni-dev-result-body');
        const btn  = q('#ni-dev-result-toggle > i:last-child');
        if (!body) return;
        const isOpen = body.style.display !== 'none';
        body.style.display = isOpen ? 'none' : 'block';
        if (btn) btn.className = isOpen ? 'ti ti-chevron-down' : 'ti ti-chevron-up';
    });

    // 剧情tab切换时记录当前tab，并根据是否时间轴隐藏删除/编辑按钮
    $app.on('click', '.ni-plot-tab-row .ni-tab[data-tab]', function() {
        niSetCurrentPlotTab($(this).data('tab') || 'timeline');
        niSyncPlotActionButtons(true);
    });

    $app.on('click', '#ni-plot-link-btn', () => niRepairBranchLinks());
    $app.on('click', '#ni-plot-add-btn', () => {
        const currentPlotTab = niGetCurrentPlotTab();
        const type = ['main','sub','pivot'].includes(currentPlotTab) ? currentPlotTab : 'main';
        niOpenPlotModal('add', type, null);
    });
    // 剧情事件 编辑模式
    $app.on('click', '#ni-plot-edit-btn', () => niTogglePlotEdit());
    // 剧情事件 删除模式
    $app.on('click', '#ni-plot-del-btn', () => niTogglePlotDel());
    // 删除确认/取消
    $app.on('click', '#ni-plot-del-cancel', () => niTogglePlotDel());
    $app.on('click', '#ni-plot-del-confirm', () => {
        const snapshot = {
            main: [...(S.plots?.main || [])],
            sub: [...(S.plots?.sub || [])],
            pivot: [...(S.plots?.pivot || [])],
        };
        const countBefore = snapshot.main.length + snapshot.sub.length + snapshot.pivot.length;
        niConfirmPlotDel();
        const countAfter = (S.plots?.main?.length || 0) + (S.plots?.sub?.length || 0) + (S.plots?.pivot?.length || 0);
        const removed = Math.max(0, countBefore - countAfter);
        if (!removed) return;
        niOfferUndo(`已删除 ${removed} 个剧情事件`, () => {
            S.plots = snapshot;
            niSaveSettings();
            renderPlots({ force: true });
        });
    });
    // modal 保存/取消
    $app.on('click', '#ni-plot-modal-save', () => {
        niSavePlotModal();
    });
    $app.on('click', '#ni-plot-modal-cancel', () => niClosePlotModal());
    // modal 点背景关闭
    $app.on('click', '#ni-plot-modal', function(e) {
        if (!e.target.closest?.('#ni-plot-main-picker')) niClosePivotMainPicker();
        if (e.target === this) niClosePlotModal();
    });
    $app.on('click', '#ni-plot-main-picker-toggle', function(e) {
        e.stopPropagation();
        niTogglePivotMainPicker();
    });
    $app.on('click', '#ni-plot-main-picker-panel', e => e.stopPropagation());
    $app.on('input', '#ni-plot-main-picker-search', function() {
        niFilterPivotMainPicker(this.value);
    });
    $app.on('keydown', '#ni-plot-main-picker-search', function(e) {
        if (e.key === 'Escape') {
            e.preventDefault();
            niClosePivotMainPicker();
        } else if (e.key === 'Enter') {
            const first = q('#ni-plot-main-picker-list .ni-main-picker-option');
            if (first) {
                e.preventDefault();
                niSelectPivotMain(first.dataset.mainKey || '');
            }
        }
    });
    $app.on('click', '.ni-main-picker-option', function() {
        niSelectPivotMain(this.dataset.mainKey || '');
    });
    // modal 类型按钮
    $app.on('click', '.ni-plot-type-btn', function() {
        qa('.ni-plot-type-btn').forEach(b => b.classList.remove('on'));
        this.classList.add('on');
        const type = $(this).data('ptype');
        niRefreshPlotParentField(type, q('#ni-plot-modal-title-input')?.value.trim() || '');
        niRefreshPivotAfterMainField(type);
        niRefreshPlotInsertField(type);
    });
    // 删除模式：点击事件卡选中
    $app.on('click', '.ni-plot-del-mode .ni-plot-item, .ni-plot-del-mode .ni-tl-item', function(e) {
        e.stopPropagation();
        const el = this;
        // 从id反推 type 和 idx
        const id = el.id; // ni-pi-ni-tp-main-0 或 ni-tl-main-0
        let type = null, idx = null;
        const m1 = id.match(/ni-pi-ni-tp-(main|sub|pivot)-(\d+)/);
        const m2 = id.match(/ni-tl-(main|sub|pivot)-(\d+)/);
        const m = m1 || m2;
        if (m) { type = m[1]; idx = parseInt(m[2]); }
        if (!type) return;
        const key = `${type}:${idx}`;
        el.classList.toggle('ni-plot-selected', niTogglePlotDeleteSelection(key));
    });
    // 编辑模式：点击事件卡弹出编辑框
    $app.on('click', '.ni-plot-edit-mode .ni-plot-item, .ni-plot-edit-mode .ni-tl-item', function(e) {
        e.stopPropagation();
        const id = this.id;
        const m1 = id.match(/ni-pi-ni-tp-(main|sub|pivot)-(\d+)/);
        const m2 = id.match(/ni-tl-(main|sub|pivot)-(\d+)/);
        const m = m1 || m2;
        if (!m) return;
        niTogglePlotEdit(); // 退出编辑模式
        niOpenPlotModal('edit', m[1], parseInt(m[2]));
    });

    // 阶段划分面板按钮
    $app.on('click', '#ni-stage-map-btn', () => niOpenStagePanel());
    $app.on('click', '#ni-sp-size-btn', () => niAutoStageBySize());
    $app.on('keydown', '#ni-sp-stage-count, #ni-sp-stage-size', function (e) {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        niAutoStageBySize();
    });
    $app.on('click', '#ni-sp-ai-btn',     () => niAutoStageByPivot());
    $app.on('click', '.ni-sp-add-btn',    () => niAddStageSlot());
    $app.on('click', '.ni-sp-cancel-btn', () => niCloseStagePanel());
    $app.on('click', '#ni-sp-confirm-btn',() => {
        niConfirmStageMap();
        void niSaveStageRuntimeSettings({ saveMapping: true });
    });

    // 阶段/角色 AI 生成按钮
    $app.on('click', '#ni-btn-gen-chars',  () => niGenCharsManual());
    $app.on('click', '.ni-char-ai-one-btn', function(e) {
        e.preventDefault();
        e.stopPropagation();
        niGenOneCharManual(Number(this.dataset.charIdx));
    });
    $app.on('click', '#ni-btn-gen-stages',       () => niGenStagesManual(false));
    $app.on('click', '#ni-btn-gen-stages-empty', () => niGenStagesManual(true));

    // 阶段列表搜索（防抖 160ms；命中标题 / 概括 / 阶段号）
    let _niStageSearchTimer = 0;
    function niSyncStageSearchClear(hasText) {
        const btn = q('#ni-stage-search-clear');
        if (btn) btn.hidden = !hasText;
    }
    $app.on('input', '#ni-stage-search', function() {
        const value = String(this.value || '');
        niSyncStageSearchClear(!!value);
        if (_niStageSearchTimer) clearTimeout(_niStageSearchTimer);
        _niStageSearchTimer = setTimeout(() => {
            _niStageSearchTimer = 0;
            niSetStageQuery(value);
        }, 160);
    });
    $app.on('keydown', '#ni-stage-search', function(e) {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        this.value = '';
        niSyncStageSearchClear(false);
        if (_niStageSearchTimer) { clearTimeout(_niStageSearchTimer); _niStageSearchTimer = 0; }
        niSetStageQuery('');
    });
    $app.on('click', '#ni-stage-search-clear', function(e) {
        e.preventDefault();
        const input = q('#ni-stage-search');
        if (input) input.value = '';
        niSyncStageSearchClear(false);
        if (_niStageSearchTimer) { clearTimeout(_niStageSearchTimer); _niStageSearchTimer = 0; }
        niSetStageQuery('');
        input?.focus();
    });

    // 角色 Tab 切换
    $app.on('click', '#ni-char-tab-row .ni-tab', function() {
        niSwitchCharTab($(this).data('role'));
    });
    // 角色搜索（防抖 160ms，避免每敲一个字都重排整个列表）
    let _niCharSearchTimer = 0;
    function niSyncCharSearchClear(hasText) {
        const btn = q('#ni-char-search-clear');
        if (btn) btn.hidden = !hasText;
    }
    $app.on('input', '#ni-char-search', function() {
        const value = String(this.value || '');
        niSyncCharSearchClear(!!value);
        if (_niCharSearchTimer) clearTimeout(_niCharSearchTimer);
        _niCharSearchTimer = setTimeout(() => {
            _niCharSearchTimer = 0;
            window.niSetCharQuery?.(value);
        }, 160);
    });
    $app.on('keydown', '#ni-char-search', function(e) {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        this.value = '';
        niSyncCharSearchClear(false);
        if (_niCharSearchTimer) { clearTimeout(_niCharSearchTimer); _niCharSearchTimer = 0; }
        window.niSetCharQuery?.('');
    });
    $app.on('click', '#ni-char-search-clear', function(e) {
        e.preventDefault();
        const input = q('#ni-char-search');
        if (input) input.value = '';
        niSyncCharSearchClear(false);
        if (_niCharSearchTimer) { clearTimeout(_niCharSearchTimer); _niCharSearchTimer = 0; }
        window.niSetCharQuery?.('');
        input?.focus();
    });
    $app.on('change', '#ni-char-sort', function() {
        window.niSetCharSort?.(this.value);
    });
    $app.on('change', '#ni-char-page-size', function() {
        niSetCharPageSize(this.value);
    });
    $app.on('change', '#ni-char-page-current', function() {
        niSetCharPage(this.value);
    });
    $app.on('keydown', '#ni-char-page-size, #ni-char-page-current', function(e) {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (this.id === 'ni-char-page-size') niSetCharPageSize(this.value);
        else niSetCharPage(this.value);
    });
    $app.on('click', '#ni-char-page-prev', () => niChangeCharPage(-1));
    $app.on('click', '#ni-char-page-next', () => niChangeCharPage(1));
    // + 添加角色：打开弹窗
    $app.on('click', '#ni-btn-add-char', () => {
        const modal = q('#ni-add-char-modal');
        if (modal) {
            q('#ni-new-char-name').value = '';
            ['identity','appearance','personality','relations'].forEach(k => {
                const el = q(`#ni-new-char-${k}`);
                if (el) el.value = '';
            });
            const genderEl = q('#ni-new-char-gender');
            if (genderEl) genderEl.value = '';
            // 填充登场阶段选项
            const fsEl = q('#ni-new-char-firststage');
            if (fsEl) {
                fsEl.innerHTML = '<option value="">— 不指定 —</option>' +
                    Array.from({length: S.stageMapN}, (_, k) => k + 1)
                        .map(s => `<option value="${s}">第 ${s} 阶段</option>`).join('');
            }
            modal.style.display = 'flex';
        }
    });
    // 弹窗取消
    $app.on('click', '#ni-add-char-cancel', () => {
        const modal = q('#ni-add-char-modal');
        if (modal) modal.style.display = 'none';
    });
    // 弹窗点背景关闭
    $app.on('click', '#ni-add-char-modal', function(e) {
        if (e.target === this) this.style.display = 'none';
    });
    // 弹窗确认添加
    $app.on('click', '#ni-add-char-confirm', () => {
        const name        = q('#ni-new-char-name')?.value?.trim();
        const role        = q('#ni-new-char-role')?.value || '其他';
        const gender      = q('#ni-new-char-gender')?.value?.trim()      || '';
        const identity    = q('#ni-new-char-identity')?.value?.trim()    || '';
        const appearance  = q('#ni-new-char-appearance')?.value?.trim()  || '';
        const personality = q('#ni-new-char-personality')?.value?.trim() || '';
        const relations   = q('#ni-new-char-relations')?.value?.trim()   || '';
        if (!name) { alert('请输入角色姓名'); return; }
        // 登场阶段 → 反查 stageMap 得到 _firstChunkIdx
        const fsVal = q('#ni-new-char-firststage')?.value;
        const fsStage = fsVal ? parseInt(fsVal) : null;
        let firstChunkIdx = null;
        if (fsStage != null && S.stageMapN > 0) {
            const entry = Object.entries(S.stageMap).find(([, si]) => si === fsStage);
            if (entry) firstChunkIdx = Number(entry[0]);
        }
        S.characters.push({ name, role, gender, identity, appearance, personality, relations, enabled: true, _firstChunkIdx: firstChunkIdx });
        niSaveSettings();
        niSwitchCharTab(role);
        const modal = q('#ni-add-char-modal');
        if (modal) modal.style.display = 'none';
    });
    // - 删除模式切换
    $app.on('click', '#ni-btn-del-char', () => niToggleCharDel());
    // 删除模式：点击角色卡选中/取消
    $app.on('click', '.ni-char-card.ni-del-mode', function(e) {
        // 不拦截内部按钮/checkbox等的点击
        if ($(e.target).closest('button, a, input, label').length) return;
        const idx = parseInt($(this).attr('id').replace('ni-cc-', ''));
        if (isNaN(idx)) return;
        $(this).toggleClass('ni-plot-selected', niToggleCharDeleteSelection(idx));
    });
    // 删除模式：取消
    $app.on('click', '#ni-char-del-cancel-btn', () => niToggleCharDel());
    // 删除模式：确认删除
    $app.on('click', '#ni-char-del-confirm-btn', () => niConfirmCharDel());

    // 动态生成元素的事件委托
    $app.on('click', '.ni-plot-head', function(e) {
        if (niIsPlotInteractionModeActive()) {
            e.preventDefault();
            return;
        }
        niTogglePlot($(this).data('plot-id'));
    });
    // Timeline node toggle
    $app.on('click', '.ni-tl-head', function(e) {
        if (niIsPlotInteractionModeActive()) {
            e.preventDefault();
            return;
        }
        const id = $(this).data('tl-id');
        q(`#${id}`)?.classList.toggle('open');
    });
    // Timeline branch link: jump to sub tab and expand that sub plot
    $app.on('click', '.ni-tl-branch-link', function() {
        const subIdx = parseInt($(this).data('sub-idx'));
        if (!Number.isFinite(subIdx) || subIdx < 0) return;
        const targetPage = niSetPlotPageForPosition('sub', subIdx, { render: false });
        const subTabBtn = q('#ni-pg-plot .ni-plot-tab-row .ni-tab[data-tab="sub"]');
        niSwitchTab('sub', subTabBtn);
        setTimeout(() => {
            if (niGetPlotPage('sub') !== targetPage) return;
            const items = qa('#ni-tp-sub .ni-plot-item');
            items.forEach(el => el.classList.remove('open'));
            const target = q(`#ni-tp-sub .ni-plot-item[data-plot-pos="${subIdx}"]`);
            if (target) {
                target.classList.add('open');
                target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        }, 60);
    });
    $app.on('click', '.ni-stage-link', function() {
        niJumpToStage(parseInt($(this).data('stage-idx')));
    });
    $app.on('click', '.ni-char-stage-tag', function() {
        niJumpToStage(parseInt($(this).data('stage-idx')));
    });
    $app.on('click', '.ni-char-edit-btn', function() {
        niEditChar(parseInt($(this).data('char-idx')));
    });
    $app.on('click', '.ni-char-save-btn', async function() {
        await niSaveChar(parseInt($(this).data('char-idx')));
    });
    $app.on('click', '#ni-char-auto-sleep-btn', function() {
        const cfg = extension_settings[EXT_NAME] || {};
        cfg.charAutoSleepEnabled = !niCharAutoSleepEnabled();
        cfg._charAutoSleepInitialized = true;
        extension_settings[EXT_NAME] = cfg;
        niSyncCharAutoSleepUI();
        saveSettingsDebounced();
    });
    // 单个角色开关
    $app.on('click', '.ni-char-chk', function() {
        const i = parseInt($(this).data('char-idx'));
        if (!S.characters[i]) return;
        if (niIsUserSubReplaceSelectedChar(i)) {
            globalThis.toastr?.info('该角色已由当前聊天的“用户代入角色”替换，原角色人设保持关闭。');
            renderCharacters();
            return;
        }
        const nowOn = !$(this).hasClass('ni-char-chk-on');
        S.characters[i].enabled = nowOn;
        niClearCharAutoSleep(S.characters[i]);
        $(this).toggleClass('ni-char-chk-on', nowOn);
        q(`#ni-cc-${i}`)?.classList.toggle('ni-char-disabled', !nowOn);
        niSaveSettings();
        renderCharacters();
    });
    // 原始人设眼睛
    $app.on('click', '.ni-char-eye-raw', function() {
        const i = parseInt($(this).data('char-idx'));
        if (!S.characters[i]) return;
        S.characters[i].showRaw = S.characters[i].showRaw === false ? true : false;
        niSaveSettings();
        renderCharacters();
    });
    // AI人设眼睛
    $app.on('click', '.ni-char-eye-ai, .ni-char-eye-ai-r', async function() {
        const i = parseInt($(this).data('char-idx'));
        if (!S.characters[i]) return;
        await niSetCharAiShowEnabled(i, !niGetCharAiShowEnabled(i));
        niSaveSettings();
        renderCharacters();
    });
    // 全开 / 全关：作用于「当前筛选出来的角色」（分类 + 搜索词），不再固定整个分类
    $app.on('click', '#ni-char-enable-all, #ni-char-enable-all-simple', () => {
        window.niApplyCharsEnabledToFiltered?.(true);
    });
    $app.on('click', '#ni-char-disable-all, #ni-char-disable-all-simple', () => {
        window.niApplyCharsEnabledToFiltered?.(false);
    });
    // 阶段抽屉：触发按钮开关
    $app.on('click', '#ni-drawer-trigger', function(e) {
        e.stopPropagation();
        const panel = q('#ni-drawer-panel');
        const trigger = q('#ni-drawer-trigger');
        if (!panel) return;
        const isOpen = panel.classList.toggle('open');
        trigger.classList.toggle('open', isOpen);
        if (isOpen) niRenderStageDrawer();
        else q('#ni-drawer-list')?.replaceChildren();
    });
    // 阶段抽屉：点击外部关闭
    $(document).on('click.ni-drawer', function(e) {
        const panel = q('#ni-drawer-panel');
        if (!panel || !panel.classList.contains('open')) return;
        const drawer = q('#ni-stage-drawer');
        if (drawer && !drawer.contains(e.target)) {
            panel.classList.remove('open');
            q('#ni-drawer-trigger')?.classList.remove('open');
            q('#ni-drawer-list')?.replaceChildren();
        }
    });
    // 阶段抽屉：全选
    // 阶段抽屉：显示/隐藏空阶段
    $app.on('click', '#ni-drawer-toggle-empty', function(e) {
        e.preventDefault();
        e.stopPropagation();
        niToggleShowEmptyStages();
        niRenderStageDrawer();
    });
    $app.on('click', '#ni-drawer-all', function(e) {
        e.preventDefault();
        e.stopPropagation();
        niToggleAllStageChars(true);
    });
    // 阶段抽屉：全不选
    $app.on('click', '#ni-drawer-none', function(e) {
        e.preventDefault();
        e.stopPropagation();
        niToggleAllStageChars(false);
    });
    // 阶段抽屉：单个阶段 checkbox
    $app.on('change', '.ni-drawer-item input[type=checkbox]', function(e) {
        e.stopPropagation();
        const idx = parseInt($(this).data('drawer-stage'));
        if (!isNaN(idx)) {
            niToggleCharsByStage(idx, this.checked);
            niUpdateStageDrawerNote();  // 只更新文字，不重建列表
        }
    });
    // 阶段抽屉：点击 item 行触发
    $app.on('click', '.ni-drawer-item', function(e) {
        e.stopPropagation();
        // checkbox 和 label 内部点击均交由原生行为 + change 事件处理，不重复处理
        if (e.target.type === 'checkbox' || e.target.closest('label')) return;
        const cb = this.querySelector('input[type=checkbox]');
        if (!cb) return;
        if (cb.disabled) return;
        cb.checked = !cb.checked;
        // 手动触发 change 事件，统一走 change 分支
        $(cb).trigger('change');
    });
    $app.on('click', '#ni-stage-enable-all', () => {
        niSetAllStagesEnabled(true);
    });
    $app.on('click', '#ni-stage-disable-all', () => {
        niSetAllStagesEnabled(false);
    });
    $app.on('change', '#ni-stage-page-size', function() {
        niSetStagePageSize(this.value);
    });
    $app.on('change', '#ni-stage-page-current', function() {
        niSetStagePage(this.value);
    });
    $app.on('keydown', '#ni-stage-page-size, #ni-stage-page-current', function(e) {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (this.id === 'ni-stage-page-size') niSetStagePageSize(this.value);
        else niSetStagePage(this.value);
    });
    $app.on('click', '#ni-stage-page-prev', () => niChangeStagePage(-1));
    $app.on('click', '#ni-stage-page-next', () => niChangeStagePage(1));
    $app.on('click', '.ni-stg-chk', function() {
        niToggleStage(parseInt($(this).data('stage-idx')), { source: 'manual' });
    });
    $app.on('click', '.ni-stage-expand-btn', function() {
        niToggleStageBody(parseInt($(this).data('stage-idx')));
    });
    $app.on('click', '.ni-stage-save-btn', function() {
        niSaveStage(parseInt($(this).data('stage-idx')));
    });
    $app.on('click', '.ni-stage-cancel-btn', function() {
        niCancelStageEdit(parseInt($(this).data('stage-idx')));
    });
    $app.on('click', '.ni-node-pill', function() {
        const plotType = $(this).data('plot-type');
        const stageIdx = parseInt($(this).data('stage-idx'));
        const container = q(`#ni-pin-${stageIdx}`);
        // If already expanded for this type → collapse; otherwise expand
        if (container && container.style.display !== 'none' && container.dataset.activeType === plotType) {
            container.style.display = 'none';
            container.dataset.activeType = '';
            $(this).removeClass('ni-pill-active');
        } else {
            // Render inline node list（屏蔽多选模式下会带勾选框，见 niRenderPinList）
            niRenderPinList(stageIdx, plotType);
            if (container && container.style.display === 'none') return;
            // Highlight active pill, unhighlight others in same stage
            $(this).closest('.ni-stage-node-pills').find('.ni-node-pill').removeClass('ni-pill-active');
            $(this).addClass('ni-pill-active');
        }
    });
    // ── 召回屏蔽：一键屏蔽 / 一键解除屏蔽 / 多选节点 ──────────────
    $app.on('click', '[data-block-action]', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const action = String($(this).data('block-action') || '');
        const stageIdx = parseInt($(this).data('stage-idx'));
        if (!Number.isFinite(stageIdx) || stageIdx <= 0) return;
        if (action === 'toggle-multi') {
            niToggleBlockMode(stageIdx);
            $(this).closest('.ni-stage-node-pills')?.find('.ni-node-pill').removeClass('ni-pill-active');
            return;
        }
        niApplyBlockAction(action, stageIdx);
        niUpdateStageInjSummary();
    });
    $app.on('change', '.ni-pin-block-chk', function(e) {
        e.stopPropagation();
    });
    // ── 召回屏蔽·全局：一键屏蔽之前阶段 / 多选阶段 ──────────────
    $app.on('click', '[data-stage-block-action]', function(e) {
        e.preventDefault();
        e.stopPropagation();
        niApplyStageBlockAction(String($(this).data('stage-block-action') || ''));
        niUpdateStageInjSummary();
    });
    $app.on('change', '.ni-stg-block-chk', function(e) {
        e.stopPropagation();
        // 勾选状态以 DOM 为准，这里只刷新工具条上的计数与按钮可用性。
        niRefreshStageBlockToolbar();
    });
    $app.on('click', '.ni-stg-block-chk', function(e) {
        e.stopPropagation();
    });
    $app.on('click', '.ni-pin-block-chk', function(e) {
        e.stopPropagation();
    });
    $app.on('click', '.ni-pin-row', function() {
        // 多选节点模式下点整行就是勾选/取消勾选，不再跳转到节点详情。
        const chk = $(this).find('.ni-pin-block-chk').get(0);
        if (chk) { chk.checked = !chk.checked; return; }
        const plotType = $(this).data('plot-type');
        const stageIdx = parseInt($(this).data('stage-idx'));
        const itemIdx = parseInt($(this).data('item-idx'));
        const nodeId = $(this).data('node-id');
        niGoPlot(plotType, stageIdx, itemIdx, nodeId);
    });
    $app.on('click', '.ni-sp-node-row', function() {
        niToggleChunkInSlot(parseInt($(this).data('slot-id')), parseInt($(this).data('chunk-idx')));
    });
    $app.on('click', '.ni-slot-toggle', function(e) {
        if ($(e.target).closest('.ni-slot-del-btn').length) return;
        const sid = String($(this).data('slot-id'));
        if (!window._slotOpenStates) window._slotOpenStates = {};
        window._slotOpenStates[sid] = !window._slotOpenStates[sid];
        niRenderStageSlots();
    });
    $app.on('click', '.ni-slot-del-btn', function(e) {
        e.stopPropagation();
        niRemoveStageSlot(parseInt($(this).data('slot-id')));
    });
    $app.on('change', '.ni-slot-name-input', function() {
        niSlotRename(parseInt($(this).data('slot-id')), $(this).val());
    });
    // Fix③: 未分配节点区域折叠切换
    $app.on('click', '#ni-unassigned-head', function() {
        window._unassignedOpen = !window._unassignedOpen;
        niRenderStageSlots();
    });

    // 加载设置
    niLoadSettings();
    niSyncTopbarIconVisibility();
    niEnsureExtensionsMenuTopbarToggle();
    niRenderWorldSettings();
    // 设置 Tab 事件绑定
    // 插件总开关
    $app.on('change', '#ni-plugin-chk', () => niTogglePlugin());
    $app.on('change', '#ni-autosave-chk', function() {
        niAutosave.setEnabled(this.checked);
    });

    // 外观配色
    $app.on('click', '#ni-theme-toggle-head', () => niThemeEditor.togglePanel());
    $app.on('change', '#ni-theme-preset', function() {
        niThemeEditor.setPreset(this.value);
    });
    $app.on('input change', '.ni-theme-color-input', function() {
        niThemeEditor.setColor(this.dataset.themeColor, this.value);
    });
    $app.on('input', '.ni-theme-code', function() {
        niThemeEditor.setColorFromText(this.dataset.themeColorCode, this.value);
    });
    $app.on('blur', '.ni-theme-code', function() {
        niThemeEditor.restoreColorText(this.dataset.themeColorCode);
    });
    $app.on('change', '#ni-theme-surface-follow', function() {
        niThemeEditor.setSurfaceFollow(this.checked);
    });
    $app.on('change', '#ni-theme-borderless', function() {
        niThemeEditor.setBorderless(this.checked);
    });
    $app.on('change', '#ni-theme-cardless', function() {
        niThemeEditor.setCardless(this.checked);
    });
    $app.on('change', '#ni-theme-statusbar-follow', function() {
        niThemeEditor.setStatusbarFollow(this.checked);
    });
    $app.on('change', '#ni-theme-icon-replace', function() {
        niThemeEditor.setIconReplace(this.checked);
    });
    $app.on('click', '#ni-theme-import', () => q('#ni-theme-import-file')?.click());
    $app.on('change', '#ni-theme-import-file', function() {
        niThemeEditor.importPresetFile(this.files?.[0]);
        this.value = '';
    });
    $app.on('click', '#ni-theme-export', () => niThemeEditor.exportPreset());
    $app.on('click', '#ni-theme-delete', () => niThemeEditor.deletePreset());
    $app.on('click', '#ni-theme-new', () => niThemeEditor.newPreset());
    $app.on('click', '#ni-theme-save', () => niThemeEditor.savePreset());

    // 全局提示词面板
    $app.on('click', '#ni-global-prompt-btn', () => niToggleGlobalPrompt());
    $app.on('change', '#ni-global-preset-name', function() {
        extension_settings[EXT_NAME].globalPromptPresetName = this.value;
        niSaveSettings();
        niSyncGlobalPromptSourceUI();
    });
    $app.on('focus', '#ni-global-preset-name', () => niSyncGlobalPromptSourceUI());
    $app.on('click', '#ni-global-preset-refresh', () => {
        niSyncGlobalPromptSourceUI();
        niCleanRequestView.invalidatePreview();
    });
    $app.on('change', '#ni-global-source-tavern, #ni-global-source-builtin, #ni-global-source-none', function() {
        if (!this.checked) {
            this.checked = true;
            return;
        }
        if (!extension_settings[EXT_NAME]) extension_settings[EXT_NAME] = {};
        extension_settings[EXT_NAME].globalPromptSource =
            this.id === 'ni-global-source-tavern' ? 'tavern' :
            this.id === 'ni-global-source-none' ? 'none' :
            'builtin';
        niSyncGlobalPromptSourceUI(extension_settings[EXT_NAME]);
        niSaveSettings();
    });
    $app.on('input', '#ni-global-pt-content', () => {
        if (!extension_settings[EXT_NAME]) extension_settings[EXT_NAME] = {};
        extension_settings[EXT_NAME].globalPrompt = q('#ni-global-pt-content')?.value ?? GLOBAL_PROMPT;
        niSaveSettings();
    });
    $app.on('input', '#ni-global-tail-pt-content', () => {
        if (!extension_settings[EXT_NAME]) extension_settings[EXT_NAME] = {};
        extension_settings[EXT_NAME].globalTailPrompt = q('#ni-global-tail-pt-content')?.value ?? GLOBAL_TAIL_PROMPT;
        niSaveSettings();
    });
    $app.on('click', '#ni-global-pt-reset', () => {
        const el = q('#ni-global-pt-content');
        if (el) {
            el.value = GLOBAL_PROMPT;
            if (!extension_settings[EXT_NAME]) extension_settings[EXT_NAME] = {};
            extension_settings[EXT_NAME].globalPrompt = GLOBAL_PROMPT;
            niSaveSettings();
        }
    });
    $app.on('click', '#ni-global-tail-pt-reset', () => {
        const el = q('#ni-global-tail-pt-content');
        if (el) {
            el.value = GLOBAL_TAIL_PROMPT;
            if (!extension_settings[EXT_NAME]) extension_settings[EXT_NAME] = {};
            extension_settings[EXT_NAME].globalTailPrompt = GLOBAL_TAIL_PROMPT;
            niSaveSettings();
        }
    });

    // 小说库 — 保存快照面板
    $app.on('click', '#ni-lib-save-btn', () => {
        const panel = q('#ni-lib-save-panel');
        if (panel) panel.style.display = panel.style.display === 'block' ? 'none' : 'block';
    });
    $app.on('click', '#ni-lib-save-cancel', () => {
        const panel = q('#ni-lib-save-panel');
        if (panel) panel.style.display = 'none';
    });
    $app.on('click', '#ni-lib-save-confirm', () => {
        const name = q('#ni-lib-save-name')?.value?.trim();
        if (!name) { alert('请输入快照名称'); return; }
        niSaveNovelSnapshot(name);
        const panel = q('#ni-lib-save-panel');
        if (panel) panel.style.display = 'none';
        q('#ni-lib-save-name') && (q('#ni-lib-save-name').value = '');
    });
    // 小说库 — 加载/删除
    $app.on('click', '.ni-lib-load-btn', function() {
        niLoadNovelSnapshot(parseInt($(this).data('lib-idx')));
    });
    $app.on('click', '.ni-lib-del-btn', async function() {
        await niDeleteNovelSnapshot(parseInt($(this).data('lib-idx')));
    });
    $app.on('click', '.ni-lib-update-btn', function() {
        niUpdateNovelSnapshot(parseInt($(this).data('lib-idx')));
    });
    $app.on('click', '.ni-lib-rename-btn', function() {
        niRenameNovelSnapshot(parseInt($(this).data('lib-idx')));
    });
    $app.on('change', '#ni-lib-page-size', function() {
        niSetNovelLibraryPageSize(this.value);
    });
    $app.on('change', '#ni-lib-page-current', function() {
        niSetNovelLibraryPage(this.value);
    });
    // 小说库搜索（按快照名，防抖 160ms）
    let _niLibSearchTimer = 0;
    function niSyncLibSearchClear(hasText) {
        const btn = q('#ni-lib-search-clear');
        if (btn) btn.hidden = !hasText;
    }
    $app.on('input', '#ni-lib-search', function() {
        const value = String(this.value || '');
        niSyncLibSearchClear(!!value);
        if (_niLibSearchTimer) clearTimeout(_niLibSearchTimer);
        _niLibSearchTimer = setTimeout(() => {
            _niLibSearchTimer = 0;
            niSetNovelLibraryQuery(value);
        }, 160);
    });
    $app.on('keydown', '#ni-lib-search', function(e) {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        this.value = '';
        niSyncLibSearchClear(false);
        if (_niLibSearchTimer) { clearTimeout(_niLibSearchTimer); _niLibSearchTimer = 0; }
        niSetNovelLibraryQuery('');
    });
    $app.on('click', '#ni-lib-search-clear', function(e) {
        e.preventDefault();
        const input = q('#ni-lib-search');
        if (input) input.value = '';
        niSyncLibSearchClear(false);
        if (_niLibSearchTimer) { clearTimeout(_niLibSearchTimer); _niLibSearchTimer = 0; }
        niSetNovelLibraryQuery('');
        input?.focus();
    });
    $app.on('keydown', '#ni-lib-page-size, #ni-lib-page-current', function(e) {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (this.id === 'ni-lib-page-size') niSetNovelLibraryPageSize(this.value);
        else niSetNovelLibraryPage(this.value);
    });
    $app.on('click', '#ni-lib-page-prev', () => niChangeNovelLibraryPage(-1));
    $app.on('click', '#ni-lib-page-next', () => niChangeNovelLibraryPage(1));

    // 导入/导出
    $app.on('click', '#ni-export-btn', () => niExportData());
    $app.on('click', '#ni-import-btn', () => q('#ni-import-fi')?.click());
    $app.on('change', '#ni-import-fi', function() {
        const f = this.files?.[0];
        if (f) { niImportData(f); this.value = ''; }
    });

    // 清除缓存
    $app.on('click', '#ni-clear-vec-btn', () => niClearVecCache());
    $app.on('click', '#ni-clear-all-btn', () => niClearAllData());

    // ── 极简 UI 分段切换 + 折叠胶囊 + 原著还原增强交互 ──
    $app.on('click', '.ni-seg[data-ni-seg-group] .ni-seg-btn', function() {
        const $btn = jQuery(this);
        const seg = $btn.attr('data-ni-seg');
        const $bar = $btn.closest('.ni-seg[data-ni-seg-group]');
        const $page = $bar.closest('.ni-page');
        $bar.find('.ni-seg-btn').removeClass('on').attr('aria-selected', 'false');
        $btn.addClass('on').attr('aria-selected', 'true');
        $page.find('> [data-ni-seg-pane]').each(function() {
            const match = jQuery(this).attr('data-ni-seg-pane') === seg;
            this.hidden = !match;
        });
        niRefreshFidelityUI();
    });

    // 阶段页「注入策略」内部 3 段式切换（每次只展开 2 张卡，高度立减 65%）
    $app.on('click', '.ni-seg[data-ni-inj-tab-group] .ni-seg-btn', function() {
        const $btn = jQuery(this);
        const tab = $btn.attr('data-ni-inj-tab');
        const $bar = $btn.closest('.ni-seg[data-ni-inj-tab-group]');
        const $body = $bar.closest('#ni-stage-inj-body');
        $bar.find('.ni-seg-btn').removeClass('on').attr('aria-selected', 'false');
        $btn.addClass('on').attr('aria-selected', 'true');
        $body.find('[data-ni-inj-pane]').each(function() {
            this.hidden = jQuery(this).attr('data-ni-inj-pane') !== tab;
        });
    });

    function niBindCapsuleToggle(toggleSel, bodySel, onOpen = null) {
        $app.on('click', toggleSel, function() {
            const body = q(bodySel);
            if (!body) return;
            const nextOpen = body.hidden;
            body.hidden = !nextOpen;
            this.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
            this.classList.toggle('open', nextOpen);
            if (nextOpen && typeof onOpen === 'function') onOpen();
        });
    }
    niBindCapsuleToggle('#ni-user-sub-toggle', '#ni-user-sub-body');
    niBindCapsuleToggle('#ni-relgraph-toggle', '#ni-relgraph-body', () => niRenderRelGraphPreview());
    niBindCapsuleToggle('#ni-foreshadow-toggle', '#ni-foreshadow-body', () => niRenderForeshadowList());
    niBindCapsuleToggle('#ni-prequel-toggle', '#ni-prequel-body');

    // 穿书 5 提示词下拉切换
    $app.on('change', '#ni-tb-prompt-sel', function() {
        const active = String(this.value || 'advance');
        $app.find('[data-tb-pt-panel]').each(function() {
            this.hidden = jQuery(this).attr('data-tb-pt-panel') !== active;
        });
    });

    // 黄金预算档位切换
    $app.on('click', '[data-ni-budget-preset]', function() {
        const presetId = String(jQuery(this).attr('data-ni-budget-preset') || 'custom');
        const cfg = extension_settings[EXT_NAME];
        const patch = niApplyBudgetPreset(cfg, presetId);
        Object.assign(cfg, patch);
        if (presetId !== 'custom') {
            sv('#ni-vec-inj-max-tokens', cfg.vecInjMaxTokens);
            sv('#ni-recall-topk', cfg.recallTopK);
            sv('#ni-vec-history-topk', cfg.vecHistoryTopK);
            sv('#ni-plot-inj-max-tokens', cfg.plotInjMaxTokens);
            sv('#ni-future-nodes', cfg.futurePlotNodes);
        }
        niSaveSettings();
        niRefreshFidelityUI(cfg);
        const label = NI_BUDGET_PRESETS[presetId]?.label || '自定义';
        toastr?.success?.(`已切换预算档位：${label}`);
    });

    // 原著还原增强开关与手写文本框落盘
    $app.on('change', '#ni-fid-foreshadow-chk, #ni-fid-voice-chk, #ni-fid-relgraph-chk, #ni-fid-pivot-prose-chk, #ni-future-signpost-chk', () => {
        niSaveSettings();
        niRefreshFidelityUI();
    });
    $app.on('change blur', '#ni-prequel-title, #ni-prequel-text, #ni-relgraph-custom', () => {
        niSaveSettings();
        niRefreshFidelityUI();
    });

    // 前作遗产包操作：蒸馏导出 / AI起草 / 导入 / 清空
    $app.on('click', '#ni-prequel-btn-distill', () => {
        const title = q('#ni-prequel-title')?.value?.trim() || S.novelKey || '前作';
        const pack = niDistillPrequelPackFromState(S, title);
        const jsonText = JSON.stringify(pack, null, 2);
        const ta = q('#ni-prequel-text');
        if (ta) ta.value = jsonText;
        const cfg = extension_settings[EXT_NAME];
        cfg.prequelTitle = pack.title || title;
        cfg.prequelText = jsonText;
        niSaveSettings();
        niRefreshFidelityUI(cfg);
        try {
            const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `${(pack.title || 'prequel').replace(/[\\/:*?"<>|]/g, '_')}.ni-prequel.json`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1500);
        } catch (_) {}
        toastr?.success?.('已将当前小说蒸馏为前作遗产包并导出 JSON');
    });

    $app.on('click', '#ni-prequel-btn-ai', async function() {
        const btn = this;
        const title = q('#ni-prequel-title')?.value?.trim() || '';
        const outline = q('#ni-prequel-text')?.value?.trim() || '';
        if (!title && !outline) {
            toastr?.info?.('请先输入前作书名，或在下方粘贴大纲/百科简介');
            return;
        }
        btn.disabled = true;
        try {
            const promptText = niBuildPrequelDraftPrompt(title || '前作', outline);
            const raw = await callApiSeq([
                { role: 'system', content: '你是原著前史提炼助手，请严格输出要求的前作遗产 JSON。' },
                { role: 'user', content: promptText },
            ], { responseLength: 1400 });
            const normalized = niNormalizePrequelPack(raw);
            const outText = normalized ? JSON.stringify(normalized, null, 2) : String(raw || '').trim();
            const ta = q('#ni-prequel-text');
            if (ta) ta.value = outText;
            const cfg = extension_settings[EXT_NAME];
            cfg.prequelTitle = normalized?.title || title;
            cfg.prequelText = outText;
            niSaveSettings();
            niRefreshFidelityUI(cfg);
            toastr?.success?.('已生成前作遗产账本，可直接核对微调');
        } catch (e) {
            console.warn('[NI] 生成前作遗产失败:', e);
            toastr?.error?.(`生成前作遗产失败：${e?.message || e}`);
        } finally {
            btn.disabled = false;
        }
    });

    $app.on('click', '#ni-prequel-btn-import', () => q('#ni-prequel-file')?.click());
    $app.on('change', '#ni-prequel-file', async function() {
        const f = this.files?.[0];
        this.value = '';
        if (!f) return;
        try {
            const raw = await f.text();
            const pack = niNormalizePrequelPack(raw);
            const titleEl = q('#ni-prequel-title');
            if (titleEl && pack?.title) titleEl.value = pack.title;
            const ta = q('#ni-prequel-text');
            if (ta) ta.value = pack ? JSON.stringify(pack, null, 2) : raw;
            niSaveSettings();
            niRefreshFidelityUI();
            toastr?.success?.(`已导入前作遗产「${pack?.title || f.name}」`);
        } catch (e) {
            toastr?.error?.(`导入失败：${e?.message || e}`);
        }
    });

    $app.on('click', '#ni-prequel-btn-clear', () => {
        const titleEl = q('#ni-prequel-title');
        const ta = q('#ni-prequel-text');
        if (titleEl) titleEl.value = '';
        if (ta) ta.value = '';
        niSaveSettings();
        niRefreshFidelityUI();
        toastr?.info?.('已清空前作遗产');
    });

    // ── 文风模块 ──
    // 设置面板开关
    $app.on('click', '#ni-style-cfg-btn', () => {
        niTogglePanel('ni-style-cfg-panel', 'ni-style-cfg-btn');
        // 打开时填充段落下拉
        if (q('#ni-style-cfg-panel')?.classList.contains('on')) niStylePopulateChunkSel();
    });
    // 提示词面板开关
    $app.on('click', '#ni-style-prompt-btn', () => {
        niTogglePanel('ni-style-pb', 'ni-style-prompt-btn');
    });
    // 提示词重置
    $app.on('click', '#ni-style-pt-reset', () => {
        const el = q('#ni-style-pt-content');
        if (el) el.value = STYLE_PROMPT;
        niSaveSettings();
    });
    // 模式切换
    $app.on('change', '#ni-style-mode', () => {
        niStyleSyncMode();
        niSaveSettings();
    });
    // 采样参数变更 → 保存
    $app.on('change', '#ni-style-sample-len, #ni-style-chunk-sel', () => niSaveSettings());
    // 结果手动编辑 → 同步到 S.styleGuide
    $app.on('input', '#ni-style-result', function() {
        S.styleGuide = this.value;
    });
    $app.on('blur', '#ni-style-result', async function() {
        S.styleGuide = this.value;
        niSaveSettings();
        if (S.novelKey) await niServerSaveHeavy(S.novelKey, S.heavyFileKey);
    });
    // 结果区收起/展开
    $app.on('click', '#ni-style-result-toggle', () => {
        const body = q('#ni-style-result-body');
        const btn  = q('#ni-style-result-toggle i:last-child');
        if (!body) return;
        const isOpen = body.style.display !== 'none';
        body.style.display = isOpen ? 'none' : 'block';
        if (btn) btn.className = isOpen ? 'ti ti-chevron-down' : 'ti ti-chevron-up';
    });
    // 生成文风按钮
    $app.on('click', '#ni-btn-style', () => niGenerateStyle());

    // 切换到设置页时刷新小说库和缓存信息
    $app.on('click', '.ni-nav-btn[data-page="settings"]', () => {
        niRenderNovelLibrary({ force: true });

    });

    // 恢复 UI 状态
    if (canUseDerivedModules(S)) {
        // 恢复文件状态显示
        if (S.chunkStatus.length) {
            q('#ni-chunk-info').style.display = 'block';
            q('#ni-st-chunks').textContent = S.chunkStatus.length;
            renderChunkList();
        }
        renderPlots();
        renderCharacters();
        buildStages();
        setBtn('#ni-btn-vec', false);
        if (S.vecDone) {
            setBtn('#ni-btn-vec', false, '<i class="ti ti-check"></i>向量化完成');
        }
        niStylePopulateChunkSel();
        niSyncCleanButtonState();
    }

    // 监听酒馆事件：发消息前注入上下文
    // 回调必须自己接住异常：注入链任何一段抛错都不能让整轮注入静默消失（历史上 char 段引用了不存在的
    // 变量，导致 ③人设/④世界/偏差/文风 四段每轮全部失效且界面毫无提示）。
    eventSource.on(event_types.CHAT_COMPLETION_PROMPT_READY, (eventData) => {
        const p = onPromptReady(eventData);
        if (p && typeof p.catch === 'function') {
            return p.catch(e => {
                console.error('[NI] 上下文注入失败:', e);
                try { niLogIssue('上下文注入', e?.message || String(e)); } catch { /* 忽略日志本身的问题 */ }
            });
        }
        return p;
    });
    eventSource.makeLast?.(event_types.CHAT_COMPLETION_PROMPT_READY, niFinalUserSubPromptRewrite);
    eventSource.makeLast?.(event_types.MESSAGE_RECEIVED, niPostprocessUserSubMessage);
    niBindDeviationAutoUpdateEvents();
    if (event_types.CHAT_CHANGED) {
        eventSource.on(event_types.CHAT_CHANGED, () => {
            _niDetachedUserSubConfig = null;
            niLoadPlotPagesFromChat();
            niLoadStagePageFromChat();
            niRefreshUserSubDependents({ rerenderUserSub: true });
            setTimeout(() => {
                niLoadPlotPagesFromChat({ render: true });
                niLoadStagePageFromChat({ render: true });
                niRefreshUserSubDependents({ rerenderUserSub: true });
            }, 350);
        });
    }
    niResetDevAutoCounter();
    setTimeout(() => {
        niStartDevAutoCatchup().catch(e => console.warn('[NI] 自动偏差分析启动追赶失败:', e));
    }, 800);

    console.log('[NI] 小说注入插件 加载完成');
});

// ============================================================
// 阶段划分面板
// ============================================================

// 面板内临时状态：{ slotId: { label, chunkSet: Set<chunkIdx> } }
// 穿书字段同步已合并回主 niSaveSettings / syncSettingsToUI，保持 window 引用一致。
window.niSaveSettings = niSaveSettings;
window.syncSettingsToUI = syncSettingsToUI;

// ── onPromptReady 补丁：注入穿书开场/推进/持续/沉浸提示词 ─────
// 直接在 CHAT_COMPLETION_PROMPT_READY 上追加一个独立监听
// 注意：此处不再重复 import，而是直接追加到 eventData.chat，
// 与 onPromptReady 内 doInject 的 fallback 逻辑一致，避免双重 import 开销。
jQuery(document).ready(function () {
    if (typeof eventSource !== 'undefined' && typeof event_types !== 'undefined') {
        eventSource.on(event_types.CHAT_COMPLETION_PROMPT_READY, async (eventData) => {
            if (eventData?.dryRun) return;
            if (extension_settings[EXT_NAME]?.pluginEnabled === false) return;
            if (!extension_settings[EXT_NAME]?.transBookMode) return;

            const cfg = extension_settings[EXT_NAME];
            let setExtensionPromptFn = null;
            try {
                const mod = await niLoadScriptModule();
                setExtensionPromptFn = mod.setExtensionPrompt || null;
            } catch (_) {}

            const _inject = (slotKey, content) => {
                content = niApplyUserSubstitution(content);
                if (!content.trim()) {
                    setExtensionPromptFn?.(slotKey, '', 1, 1, true, 0);
                    return;
                }
                if (eventData?.chat && Array.isArray(eventData.chat)) {
                    niInsertIntoEventChat(eventData.chat, content, 1, 1, 0);
                } else if (setExtensionPromptFn) {
                    setExtensionPromptFn(slotKey, content, 1, 1, true, 0);
                }
            };

            const immersionAppend = niTbGetImmersionAppend(cfg);
            const pausedPromptSlots = niResolvePausedTransbookPromptSlots({
                paused: !!S.tbPaused,
                immersionContent: immersionAppend,
            });
            if (pausedPromptSlots) {
                // 暂停开场/推进/持续提示词；沉浸提示只由自己的开关控制。
                _inject(`${EXT_NAME}_tb_advance`, pausedPromptSlots.advanceContent);
                _inject(`${EXT_NAME}_tb_ongoing`, pausedPromptSlots.ongoingContent);
                return;
            }

            // ── 一次性推进/开场提示词 ──────────────────────────
            // 只有当前确实停在首节点时才注入开场提示词。
            // 用户从状态栏/弹窗切到后续节点后，早期未归档节点不能再抢占当前阶段。
            if (!niTbPeekPendingAdvancePrompt()) {
                const nodes = niGetTbNodes();
                if (nodes.length > 0) {
                    niTbReconcileCurrentNode(nodes);
                    if (S.tbCurIdx === 0 && !nodes[0].done) {
                        niTbWriteOpeningPrompt();
                    }
                }
            }

            const pendingAdvancePrompt = niTbConsumePendingAdvancePrompt();
            if (pendingAdvancePrompt) {
                const content = pendingAdvancePrompt + immersionAppend;
                _inject(`${EXT_NAME}_tb_advance`, content);
                // 一次性提示词发出后，本次不再叠加持续提示词，避免重复
                return;
            }

            // ── 持续提示词：每条消息都注入 ───────────────────────
            // 但「当前阶段全量直注」已经把整个阶段的剧情发出去时，持续提示词里的
            // {B_BODY} 就是同一段节点正文，会注入第二次——这时跳过持续提示词。
            if (niTbFullStageInjectionCoversCurrentNode()) {
                // 整阶段直注跳过重复的持续节点提示词，但仍保留独立的沉浸防剧透约束。
                _inject(`${EXT_NAME}_tb_ongoing`, immersionAppend);
                return;
            }
            // 节点必须走归档进度推导（niTbGetInjectionNode）：锚点 tbCurIdx 不随
            // 勾选归档移动，直接按锚点下标取节点会在锚点归档后继续注入已归档内容。
            const nodes = niGetTbNodes();
            const curNode = niTbGetInjectionNode(nodes) || nodes[0];
            if (!curNode) return;

            const ongoingTpl = (cfg.tbOngoingPrompt || TB_DEFAULT_ONGOING_PROMPT).trim();
            const ongoingContent = ongoingTpl
                .replace(/{B_TITLE}/g, curNode.title)
                .replace(/{B_BODY}/g,  curNode.body || '（暂无描述）') + immersionAppend;
            _inject(`${EXT_NAME}_tb_ongoing`, ongoingContent);
        });
        // 注意：CHAT_COMPLETION_PROMPT_READY 的 makeLast 已在初始化里无条件注册过一次
        // （见「监听酒馆事件」那段），这里再 makeLast 会让改写函数对同一轮执行两遍。
    }
});

// ── ST 事件监听：消息渲染后挂载状态栏 ────────────────────────

jQuery(document).ready(function () {
    if (typeof eventSource === 'undefined' || typeof event_types === 'undefined') return;

    // 消息渲染完成后挂载状态栏。
    // 注意：同一条角色消息会先后触发 MESSAGE_RENDERED 与 CHARACTER_MESSAGE_RENDERED，
    // 以前两个事件各排一个 100ms 定时器，状态栏被重建两遍（视图还被重置两次）。
    // 这里合并成一次，只保留最后一个定时器。
    let niStoryBarRenderTimer = 0;
    // ============================================================
    // 自动推进 — 用当前对话模型或插件 API 判断节点是否演完
    // ============================================================
    let _niAutoAdvanceBusy = false;
    let _niAutoAdvanceEligibleTicks = 0;

    // 只取最近若干字对话：判定不需要全文，越靠后越重要。
    function niCollectAutoAdvanceChat(maxChars = 4000) {
        const chatArr = typeof chat !== 'undefined' && Array.isArray(chat) ? chat : [];
        const lines = [];
        let used = 0;
        for (let i = chatArr.length - 1; i >= 0 && used < maxChars; i--) {
            const m = chatArr[i];
            if (!m || m.is_system) continue;
            const text = String(m.mes || '').trim();
            if (!text) continue;
            const who = m.is_user ? (m.name || '用户') : (m.name || '角色');
            let line = `${who}：${text}`;
            if (line.length > 1200) line = `${line.slice(0, 1200)}…`;
            lines.unshift(line);
            used += line.length;
        }
        return lines.join('\n');
    }

    async function niTbMaybeAutoAdvance({ force = false } = {}) {
        if (_niAutoAdvanceBusy) return { skipped: 'busy' };
        _niAutoAdvanceBusy = true;
        try {
            const ctx = window.niTbGetAutoAdvanceContext?.();
            if (!ctx) return { skipped: 'no-context' };
            if (!ctx.enabled) return { skipped: 'disabled' };
            if (ctx.paused) return { skipped: 'paused' };
            if (ctx.judging || ctx.advancing) return { skipped: 'inflight' };
            if (!ctx.curNode || ctx.curNode.done) return { skipped: 'no-current-node' };

            const cfg = extension_settings[EXT_NAME] || {};
            const every = Math.max(1, Math.min(10, Number(cfg.tbAutoAdvanceEvery) || 1));
            _niAutoAdvanceEligibleTicks++;
            // force 是「点徽标手动判一次」，不该被「每 N 条才判」的节流挡掉。
            if (!force && every > 1 && (_niAutoAdvanceEligibleTicks % every) !== 0) {
                return { skipped: 'every', tick: _niAutoAdvanceEligibleTicks };
            }

            const messages = niBuildAdvanceJudgeMessages({
                stageTitle: ctx.stageTitle,
                nodeTitle: ctx.curNode.title || '',
                nodeText: ctx.curNode.body || ctx.curNode.text || '',
                recentChat: niCollectAutoAdvanceChat(),
                deviationSummary: niGetDeviationGuideText({ preferUI: true }).trim(),
                prompt: cfg.tbAutoAdvancePrompt || NI_DEFAULT_ADVANCE_JUDGE_PROMPT,
            });

            window.niTbSetAutoAdvanceJudging?.(true);
            let raw = '';
            const startedAt = Date.now();
            try {
                const advMode = cfg.tbAutoAdvanceModel || 'current';
                if (advMode === 'plugin') {
                    raw = await callCleanApi(messages, {});
                } else if (advMode === 'separate') {
                    // 单独接口：判定走自己的地址/密钥/模型，留空的项沿用清洗配置
                    const advCfg = {
                        ...cfg,
                        cleanUrl: cfg.tbAdvanceUrl || cfg.cleanUrl,
                        cleanKey: cfg.tbAdvanceKey || cfg.cleanKey,
                        cleanModel: cfg.tbAdvanceModel || cfg.cleanModel,
                        cleanStream: true,
                    };
                    raw = await callCleanApi(messages, { prepared: true, requestSettings: advCfg });
                } else {
                    raw = await niGenerateWithTavernMainPreset(messages, { responseLength: 200 });
                }
            } catch (e) {
                // 判定失败不推进、也不弹错：下一轮回复会再判一次。红点里留一条便于排查。
                console.warn('[NI] 自动推进判定失败:', e);
                niLogIssue('自动推进判定', e?.message || String(e));
                return { error: e };
            } finally {
                window.niTbSetAutoAdvanceJudging?.(false);
            }

            const verdict = niParseAdvanceJudgeReply(raw);
            const advance = niDecideAutoAdvance(verdict, Number(cfg.tbAutoAdvanceThreshold));
            console.debug?.('[NI] 自动推进判定', { ms: Date.now() - startedAt, verdict, advance });
            if (!advance) {
                // 以前这里直接 return，什么都不说：用户只能看到「没反应」。
                // 现在把原因算出来，手动判定时直接弹出来，自动判定时记进运行记录。
                const confidence = Number.isFinite(verdict?.confidence) ? verdict.confidence.toFixed(2) : '?';
                const why = verdict?.ok
                    ? `模型判定「还没演完」（置信度 ${confidence}${verdict.reason ? `：${verdict.reason}` : ''}）`
                    : `判定结果无法解析（${verdict?.reason || '未知原因'}）`;
                niLogIssue('自动推进', why);
                return { advance: false, verdict, why };
            }

            const result = await window.niTbAdvanceOneNode?.(ctx.curNode);
            // 节点真的动了：按「节点有动向才推演」的节奏补一次后台推演（不阻塞推进，也不弹错）。
            if (result?.advanced) {
                niRunOffscreenSimulation({ reason: 'node', silent: true }).catch(() => {});
            }
            return { advance: true, verdict, result };
        } finally {
            _niAutoAdvanceBusy = false;
        }
    }

    // 点状态栏「自动」徽标 → 立刻判定一次，并把结论说给用户听。
    window.niTbForceJudge = async () => {
        const ctx = window.niTbGetAutoAdvanceContext?.();
        if (!ctx) {
            toastr?.info?.('先打开「穿书模式」，自动推进才有可判定的节点');
            return;
        }
        if (ctx.paused) {
            toastr?.info?.('穿书推进已暂停，点状态栏「继续」后再判定');
            return;
        }
        if (!ctx.curNode) {
            toastr?.warning?.('当前没有找到可判定的节点');
            return;
        }
        if (ctx.curNode.done) {
            toastr?.info?.(`当前节点「${ctx.curNode.title || '未命名'}」已经完成，点「完成并继续」推进到下一个`);
            return;
        }
        const tick = toastr?.info?.('正在判定当前节点是否演完…', '自动推进', { timeOut: 2000 });
        try {
            const r = await niTbMaybeAutoAdvance({ force: true });
            if (r?.skipped) {
                toastr?.warning?.(`没判定：${r.skipped}`, '自动推进');
            } else if (r?.error) {
                // 具体的请求错误已经记进运行记录，这里只提示去哪看。
                toastr?.error?.('判定请求失败，右上角红点里有原因', '自动推进');
            } else if (r?.advance) {
                // 推进本身会 toast，这里不重复。
            } else if (r?.why) {
                toastr?.info?.(r.why, '自动推进');
            }
        } catch (e) {
            console.warn('[NI] 手动判定失败:', e);
            toastr?.error?.(e?.message || '判定失败', '自动推进');
        } finally {
            if (tick && typeof toastr?.clear === 'function') toastr.clear(tick);
        }
    };

    const onRendered = (messageId) => {
        if (!extension_settings[EXT_NAME]?.transBookMode) return;
        clearTimeout(niStoryBarRenderTimer);
        niStoryBarRenderTimer = setTimeout(() => niTbRenderStoryBar({ resetView: true }), 100);
    };

    eventSource.on(event_types.MESSAGE_RENDERED,            onRendered);
    eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED,  onRendered);

    // 真正生成新消息时解钉预览节点：之后的重挂载才允许自动回正到当前节点
    eventSource.on(event_types.MESSAGE_RECEIVED, () => niTbUnpinView());

    // 自动推进：每条 AI 回复结束后判定一次「当前节点是否演完」。
    // 放在 MESSAGE_RECEIVED 里而不是 RENDERED，因为 RENDERED 会因重绘重复触发。
    eventSource.on(event_types.MESSAGE_RECEIVED, () => {
        if (!extension_settings[EXT_NAME]?.transBookMode) return;
        // 延迟一拍，等消息真正进 chat 数组、也等上面解钉完成。
        setTimeout(() => {
            // MESSAGE_RECEIVED 一般只对 AI 消息触发，但代理/扩展可能复用到用户消息上，再挡一层。
            if (Array.isArray(chat) && chat[chat.length - 1]?.is_user) return;
            niTbMaybeAutoAdvance()
                .catch(e => console.warn('[NI] 自动推进异常:', e))
                // 「每回合都推演」模式：推进判定结束后再补一次后台推演，避免两边同时发请求。
                .finally(() => niMaybeRunOffscreenAlways());
        }, 300);
    });
    eventSource.on(event_types.MESSAGE_SENT,     () => niTbUnpinView());

    // 切换对话：重置状态，重新加载
    eventSource.on(event_types.CHAT_CHANGED, () => {
        // 换对话后「每 N 条判一次」的计数要从零开始，否则可能正好卡在余数上不判。
        _niAutoAdvanceEligibleTicks = 0;
        document.getElementById('ni-storybar')?.remove();
        niTbResetPromptRuntimeState();
        niTbLoadState();
        niTbSyncPauseUI();
        niRefreshUserSubDependents({ rerenderUserSub: true });
        // 短暂延迟等对话 DOM 就绪
        setTimeout(() => niTbRenderStoryBar(), 300);
    });

    // 剧情页打开时初始化穿书模式 UI；保留设置页触发兼容旧布局
    const $app = typeof $ !== 'undefined' ? $(document.getElementById('ni-app') || document) : null;
    if ($app) {
        $app.on('click', '.ni-nav-btn[data-page="plot"], .ni-nav-btn[data-page="settings"]', () => {
            setTimeout(() => niTbInitSettingsUI(), 50);
        });
    }
    setTimeout(() => niTbInitSettingsUI(), 100);

    // niConfirmStageMap 后刷新状态栏
    const _origConfirm = window.niConfirmStageMap;
    if (typeof _origConfirm === 'function') {
        window.niConfirmStageMap = function () {
            _origConfirm.apply(this, arguments);
            setTimeout(() => niTbRenderStoryBar(), 200);
        };
    }

    // 初次加载：如果已有对话且穿书模式开启，挂载状态栏
    niTbLoadState();
    setTimeout(() => niTbRenderStoryBar(), 500);

});

console.log('[NI-TB] 穿书模式模块已加载');

// ══════════════════════════════════════════════════════════════
// 穿书弹窗控制逻辑
// ══════════════════════════════════════════════════════════════
(function niPopupInit() {
    'use strict';

    // ── 工具函数 ──
    // 注意：bootstrap 后 FAB/popup 已移到父页面 document，所以优先在父页面查找
    function q(id) {
        // _niPopDoc 在 bootstrap 后才赋值，这里做兼容处理
        const parentDoc = (typeof _niPopDoc !== 'undefined') ? _niPopDoc : document;
        return parentDoc.getElementById(id) || document.getElementById(id);
    }
    function niPopEsc(s) { return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

    // ── 条形码 ──
    function niPopBuildBarcode() {
        const bc = q('ni-pop-barcode');
        if (!bc || bc.children.length) return;
        [2,1,3,1,2,4,1,2,3,1,4,2,1,3,2,1,4,1,2,3].forEach(w => {
            const s = document.createElement('span');
            s.style.cssText = 'width:' + w + 'px;height:32px';
            bc.appendChild(s);
        });
    }

    // ── 状态 ──
    let _popOpen = false;
    let _popInferring = false;
    let _popInferExp = true;
    let _popStageOpen = false;
    let _popCurIdx = 0;   // 当前节点索引
    let _popStagePage = 1;
    let _popNodePage = 1;
    const NI_POP_NODE_PAGE_SIZE = NI_STAGE_PAGE_SIZE_DEFAULT;

    function niPopGetStagePageSize() {
        const cfg = extension_settings[EXT_NAME] || {};
        return niNormalizeStagePageSize(cfg.transBookStagePageSize, DEFAULT_SETTINGS.transBookStagePageSize || NI_TRANSBOOK_STAGE_PAGE_SIZE);
    }

    function niPopGetNodePageSize() {
        const cfg = extension_settings[EXT_NAME] || {};
        return niNormalizeStagePageSize(cfg.transBookNodePageSize, DEFAULT_SETTINGS.transBookNodePageSize || NI_POP_NODE_PAGE_SIZE);
    }

    function niPopSetStagePageSize(value) {
        const cfg = extension_settings[EXT_NAME] || (extension_settings[EXT_NAME] = {});
        cfg.transBookStagePageSize = niNormalizeStagePageSize(value, cfg.transBookStagePageSize || DEFAULT_SETTINGS.transBookStagePageSize || NI_TRANSBOOK_STAGE_PAGE_SIZE);
        _popStagePage = 1;
        saveSettingsDebounced();
        const latest = niPopGetState();
        const view = niPopGetStageView(latest.nodes, latest.viewIdx);
        niPopBuildStages(latest.stages, view.stageIdx);
        return cfg.transBookStagePageSize;
    }

    function niPopSetNodePageSize(value) {
        const cfg = extension_settings[EXT_NAME] || (extension_settings[EXT_NAME] = {});
        cfg.transBookNodePageSize = niNormalizeStagePageSize(value, cfg.transBookNodePageSize || DEFAULT_SETTINGS.transBookNodePageSize || NI_POP_NODE_PAGE_SIZE);
        _popNodePage = 1;
        saveSettingsDebounced();
        const latest = niPopGetState();
        const view = niPopGetStageView(latest.nodes, latest.viewIdx);
        niPopBuildNodes(view.nodes, latest.viewIdx, { alignActive: false });
        return cfg.transBookNodePageSize;
    }

    // ── 从主插件数据拉取节点/阶段信息 ──
    function niPopGetState() {
        // 优先通过主模块暴露的函数读取
        if (typeof window.niCreateTbSnapshot === 'function') {
            const snapshot = window.niCreateTbSnapshot();
            const nodes  = snapshot?.nodes || [];
            const stages = snapshot?.stages || [];
            const S      = window._niS;
            const curIdx = (S && typeof S.tbCurIdx === 'number') ? S.tbCurIdx : _popCurIdx;
            const viewIdx = (S && typeof S.tbViewIdx === 'number') ? S.tbViewIdx : curIdx;
            return { nodes, stages, curIdx, viewIdx };
        }
        if (typeof window.niGetTbNodes === 'function' && typeof window.niGetTbStages === 'function') {
            const nodes  = window.niGetTbNodes();
            const stages = window.niGetTbStages(nodes);
            const S      = window._niS;
            const curIdx = (S && typeof S.tbCurIdx === 'number') ? S.tbCurIdx : _popCurIdx;
            const viewIdx = (S && typeof S.tbViewIdx === 'number') ? S.tbViewIdx : curIdx;
            return { nodes, stages, curIdx, viewIdx };
        }
        // fallback：旧路径
        const cfg = (typeof extension_settings !== 'undefined' && typeof EXT_NAME !== 'undefined')
            ? extension_settings[EXT_NAME] : null;
        const nodes  = (cfg && Array.isArray(cfg.tbNodes))  ? cfg.tbNodes  : [];
        const stages = (cfg && Array.isArray(cfg.tbStages)) ? cfg.tbStages : [];
        const curIdx = (cfg && typeof cfg.tbCurIdx === 'number') ? cfg.tbCurIdx : _popCurIdx;
        return { nodes, stages, curIdx, viewIdx: curIdx };
    }

    function niPopGetStageView(nodes, curIdx) {
        if (typeof window.niTbStageView === 'function') return window.niTbStageView(nodes, curIdx);
        const curNode = nodes[curIdx] || nodes[0];
        if (!curNode) return { nodes: [], curIdx: 0, stageIdx: null };
        const stageNodes = nodes
            .map((nd, idx) => ({ ...nd, _globalIdx: idx }))
            .filter(nd => nd.stageIdx === curNode.stageIdx);
        const localIdx = Math.max(0, stageNodes.findIndex(nd => nd.id === curNode.id));
        return { nodes: stageNodes, curIdx: localIdx, stageIdx: curNode.stageIdx };
    }

    function niPopCommitCurrentIdx(nextIdx, nodes, { archivePrior = false } = {}) {
        if (typeof window.niTbSetCurrentIdx !== 'function') {
            console.error('[NI] 穿书弹窗无法同步当前节点：主状态控制器未就绪');
            return false;
        }
        window.niTbSetCurrentIdx(nextIdx, nodes, { persist: true, archivePrior });
        window.niTbSetViewIdx?.(nextIdx, nodes, { render: true });
        const mainIdx = window._niS?.tbCurIdx;
        _popCurIdx = Number.isFinite(Number(mainIdx)) ? Number(mainIdx) : nextIdx;
        return _popCurIdx === nextIdx;
    }

    // ── 渲染阶段下拉 ──
    function niPopSyncStageValue(stages, curStageIdx) {
        const val = q('ni-pop-stage-val');
        if (!val) return;
        const current = (stages || []).find(stage => stage.enabled !== false && Number(stage.stageIdx) === Number(curStageIdx));
        val.textContent = current?.title || current?.name || (current ? `阶段 ${current.stageIdx}` : '—');
    }

    function niPopBuildStages(stages, curStageIdx, { alignActive = false } = {}) {
        const drop = q('ni-pop-stage-drop');
        if (!drop) return;
        const active = (stages || []).filter(s => s.enabled !== false);
        const pagination = niResolveTransbookStagePagination(active, {
            page: _popStagePage,
            pageSize: niPopGetStagePageSize(),
            activeStageIdx: curStageIdx,
            alignActive,
        });
        _popStagePage = pagination.page;
        const pagerHtml = niBuildListPaginationHtml({
            pagination,
            idPrefix: 'ni-pop-stage-page',
            wrapperClass: 'ni-pop-stage-page',
            sizeInputClass: 'ni-pop-stage-page-size',
            pageInputClass: 'ni-pop-stage-page-current',
            pageButtonClass: 'ni-pop-stage-page-btn',
            sizeAriaLabel: '每页小票阶段数',
            pageAriaLabel: '当前小票阶段页码',
        });
        drop.innerHTML = pagerHtml + pagination.items.map(stage =>
            `<div class="ni-stage-opt${Number(stage.stageIdx) === Number(curStageIdx) ? ' active' : ''}" data-stage-idx="${stage.stageIdx}">
              <span class="ni-sdot"></span>${niPopEsc(stage.title || stage.name || `阶段 ${stage.stageIdx}`)}
            </div>`
        ).join('');
        niPopSyncStageValue(active, curStageIdx);
    }

    // ── 渲染节点列表 ──
    function niPopBuildNodes(nodes, curIdx, { alignActive = false } = {}) {
        const list = q('ni-pop-node-list');
        if (!list) return;
        list.innerHTML = '';
        const activeLocalIdx = Math.max(0, nodes.findIndex(node => (node._globalIdx ?? -1) === curIdx));
        const nodePageSize = niPopGetNodePageSize();
        if (alignActive) _popNodePage = Math.floor(activeLocalIdx / nodePageSize) + 1;
        const pagination = niResolveStagePagination({
            total: nodes.length,
            page: _popNodePage,
            pageSize: nodePageSize,
        });
        _popNodePage = pagination.page;
        const pagerHtml = niBuildListPaginationHtml({
            pagination,
            idPrefix: 'ni-pop-node-page',
            wrapperClass: 'ni-pop-node-page',
            sizeInputClass: 'ni-pop-node-page-size',
            pageInputClass: 'ni-pop-node-page-current',
            pageButtonClass: 'ni-pop-node-page-btn',
            sizeAriaLabel: '每页小票节点数',
            pageAriaLabel: '当前小票节点页码',
        });
        if (pagerHtml) list.insertAdjacentHTML('beforeend', pagerHtml);
        nodes.slice(pagination.startIndex, pagination.endIndex).forEach((n, pageIdx) => {
            const i = pagination.startIndex + pageIdx;
            const gi = n._globalIdx ?? i;
            const typeMap = { main:'main', sub:'sub', pivot:'pivot', 支线:'sub', 主线:'main', 关键转折:'pivot' };
            const typeKey = typeMap[n.type] || 'main';
            const typeLbl = { main:'主线', sub:'支线', pivot:'关键转折' }[typeKey] || (n.type || '');
            const isDone = !!n.done;
            const isActive = gi === curIdx;

            const g = document.createElement('div');
            g.className = 'ni-node-group' + (isActive ? ' is-active-g' : '');

            const row = document.createElement('div');
            row.id = 'ni-pop-nr' + gi;
            row.className = 'ni-node-row' + (isActive ? ' is-active' : '') + (isDone ? ' is-done' : '');
            row.innerHTML =
                '<span class="ni-nr-num">' + String(i+1).padStart(2,'0') + '</span>' +
                '<span class="ni-nr-tag ni-tag-' + typeKey + '">' + niPopEsc(typeLbl) + '</span>' +
                '<span class="ni-nr-title-blk">' +
                  '<span class="ni-nr-title">' + niPopEsc(n.title) + '</span>' +
                  (n.time || n.location ? '<div class="ni-nr-meta">' +
                    (n.time     ? '<span class="ni-nr-meta-item">🕐 ' + niPopEsc(n.time)     + '</span>' : '') +
                    (n.location ? '<span class="ni-nr-meta-item">📍 ' + niPopEsc(n.location) + '</span>' : '') +
                  '</div>' : '') +
                '</span>' +
                '<span class="ni-nr-status"><span class="ni-nr-chk' + (isDone ? ' checked' : '') + '" id="ni-pop-chk'+gi+'">' + (isDone ? '✔' : '') + '</span></span>';

            row.title = isActive ? '点击右侧勾选切换归档状态' : '点击切换到此节点';
            row.addEventListener('click', function(e) {
                e.preventDefault();
                if (n.locked) return;
                if (!e.target.closest('.ni-nr-chk')) {
                    niPopSetActive(gi, { archivePrior: true });
                    return;
                }
                const chkEl = q('ni-pop-chk' + gi);
                if (typeof window.niTbToggleCheck === 'function') {
                    window.niTbToggleCheck(gi).then(() => {
                        niPopRender();
                    }).catch(e => console.warn('[NI] 弹窗节点归纳切换失败:', e));
                    return;
                }
                // fallback：兼容旧版
                n.done = !n.done;
                chkEl?.classList.toggle('checked', n.done);
                if (chkEl) chkEl.textContent = n.done ? '✔' : '';
                row.classList.toggle('is-done', n.done);
                niPopSyncFt(nodes);
                if (typeof saveSettingsDebounced === 'function') saveSettingsDebounced();
            });

            g.appendChild(row);
            // 展开区：概括 + 事件 + 伏笔
            {
                const hasBody  = !!n.body;
                const hasSubs  = Array.isArray(n.sub_notes)   && n.sub_notes.length > 0;
                const foreshadows = (n.branch_links || []).filter(l => l.startsWith('【伏笔】')).map(l => l.replace('【伏笔】', '').trim());
                const hasFore  = foreshadows.length > 0;
                if (hasBody || hasSubs || hasFore || n.desc || n.description) {
                    const dd = document.createElement('div');
                    dd.className = 'ni-node-desc' + (isActive ? ' vis' : '');
                    let html = '';
                    // 概括
                    const bodyTxt = n.body || n.desc || n.description || '';
                    if (bodyTxt) {
                        html += '<div class="ni-nd-body">' + niPopEsc(bodyTxt) + '</div>';
                    }
                    // 事件
                    if (hasSubs) {
                        html += '<div class="ni-nd-section">';
                        n.sub_notes.forEach((s, si) => {
                            html += '<div class="ni-nd-event"><span class="ni-nd-event-num">' + (si+1) + '</span>' + niPopEsc(s) + '</div>';
                        });
                        html += '</div>';
                    }
                    // 伏笔
                    if (hasFore) {
                        html += '<div class="ni-nd-section">';
                        foreshadows.forEach(f => {
                            html += '<span class="ni-nd-foreshadow"><span>🔖</span>' + niPopEsc(f) + '</span>';
                        });
                        html += '</div>';
                    }
                    dd.innerHTML = html;
                    g.appendChild(dd);
                }
            }
            list.appendChild(g);
        });

        // 滚动到当前
        requestAnimationFrame(() => {
            const r = q('ni-pop-nr' + curIdx);
            if (!r) return;
            const g = r.parentElement, l = q('ni-pop-node-list');
            if (l) l.scrollTop += (g.getBoundingClientRect().top - l.getBoundingClientRect().top) - (l.clientHeight/2) + (g.offsetHeight/2);
        });
    }

    function niPopSyncFt(nodes) {
        const done = nodes.filter(n => n.done).length;
        const ftD = q('ni-pop-ft-done'), ftT = q('ni-pop-ft-todo');
        if (ftD) ftD.textContent = done;
        if (ftT) ftT.textContent = nodes.length - done;
    }

    function niPopSyncNav(nodes, curIdx) {
        const localIdx = Math.max(0, nodes.findIndex(n => (n._globalIdx ?? -1) === curIdx));
        q('ni-pop-btn-up')?.classList.toggle('disabled', localIdx === 0);
        q('ni-pop-btn-down')?.classList.toggle('disabled', localIdx >= nodes.length - 1);
        const prog = q('ni-pop-nav-prog');
        if (prog) prog.innerHTML = '<strong>' + (localIdx+1) + '</strong> / ' + nodes.length;
    }

    // ── 更新副标题：阶段•节点标题 #mesID ──
    function niPopSyncSub(nodes, stages, curIdx) {
        const sub = document.getElementById('ni-rcp-sub');
        if (!sub) return;
        const node = nodes[curIdx];
        if (!node) { sub.textContent = '✨ 阶段•节点标题'; return; }
        let stageName = '';
        if (Array.isArray(stages) && stages.length) {
            const s = stages.find(st => st.stageIdx === node.stageIdx)
                   || stages.find(st => Array.isArray(st.nodes) && st.nodes.some(nd => nd?.id === node.id))
                   || stages[0];
            if (s) stageName = s.title || s.name || '';
        }
        let mesID = '';
        try {
            const ctx = (typeof getContext === 'function') ? getContext() : null;
            if (ctx && Array.isArray(ctx.chat) && ctx.chat.length) {
                for (let k = ctx.chat.length - 1; k >= 0; k--) {
                    if (!ctx.chat[k].is_user) {
                        const mid = ctx.chat[k].mes_id ?? ctx.chat[k].id ?? k;
                        mesID = String(mid);
                        break;
                    }
                }
            }
        } catch(e) {}
        const nodeTitle = node.title || '';
        let txt = stageName ? (stageName + '•' + nodeTitle) : nodeTitle;
        if (mesID) txt += ' #' + mesID;
        sub.textContent = '✨ ' + txt;
    }

    // ── 更新底部时间──
    function niPopSyncTime() {
        const el = document.getElementById('ni-pop-time');
        if (!el) return;
        const pad = n => String(n).padStart(2, '0');
        try {
            const ctx = (typeof getContext === 'function') ? getContext() : null;
            if (ctx && Array.isArray(ctx.chat) && ctx.chat.length) {
                for (let k = ctx.chat.length - 1; k >= 0; k--) {
                    const msg = ctx.chat[k];
                    if (!msg.is_user) {
                        const raw = msg.send_date || msg.date || msg.timestamp;
                        let d = raw ? new Date(raw) : null;
                        if (!d || isNaN(d)) d = new Date();
                        el.textContent = d.getFullYear() + '-' + pad(d.getMonth()+1) + '-' + pad(d.getDate())
                                       + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
                        return;
                    }
                }
            }
        } catch(e) {}
        const now = new Date();
        el.textContent = now.getFullYear() + '-' + pad(now.getMonth()+1) + '-' + pad(now.getDate())
                       + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes());
    }

    // ── 更新预览节点；只有列表明确选点时才提交后台节点并归档前序节点 ──
    function niPopSetActive(newIdx, { archivePrior = false } = {}) {
        const { nodes } = niPopGetState();
        if (newIdx < 0 || newIdx >= nodes.length) return;
        if (archivePrior) {
            if (!niPopCommitCurrentIdx(newIdx, nodes, { archivePrior: true })) return;
        } else {
            if (typeof window.niTbSetViewIdx !== 'function') {
                console.error('[NI] 穿书弹窗无法切换预览节点：主状态控制器未就绪');
                return;
            }
            window.niTbSetViewIdx(newIdx, nodes, { render: true, persist: true });
            _popCurIdx = newIdx;
        }
        niPopRender({ alignStagePage: true, alignNodePage: true });
        // 滚动到新节点
        requestAnimationFrame(() => {
            const r = q('ni-pop-nr' + newIdx);
            if (!r) return;
            const g = r.parentElement, l = q('ni-pop-node-list');
            if (l) l.scrollTop += (g.getBoundingClientRect().top - l.getBoundingClientRect().top) - (l.clientHeight/2) + (g.offsetHeight/2);
        });
    }

    // ── 主渲染 ──
    function niPopRender({ alignStagePage = false, alignNodePage = true } = {}) {
        const { nodes, stages, viewIdx } = niPopGetState();
        // 弹窗展示预览节点；后台注入继续使用用户在节点列表中确认的节点。
        _popCurIdx = Number.isInteger(viewIdx) && viewIdx >= 0 && viewIdx < nodes.length ? viewIdx : 0;
        const view = niPopGetStageView(nodes, _popCurIdx);
        niPopSyncStageValue(stages, view.stageIdx);
        const stageDrop = q('ni-pop-stage-drop');
        if (_popStageOpen) {
            niPopBuildStages(stages, view.stageIdx, { alignActive: alignStagePage });
        } else if (stageDrop) {
            stageDrop.innerHTML = '';
        }
        niPopBuildNodes(view.nodes, _popCurIdx, { alignActive: alignNodePage });
        niPopSyncFt(view.nodes);
        niPopSyncNav(view.nodes, _popCurIdx);
        niPopSyncSub(nodes, stages, _popCurIdx);
        niPopSyncTime();
        niPopBuildBarcode();
    }

    // ── 弹窗开关 ──
    function niPopOpen() {
        _popOpen = true;
        // 主渲染会用同一份快照同步当前预览节点；预览不会改写后台注入节点。
        const fab = q('ni-fab'), panel = q('ni-popup-panel'), overlay = q('ni-popup-overlay');
        if (fab) fab.classList.add('open');
        if (panel) { panel.style.display = 'flex'; requestAnimationFrame(() => panel.classList.add('vis')); }
        if (overlay) overlay.style.display = 'block';
        // 强制用 JS 把遮罩层锁定到真实视口，绕开 CSS inset 可能失效的问题
        const wrap = q('ni-popup-wrap');
        if (wrap) {
            wrap.style.position = 'fixed';
            wrap.style.left     = '0';
            wrap.style.top      = '0';
            wrap.style.width    = window.innerWidth  + 'px';
            wrap.style.height   = window.innerHeight + 'px';
            wrap.style.display  = 'flex';
            wrap.style.alignItems    = 'center';
            wrap.style.justifyContent = 'center';
            wrap.style.pointerEvents = 'auto';
        }
        niPopRender({ alignNodePage: true });
        if (typeof window.niTbSyncPauseUI === 'function') window.niTbSyncPauseUI();
    }
    function niPopClose() {
        _popOpen = false;
        _popStageOpen = false;
        const fab = q('ni-fab'), panel = q('ni-popup-panel'), overlay = q('ni-popup-overlay');
        if (fab) fab.classList.remove('open');
        if (panel) { panel.classList.remove('vis'); setTimeout(() => { panel.style.display = 'none'; }, 380); }
        if (overlay) overlay.style.display = 'none';
        const wrap = q('ni-popup-wrap');
        if (wrap) wrap.style.pointerEvents = 'none';
        const stageDrop = q('ni-pop-stage-drop');
        if (stageDrop) {
            stageDrop.classList.remove('vis');
            stageDrop.innerHTML = '';
        }
    }
    window.niPopOpen  = niPopOpen;
    window.niPopClose = niPopClose;

    // ── 显示/隐藏浮动按钮──
    function niPopSetVisible(show) {
        const fab = q('ni-fab'), ring = q('ni-fab-ring');
        // 隐藏 FAB 时必须把已经打开的弹窗一起关掉：否则全屏遮罩（pointer-events:auto）
        // 会留在页面上，FAB 又已经不可见，用户只能点遮罩才关得掉，期间点哪儿都被吞一次。
        if (!show && _popOpen) niPopClose();
        if (fab)  fab.style.display  = show ? 'flex' : 'none';
        if (ring) ring.style.display = show ? 'block' : 'none';
    }
    window.niPopSetVisible = niPopSetVisible;

    // ── FAB 拖动 ──
    function niPopInitFab() {
        const fab  = q('ni-fab');
        const ring = q('ni-fab-ring');
        if (!fab) return;
        // 同一批节点只绑一次；模板重新插入后是新节点，dataset 为空会重新绑定。
        if (fab.dataset.niFabBound === '1') return;
        fab.dataset.niFabBound = '1';

        const _win = (typeof _niPopWin !== 'undefined') ? _niPopWin : window;

        let bx = _win.innerWidth - 24 - 40;
        let by = _win.innerHeight - 80 - 40;

        function applyPos() {
            bx = Math.max(0, Math.min(_win.innerWidth - 40, bx));
            by = Math.max(0, Math.min(_win.innerHeight - 40, by));
            fab.style.left = bx + 'px';
            fab.style.top  = by + 'px';
            if (ring) {
                ring.style.left   = (bx - 6) + 'px';
                ring.style.top    = (by - 6) + 'px';
                ring.style.width  = '52px';
                ring.style.height = '52px';
            }
        }
        applyPos();

        let dragging = false, moved = false, sx = 0, sy = 0, sbx = 0, sby = 0;

        function startDrag(e) {
            dragging = true; moved = false;
            const p = e.touches ? e.touches[0] : e;
            sx = p.clientX; sy = p.clientY; sbx = bx; sby = by;
            if (e.cancelable) e.preventDefault();
            _win.addEventListener('mousemove', onMove);
            _win.addEventListener('mouseup', onUp);
            _win.addEventListener('touchmove', onMove, { passive: false });
            _win.addEventListener('touchend', onUp);
        }
        function onMove(e) {
            if (!dragging) return;
            if (e.cancelable) e.preventDefault();
            const p = e.touches ? e.touches[0] : e;
            const dx = p.clientX - sx, dy = p.clientY - sy;
            if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
            bx = sbx + dx; by = sby + dy;
            applyPos();
        }
        function onUp(e) {
            dragging = false;
            _win.removeEventListener('mousemove', onMove);
            _win.removeEventListener('mouseup', onUp);
            _win.removeEventListener('touchmove', onMove);
            _win.removeEventListener('touchend', onUp);
            if (!moved) { _popOpen ? niPopClose() : niPopOpen(); }
            else if (e && e.cancelable) e.stopPropagation();
        }
        fab.addEventListener('mousedown', startDrag);
        fab.addEventListener('touchstart', startDrag, { passive: false });
        _win.addEventListener('resize', applyPos);
        _win.addEventListener('resize', function() {
            const wrap = q('ni-popup-wrap');
            if (wrap && _popOpen) {
                wrap.style.width  = _win.innerWidth  + 'px';
                wrap.style.height = _win.innerHeight + 'px';
            }
        });
    }

    // ── 按钮事件 ──
    function niPopBindEvents() {
        const overlay = q('ni-popup-overlay');
        if (overlay) {
            // 同批节点只绑一次，避免重复 Bootstrap 后「点一下开又立刻关」。
            if (overlay.dataset.niPopBound === '1') return;
            overlay.dataset.niPopBound = '1';
            overlay.addEventListener('click', niPopClose);
        }

        q('ni-pop-stage-row')?.addEventListener('click', () => {
            // 弹窗可能持续打开；展开阶段选择前重新读取主模块的最新状态。
            _popStageOpen = !_popStageOpen;
            if (_popStageOpen) niPopRender({ alignStagePage: true, alignNodePage: true });
            else {
                const drop = q('ni-pop-stage-drop');
                if (drop) drop.innerHTML = '';
            }
            q('ni-pop-stage-drop')?.classList.toggle('vis', _popStageOpen);
            const arrow = q('ni-pop-stage-arrow')?.querySelector('span');
            if (arrow) arrow.className = _popStageOpen ? 'ni-arr-us' : 'ni-arr-ds';
        });

        q('ni-pop-stage-drop')?.addEventListener('click', e => {
            e.stopPropagation();
            const pageBtn = e.target.closest('.ni-pop-stage-page-btn');
            if (pageBtn && !pageBtn.disabled) {
                const page = parseInt(pageBtn.dataset.page, 10);
                if (Number.isFinite(page)) _popStagePage = page;
                const latest = niPopGetState();
                const view = niPopGetStageView(latest.nodes, latest.viewIdx);
                niPopBuildStages(latest.stages, view.stageIdx);
                q('ni-pop-stage-drop')?.classList.add('vis');
                return;
            }
            const option = e.target.closest('.ni-stage-opt[data-stage-idx]');
            if (!option) return;
            const stageIdx = Number(option.dataset.stageIdx);
            const { nodes } = niPopGetState();
            const firstIdx = nodes.findIndex(node => Number(node.stageIdx) === stageIdx);
            if (firstIdx >= 0 && !niPopCommitCurrentIdx(firstIdx, nodes, { archivePrior: true })) return;
            _popStageOpen = false;
            const drop = q('ni-pop-stage-drop');
            if (drop) {
                drop.classList.remove('vis');
                drop.innerHTML = '';
            }
            const arrow = q('ni-pop-stage-arrow')?.querySelector('span');
            if (arrow) arrow.className = 'ni-arr-ds';
            niPopRender({ alignStagePage: true, alignNodePage: true });
        });
        q('ni-pop-stage-drop')?.addEventListener('change', e => {
            const target = e.target;
            if (target?.classList?.contains('ni-pop-stage-page-size')) {
                niPopSetStagePageSize(target.value);
            } else if (target?.classList?.contains('ni-pop-stage-page-current')) {
                const latest = niPopGetState();
                const view = niPopGetStageView(latest.nodes, latest.viewIdx);
                const active = (latest.stages || []).filter(stage => stage.enabled !== false);
                _popStagePage = niResolveTransbookStagePagination(active, {
                    page: target.value,
                    pageSize: niPopGetStagePageSize(),
                }).page;
                niPopBuildStages(latest.stages, view.stageIdx);
            }
        });
        q('ni-pop-stage-drop')?.addEventListener('keydown', e => {
            if (e.key !== 'Enter') return;
            const target = e.target;
            if (!target?.classList?.contains('ni-pop-stage-page-size') && !target?.classList?.contains('ni-pop-stage-page-current')) return;
            e.preventDefault();
            if (target.classList.contains('ni-pop-stage-page-size')) niPopSetStagePageSize(target.value);
            else {
                const latest = niPopGetState();
                const view = niPopGetStageView(latest.nodes, latest.viewIdx);
                const active = (latest.stages || []).filter(stage => stage.enabled !== false);
                _popStagePage = niResolveTransbookStagePagination(active, {
                    page: target.value,
                    pageSize: niPopGetStagePageSize(),
                }).page;
                niPopBuildStages(latest.stages, view.stageIdx);
            }
        });

        q('ni-pop-node-list')?.addEventListener('click', e => {
            const pageBtn = e.target.closest('.ni-pop-node-page-btn');
            if (!pageBtn || pageBtn.disabled) return;
            e.preventDefault();
            e.stopPropagation();
            const page = parseInt(pageBtn.dataset.page, 10);
            if (!Number.isFinite(page)) return;
            _popNodePage = page;
            const latest = niPopGetState();
            const view = niPopGetStageView(latest.nodes, latest.viewIdx);
            niPopBuildNodes(view.nodes, latest.viewIdx, { alignActive: false });
        });
        q('ni-pop-node-list')?.addEventListener('change', e => {
            const target = e.target;
            if (target?.classList?.contains('ni-pop-node-page-size')) {
                niPopSetNodePageSize(target.value);
            } else if (target?.classList?.contains('ni-pop-node-page-current')) {
                const latest = niPopGetState();
                const view = niPopGetStageView(latest.nodes, latest.viewIdx);
                _popNodePage = niResolveStagePagination({
                    total: view.nodes.length,
                    page: target.value,
                    pageSize: niPopGetNodePageSize(),
                }).page;
                niPopBuildNodes(view.nodes, latest.viewIdx, { alignActive: false });
            }
        });
        q('ni-pop-node-list')?.addEventListener('keydown', e => {
            if (e.key !== 'Enter') return;
            const target = e.target;
            if (!target?.classList?.contains('ni-pop-node-page-size') && !target?.classList?.contains('ni-pop-node-page-current')) return;
            e.preventDefault();
            if (target.classList.contains('ni-pop-node-page-size')) niPopSetNodePageSize(target.value);
            else {
                const latest = niPopGetState();
                const view = niPopGetStageView(latest.nodes, latest.viewIdx);
                _popNodePage = niResolveStagePagination({
                    total: view.nodes.length,
                    page: target.value,
                    pageSize: niPopGetNodePageSize(),
                }).page;
                niPopBuildNodes(view.nodes, latest.viewIdx, { alignActive: false });
            }
        });

        const niPopMoveInStage = (delta) => {
            const { nodes } = niPopGetState();
            const view = niPopGetStageView(nodes, _popCurIdx);
            const localIdx = view.nodes.findIndex(n => (n._globalIdx ?? -1) === _popCurIdx);
            const nextNode = view.nodes[localIdx + delta];
            if (nextNode) niPopSetActive(nextNode._globalIdx);
        };

        q('ni-pop-btn-up')?.addEventListener('click', () => {
            niPopMoveInStage(-1);
        });
        q('ni-pop-btn-down')?.addEventListener('click', () => {
            niPopMoveInStage(1);
        });

        q('ni-pop-btn-pause')?.addEventListener('click', () => {
            if (typeof window.niTbTogglePaused === 'function') {
                window.niTbTogglePaused();
                return;
            }
            const runtime = (typeof window._niS !== 'undefined') ? window._niS : null;
            if (runtime) {
                runtime.tbPaused = !runtime.tbPaused;
                const paused = !!runtime.tbPaused;
                q('ni-pop-btn-pause')?.classList.toggle('paused', paused);
                const txt = q('ni-pop-pause-txt');
                if (txt) txt.textContent = paused ? '恢复' : '暂停';
            }
        });

        q('ni-pop-btn-infer')?.addEventListener('click', () => {
            if (_popInferring) return;
            _popInferring = true;
            const btn = q('ni-pop-btn-infer');
            const lbl = q('ni-pop-infer-lbl');
            if (btn) btn.classList.add('loading');
            if (lbl) lbl.textContent = '推演中…';
            q('ni-pop-infer-sec')?.classList.remove('vis');
            // 调用主插件推演函数
            const doInfer = window.niTbGenerateInfer || window.niTbDoInfer || window.niDoInfer;
            if (typeof doInfer === 'function') {
                doInfer().then(() => niPopInferDone(btn, lbl)).catch(() => niPopInferDone(btn, lbl));
            } else {
                setTimeout(() => niPopInferDone(btn, lbl), 1200);
            }
        });

        q('ni-pop-infer-tog')?.addEventListener('click', () => {
            _popInferExp = !_popInferExp;
            q('ni-pop-infer-items')?.classList.toggle('vis', _popInferExp);
            const chev = q('ni-pop-infer-chev')?.querySelector('span');
            if (chev) chev.className = _popInferExp ? 'ni-arr-us' : 'ni-arr-ds';
        });

        q('ni-pop-infer-items')?.addEventListener('click', (e) => {
            const item = e.target.closest('.ni-infer-item');
            if (!item) return;
            const desc = niApplyUserSubstitution(item?.dataset.desc || '');
            const ta = document.getElementById('send_textarea') || document.querySelector('#send_textarea');
            if (ta) {
                ta.value = desc;
                ta.dispatchEvent(new Event('input', { bubbles: true }));
                ta.focus();
            }
        });
    }

    function niPopInferDone(btn, lbl) {
        _popInferring = false;
        if (btn) btn.classList.remove('loading');
        if (lbl) lbl.textContent = '✦ 重新推演';
        // 从主插件读取推演结果：优先从 window._niS，兼容旧路径
        const _S = (typeof window._niS !== 'undefined') ? window._niS
            : ((typeof extension_settings !== 'undefined' && typeof EXT_NAME !== 'undefined')
               ? extension_settings[EXT_NAME] : null);
        const results = _S?.tbLastInfer;
        if (Array.isArray(results) && results.length) {
            const items = q('ni-pop-infer-items');
            if (items) {
                items.innerHTML = '';
                results.forEach((d, i) => {
                    const tagMap = { canon:'ni-itag-canon', diverge:'ni-itag-diverge', break:'ni-itag-break' };
                    const title = niApplyUserSubstitution(d.title || '');
                    const desc = niApplyUserSubstitution(d.desc || d.description || '');
                    const el = document.createElement('div');
                    el.className = 'ni-infer-item ni-fade-in';
                    el.dataset.desc = desc;
                    el.innerHTML =
                        '<div class="ni-infer-idx">' + (i+1) + '</div>' +
                        '<div class="ni-infer-body">' +
                          '<span class="ni-infer-tag ' + (tagMap[d.tag] || 'ni-itag-canon') + '">' + niPopEsc(d.tagLabel || d.tl || d.label || '') + '</span>' +
                          '<div class="ni-infer-title">' + niPopEsc(title) + '</div>' +
                          '<div class="ni-infer-desc">' + niPopEsc(desc) + '</div>' +
                        '</div>';
                    items.appendChild(el);
                });
                _popInferExp = true;
                items.classList.add('vis');
            }
            q('ni-pop-infer-sec')?.classList.add('vis');
            const chev = q('ni-pop-infer-chev')?.querySelector('span');
            if (chev) chev.className = 'ni-arr-us';
        }
    }

    // ── 响应设置变化：tbDisplayPopup 打钩时显示 FAB ──
    function niPopSyncVisibility() {
        const S = (typeof extension_settings !== 'undefined' && typeof EXT_NAME !== 'undefined')
            ? extension_settings[EXT_NAME] : null;
        const show = !!(S?.transBookMode && S?.tbDisplayPopup);
        niPopSetVisible(show);
    }
    window.niPopSyncVisibility = niPopSyncVisibility;

    // ── 注入弹窗 CSS 到 document.head──
    // ── 本插件为 ES Module，直接运行在酒馆主页面，document/window 即主页面 ──
    const _niPopDoc = document;
    const _niPopWin = window;

    // ── 注入弹窗 CSS 到主页面 document.head ──
    function niPopInjectCSS() {
        if (_niPopDoc.getElementById('ni-popup-injected-css')) return;
        const style = _niPopDoc.createElement('style');
        style.id = 'ni-popup-injected-css';
        style.textContent = `#ni-fab{position:fixed !important;width:40px !important;height:40px !important;border-radius:50% !important;z-index:2147483647 !important;cursor:grab;user-select:none;background:linear-gradient(135deg,#b8a8f8 0%,#9ac8f0 40%,#f0a8d0 100%) !important;box-shadow:0 4px 18px rgba(160,130,220,.38),0 1px 4px rgba(160,130,220,.2),inset 0 1px 2px rgba(255,255,255,.5) !important;display:none;align-items:center !important;justify-content:center !important;transition:transform .22s cubic-bezier(.34,1.56,.64,1),box-shadow .22s;visibility:visible !important;opacity:1 !important;pointer-events:auto !important;}
#ni-fab::before{content:'' !important;position:absolute !important;inset:0 !important;border-radius:50% !important;background:radial-gradient(circle at 35% 30%,rgba(255,255,255,.45) 0%,transparent 65%) !important;pointer-events:none}
#ni-fab.open{background:linear-gradient(135deg,#c8b8ff 0%,#a8d8ff 40%,#ffb8e0 100%) !important}
#ni-fab:active{cursor:grabbing}
#ni-fab svg{pointer-events:none !important;display:block !important}
#ni-fab-ring{position:fixed !important;border-radius:50%;border:2px solid rgba(180,155,245,.45);pointer-events:none;z-index:2147483646 !important;animation:ni-fabRing 2.8s ease-in-out infinite;display:none}
@keyframes ni-fabRing{0%,100%{transform:scale(1);opacity:.6}50%{transform:scale(1.15);opacity:0}}
#ni-popup-wrap{position:fixed !important;left:0 !important;top:0 !important;width:100vw !important;height:100vh !important;z-index:2147483645 !important;pointer-events:none;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box}
#ni-popup-overlay{position:absolute;inset:0;background:var(--ni-popup-overlay-bg,rgba(180,160,220,.18));backdrop-filter:var(--ni-popup-backdrop-filter,blur(2px));cursor:pointer;display:none}
.ni-popup-panel{pointer-events:auto;transform-origin:center center;transform:scale(0.88);opacity:0;transition:transform .36s cubic-bezier(.34,1.25,.64,1),opacity .26s ease;filter:drop-shadow(0 8px 32px rgba(160,120,200,.28));width:320px;max-height:calc(100vh - 32px);display:none;flex-direction:column;border-radius:6px;overflow:visible;padding-bottom:24px}
.ni-popup-panel.vis{transform:scale(1);opacity:1}
.ni-popup-panel .ni-rcp-body,.ni-popup-panel .ni-node-list{scrollbar-width:thin;scrollbar-color:#dbeeff #fff8fc}
.ni-popup-panel .ni-rcp-body::-webkit-scrollbar,.ni-popup-panel .ni-node-list::-webkit-scrollbar{width:6px}
.ni-popup-panel .ni-rcp-body::-webkit-scrollbar-track,.ni-popup-panel .ni-node-list::-webkit-scrollbar-track{background:#fff8fc;border-left:1px dashed rgba(245,210,222,.5)}
.ni-popup-panel .ni-rcp-body::-webkit-scrollbar-thumb,.ni-popup-panel .ni-node-list::-webkit-scrollbar-thumb{background:linear-gradient(to bottom,#f8dbe6,#dbeeff);border-radius:6px;border:1px solid #fff8fc}
.ni-popup-panel .ni-rcp-body::-webkit-scrollbar-thumb:hover,.ni-popup-panel .ni-node-list::-webkit-scrollbar-thumb:hover{background:linear-gradient(to bottom,#f2c7d8,#cfe2ff)}`;
        _niPopDoc.head.appendChild(style);
    }

    // ── 初始化入口──
    function niPopBootstrap() {
        // 幂等：模板被重新插入（切页/重载）时 Bootstrap 会被再调一次，
        // 而 niPopInitFab / niPopBindEvents 都是 addEventListener，重复调用会让
        // 同一个点击触发两遍（表现是「点一下开、又立刻被关掉」）。
        // 不能整段 early-return：重新插入后是新 DOM 节点，还得重新搬移与绑定，
        // 所以幂等放在各自的绑定函数里（用 dataset 标记）。
        niPopInjectCSS();
        // ── 将 FAB、FAB-ring 和弹窗容器移动到主页面 body──
        const fabRing = document.getElementById('ni-fab-ring');
        const fab     = document.getElementById('ni-fab');
        const popWrap = document.getElementById('ni-popup-wrap');
        if (fabRing && fabRing.parentElement !== _niPopDoc.body) _niPopDoc.body.appendChild(fabRing);
        if (fab     && fab.parentElement     !== _niPopDoc.body) _niPopDoc.body.appendChild(fab);
        if (popWrap && popWrap.parentElement !== _niPopDoc.body) _niPopDoc.body.appendChild(popWrap);

        niPopInitFab();
        niPopBindEvents();
        niPopSyncVisibility();
    }

    // ── 暴露 bootstrap 供主模块在 template 插入后调用 ──
    window.niPopBootstrap = niPopBootstrap;

    // ── 监听穿书开关和弹窗选项变化，自动同步 FAB 显隐 ──
    // 直接在此处更新设置，防止 niTbInitSettingsUI 尚未调用时设置值未同步
    document.addEventListener('change', function(e) {
        if (!e.target) return;
        const _S = (typeof extension_settings !== 'undefined' && typeof EXT_NAME !== 'undefined')
            ? extension_settings[EXT_NAME] : null;
        if (e.target.id === 'ni-tb-display-popup') {
            if (_S) {
                _S.tbDisplayPopup = e.target.checked;
                if (e.target.checked) _S.tbDisplayStatusbar = false;
                if (typeof saveSettingsDebounced === 'function') saveSettingsDebounced();
            }
            niPopSyncVisibility();
        } else if (e.target.id === 'ni-tb-chk') {
            if (_S) {
                if (_S.pluginEnabled !== false) _S.transBookMode = e.target.checked;
                if (typeof saveSettingsDebounced === 'function') saveSettingsDebounced();
            }
            niPopSyncVisibility();
        }
    });
})();
