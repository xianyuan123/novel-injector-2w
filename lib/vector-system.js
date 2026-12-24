import {
    getAssignedStagesForChunk,
    NI_PLOT_CHUNK_ORDER_STEP,
    niFiniteNumber,
} from './story-data.js';
import {
    NI_VEC_CHUNK_CHARS_DEFAULT,
    NI_VEC_INJECTION_CHARS_PER_TOKEN,
    NI_VEC_INJECTION_MAX_TOKENS_DEFAULT,
    niNormalizeVectorChunkChars,
    niNormalizeVectorInjectionMaxTokens,
    niVectorInjectionCharBudget,
} from './injection-system.js';

// ============================================================
// Vector storage and math
// ============================================================

export function vecToBuffer(arr) {
    const f32 = new Float32Array(arr);
    return f32.buffer.slice(f32.byteOffset, f32.byteOffset + f32.byteLength);
}

export function bufferToVec(buf) {
    if (!buf) return [];
    if (Array.isArray(buf)) return buf;
    try { return Array.from(new Float32Array(buf)); } catch (_) { return []; }
}

function niSplitLongBlockByLines(block, charLimit) {
    const out = [];
    const lines = String(block || '').split(/\n/).map(l => l.trim()).filter(Boolean);
    let lineBuf = '';
    for (const line of lines) {
        if (!lineBuf) {
            lineBuf = line;
        } else if (lineBuf.length + 1 + line.length <= charLimit) {
            lineBuf += '\n' + line;
        } else {
            if (lineBuf.length > charLimit) {
                for (let i = 0; i < lineBuf.length; i += charLimit) out.push(lineBuf.slice(i, i + charLimit));
            } else {
                out.push(lineBuf);
            }
            lineBuf = line;
        }
    }
    if (lineBuf) {
        if (lineBuf.length > charLimit) {
            for (let i = 0; i < lineBuf.length; i += charLimit) out.push(lineBuf.slice(i, i + charLimit));
        } else {
            out.push(lineBuf);
        }
    }
    return out;
}

export function splitText(text, charLimit, { overlapChars = 0 } = {}) {
    if (!text || !text.trim()) return [];
    const result = [];
    const paras = text.split(/\n\n+/).map(p => p.trim()).filter(Boolean);
    let buf = '';
    for (const para of paras) {
        if (!buf) {
            buf = para;
        } else if (buf.length + 1 + para.length <= charLimit) {
            buf += '\n\n' + para;
        } else {
            if (buf.length > charLimit) {
                result.push(...niSplitLongBlockByLines(buf, charLimit));
            } else {
                result.push(buf);
            }
            buf = para;
        }
    }
    if (buf) {
        if (buf.length > charLimit) {
            result.push(...niSplitLongBlockByLines(buf, charLimit));
        } else {
            result.push(buf);
        }
    }
    const base = result.length ? result : [text.slice(0, charLimit)];
    const overlap = Math.max(0, Math.min(Math.floor(charLimit * 0.25), parseInt(overlapChars, 10) || 0));
    if (!overlap || base.length <= 1) return base;
    return base.map((chunk, idx) => {
        if (idx === 0) return chunk;
        const prev = base[idx - 1];
        const tail = prev.slice(-overlap).trim();
        if (!tail || chunk.startsWith(tail)) return chunk;
        return `${tail}\n${chunk}`;
    });
}

// 向量模长缓存：chunk 向量在整轮召回里恒定，但 cosineSim 以前每次调用都重算两遍。
// 用 WeakMap 挂在数组对象上，chunk 被替换/释放时缓存自动失效，不需要手动清理。
const _niVecNormCache = new WeakMap();

function niVecNorm(v) {
    if (!Array.isArray(v)) return 0;
    let norm = _niVecNormCache.get(v);
    if (norm === undefined) {
        let sum = 0;
        for (let i = 0; i < v.length; i++) sum += v[i] * v[i];
        norm = Math.sqrt(sum);
        _niVecNormCache.set(v, norm);
    }
    return norm;
}

export function cosineSim(a, b) {
    if (!a || !b || a.length !== b.length) return 0;
    let dot = 0;
    for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
    const denom = niVecNorm(a) * niVecNorm(b);
    return denom === 0 ? 0 : dot / denom;
}

export function vecToBytes(vectors, dims) {
    if (!vectors.length) return new Uint8Array(0);
    const buf = new ArrayBuffer(vectors.length * dims * 4);
    const view = new Float32Array(buf);
    let off = 0;
    for (const v of vectors) {
        for (let i = 0; i < dims; i++) view[off++] = v[i] || 0;
    }
    return new Uint8Array(buf);
}

export function bytesToVecs(bytes, dims) {
    if (!bytes || bytes.length === 0) return [];
    const view = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    const result = [];
    for (let i = 0; i < view.length; i += dims) result.push(Array.from(view.slice(i, i + dims)));
    return result;
}

// ============================================================
// Vector state
// ============================================================

export function isVectorRowCompatible(row) {
    // 指纹只用于诊断。跨设备导入或本机切换模型后，都继续使用已有向量。
    return !!row;
}

function vectorRowDimension(row) {
    const explicit = Number(row?.dimension);
    if (Number.isFinite(explicit) && explicit > 0) return Math.floor(explicit);
    const length = Number(row?.vector?.length);
    return Number.isFinite(length) && length > 0 ? Math.floor(length) : 0;
}

export function isVectorDimensionCompatible(row, queryDimensions) {
    const expected = Math.max(0, parseInt(queryDimensions, 10) || 0);
    return expected > 0 && vectorRowDimension(row) === expected;
}

export function summarizeVectorCompatibility(rows = [], {
    currentFingerprint = '',
    queryDimensions = 0,
} = {}) {
    const dimensionCounts = {};
    const fingerprintCounts = {};
    let unknownFingerprintCount = 0;
    let invalidDimensionCount = 0;

    (rows || []).filter(Boolean).forEach(row => {
        const dimension = vectorRowDimension(row);
        if (dimension > 0) dimensionCounts[dimension] = (dimensionCounts[dimension] || 0) + 1;
        else invalidDimensionCount++;

        const fingerprint = String(row?.fingerprint || '').trim().toLowerCase();
        if (fingerprint) fingerprintCounts[fingerprint] = (fingerprintCounts[fingerprint] || 0) + 1;
        else unknownFingerprintCount++;
    });

    const dimensions = Object.keys(dimensionCounts).map(Number).sort((a, b) => a - b);
    const fingerprints = Object.keys(fingerprintCounts).sort();
    const normalizedCurrentFingerprint = String(currentFingerprint || '').trim().toLowerCase();
    const normalizedQueryDimensions = Math.max(0, parseInt(queryDimensions, 10) || 0);
    const queryMismatchCount = normalizedQueryDimensions > 0
        ? (rows || []).filter(row => {
            const dimension = vectorRowDimension(row);
            return dimension > 0 && dimension !== normalizedQueryDimensions;
        }).length
        : 0;

    return {
        rowCount: (rows || []).filter(Boolean).length,
        dimensions,
        dimensionCounts,
        fingerprints,
        fingerprintCounts,
        unknownFingerprintCount,
        invalidDimensionCount,
        mixedDimensions: dimensions.length > 1,
        mixedSources: fingerprints.length > 1,
        currentSourceMismatch: !!normalizedCurrentFingerprint
            && fingerprints.length > 0
            && !fingerprints.includes(normalizedCurrentFingerprint),
        queryDimensions: normalizedQueryDimensions,
        queryMismatchCount,
    };
}

export function findVectorStageSourceMismatches(rows = [], currentFingerprint = '') {
    const current = String(currentFingerprint || '').trim().toLowerCase();
    const result = {};
    if (!current) return result;

    (rows || []).filter(Boolean).forEach(row => {
        const stageIdx = Number(row?.stageIdx);
        const fingerprint = String(row?.fingerprint || '').trim().toLowerCase();
        if (!Number.isFinite(stageIdx) || stageIdx <= 0 || !fingerprint) return;
        if (fingerprint !== current) result[stageIdx] = true;
    });
    return result;
}

export function getVectorCompatibilityHint({ stored = null, query = null } = {}) {
    const normal = {
        level: 'normal',
        icon: 'ti-info-circle',
        text: '各阶段独立索引，阶段页开关控制检索。',
        title: '各阶段独立索引，阶段页开关控制检索。',
    };

    if (query?.queryDimensions > 0 && query.queryMismatchCount > 0) {
        const dimensions = query.dimensions.length ? query.dimensions.join('/') : '未知';
        return {
            level: 'warning',
            icon: 'ti-alert-triangle',
            text: `当前模型为 ${query.queryDimensions} 维，${query.queryMismatchCount} 个已有向量维度不符，无法召回。`,
            title: `当前查询向量为 ${query.queryDimensions} 维；不匹配的已有向量维度为 ${dimensions} 维，这些块不会参与本次召回。`,
        };
    }

    if (stored?.mixedDimensions) {
        const dimensions = stored.dimensions.join('/');
        return {
            level: 'warning',
            icon: 'ti-alert-triangle',
            text: `检测到 ${dimensions} 维混合向量，召回时仅使用维度匹配部分。`,
            title: `数据库中同时存在 ${dimensions} 维向量。插件不会清空数据，但维度不匹配的块无法参与当前查询。`,
        };
    }

    if (stored?.mixedSources) {
        return {
            level: 'warning',
            icon: 'ti-alert-triangle',
            text: '检测到多种向量来源，仍会使用；召回可能不稳定。',
            title: `数据库中检测到 ${stored.fingerprints.length} 种向量来源。指纹只作诊断，不会阻止已有向量使用。`,
        };
    }

    if (stored?.currentSourceMismatch) {
        return {
            level: 'warning',
            icon: 'ti-alert-triangle',
            text: '当前模型与已有向量来源不同，仍会使用；召回可能不稳定。',
            title: '当前向量配置指纹与已有向量不同。插件不会清空或停用旧向量；若实际模型不同，相似度可能不可靠。',
        };
    }

    return normal;
}

export function areStageVectorRowsComplete(rows, expected) {
    const count = Math.max(0, parseInt(expected, 10) || 0);
    if (count <= 0) return false;
    const indices = new Set((rows || []).map(row => Number(row.chunkIdx)).filter(Number.isFinite));
    if (indices.size < count) return false;
    for (let index = 0; index < count; index++) {
        if (!indices.has(index)) return false;
    }
    return true;
}

export function rebuildStageVectorCompletion({
    rows = [],
    expectedByStage = {},
    oldDone = {},
} = {}) {
    const grouped = {};
    rows
        .filter(isVectorRowCompatible)
        .forEach(row => {
            const stageIdx = Number(row.stageIdx);
            if (!Number.isFinite(stageIdx)) return;
            (grouped[stageIdx] ||= []).push(row);
        });

    const stageVecDone = {};
    Object.entries(grouped).forEach(([stageKey, stageRows]) => {
        const stageIdx = Number(stageKey);
        const expected = expectedByStage?.[stageIdx];
        if (expected > 0) {
            if (areStageVectorRowsComplete(stageRows, expected)) stageVecDone[stageIdx] = true;
        } else if (oldDone?.[stageIdx] === true && stageRows.length > 0) {
            stageVecDone[stageIdx] = true;
        }
    });

    return {
        stageVecDone,
        vecDone: Object.values(stageVecDone).some(Boolean),
    };
}

export function findVectorStagesMissingExpected(rows = [], expectedByStage = {}) {
    const stages = new Set();
    (rows || [])
        .filter(isVectorRowCompatible)
        .forEach(row => {
            const stageIdx = Number(row?.stageIdx);
            if (!Number.isFinite(stageIdx)) return;
            const expected = Math.max(0, parseInt(expectedByStage?.[stageIdx], 10) || 0);
            if (expected <= 0) stages.add(stageIdx);
        });
    return stages;
}

// ============================================================
// Embedding client
// ============================================================

export function createEmbeddingClient({
    getSettings,
    acquireRateSlot,
    runWithSemaphore,
    semaphore,
    defaultSettings = {},
    fetch: fetchFn = globalThis.fetch,
    AbortController: AbortControllerClass = globalThis.AbortController,
    setTimer = (callback, delay) => setTimeout(callback, delay),
    clearTimer = timerId => clearTimeout(timerId),
} = {}) {
    // 文本 -> 向量的小型 LRU：同一段文本（同一模型下）向量必然相同，
    // 「补全缺失」重跑、失败重试、预览复用查询都会重复请求同样的句子。
    // 只缓存成功的返回值，容量有限，换模型时 key 里带 model 自然失效。
    const _embedCache = new Map();
    const EMBED_CACHE_LIMIT = 512;
    const embCacheKey = (model, text) => `${model || ''}\u0000${text}`;
    function embCacheGet(key) {
        if (!_embedCache.has(key)) return null;
        const value = _embedCache.get(key);
        _embedCache.delete(key);
        _embedCache.set(key, value);
        return value;
    }
    function embCacheSet(key, value) {
        _embedCache.delete(key);
        _embedCache.set(key, value);
        while (_embedCache.size > EMBED_CACHE_LIMIT) {
            const oldest = _embedCache.keys().next();
            if (oldest.done) break;
            _embedCache.delete(oldest.value);
        }
    }

    async function niRequestEmbeddings(inputs) {
        const cfg = getSettings?.() || {};
        const list = Array.isArray(inputs) ? inputs : [inputs];
        // 全部命中缓存时连限速槽都不用占，直接返回。
        const cached = list.map(text => embCacheGet(embCacheKey(cfg.vecModel, String(text))));
        if (cached.every(Boolean)) return cached;
        const base = (cfg.vecUrl || '').replace(/\/+$/, '').replace(/\/embeddings$/, '');
        const endpoint = `${base}/embeddings`;
        const missIdxs = [];
        const missInputs = [];
        cached.forEach((value, idx) => {
            if (!value) { missIdxs.push(idx); missInputs.push(list[idx]); }
        });

        await acquireRateSlot();
        const fetched = await runWithSemaphore(semaphore, async () => {
            const controller = new AbortControllerClass();
            const timeoutMs = Math.max(1, Number(cfg.apiTimeoutMin) || defaultSettings.apiTimeoutMin) * 60 * 1000;
            const timeoutId = setTimer(() => controller.abort(), timeoutMs);
            let resp;
            try {
                resp = await fetchFn(endpoint, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${cfg.vecKey}`,
                    },
                    body: JSON.stringify({ model: cfg.vecModel, input: missInputs }),
                    signal: controller.signal,
                });
            } catch (e) {
                if (e?.name === 'AbortError') throw new Error(`Embedding 请求超过 ${Math.ceil(timeoutMs / 60000)} 分钟，已自动中止`);
                throw e;
            } finally {
                clearTimer(timeoutId);
            }

            if (!resp.ok) {
                const txt = await resp.text().catch(() => '');
                throw new Error(`Embedding API ${resp.status}: ${txt.slice(0, 200)}`);
            }

            const json = await resp.json();
            const vectors = json?.data?.map(item => item?.embedding);
            if (!Array.isArray(vectors) || vectors.length !== missInputs.length || vectors.some(v => !Array.isArray(v))) {
                throw new Error('Embedding API 返回格式异常');
            }
            return vectors;
        });

        // 把新取回的向量按原顺序填回，未命中的部分才写缓存。
        missIdxs.forEach((targetIdx, pos) => {
            const vector = fetched[pos];
            cached[targetIdx] = vector;
            embCacheSet(embCacheKey(cfg.vecModel, String(list[targetIdx])), vector);
        });
        return cached;
    }

    async function embedText(text) {
        return (await niRequestEmbeddings([text]))[0];
    }

    return {
        niRequestEmbeddings,
        embedText,
    };
}

// ============================================================
// Query preparation
// ============================================================

export function niExtractVectorTagBlocks(text, tag) {
    const name = String(tag || '').trim();
    if (!/^[\w:-]+$/.test(name)) return [];
    const re = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)<\\/${name}>`, 'gi');
    const matches = [];
    let match;
    while ((match = re.exec(String(text || ''))) !== null) {
        const inner = match[1].trim();
        if (inner) matches.push(inner);
    }
    return matches;
}

export function niExtractVectorMessageText(message, tag) {
    const raw = String(message || '');
    const tags = String(tag || '')
        .split(',')
        .map(value => value.trim())
        .filter(Boolean);
    if (!tags.length) return raw;

    const extracted = [];
    tags.forEach(value => extracted.push(...niExtractVectorTagBlocks(raw, value)));

    const unique = [...new Set(extracted.map(value => value.trim()).filter(Boolean))];
    return unique.length ? unique.join('\n') : raw;
}

export function niSelectRecentVectorMessageTexts(messages, messageCount, tag = '') {
    const list = Array.isArray(messages) ? messages : [];
    return list.slice(-messageCount)
        .map(message => niExtractVectorMessageText(message?.mes || '', tag))
        .filter(text => text.trim());
}

export function niBuildWeightedVectorQueries(recentMessages, {
    nodeContext = '',
    decay = 0.5,
    maxTextLength = 2000,
    nodeWeight = 2,
} = {}) {
    const messages = Array.isArray(recentMessages) ? recentMessages : [];
    const queries = messages.map((message, index) => {
        const text = String(message).slice(0, maxTextLength);
        const weight = Math.pow(decay, messages.length - 1 - index);
        return { text, weight };
    }).filter(query => query.text.trim());

    const nodeText = String(nodeContext || '').trim();
    if (nodeText) {
        queries.push({
            text: nodeText.slice(0, maxTextLength),
            weight: Math.max(0.1, Number(nodeWeight) || 2),
        });
    }
    return queries;
}

function niNormalizeRecallStageIndices(stages) {
    const values = Array.isArray(stages)
        ? stages
        : (stages instanceof Set ? [...stages] : []);
    return [...new Set(values
        .map(stageIdx => Number(stageIdx))
        .filter(stageIdx => Number.isFinite(stageIdx) && stageIdx > 0))]
        .sort((a, b) => a - b);
}

/**
 * 将用户当前开启的阶段划分为「当前窗口」与「原著前情」。
 *
 * 普通模式没有明确的当前节点，因此把最高开启阶段向前的连续开启区间
 * 视为当前窗口（例如 1、4、5 开启时，4～5 是当前窗口，1～3 是前情）。
 * 穿书模式传入 currentStageIdx 后只把当前节点所在阶段视为当前，避免把
 * 当前节点之后的阶段误当成可召回内容。历史池只接收已经完成向量化的更早阶段。
 */
export function niResolveVectorRecallStageScopes({
    enabledStages = [],
    stageVecDone = {},
    currentStageIdx = null,
} = {}) {
    const enabled = niNormalizeRecallStageIndices(enabledStages);
    const enabledSet = new Set(enabled);
    const vectorized = Object.entries(stageVecDone || {})
        .filter(([, done]) => !!done)
        .map(([stageIdx]) => Number(stageIdx))
        .filter(stageIdx => Number.isFinite(stageIdx) && stageIdx > 0)
        .sort((a, b) => a - b);
    const vectorizedSet = new Set(vectorized);

    const explicitCurrent = Number(currentStageIdx);
    const hasExplicitCurrent = Number.isFinite(explicitCurrent) && explicitCurrent > 0;
    const boundaryStageIdx = hasExplicitCurrent
        ? explicitCurrent
        : (enabled.length ? enabled[enabled.length - 1] : null);

    let currentWindowStart = boundaryStageIdx;
    if (!hasExplicitCurrent && boundaryStageIdx != null) {
        currentWindowStart = boundaryStageIdx;
        while (currentWindowStart > 1 && enabledSet.has(currentWindowStart - 1)) {
            currentWindowStart--;
        }
    }
    const historicalBoundary = hasExplicitCurrent ? boundaryStageIdx : currentWindowStart;
    const currentWindow = hasExplicitCurrent && boundaryStageIdx != null
        ? [boundaryStageIdx]
        : (currentWindowStart == null || boundaryStageIdx == null
            ? []
            : Array.from({ length: boundaryStageIdx - currentWindowStart + 1 }, (_, index) => currentWindowStart + index));

    const currentSet = new Set(currentWindow);
    const currentStages = currentWindow
        .filter(stageIdx => enabledSet.has(stageIdx) && vectorizedSet.has(stageIdx));
    const historicalStages = historicalBoundary == null
        ? []
        : vectorized.filter(stageIdx => stageIdx < historicalBoundary && !currentSet.has(stageIdx));
    const futureStages = boundaryStageIdx == null
        ? []
        : vectorized.filter(stageIdx => stageIdx > boundaryStageIdx);

    return {
        enabledStages: enabled,
        vectorizedStages: vectorized,
        boundaryStageIdx,
        currentWindowStart,
        currentStages,
        historicalStages,
        futureStages,
    };
}

/**
 * 将当前阶段剧情节点压缩成查询引子。节点只用于构造查询，不会作为召回
 * 结果写入向量库；从尾部取最近节点，避免早期节点把当前语义挤出查询长度。
 */
export function niBuildStageNodeVectorQuery(nodes, {
    maxNodes = 8,
    maxTextLength = 2600,
} = {}) {
    const list = (Array.isArray(nodes) ? nodes : [])
        .filter(Boolean)
        .slice(-Math.max(1, parseInt(maxNodes, 10) || 8));
    if (!list.length) return '';

    const lines = ['【当前阶段剧情节点引子】'];
    list.forEach(node => {
        const stageIdx = Number(node?.stageIdx);
        const stageLabel = Number.isFinite(stageIdx) && stageIdx > 0 ? `第${stageIdx}阶段·` : '';
        const title = String(node?.title || '').trim();
        const time = String(node?.time || '').trim();
        const location = String(node?.location || '').trim();
        const body = String(node?.body || node?.content || node?.desc || node?.description || '').trim();
        const parts = [`${stageLabel}${title || '未命名节点'}`];
        if (time) parts.push(`时间：${time}`);
        if (location) parts.push(`地点：${location}`);
        if (body) parts.push(`事件：${body}`);
        const appendList = (label, items) => {
            if (!Array.isArray(items)) return;
            const text = items.map(item => typeof item === 'string'
                ? item.trim()
                : String(item?.title || item?.body || item?.desc || item?.description || '').trim())
                .filter(Boolean)
                .join('；');
            if (text) parts.push(`${label}：${text}`);
        };
        appendList('关联线索', node?.branch_links);
        appendList('节点事件', node?.sub_notes);
        lines.push(parts.join('，'));
    });

    const text = lines.join('\n');
    if (text.length <= maxTextLength) return text;
    return text.slice(Math.max(0, text.length - Math.max(200, maxTextLength)));
}

export function niNormalizeRecallKeywordTerms(terms, { maxTerms = 24 } = {}) {
    const seen = new Set();
    return (Array.isArray(terms) ? terms : [])
        .map(term => String(term || '').trim().toLowerCase().replace(/\s+/g, ''))
        .filter(term => term.length >= 2 && term.length <= 40)
        .sort((a, b) => b.length - a.length)
        .filter(term => {
            if (seen.has(term)) return false;
            seen.add(term);
            return true;
        })
        .slice(0, Math.max(0, parseInt(maxTerms, 10) || 24));
}

export function niRecallKeywordBonus(text, keywordTerms = []) {
    const normalizedText = String(text || '').toLowerCase().replace(/\s+/g, '');
    if (!normalizedText) return 0;
    const terms = niNormalizeRecallKeywordTerms(keywordTerms);
    const hitCount = terms.reduce((count, term) => normalizedText.includes(term) ? count + 1 : count, 0);
    // 只作小幅辅助，不能让关键词完全取代语义相似度。
    return Math.min(0.12, hitCount * 0.06);
}

export function niCombineWeightedQueryVectors(vectors, weightedQueries) {
    const totalWeight = weightedQueries.reduce((sum, query) => sum + query.weight, 0);
    const dimension = vectors[0].length;
    const combined = new Array(dimension).fill(0);
    for (let index = 0; index < vectors.length; index++) {
        const normalizedWeight = weightedQueries[index].weight / totalWeight;
        for (let dimensionIndex = 0; dimensionIndex < dimension; dimensionIndex++) {
            combined[dimensionIndex] += vectors[index][dimensionIndex] * normalizedWeight;
        }
    }
    return combined;
}

// ============================================================
// Recall ordering and light-recall filtering
// ============================================================

export function niNormalizeRecallText(text) {
    return String(text || '').replace(/\r\n/g, '\n').trim();
}

function niCompactTbRecallNode(node) {
    return {
        id: String(node?.id || node?._nodeId || node?.node_id || '').trim(),
        title: String(node?.title || '').trim(),
        time: String(node?.time || '').trim(),
        location: String(node?.location || '').trim(),
        body: String(node?.body || node?.desc || node?.description || '').trim(),
        chunkIdx: Number.isFinite(Number(node?._chunkIdx)) ? Number(node._chunkIdx) : null,
        chunkOrder: Number.isFinite(Number(node?._chunkOrder)) ? Number(node._chunkOrder) : null,
    };
}

function niTbRecallNodesMatch(left, right) {
    const a = niCompactTbRecallNode(left);
    const b = niCompactTbRecallNode(right);
    if (a.id && b.id && a.id === b.id) return true;
    if (a.chunkIdx !== b.chunkIdx || a.chunkOrder !== b.chunkOrder) return false;
    return !!a.title && a.title === b.title;
}

export function niBuildTbLightRecallContext(curNode, { nodes = [] } = {}) {
    if (!curNode) return null;
    const anchorChunkIdx = Number.isFinite(Number(curNode._chunkIdx)) ? Number(curNode._chunkIdx) : null;
    const orderedNodes = Array.isArray(nodes) ? nodes.filter(Boolean) : [];
    const sameSourceNodes = anchorChunkIdx == null
        ? []
        : orderedNodes
            .filter(node => Number(node?._chunkIdx) === anchorChunkIdx)
            // 人工调整后的剧情顺序不等于原文在该清洗分段中的先后；轻量召回
            // 必须按生成时记录的节点顺序定位原文边界。
            .map((node, sourceIndex) => ({ node, sourceIndex }))
            .sort((a, b) => (
                niFiniteNumber(a.node?._chunkOrder, a.sourceIndex) -
                niFiniteNumber(b.node?._chunkOrder, b.sourceIndex) ||
                a.sourceIndex - b.sourceIndex
            ))
            .map(item => item.node);
    const sourceNodeIndex = sameSourceNodes.findIndex(node => niTbRecallNodesMatch(node, curNode));
    const futureNodes = sourceNodeIndex >= 0
        ? sameSourceNodes.slice(sourceNodeIndex + 1).map(niCompactTbRecallNode)
        : [];
    return {
        anchorChunkIdx,
        stageIdx: Number(curNode.stageIdx) || null,
        title: (curNode.title || '').trim(),
        time: (curNode.time || '').trim(),
        location: (curNode.location || '').trim(),
        body: String(curNode.body || curNode.desc || curNode.description || '').trim(),
        sourceNodeIndex,
        sourceNodeCount: sameSourceNodes.length,
        futureNodes,
    };
}

export function niBuildTbNodeVectorQuery(curNode) {
    if (!curNode) return '';
    const lines = [];
    const title = String(curNode.title || '').trim();
    const time = String(curNode.time || '').trim();
    const location = String(curNode.location || '').trim();
    const body = String(curNode.body || curNode.desc || curNode.description || '').trim();

    if (title) lines.push(`【当前剧情节点】${title}`);
    if (time) lines.push(`时间：${time}`);
    if (location) lines.push(`地点：${location}`);
    if (body) lines.push(`节点概括：${body}`);

    const appendList = (label, items) => {
        if (!Array.isArray(items)) return;
        const texts = items.map(item => {
            if (typeof item === 'string') return item.trim();
            return String(item?.title || item?.body || item?.desc || item?.description || '').trim();
        }).filter(Boolean);
        if (texts.length) lines.push(`${label}：${texts.join('；')}`);
    };
    appendList('节点事件', curNode.sub_notes);
    appendList('关联线索', curNode.branch_links);
    return lines.join('\n');
}

export function niGetVectorSourceChunkIdx(chunk) {
    const value = Number(chunk?.sourceChunkIdx);
    return Number.isFinite(value) ? value : null;
}

// 向量召回失败以前只写一条 logger.warn 就 return ''，上层看到的是「这轮没命中」，
// 于是 API key 失效、超时、换模型后维度不匹配这类问题会一直静默。这里留一个
// 最近一次失败原因的出口，让上层能提示用户「不是没命中，是向量这条路坏了」。
let niLastVectorRecallError = null;

export function niSetVectorRecallError(error) {
    const message = String(error?.message || error || '').trim();
    niLastVectorRecallError = message || '向量召回失败（原因未知）';
    return niLastVectorRecallError;
}

export function niGetVectorRecallError() {
    return niLastVectorRecallError;
}

export function niClearVectorRecallError() {
    niLastVectorRecallError = null;
}

/**
 * 判定「屏蔽的源分段」时用的索引：优先 sourceChunkIdx，缺失时退回 chunkIdx。
 * 老数据或跨设备导入的向量行可能没写 sourceChunkIdx，只认前者会漏屏蔽。
 */
function niResolveVectorChunkIdxForBlock(chunk) {
    const source = niGetVectorSourceChunkIdx(chunk);
    if (source != null) return source;
    const fallback = Number(chunk?.chunkIdx);
    return Number.isFinite(fallback) ? fallback : null;
}

export function niRecallStoryOrder(chunk) {
    const sourceChunkIdx = niGetVectorSourceChunkIdx(chunk);
    if (sourceChunkIdx != null) return sourceChunkIdx;
    const stageIdx = niFiniteNumber(chunk?.stageIdx, 0);
    const chunkIdx = niFiniteNumber(chunk?.chunkIdx, 0);
    return stageIdx * NI_PLOT_CHUNK_ORDER_STEP + chunkIdx;
}

export function niCompareRecallStoryOrder(a, b) {
    return niRecallStoryOrder(a) - niRecallStoryOrder(b) ||
        niFiniteNumber(a?.stageIdx, 0) - niFiniteNumber(b?.stageIdx, 0) ||
        niFiniteNumber(a?.chunkIdx, 0) - niFiniteNumber(b?.chunkIdx, 0) ||
        niFiniteNumber(b?.score, 0) - niFiniteNumber(a?.score, 0);
}

export function niSelectRecallCandidatesInStoryOrder(candidates, topK) {
    return candidates
        .sort((a, b) => b.score - a.score)
        .slice(0, topK)
        .sort(niCompareRecallStoryOrder);
}

/**
 * 返回一个向量块在本轮召回中的稳定去重键。
 *
 * sourceChunkIdx 是原始小说分段的全局索引，同一原文分段被多个阶段
 * 关联时，数据库里会有多行向量，但注入时只能保留同一子块的一份。旧的
 * 去重键把 stageIdx 拼进去，导致当前池与前情池之间无法互相排除；只按
 * sourceChunkIdx 去重又会误删同一分段切出的其他子块。因此有源索引时将
 * 源索引与子块正文绑定，没有源索引的旧数据再用阶段/块索引兜底。
 */
export function niGetRecallChunkDedupKeys(chunk) {
    const keys = [];
    const sourceChunkIdx = niGetVectorSourceChunkIdx(chunk);
    const normalizedText = String(chunk?.text || '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    if (sourceChunkIdx != null && normalizedText) {
        // 同一源分段的不同子块正文不同，不能只按 sourceChunkIdx 合并。
        keys.push(`source:${sourceChunkIdx}:text:${normalizedText}`);
    } else if (sourceChunkIdx != null) {
        keys.push(`source:${sourceChunkIdx}`);
    } else {
        const stageIdx = Number(chunk?.stageIdx);
        const chunkIdx = Number(chunk?.chunkIdx);
        if (Number.isFinite(stageIdx) && Number.isFinite(chunkIdx)) {
            keys.push(`stage:${stageIdx}:chunk:${chunkIdx}`);
        }
    }

    if (normalizedText.length >= 32) {
        keys.push(`text:${normalizedText}`);
    }
    return keys;
}

function niRecallChunkOverlapsKeys(chunk, keys) {
    return niGetRecallChunkDedupKeys(chunk).some(key => keys.has(key));
}

// 前情池的相似度及格线相对当前池的折扣系数。前情与当前查询天然不相似，
// 共用同一条线时前情永远考不及格；这里让它跟随用户设置的阈值自动打折。
export const NI_HISTORY_RECALL_THRESH_RATIO = 0.6;

export function niResolveHistoryRecallThreshold(thresh) {
    const value = Number(thresh);
    if (!Number.isFinite(value) || value <= 0) return 0;
    return value * NI_HISTORY_RECALL_THRESH_RATIO;
}

/**
 * 非穿书模式没有「当前进度」这一信息，硬把最后一个启用阶段当成当前位置并不可靠——
 * 用户完全可能在回放中段剧情。改为从本轮召回候选的得分分布反推：命中块集中在哪个
 * 阶段，就把那个阶段当作锚点，更早的阶段才是前情。
 *
 * 按「命中次数」计票而不是按最高分：聊天内容通常会同时命中当前场景的多个片段，
 * 而某个孤立高分块更可能只是常用措辞的巧合。票数相同时再比累计分数，仍相同则取
 * 更晚的阶段（剧情推进方向）。没有任何有效候选时返回 null，由调用方保持原有行为。
 */
export function niInferAnchorStageFromScoredChunks(scoredChunks, { topN = 5, minScore = 0 } = {}) {
    const threshold = Number(minScore) || 0;
    const ranked = (Array.isArray(scoredChunks) ? scoredChunks : [])
        .filter(chunk => niFiniteNumber(chunk?.score, 0) >= threshold)
        .slice()
        .sort((a, b) => niFiniteNumber(b?.score, 0) - niFiniteNumber(a?.score, 0))
        .slice(0, Math.max(1, parseInt(topN, 10) || 5));
    if (!ranked.length) return null;

    const stats = new Map();
    ranked.forEach(chunk => {
        const stageIdx = Number(chunk?.stageIdx);
        if (!Number.isFinite(stageIdx) || stageIdx <= 0) return;
        const entry = stats.get(stageIdx) || { votes: 0, scoreSum: 0 };
        entry.votes++;
        entry.scoreSum += niFiniteNumber(chunk?.score, 0);
        stats.set(stageIdx, entry);
    });
    if (!stats.size) return null;

    return [...stats.entries()].sort((a, b) => (
        b[1].votes - a[1].votes ||
        b[1].scoreSum - a[1].scoreSum ||
        b[0] - a[0]
    ))[0][0];
}

// 阈值是「及格线」不是「名额」：先把及格的块按分数排好并去重，调用方再决定
// 取几块。这样「保底召回」这类需要补进不及格块的功能，可以在同一份排名上继续
// 往下取，而不是在过滤阶段就把它们丢掉。
export function niRankRecallCandidates(candidates, { minScore = 0 } = {}) {
    const threshold = Number(minScore) || 0;
    const ranked = (Array.isArray(candidates) ? candidates : [])
        .slice()
        .filter(chunk => niFiniteNumber(chunk?.score, 0) >= threshold)
        .sort((a, b) => b.score - a.score || b.semanticScore - a.semanticScore);
    const unique = [];
    const seenKeys = new Set();
    for (const chunk of ranked) {
        const keys = niGetRecallChunkDedupKeys(chunk);
        if (keys.some(key => seenKeys.has(key))) continue;
        keys.forEach(key => seenKeys.add(key));
        unique.push(chunk);
    }
    return unique;
}

export function niSelectSemanticRecallCandidates(candidates, topK, { minScore = 0 } = {}) {
    const limit = Math.max(1, parseInt(topK, 10) || 1);
    return niRankRecallCandidates(candidates, { minScore })
        .slice(0, limit)
        .sort(niCompareRecallStoryOrder);
}

export function niRecallNodeDistance(chunk, nodeCtx) {
    const sourceChunkIdx = niGetVectorSourceChunkIdx(chunk);
    const anchorChunkIdx = Number(nodeCtx?.anchorChunkIdx);
    if (sourceChunkIdx == null || !Number.isFinite(anchorChunkIdx)) return null;
    return Math.abs(sourceChunkIdx - anchorChunkIdx);
}

export function niNodeAwareRecallScore(chunk, nodeCtx) {
    const semanticScore = niFiniteNumber(chunk?.score, 0);
    const distance = niRecallNodeDistance(chunk, nodeCtx);
    if (distance == null) return semanticScore;

    // 当前节点附近的块获得明确优势；距离较远的旧剧情逐步降权，但不做绝对硬裁切。
    const proximityBonus = 0.14 * Math.exp(-distance / 1.5);
    const distancePenalty = Math.min(0.2, Math.max(0, distance - 2) * 0.02);
    return semanticScore + proximityBonus - distancePenalty;
}

export function niSelectNodeAwareRecallCandidates(candidates, topK, nodeCtx, {
    minScore = 0,
    relativeWindow = 0.08,
} = {}) {
    const limit = Math.max(1, parseInt(topK, 10) || 1);
    const ranked = candidates.map(chunk => ({
        ...chunk,
        semanticScore: niFiniteNumber(chunk?.score, 0),
        score: niNodeAwareRecallScore(chunk, nodeCtx),
    })).sort((a, b) => b.score - a.score || b.semanticScore - a.semanticScore);

    const unique = [];
    const seenKeys = new Set();
    for (const chunk of ranked) {
        const keys = niGetRecallChunkDedupKeys(chunk);
        if (keys.some(key => seenKeys.has(key))) continue;
        keys.forEach(key => seenKeys.add(key));
        unique.push(chunk);
    }

    if (!unique.length) return [];
    const relativeCutoff = unique[0].score - Math.max(0, Number(relativeWindow) || 0);
    const cutoff = Math.max(Number(minScore) || 0, relativeCutoff);
    return unique
        .filter(chunk => chunk.score >= cutoff)
        .slice(0, limit)
        .sort(niCompareRecallStoryOrder);
}

export function niNormalizeTbRecallMatchText(text) {
    return String(text || '')
        .toLowerCase()
        .replace(/[\s，。！？；：、“”‘’（）()《》【】\[\]…—,.!?;:'"_\-]+/g, '');
}

function niTbRecallBodyFragments(node) {
    return String(node?.body || '')
        .split(/[。！？!?；;\n]+/g)
        .map(fragment => fragment.trim())
        .filter(fragment => niNormalizeTbRecallMatchText(fragment).length >= 6)
        .sort((a, b) => b.length - a.length)
        .slice(0, 6);
}

function niTbRecallBigramCoverage(needle, haystack) {
    const source = niNormalizeTbRecallMatchText(needle).slice(0, 800);
    const target = niNormalizeTbRecallMatchText(haystack);
    if (source.length < 2 || target.length < 2) return 0;
    const grams = new Set();
    for (let index = 0; index < source.length - 1; index++) {
        grams.add(source.slice(index, index + 2));
    }
    if (!grams.size) return 0;
    let hits = 0;
    grams.forEach(gram => {
        if (target.includes(gram)) hits++;
    });
    return hits / grams.size;
}

export function niTbRecallNodeMatchScore(text, node) {
    const normalizedText = niNormalizeTbRecallMatchText(text);
    if (!normalizedText || !node) return 0;
    const includesField = (value, weight, minLength = 2) => {
        const normalized = niNormalizeTbRecallMatchText(value);
        return normalized.length >= minLength && normalizedText.includes(normalized) ? weight : 0;
    };

    let score = 0;
    score += includesField(node?.title, 8);
    // “某日 / 次日”等短时间词在长篇原文中会反复出现，不能单独作为节点定位依据。
    score += includesField(node?.time, 6, 4);
    score += includesField(node?.location, 1);
    score += includesField(node?.body, 12, 8);
    niTbRecallBodyFragments(node).forEach(fragment => {
        score += includesField(fragment, 4, 6);
    });
    score += niTbRecallBigramCoverage(node?.body, text) * 5;
    return score;
}

/**
 * 轻量召回在当前清洗分段内部继续定位到具体向量子块。
 * 同一 sourceChunkIdx 可能被切成多个约 500 字的向量块，只比较源分段
 * 无法阻止后续节点。优先用当前/后续节点正文定位；定位不到时按当前节点
 * 在同源节点中的顺序保守估算；无法证明边界时不放行同源子块。
 */
export function niResolveTbLightRecallChunkBoundary(candidates, lightCtx) {
    const anchorChunkIdx = Number(lightCtx?.anchorChunkIdx);
    if (!Number.isFinite(anchorChunkIdx)) return null;
    const siblings = (Array.isArray(candidates) ? candidates : [])
        .filter(chunk => niGetVectorSourceChunkIdx(chunk) === anchorChunkIdx)
        .slice()
        .sort((a, b) => niFiniteNumber(a?.chunkIdx, 0) - niFiniteNumber(b?.chunkIdx, 0));
    if (!siblings.length) return null;

    const currentScores = siblings.map(chunk => niTbRecallNodeMatchScore(chunk?.text, lightCtx));
    let bestCurrentPos = 0;
    for (let index = 1; index < currentScores.length; index++) {
        if (currentScores[index] > currentScores[bestCurrentPos]) bestCurrentPos = index;
    }
    // 至少需要命中标题、较长时间，或正文片段加一定语义覆盖；避免常见短词
    // 把很早的子块误认成后续节点。
    const strongMatch = 4.5;
    const hasCurrentMatch = currentScores[bestCurrentPos] >= strongMatch;

    const futureNodes = Array.isArray(lightCtx?.futureNodes) ? lightCtx.futureNodes : [];
    const futureMatches = futureNodes.length
        ? siblings.map(chunk => (
            futureNodes.some(node => niTbRecallNodeMatchScore(chunk?.text, node) >= strongMatch)
        ))
        : siblings.map(() => false);
    const firstFuturePos = futureMatches.findIndex(Boolean);
    const firstFutureAfterCurrentPos = hasCurrentMatch
        ? futureMatches.findIndex((matched, index) => matched && index > bestCurrentPos)
        : firstFuturePos;

    let boundaryPos = -1;
    if (hasCurrentMatch) {
        boundaryPos = firstFutureAfterCurrentPos > bestCurrentPos
            ? firstFutureAfterCurrentPos - 1
            : bestCurrentPos;
    } else if (firstFuturePos >= 0) {
        // 第一个同源子块已经能确认属于后续节点时，不放行任何同源内容。
        boundaryPos = firstFuturePos - 1;
    } else {
        const sourceNodeIndex = Number(lightCtx?.sourceNodeIndex);
        const sourceNodeCount = Number(lightCtx?.sourceNodeCount);
        if (Number.isFinite(sourceNodeIndex) && sourceNodeIndex >= 0 &&
            Number.isFinite(sourceNodeCount) && sourceNodeCount > 0) {
            // 无法文本定位时按节点比例保守估算；向下取整避免多放行一个未来子块。
            boundaryPos = Math.floor(((sourceNodeIndex + 1) / sourceNodeCount) * siblings.length) - 1;
        }
    }
    boundaryPos = Math.min(siblings.length - 1, boundaryPos);
    const boundaryChunkIdx = boundaryPos >= 0
        ? Number(siblings[boundaryPos]?.chunkIdx)
        : null;
    return {
        anchorChunkIdx,
        maxVectorChunkIdx: Number.isFinite(boundaryChunkIdx) ? boundaryChunkIdx : null,
        boundaryPos,
        siblingCount: siblings.length,
        matchedCurrent: hasCurrentMatch,
        matchedFuture: firstFuturePos >= 0,
    };
}

export function niTbLightRecallCandidateAllowed(chunk, lightCtx) {
    if (!lightCtx) return true;
    const sourceChunkIdx = niGetVectorSourceChunkIdx(chunk);
    // 轻量模式无法证明来源位置时必须拒绝，不能失效后反而放行未来剧情。
    if (sourceChunkIdx == null || lightCtx.anchorChunkIdx == null) return false;
    return sourceChunkIdx <= lightCtx.anchorChunkIdx;
}

export function niFilterTbLightRecallCandidates(candidates, lightCtx) {
    const list = Array.isArray(candidates) ? candidates : [];
    if (!lightCtx) return list;
    const sourceSafe = list.filter(chunk => niTbLightRecallCandidateAllowed(chunk, lightCtx));
    const anchorChunkIdx = Number(lightCtx?.anchorChunkIdx);
    if (!Number.isFinite(anchorChunkIdx)) {
        // 找不到当前源分段的子块边界时，只保留能确定早于当前分段的内容。
        return [];
    }

    // chunkIdx 是“阶段内索引”，同一原文分段被相邻阶段复用时，各阶段中的
    // chunkIdx 不可直接互相比。因此按数据库阶段分别定位同源子块边界。
    const stageKey = chunk => {
        const stageIdx = Number(chunk?.stageIdx);
        return Number.isFinite(stageIdx) ? `stage:${stageIdx}` : 'stage:unknown';
    };
    const anchorGroups = new Map();
    sourceSafe.forEach(chunk => {
        if (niGetVectorSourceChunkIdx(chunk) !== anchorChunkIdx) return;
        const key = stageKey(chunk);
        if (!anchorGroups.has(key)) anchorGroups.set(key, []);
        anchorGroups.get(key).push(chunk);
    });
    const boundaries = new Map();
    anchorGroups.forEach((siblings, key) => {
        boundaries.set(key, niResolveTbLightRecallChunkBoundary(siblings, lightCtx));
    });

    return sourceSafe.filter(chunk => {
        const sourceChunkIdx = niGetVectorSourceChunkIdx(chunk);
        if (sourceChunkIdx < anchorChunkIdx) return true;
        if (sourceChunkIdx > anchorChunkIdx) return false;
        const boundary = boundaries.get(stageKey(chunk));
        if (!Number.isFinite(boundary?.maxVectorChunkIdx)) return false;
        return niFiniteNumber(chunk?.chunkIdx, Number.MAX_SAFE_INTEGER) <= boundary.maxVectorChunkIdx;
    });
}

export function niSplitRecallSections(text) {
    return niNormalizeRecallText(text)
        .split(/\n\s*---\s*\n/g)
        .map(section => section.trim())
        .filter(Boolean);
}

function niTbRecallNodeAnchors(node) {
    return [node?.title, ...niTbRecallBodyFragments(node), node?.time, node?.location]
        .map(value => String(value || '').trim())
        .filter(value => niNormalizeTbRecallMatchText(value).length >= 4)
        .sort((a, b) => b.length - a.length);
}

function niFindTbRecallNodeAnchor(text, node, { afterIndex = 0 } = {}) {
    const source = String(text || '');
    const lowerSource = source.toLowerCase();
    const start = Math.max(0, Number(afterIndex) || 0);
    let best = null;
    const anchors = niTbRecallNodeAnchors(node);
    for (const anchor of anchors) {
        const idx = lowerSource.indexOf(anchor.toLowerCase(), start);
        if (idx < 0) continue;
        if (!best || idx < best.idx || (idx === best.idx && anchor.length > best.length)) {
            best = { idx, length: anchor.length };
        }
    }
    return best;
}

export function niFindTbLightRecallAnchor(text, lightCtx) {
    return niFindTbRecallNodeAnchor(text, lightCtx);
}

export function niFindTbFutureRecallAnchor(text, lightCtx, { afterIndex = 0 } = {}) {
    const source = String(text || '');
    const futureNodes = Array.isArray(lightCtx?.futureNodes) ? lightCtx.futureNodes : [];
    let best = null;
    futureNodes.forEach(node => {
        const found = niFindTbRecallNodeAnchor(source, node, { afterIndex });
        if (!found) return;
        if (!best || found.idx < best.idx || (found.idx === best.idx && found.length > best.length)) {
            best = found;
        }
    });
    return best;
}

export function niTbCutSectionAtFutureTime(section, lightCtx) {
    const text = niNormalizeRecallText(section);
    const anchor = niFindTbLightRecallAnchor(text, lightCtx);
    const futureAnchor = niFindTbFutureRecallAnchor(text, lightCtx, {
        afterIndex: anchor ? anchor.idx + anchor.length : 0,
    });
    if (futureAnchor && anchor) {
        return text.slice(0, futureAnchor.idx).trim();
    }
    // 能确认这是未来节点、却找不到当前节点锚点时，整块都不安全。
    if (futureAnchor && !anchor) return '';
    if (!anchor) return text;

    const afterAnchor = text.slice(anchor.idx + anchor.length);
    const futureTimeMatch = afterAnchor.match(/\n\s*(?:时间[:：]\s*)?(?:第[一二三四五六七八九十百千万\d]+[章节回幕]|[一二三四五六七八九十〇零\d]+年(?:[一二三四五六七八九十〇零\d]+月)?(?:[一二三四五六七八九十〇零\d]+日)?|[一二三四五六七八九十〇零\d]+月[一二三四五六七八九十〇零\d]+日|翌日|次日|同日|当日|当夜|入夜|清晨|黄昏|午后|傍晚|深夜|第二天|第三天|数日后|几日后|不久后)[^\n]{0,40}/);
    if (!futureTimeMatch || futureTimeMatch.index == null) return text;
    const cutAt = anchor.idx + anchor.length + futureTimeMatch.index;
    return text.slice(0, cutAt).trim();
}

export function niApplyTbLightRecallCut(text, lightCtx) {
    if (!lightCtx) return text;
    const sections = niSplitRecallSections(text)
        .map(section => niTbCutSectionAtFutureTime(section, lightCtx))
        .filter(Boolean);
    return sections.join('\n\n---\n\n');
}

// ============================================================
// Recall service
// ============================================================

const VECTOR_QUERY_INSTRUCTION = 'Instruct: 根据以下文本内容，找出向量块中与当前场景、人物、事件最相关的片段\nQuery: ';

export function niShouldUseVectorQueryInstruction(modelName = '') {
    const name = String(modelName || '').trim().toLowerCase();
    if (!name) return false;
    // OpenAI / Gemini 等标准双塔模型加中文 Instruct 前缀会系统性拉偏向量分布；
    // 仅对显式支持 Instruct 前缀的嵌入模型家族启用。
    return /(qwen|bge|e5|instruct|gte|jina|nv-embed|m3e|bilingual)/i.test(name);
}

export function createVectorRecallService({
    getSettings,
    getState,
    defaultSettings,
    dbLoadByNovel,
    cosineSim,
    isVectorRowCompatible,
    embeddingClient,
    onVectorQueryCompared,
    logger = console,
} = {}) {
    const { niRequestEmbeddings, embedText } = embeddingClient;
    let cachedNovelKey = '';
    let cachedRows = null;
    let cachedRowsByStage = null;

    function invalidateCache() {
        cachedNovelKey = '';
        cachedRows = null;
        cachedRowsByStage = null;
    }

    async function loadCachedRows(novelKey) {
        const key = String(novelKey || '');
        if (cachedRows && cachedRowsByStage && cachedNovelKey === key) {
            return { rows: cachedRows, rowsByStage: cachedRowsByStage };
        }
        const loaded = await dbLoadByNovel();
        const rows = (Array.isArray(loaded) ? loaded : []).filter(isVectorRowCompatible);
        const rowsByStage = new Map();
        rows.forEach(row => {
            const stageIdx = chunkStageIdx(row);
            if (stageIdx == null) return;
            if (!rowsByStage.has(stageIdx)) rowsByStage.set(stageIdx, []);
            rowsByStage.get(stageIdx).push(row);
        });
        cachedNovelKey = key;
        cachedRows = rows;
        cachedRowsByStage = rowsByStage;
        return { rows, rowsByStage };
    }

    function getEnabledStages(stageList) {
        if (stageList !== undefined && stageList !== null) {
            return new Set(niNormalizeRecallStageIndices(stageList));
        }
        const state = getState();
        return new Set(Object.entries(state?.stageStates || {})
            .filter(([, on]) => on)
            .map(([key]) => Number(key))
            .filter(stageIdx => state?.stageVecDone?.[stageIdx]));
    }

    function chunkStageIdx(chunk) {
        const stageIdx = Number(chunk?.stageIdx);
        return Number.isFinite(stageIdx) && stageIdx > 0 ? stageIdx : null;
    }

    function formatRecallText({ currentText = '', historicalText = '' } = {}, opts = {}) {
        const current = String(currentText || '').trim();
        const historical = String(historicalText || '').trim();
        const splitSections = opts.splitSections === true ||
            (Array.isArray(opts.historicalStages) && opts.historicalStages.length > 0);
        if (!splitSections) return current || historical;
        const sections = [];
        if (current) sections.push(`【当前阶段原著片段】\n${current}`);
        if (historical) sections.push(`【原著前情片段】\n${historical}`);
        return sections.join('\n\n');
    }

    /**
 * 向量块的注入体积此前完全由「固定字数 × 召回段数」决定，单轮只有两千 Token 上下。
 * 这里按用户配置的单轮 Token 上限换算成字符预算，按得分优先、故事顺序收尾地裁剪
 * 已选中的召回片段，超出预算的低分块直接丢弃。
 */
function niTrimRecallSelectionToCharBudget(selected, maxChars) {
    const list = Array.isArray(selected) ? selected : [];
    const budget = Math.max(0, parseInt(maxChars, 10) || 0);
    if (!list.length) return list;
    // 预算为 0 时以前是原样返回整批块，等于「预算调得越小反而注入越多」；这里必须裁空。
    if (budget <= 0) return [];
    const budgeted = [];
    // 分隔符按 join('\n\n---\n\n') 的实际长度算，否则每多一块就比预算多算 4 个字符。
    const separatorChars = 8;
    let used = 0;
    for (const chunk of list) {
        const text = String(chunk?.text || '').trim();
        if (!text) continue;
        const cost = text.length + (budgeted.length ? separatorChars : 0);
        if (used + cost > budget) break;
        budgeted.push(chunk);
        used += cost;
    }
    return budgeted.sort(niCompareRecallStoryOrder);
}

function niRecallSelectionCharCount(list) {
    const items = Array.isArray(list) ? list : [];
    return items.reduce((total, chunk, index) => {
        const text = String(chunk?.text || '').trim();
        if (!text) return total;
        return total + text.length + (index ? 4 : 0);
    }, 0);
}

function selectRecallTexts(allChunks, queryVector, {
        currentStages = [],
        historicalStages = [],
        topK,
        historyTopK,
        keepTopN = 0,
        thresh,
        lightCtx = null,
        nodeCtx = null,
        keywordTerms = [],
        maxChars = 0,
        historyMaxChars = 0,
        excludeChunkIdxs = [],
        excludeStageIdxs = [],
        historyQueryVector = null,
    } = {}) {
        const currentSet = new Set(niNormalizeRecallStageIndices(currentStages));
        const historicalSet = new Set(niNormalizeRecallStageIndices(historicalStages));
        // 用户显式屏蔽的阶段连召回池都不进（当前池与前情池都排除），
        // 与只把块过滤掉相比更彻底，也避免它继续占用 topK 名额。
        new Set(niNormalizeRecallStageIndices(excludeStageIdxs)).forEach(stageIdx => {
            currentSet.delete(stageIdx);
            historicalSet.delete(stageIdx);
        });
        currentSet.forEach(stageIdx => historicalSet.delete(stageIdx));
        const searchableStages = new Set([...currentSet, ...historicalSet]);
        const excludedChunkIdxs = new Set(
            (Array.isArray(excludeChunkIdxs) ? excludeChunkIdxs : [])
                .map(chunkIdx => Number(chunkIdx))
                .filter(chunkIdx => Number.isFinite(chunkIdx) && chunkIdx >= 0),
        );
        const compatibleChunks = (Array.isArray(allChunks) ? allChunks : [])
            .filter(isVectorRowCompatible)
            .filter(chunk => searchableStages.has(chunkStageIdx(chunk)))
            .filter(chunk => !excludedChunkIdxs.size
                || !excludedChunkIdxs.has(niResolveVectorChunkIdxForBlock(chunk)));

        const scoreChunkWith = vec => chunk => {
            const semanticScore = cosineSim(vec, chunk.vector);
            const keywordBonus = niRecallKeywordBonus(chunk.text, keywordTerms);
            return {
                ...chunk,
                semanticScore,
                keywordBonus,
                score: semanticScore + keywordBonus,
            };
        };
        const scoreChunk = scoreChunkWith(queryVector);
        const histVec = (Array.isArray(historyQueryVector) && historyQueryVector.length) ? historyQueryVector : queryVector;
        const scoreHistoricalChunk = scoreChunkWith(histVec);

        const scoredCurrentCandidates = compatibleChunks
            .filter(chunk => currentSet.has(chunkStageIdx(chunk)))
            .filter(chunk => isVectorDimensionCompatible(chunk, queryVector.length))
            .map(scoreChunk);
        // 保底召回要「按分数一路往下补」，所以它需要一份只过了轻量过滤、没按阈值筛的池子。
        const lightCurrentCandidates = niFilterTbLightRecallCandidates(scoredCurrentCandidates, lightCtx);
        const currentCandidates = lightCurrentCandidates
            .filter(chunk => chunk.score >= thresh);
        const scoredHistoricalCandidates = compatibleChunks
            .filter(chunk => historicalSet.has(chunkStageIdx(chunk)))
            .filter(chunk => isVectorDimensionCompatible(chunk, histVec.length))
            .map(scoreHistoricalChunk);
        // 前情片段讲的是几十章前的事，与「当前节点＋最近消息」的查询天然不相似，
        // 分数普遍落在当前阈值之下；当前池还额外享有关键词与节点邻近加分。共用
        // 同一条线的结果是前情池恒空，向量召回「能召回前情」这一优势直接失效。
        const historyThresh = niResolveHistoryRecallThreshold(thresh);
        const historicalCandidates = niFilterTbLightRecallCandidates(scoredHistoricalCandidates, lightCtx)
            .filter(chunk => chunk.score >= historyThresh);

        const currentLimit = Math.max(1, parseInt(topK, 10) || 1);
        // 「前情最多召回片段数」支持 0 = 不注入前情：0 是有效值，不能落进 || 的默认分支。
        const rawHistoryTopK = parseInt(historyTopK, 10);
        const historyLimit = Number.isFinite(rawHistoryTopK) && rawHistoryTopK >= 0
            ? rawHistoryTopK
            : Math.min(2, currentLimit);
        // 阈值是「及格线」不是「名额」，所以它在排序之后才生效：
        //   没开保底 -> 只留及格的块，再按 topK 截断（与旧行为一致）。
        //   开了保底 -> 按分数一路往下补到保底数（还能让节点邻近加分影响取舍），
        //              但仍像以前一样丢掉不及格的块；能装多少由 Token 预算决定。
        // 之前阈值在候选池阶段就先把不及格的块删掉了，后一步无块可补，
        // 用户把「最多召回片段数」设成 40 也只能拿到侥幸及格的寥寥几块。
        const keepLimit = Math.max(0, parseInt(keepTopN, 10) || 0);
        const sliceLimit = Math.max(currentLimit, keepLimit);
        let currentSelected;
        if (keepLimit > 0) {
            // 保底补位必须能取到「不及格」的块，所以从没过阈值的那份池子里排；
            // 但轻量过滤不能跳（否则补位块可能来自未来剧情，等于剧透），
            // 有当前节点时仍按节点邻近度排序，与上面的 niSelectNodeAwareRecallCandidates 一致。
            const ranked = niRankRecallCandidates(lightCurrentCandidates, { minScore: 0 });
            if (nodeCtx) {
                ranked.sort((a, b) => niNodeAwareRecallScore(b, nodeCtx) - niNodeAwareRecallScore(a, nodeCtx)
                    || niFiniteNumber(b?.score, 0) - niFiniteNumber(a?.score, 0));
            }
            currentSelected = ranked.slice(0, Math.max(currentLimit, keepLimit));
            // 「及格优先」：先保持「及格块优先、分数降序」完成预算裁剪，最后再按故事先后排序，
            // 避免超预算时反向丢弃故事靠后（最贴近当前剧情）的高分片段。
            currentSelected = currentSelected
                .map((chunk, index) => ({ chunk, index, weak: niFiniteNumber(chunk?.score, 0) < thresh }))
                .sort((a, b) => (a.weak === b.weak ? a.index - b.index : (a.weak ? 1 : -1)))
                .map(item => item.chunk);
        } else {
            currentSelected = nodeCtx
                ? niSelectNodeAwareRecallCandidates(currentCandidates, currentLimit, nodeCtx, { minScore: thresh })
                : niSelectSemanticRecallCandidates(currentCandidates, currentLimit, { minScore: thresh });
            // 非保底模式在预算裁剪前也保持得分降序，裁剪后再恢复故事顺序。
            currentSelected = currentSelected.slice().sort((a, b) =>
                (nodeCtx ? niNodeAwareRecallScore(b, nodeCtx) - niNodeAwareRecallScore(a, nodeCtx) : 0)
                || niFiniteNumber(b?.score, 0) - niFiniteNumber(a?.score, 0),
            );
        }
        // 当前池先占用其选中的原文块，历史池不能再把同一源块补进来。
        // 这样既保留双池独立名额，又避免同一段原文在两个区块重复注入。
        const currentDedupKeys = new Set();
        currentSelected.forEach(chunk => {
            niGetRecallChunkDedupKeys(chunk).forEach(key => currentDedupKeys.add(key));
        });
        const distinctHistoricalCandidates = historicalCandidates
            .filter(chunk => !niRecallChunkOverlapsKeys(chunk, currentDedupKeys));
        const historicalSelected = historyLimit > 0
            ? niSelectSemanticRecallCandidates(
                distinctHistoricalCandidates,
                historyLimit,
                { minScore: historyThresh },
            )
            : [];

        const join = selected => selected
            .map(chunk => {
                const sourceChunkIdx = niGetVectorSourceChunkIdx(chunk);
                const anchorChunkIdx = Number(lightCtx?.anchorChunkIdx);
                if (!lightCtx || !Number.isFinite(sourceChunkIdx) || !Number.isFinite(anchorChunkIdx)) {
                    return String(chunk?.text || '').trim();
                }
                if (sourceChunkIdx < anchorChunkIdx) return String(chunk?.text || '').trim();
                if (sourceChunkIdx > anchorChunkIdx) return '';
                return niTbCutSectionAtFutureTime(chunk?.text, lightCtx);
            })
            .map(text => String(text || '').trim())
            .filter(Boolean)
            .join('\n\n---\n\n');
        // 先裁剪当前池，再按「当前池真正吃掉的字符数」扣减前情池预算。
        // 这里必须用裁剪后的结果计数：用 selection 里的当前池原始字符数会把
        // 已经丢弃的块也算进开销，前情池被过度压缩；而用历史池自己的满额预算
        // 又会让「当前 + 前情」两份合计顶破单轮上限。
        const budgetedCurrentSelected = niTrimRecallSelectionToCharBudget(currentSelected, maxChars)
            .slice()
            .sort(niCompareRecallStoryOrder);
        const currentText = join(budgetedCurrentSelected);
        const currentUsedChars = currentText ? currentText.length + 4 : 0;
        const remainingChars = Math.max(0, historyMaxChars - currentUsedChars);
        const historicalByScore = historicalSelected.slice()
            .sort((a, b) => niFiniteNumber(b?.score, 0) - niFiniteNumber(a?.score, 0));
        const budgetedHistoricalSelected = niTrimRecallSelectionToCharBudget(historicalByScore, remainingChars)
            .slice()
            .sort(niCompareRecallStoryOrder);
        // ── 召回溯源：把「谁进来了、谁被丢掉、为什么」一并回传 ──
        // 只做记录，不参与排序；调用方不传 onTrace 时这点开销可以忽略。
        const traceTerms = (Array.isArray(keywordTerms) ? keywordTerms : [])
            .map(term => String(term || '').trim())
            .filter(Boolean);
        const budgetedIdx = new Set(
            (Array.isArray(budgetedCurrentSelected) ? budgetedCurrentSelected : [])
                .map(item => niResolveVectorChunkIdxForBlock(item)),
        );
        const traceRow = (chunk, kept) => {
            const text = String(chunk?.text || '');
            const hits = traceTerms.filter(term => text.includes(term));
            return {
                chunkIdx: niResolveVectorChunkIdxForBlock(chunk),
                stageIdx: chunkStageIdx(chunk),
                score: Number(chunk?.score) || 0,
                semanticScore: Number(chunk?.semanticScore) || 0,
                keywordBonus: Number(chunk?.keywordBonus) || 0,
                hits,
                kept: !!kept,
            };
        };
        const trace = {
            thresh,
            historyThresh,
            maxChars,
            historyMaxChars,
            currentLimit,
            historyLimit,
            keepLimit,
            rows: (Array.isArray(currentSelected) ? currentSelected : [])
                .map(chunk => traceRow(chunk, budgetedIdx.has(niResolveVectorChunkIdxForBlock(chunk)))),
            historyRows: (Array.isArray(historicalSelected) ? historicalSelected : [])
                .map(chunk => traceRow(chunk, true)),
            stats: {
                candidateTotal: scoredCurrentCandidates.length,
                passedThreshold: currentCandidates.length,
                recalled: (Array.isArray(currentSelected) ? currentSelected : []).length,
                budgetDropped: (Array.isArray(currentSelected) ? currentSelected : [])
                    .filter(chunk => !budgetedIdx.has(niResolveVectorChunkIdxForBlock(chunk))).length,
                historyRecalled: (Array.isArray(historicalSelected) ? historicalSelected : []).length,
                excludedBlocks: excludedChunkIdxs.size,
                excludedStages: niNormalizeRecallStageIndices(excludeStageIdxs || []),
                keywordTerms: traceTerms,
            },
        };
        return {
            compatibleChunks,
            currentText,
            historicalText: join(budgetedHistoricalSelected),
            trace,
        };
    }

    async function loadAndSelectRecall(queryVector, stageList, opts = {}) {
        const cfg = getSettings?.() || {};
        const novelKey = String(getState()?.novelKey || '');
        const currentStages = getEnabledStages(stageList);
        const historicalStages = niNormalizeRecallStageIndices(opts.historicalStages);
        const searchableStages = new Set([
            ...currentStages,
            ...historicalStages,
        ]);
        if (!searchableStages.size || !queryVector?.length) return null;

        let cached;
        try {
            cached = await loadCachedRows(novelKey);
        } catch (error) {
            logger.warn('[NI] 加载向量失败:', error);
            niSetVectorRecallError(`读取向量索引失败：${error?.message || error}`);
            return null;
        }

        const compatibleRows = [];
        searchableStages.forEach(stageIdx => {
            const rows = cached.rowsByStage.get(stageIdx);
            if (rows?.length) compatibleRows.push(...rows);
        });
        try {
            onVectorQueryCompared?.(compatibleRows, queryVector.length, { novelKey });
        } catch (error) {
            logger.warn('[NI] 更新向量兼容提示失败:', error);
        }

        const thresh = opts.thresh ?? cfg.recallThresh ?? defaultSettings.recallThresh;
        let resolvedCurrentStages = [...currentStages];
        let resolvedHistoricalStages = historicalStages;

        // 非穿书模式没有进度信息，调用方会要求从得分分布反推锚点阶段。锚点只能
        // 从当前池（已启用＋已向量）里选：前情池允许包含用户关掉的阶段，拿它定位
        // 「用户在玩哪」会误判。这里复用已缓存的向量行做一次本地打分，不额外请求 API。
        if (opts.inferAnchorStage === true && resolvedCurrentStages.length > 1) {
            const scored = compatibleRows
                .filter(chunk => currentStages.has(chunkStageIdx(chunk)))
                .filter(chunk => isVectorDimensionCompatible(chunk, queryVector.length))
                .map(chunk => ({
                    stageIdx: chunkStageIdx(chunk),
                    score: cosineSim(queryVector, chunk.vector) + niRecallKeywordBonus(chunk.text, opts.keywordTerms),
                }));
            const anchorStageIdx = niInferAnchorStageFromScoredChunks(scored, { minScore: thresh });
            if (anchorStageIdx != null) {
                const earlier = resolvedCurrentStages.filter(stageIdx => stageIdx < anchorStageIdx);
                resolvedCurrentStages = [anchorStageIdx];
                resolvedHistoricalStages = niNormalizeRecallStageIndices([
                    ...resolvedHistoricalStages,
                    ...earlier,
                ]);
            }
        }

        // 单轮注入体积由 Token 预算换算成字符预算：当前阶段片段优先占用，
        // 剩下的留给原著前情，装不下就丢低分块，而不是把正文撑爆。
        const budgetChars = niVectorInjectionCharBudget(
            opts.maxTokens ?? cfg.vecInjMaxTokens ?? defaultSettings.vecInjMaxTokens
                ?? NI_VEC_INJECTION_MAX_TOKENS_DEFAULT,
        );
        // 两个池共用同一份预算：显式给了 historyMaxChars 就按它，否则前情只能
        // 用当前池没吃完的余额，避免「当前 20000 + 前情 20000」把正文翻倍撑爆。
        const historyReserveChars = Number(opts.historyMaxChars) > 0
            ? Math.min(budgetChars, parseInt(opts.historyMaxChars, 10))
            : budgetChars;

        return selectRecallTexts(compatibleRows, queryVector, {
            currentStages: resolvedCurrentStages,
            historicalStages: resolvedHistoricalStages,
            topK: opts.topK ?? cfg.recallTopK ?? defaultSettings.recallTopK,
            historyTopK: opts.historyTopK ?? cfg.vecHistoryTopK ?? defaultSettings.vecHistoryTopK,
            // 「保底召回片段数」必须在这里兜底读取设置：只依赖调用方透传时，
            // 少传一次就等于功能失效——用户设了 40 仍然只拿到 3~4 块。
            keepTopN: opts.keepTopN ?? cfg.vecKeepTopN ?? defaultSettings.vecKeepTopN ?? 0,
            thresh,
            lightCtx: opts.lightRecallContext || null,
            nodeCtx: opts.nodeRecallContext || opts.lightRecallContext || null,
            keywordTerms: opts.keywordTerms,
            maxChars: budgetChars,
            historyMaxChars: historyReserveChars,
            excludeChunkIdxs: opts.excludeChunkIdxs,
            excludeStageIdxs: opts.excludeStageIdxs,
            historyQueryVector: opts.historyQueryVector || null,
        });
    }

    async function recallRelevantWeighted(weightedQueries, stageList, opts = {}) {
        const queries = (Array.isArray(weightedQueries) ? weightedQueries : [])
            .map(query => ({
                text: String(query?.text || '').trim(),
                weight: Number(query?.weight) || 0,
            }))
            .filter(query => query.text && query.weight > 0);
        if (!queries.length) return '';

        const currentStages = getEnabledStages(stageList);
        const historicalStages = niNormalizeRecallStageIndices(opts.historicalStages);
        if (!currentStages.size && !historicalStages.length) return '';

        const cfg = getSettings?.() || {};
        const queryPrefix = niShouldUseVectorQueryInstruction(cfg.vecModel ?? defaultSettings?.vecModel)
            ? VECTOR_QUERY_INSTRUCTION
            : '';
        const inputs = queries.map(query => queryPrefix + query.text);
        let vectors;
        try {
            // 所有引子在一轮批量请求中完成，只产生一次 Embedding API 调用。
            vectors = await niRequestEmbeddings(inputs);
        } catch (error) {
            logger.warn('[NI] 加权查询向量化失败:', error);
            niSetVectorRecallError(`向量化查询失败：${error?.message || error}`);
            return '';
        }
        if (!Array.isArray(vectors) || vectors.length !== queries.length || !vectors[0]?.length) return '';

        const combined = niCombineWeightedQueryVectors(vectors, queries);
        // 双 Query 分离（零额外 API 费用）：前情池仅使用对话查询向量（剥离高权重当前节点上下文），
        // 避免玩家在对话中主动提及几十章前旧伏笔时，查询向量被当前节点强行拉回当下。
        const dialogueIndices = [];
        queries.forEach((query, idx) => {
            if (query.weight <= 1.05) dialogueIndices.push(idx);
        });
        const historyQueryVector = dialogueIndices.length > 0 && dialogueIndices.length < queries.length
            ? niCombineWeightedQueryVectors(
                dialogueIndices.map(idx => vectors[idx]),
                dialogueIndices.map(idx => queries[idx]),
            )
            : combined;
        const selection = await loadAndSelectRecall(combined, [...currentStages], {
            ...opts,
            historicalStages,
            historyQueryVector,
        });
        if (!selection) return '';
        // 溯源只在预览时用；正常注入路径不传 onTrace，什么都不多做。
        if (typeof opts.onTrace === 'function') {
            try { opts.onTrace(selection.trace || null); } catch (error) { logger.warn('[NI] 溯源回调失败:', error); }
        }
        return formatRecallText(selection, { ...opts, historicalStages });
    }

    async function recallRelevant(queryText, stageList, opts = {}) {
        const currentStages = getEnabledStages(stageList);
        const historicalStages = niNormalizeRecallStageIndices(opts.historicalStages);
        if (!currentStages.size && !historicalStages.length) return '';

        const cfg = getSettings?.() || {};
        const queryPrefix = niShouldUseVectorQueryInstruction(cfg.vecModel ?? defaultSettings?.vecModel)
            ? VECTOR_QUERY_INSTRUCTION
            : '';
        let queryVector;
        try {
            queryVector = await embedText(queryPrefix + String(queryText || ''));
        } catch (error) {
            logger.warn('[NI] 查询向量化失败:', error);
            niSetVectorRecallError(`向量化查询失败：${error?.message || error}`);
            return '';
        }

        const selection = await loadAndSelectRecall(queryVector, [...currentStages], {
            ...opts,
            historicalStages,
        });
        if (!selection) return '';
        return formatRecallText(selection, { ...opts, historicalStages });
    }

    return {
        recallRelevantWeighted,
        recallRelevant,
        invalidateCache,
    };
}

// ============================================================
// Vectorization preparation and completion
// ============================================================

export function collectSelectedVectorStages(checkElements = []) {
    const selectedStages = new Set();
    checkElements.forEach(element => {
        if (element.checked) selectedStages.add(parseInt(element.value));
    });
    return selectedStages;
}

export function restoreSelectedVectorStages(checkElements = [], selectedStages = new Set()) {
    checkElements.forEach(element => {
        element.checked = selectedStages.has(parseInt(element.value));
    });
}

export function reconcileVectorStageSelection(session = {}, stageCount = 0, stageVecDone = {}) {
    const count = Math.max(0, parseInt(stageCount, 10) || 0);
    session.selected = session.selected instanceof Set ? session.selected : new Set();
    session.knownStages = session.knownStages instanceof Set ? session.knownStages : new Set();
    session.userModified = !!session.userModified;

    if (!session.userModified) {
        session.selected.clear();
        session.knownStages.clear();
        for (let stageIdx = 1; stageIdx <= count; stageIdx++) {
            session.knownStages.add(stageIdx);
            if (!stageVecDone?.[stageIdx]) session.selected.add(stageIdx);
        }
        return session;
    }

    [...session.knownStages].forEach(stageIdx => {
        if (stageIdx > count) {
            session.knownStages.delete(stageIdx);
            session.selected.delete(stageIdx);
        }
    });
    for (let stageIdx = 1; stageIdx <= count; stageIdx++) {
        if (session.knownStages.has(stageIdx)) continue;
        session.knownStages.add(stageIdx);
        if (!stageVecDone?.[stageIdx]) session.selected.add(stageIdx);
    }
    return session;
}

export function vectorSourceTextForChunk(state, chunkIdx) {
    return (state.chunkResults[chunkIdx] && state.chunkResults[chunkIdx].trim())
        ? state.chunkResults[chunkIdx]
        : (state.chunks[chunkIdx] || '');
}

export function mapVectorTextSubChunks(text, sourceChunkIdx, {
    splitTextFn = splitText,
    charLimit = 500,
} = {}) {
    return splitTextFn(text, charLimit).map(subChunkText => ({
        text: subChunkText,
        sourceChunkIdx,
    }));
}

export function buildVectorStageBuckets(state, selectedStages, {
    splitTextFn = splitText,
    getAssignedStagesForChunkFn = getAssignedStagesForChunk,
    charLimit = 500,
} = {}) {
    const stageBuckets = {};
    for (let chunkIdx = 0; chunkIdx < state.chunkStatus.length; chunkIdx++) {
        if (state.chunkStatus[chunkIdx] !== 'done') continue;
        const vectorText = vectorSourceTextForChunk(state, chunkIdx);
        if (!vectorText.trim()) continue;

        const assignedStages = getAssignedStagesForChunkFn(state, chunkIdx);
        if (!assignedStages.length) continue;

        for (const stageIdx of assignedStages) {
            if (!selectedStages.has(stageIdx)) continue;
            if (!stageBuckets[stageIdx]) stageBuckets[stageIdx] = [];
            stageBuckets[stageIdx].push(...mapVectorTextSubChunks(vectorText, chunkIdx, {
                splitTextFn,
                charLimit,
            }));
        }
    }
    return stageBuckets;
}

export function calculateVectorizationPlan(stageBuckets, selectedStages) {
    const stageIdxList = Object.keys(stageBuckets).map(Number);
    const totalChunks = stageIdxList.reduce((total, stageIdx) => total + stageBuckets[stageIdx].length, 0);
    const expectedByStage = {};
    const stagesWithoutExpected = [];

    selectedStages.forEach(stageIdx => {
        const expected = stageBuckets[stageIdx]?.length || 0;
        if (expected > 0) expectedByStage[Number(stageIdx)] = expected;
        else stagesWithoutExpected.push(Number(stageIdx));
    });

    return {
        stageIdxList,
        totalChunks,
        expectedByStage,
        stagesWithoutExpected,
    };
}

export function calculateVectorizationCompletion(stageBuckets, selectedStages, stageFailCount = {}) {
    const failedStages = Object.keys(stageFailCount).map(Number);
    const failedChunkCount = failedStages.reduce((total, stageIdx) => total + stageFailCount[stageIdx], 0);
    const stageResults = {};

    selectedStages.forEach(stageIdx => {
        const numericStageIdx = Number(stageIdx);
        const total = stageBuckets[stageIdx]?.length || 0;
        const failed = stageFailCount[stageIdx] || 0;
        stageResults[numericStageIdx] = {
            total,
            failed,
            done: total > 0 && failed === 0,
            status: total <= 0 ? 'empty' : (failed > 0 ? 'failed' : 'done'),
        };
    });

    return {
        failedStages,
        failedChunkCount,
        completedStageCount: selectedStages.size - failedStages.length,
        hasFailures: failedStages.length > 0,
        stageResults,
    };
}


// ============================================================
// IndexedDB and vectorization controller
// ============================================================

export function createVectorController({
    state: S,
    getSettings,
    defaultSettings,
    indexedDB: indexedDb = globalThis.indexedDB,
    dbName,
    dbVersion,
    dbStore,
    persistSettingsDebounced,
    q,
    qa,
    alert,
    confirm,
    logger = console,
    canUseDerivedModules,
    hasLoadedChunks,
    ensureChunksLoaded,
    serverLoadHeavy,
    concurrencyLimit,
    setBtn,
    niRequestEmbeddings,
    buildStages,
    saveSettings,
    escapeHtml,
    togglePanel,
    onVectorRowsChanged,
} = {}) {
    const console = logger;
    const vectorStageSelections = new Map();
    let renderedVectorSelectionKey = '';

    function niVectorSelectionKey() {
        return String(S.novelKey || S.fileFingerprint || '__unsaved__');
    }

    function niGetVectorStageSelection(key, stageCount) {
        let session = vectorStageSelections.get(key);
        if (!session) {
            session = { selected: new Set(), knownStages: new Set(), userModified: false };
            vectorStageSelections.set(key, session);
        }
        return reconcileVectorStageSelection(session, stageCount, S.stageVecDone);
    }

    function niCaptureVecStageSelection(key = renderedVectorSelectionKey) {
        if (!key) return;
        const checkboxes = qa('#ni-vec-stage-selector .ni-vec-stage-chk');
        if (!checkboxes.length) return;
        const session = niGetVectorStageSelection(key, checkboxes.length);
        if (!session.userModified) return;
        session.selected = collectSelectedVectorStages(checkboxes);
        session.knownStages = new Set(
            Array.from(checkboxes, element => parseInt(element.value)).filter(Number.isFinite),
        );
    }

    function niBindVecStageSelectionTracking() {
        qa('#ni-vec-stage-selector .ni-vec-stage-chk').forEach(element => {
            if (element.dataset.niVecSelectionBound === '1') return;
            element.dataset.niVecSelectionBound = '1';
            element.addEventListener('change', () => {
                const session = niGetVectorStageSelection(renderedVectorSelectionKey, qa('#ni-vec-stage-selector .ni-vec-stage-chk').length);
                session.userModified = true;
                niCaptureVecStageSelection();
            });
        });
        ['#ni-vsp-all', '#ni-vsp-none', '#ni-vsp-pending'].forEach(selector => {
            const button = q(selector);
            if (!button || button.dataset.niVecSelectionBound === '1') return;
            button.dataset.niVecSelectionBound = '1';
            // 批量按钮的实际勾选逻辑由外层委托事件执行；事件冒泡结束后再读取最终状态。
            button.addEventListener('click', () => Promise.resolve().then(() => {
                const session = niGetVectorStageSelection(renderedVectorSelectionKey, qa('#ni-vec-stage-selector .ni-vec-stage-chk').length);
                session.userModified = true;
                niCaptureVecStageSelection();
            }));
        });
    }
    // ============================================================
    // IndexedDB 封装
    // ============================================================
    
    // 指纹只记录向量来源，供导出和诊断使用；不参与兼容性拦截。
    function getVectorFingerprint() {
        const cfg = getSettings() || {};
        const url   = (cfg.vecUrl   || 'https://api.openai.com/v1').replace(/\/+$/, '');
        const model = (cfg.vecModel || 'text-embedding-3-large').trim();
        return `${url}|${model}`;
    }
    
    async function dbOpen() {
        if (S.db) {
            try { S.db.transaction(dbStore, 'readonly'); return S.db; } catch (_) {
                try { S.db.close(); } catch (__) {}
                S.db = null;
            }
        }
        return new Promise((resolve, reject) => {
            const req = indexedDb.open(dbName, dbVersion);
            req.onupgradeneeded = (ev) => {
                const db = req.result;
                if (!db.objectStoreNames.contains(dbStore)) {
                    const store = db.createObjectStore(dbStore, { keyPath: 'key' });
                    store.createIndex('novelKey', 'novelKey', { unique: false });
                }
                // v2：添加 fingerprint 索引
                if (ev.oldVersion < 2) {
                    const store = req.transaction.objectStore(dbStore);
                    if (!store.indexNames.contains('fingerprint')) {
                        store.createIndex('fingerprint', 'fingerprint', { unique: false });
                    }
                }
            };
            req.onsuccess = () => {
                S.db = req.result;
                S.db.onversionchange = () => { S.db.close(); S.db = null; };
                S.db.onclose = () => { S.db = null; };
                resolve();
            };
            req.onerror = () => reject(req.error);
        });
    }
    
    // 写入时将 vector 转为 ArrayBuffer 二进制，同时记录 fingerprint
    async function dbSaveChunk(stageIdx, chunkIdx, vector, text, meta = {}) {
        await dbOpen();
        const key = `${S.novelKey}_s${stageIdx}_c${chunkIdx}`;
        const fingerprint = getVectorFingerprint();
        return new Promise((resolve, reject) => {
            const tx = S.db.transaction(dbStore, 'readwrite');
            tx.objectStore(dbStore).put({
                key,
                novelKey: S.novelKey,
                stageIdx,
                chunkIdx,
                sourceChunkIdx: meta.sourceChunkIdx ?? chunkIdx,
                vector: vecToBuffer(vector),   // ← 二进制存储
                text,
                fingerprint,
            });
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });
    }
    
    // 读出时将 ArrayBuffer 还原为 number[]，兼容旧版 JSON 数组格式
    async function dbLoadByNovel() {
        await dbOpen();
        return new Promise((resolve, reject) => {
            const tx = S.db.transaction(dbStore, 'readonly');
            const idx = tx.objectStore(dbStore).index('novelKey');
            const req = idx.getAll(S.novelKey);
            req.onsuccess = () => {
                const rows = (req.result || []).map(r => ({ ...r, vector: bufferToVec(r.vector) }));
                resolve(rows);
            };
            req.onerror = () => reject(req.error);
        });
    }

    async function niNotifyVectorRowsChanged(rows = null, novelKey = S.novelKey) {
        if (typeof onVectorRowsChanged !== 'function') return;
        try {
            const currentRows = rows ?? (novelKey ? await dbLoadByNovel() : []);
            await onVectorRowsChanged(currentRows, { novelKey: String(novelKey || '') });
        } catch (e) {
            console.warn('[NI] 更新向量来源提示失败:', e);
        }
    }
    
    async function dbClearNovel(targetKey) {
        await dbOpen();
        const key = targetKey || S.novelKey;
        if (!key) return;
        await new Promise((resolve, reject) => {
            const tx = S.db.transaction(dbStore, 'readwrite');
            const store = tx.objectStore(dbStore);
            const idx = store.index('novelKey');
            const req = idx.openCursor(key);
            req.onsuccess = () => {
                const cursor = req.result;
                if (cursor) { cursor.delete(); cursor.continue(); }
            };
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });
        if (S.novelKey === key) await niNotifyVectorRowsChanged([], key);
    }
    
    async function dbCloneNovelKey(fromKey, toKey) {
        if (!fromKey || !toKey || fromKey === toKey) return 0;
        await dbOpen();
        return new Promise((resolve, reject) => {
            const tx = S.db.transaction(dbStore, 'readwrite');
            const store = tx.objectStore(dbStore);
            const idx = store.index('novelKey');
            const req = idx.openCursor(fromKey);
            let count = 0;
            req.onsuccess = () => {
                const cursor = req.result;
                if (!cursor) return;
                const row = cursor.value || {};
                const stageIdx = Number(row.stageIdx);
                const chunkIdx = Number(row.chunkIdx);
                store.put({
                    ...row,
                    key: `${toKey}_s${stageIdx}_c${chunkIdx}`,
                    novelKey: toKey,
                    stageIdx,
                    chunkIdx,
                });
                count++;
                cursor.continue();
            };
            tx.oncomplete = () => resolve(count);
            tx.onerror = () => reject(tx.error);
        });
    }
    
    function persistVecState() {
        const cfg = getSettings();
        cfg._vecDone       = S.vecDone;
        cfg._stageVecDone  = S.stageVecDone;
        cfg._stageVecExpected = S.stageVecExpected;
        persistSettingsDebounced();
    }

    async function niBackfillStageVecExpected(rows, novelKey) {
        if (!novelKey || S.novelKey !== novelKey) return false;
        const missingStages = findVectorStagesMissingExpected(
            rows,
            S.stageVecExpected,
        );
        if (!missingStages.size) return false;

        // 旧版本或中断任务可能已经写入向量块，却还没来得及保存预期块数。
        // 只有能从当前小说的压缩正文重建完整分桶时才回填，避免把残缺向量误判为完成。
        if ((!Array.isArray(S.chunkStatus) || S.chunkStatus.length === 0) && typeof serverLoadHeavy === 'function') {
            try {
                await serverLoadHeavy(novelKey, S.heavyFileKey, { chunks: false });
            } catch (e) {
                console.warn('[NI] 修复向量预期块数时加载分段状态失败:', e);
            }
        }
        if (S.novelKey !== novelKey) return false;
        if (typeof canUseDerivedModules !== 'function' || !canUseDerivedModules(S)) return false;
        if (typeof hasLoadedChunks !== 'function' || !hasLoadedChunks()) {
            if (typeof ensureChunksLoaded !== 'function' || !(await ensureChunksLoaded())) return false;
        }
        if (S.novelKey !== novelKey) return false;

        const stageBuckets = buildVectorStageBuckets(S, missingStages, {
            charLimit: niVectorChunkChars(),
        });
        const { expectedByStage } = calculateVectorizationPlan(stageBuckets, missingStages);
        let changed = false;
        Object.entries(expectedByStage).forEach(([stageKey, expected]) => {
            const stageIdx = Number(stageKey);
            if (expected > 0 && S.stageVecExpected[stageIdx] !== expected) {
                S.stageVecExpected[stageIdx] = expected;
                changed = true;
            }
        });
        return changed;
    }
    
    async function niReconcileVecStateFromDb({ persist = true } = {}) {
        if (!S.novelKey) {
            S.vecDone = false;
            S.stageVecDone = {};
            S.stageVecExpected = {};
            if (persist) persistVecState();
            await niNotifyVectorRowsChanged([], '');
            return false;
        }
        try {
            const novelKey = S.novelKey;
            const rows = await dbLoadByNovel();
            if (S.novelKey !== novelKey) return false;
            await niNotifyVectorRowsChanged(rows, novelKey);
            await niBackfillStageVecExpected(rows, novelKey);
            if (S.novelKey !== novelKey) return false;
            const rebuilt = rebuildStageVectorCompletion({
                rows,
                expectedByStage: S.stageVecExpected,
                oldDone: S.stageVecDone,
            });
            S.stageVecDone = rebuilt.stageVecDone;
            S.vecDone = rebuilt.vecDone;
            if (persist) persistVecState();
            return S.vecDone;
        } catch (e) {
            console.warn('[NI] 向量状态校准失败:', e);
            S.vecDone = Object.values(S.stageVecDone || {}).some(Boolean);
            if (persist) persistVecState();
            return S.vecDone;
        }
    }
    
    function niVectorConcurrencyLimit() {
        return concurrencyLimit(getSettings()?.vecConcurrency, defaultSettings.vecConcurrency);
    }

    function niVectorBatchSize() {
        const configured = parseInt(getSettings()?.vecBatchSize ?? defaultSettings.vecBatchSize, 10);
        return Number.isFinite(configured) && configured > 0 ? Math.min(configured, 100) : 16;
    }

    // 向量块切分大小（字符）。默认 1500，可在「处理 → 向量化」里调整；
    // 改动后需要重新向量化才会按新粒度建索引（旧块仍按原粒度检索）。
    function niVectorChunkChars() {
        return niNormalizeVectorChunkChars(
            getSettings()?.vecChunkChars,
            defaultSettings.vecChunkChars ?? NI_VEC_CHUNK_CHARS_DEFAULT,
        );
    }
    
    // 用户点「停止」时置位：只停止继续发起新批次，进行中的请求照常跑完，
    // 已经写进 IndexedDB 的块保留，未处理的块之后用「补全缺失」接着补。
    let _vecStopRequested = false;
    function niRequestVecStop() { _vecStopRequested = true; }
    function niSetVecStopVisible(visible) {
        const b = q('#ni-btn-vec-stop');
        if (b) b.style.display = visible ? 'inline-flex' : 'none';
    }

    async function niRunVectorItems(items, worker) {
        const list = Array.isArray(items) ? items : [];
        if (!list.length) return;
        const workerCount = Math.min(niVectorConcurrencyLimit(), list.length);
        let next = 0;
        await Promise.all(Array.from({ length: workerCount }, async () => {
            while (next < list.length) {
                if (_vecStopRequested) break;
                const index = next++;
                await worker(list[index], index);
            }
        }));
    }

    async function niRunVectorBatches(items, worker) {
        const list = Array.isArray(items) ? items : [];
        if (!list.length) return;
        const batchSize = niVectorBatchSize();
        const batches = [];
        for (let start = 0; start < list.length; start += batchSize) {
            batches.push({ items: list.slice(start, start + batchSize), start });
        }
        await niRunVectorItems(batches, worker);
    }
    
    async function niStartVec() {
        if (!canUseDerivedModules(S)) { alert('请先完成至少一个分段并停止清洗，再进行向量化'); return; }
        const cfg = getSettings();
        const stageN = S.stageMapN > 0 ? S.stageMapN : 1;
    
        // 读取用户勾选的阶段
        niCaptureVecStageSelection();
        const selectedStages = collectSelectedVectorStages(qa('.ni-vec-stage-chk'));
        // 没有勾选任何阶段时提示
        if (!selectedStages.size) { alert('请先勾选要向量化的阶段'); return; }
    
        S._vecRunning = true;
        S._vecFillVisible = false;
        _vecStopRequested = false;
        niSetVecStopVisible(true);
        setBtn('#ni-btn-vec', true, '<i class="ti ti-loader"></i>向量化中…');
        { const fb = q('#ni-btn-vec-fill'); if (fb) fb.style.display = 'none'; }
    
        // 标题行进度条
        const titleProg2 = q('#ni-vp-title-prog');
        const titleBar2  = q('#ni-vp-title-bar');
        const titleNote2 = q('#ni-vp-title-note');
        const vpCard     = q('#ni-vp-card');
    
        // 向量化需要压缩正文；chunks 默认懒加载，使用前再读取。
        if (canUseDerivedModules(S) && (!S.chunkStatus || S.chunkStatus.length === 0 || !hasLoadedChunks())) {
            if (S.novelKey) {
                if (titleNote2) titleNote2.textContent = '正在加载文本数据…';
                try {
                    if (!S.chunkStatus || S.chunkStatus.length === 0) {
                        await serverLoadHeavy(S.novelKey, S.heavyFileKey, { chunks: false });
                    }
                    const ok = await ensureChunksLoaded();
                    if (!ok || !S.chunkStatus || S.chunkStatus.length === 0) {
                        alert('无法加载清洗数据，请先重新清洗后再向量化。');
                        S._vecRunning = false;
                        S._vecFillVisible = false;
                        niSetVecStopVisible(false);
                        setBtn('#ni-btn-vec', false);
                        return;
                    }
                } catch (e) {
                    alert('加载清洗数据失败：' + e.message);
                    S._vecRunning = false;
                    S._vecFillVisible = false;
                    niSetVecStopVisible(false);
                    setBtn('#ni-btn-vec', false);
                    return;
                }
            }
        }
    
        if (titleProg2) titleProg2.style.display = 'flex';
        if (vpCard) vpCard.classList.add('ni-has-prog');
    
        // 仅清除选中阶段的旧向量
        try {
            const existing = await dbLoadByNovel();
            const toDelete = existing.filter(c => selectedStages.has(c.stageIdx));
            await dbOpen();
            for (const c of toDelete) {
                await new Promise((res, rej) => {
                    const tx = S.db.transaction(dbStore, 'readwrite');
                    tx.objectStore(dbStore).delete(c.key);
                    tx.oncomplete = res; tx.onerror = rej;
                });
            }
        } catch (e) { console.warn('[NI] 清除旧向量失败:', e); }
    
        // 将压缩稿按阶段分组
        // 方案B：优先用 chunkStageMap，
        // 保证边界 chunk 被同时放入相邻两个阶段；若未生成则退回旧逻辑。
        const stageBuckets = buildVectorStageBuckets(S, selectedStages, {
            charLimit: niVectorChunkChars(),
        });
    
        let totalDone = 0;
        const { stageIdxList, totalChunks, expectedByStage, stagesWithoutExpected } = calculateVectorizationPlan(stageBuckets, selectedStages);
        Object.assign(S.stageVecExpected, expectedByStage);
        stagesWithoutExpected.forEach(si => delete S.stageVecExpected[si]);
        // 旧向量已经清除，立即保存新的预期块数并撤销旧完成标记。
        // 后续每完成一个阶段都会再次保存，避免长任务中断后留下“有块但无已向量标记”。
        selectedStages.forEach(si => delete S.stageVecDone[Number(si)]);
        S.vecDone = Object.values(S.stageVecDone).some(Boolean);
        persistVecState();
        if (totalChunks <= 0) {
            S._vecRunning = false;
            persistVecState();
            niSetVecStopVisible(false);
            if (titleBar2) { titleBar2.style.width = '0%'; titleBar2.classList.remove('g'); }
            if (titleNote2) { titleNote2.textContent = '没有可向量化的文本'; titleNote2.classList.remove('g'); }
            setBtn('#ni-btn-vec', false, '<i class="ti ti-database"></i>开始向量化');
            await niNotifyVectorRowsChanged();
            return;
        }
        // 记录各阶段是否有失败的 chunk，失败则不标记 vecDone
        const stageFailCount = {};
    
        for (const si of stageIdxList) {
            if (_vecStopRequested) break;
            if (titleNote2) titleNote2.textContent = `正在向量化第 ${si}/${stageN} 阶段…`;
            const items = stageBuckets[si];
            await niRunVectorBatches(items, async ({ items: rawItems, start }) => {
                const batchItems = rawItems.map((rawItem, offset) => (
                    typeof rawItem === 'string'
                        ? { text: rawItem, sourceChunkIdx: start + offset }
                        : rawItem
                ));
                try {
                    const vectors = await niRequestEmbeddings(batchItems.map(item => item.text));
                    for (let offset = 0; offset < batchItems.length; offset++) {
                        const item = batchItems[offset];
                        const ci = start + offset;
                        try {
                            await dbSaveChunk(si, ci, vectors[offset], item.text, { sourceChunkIdx: item.sourceChunkIdx });
                        } catch (e) {
                            console.error(`[NI] 保存向量失败 stage=${si} chunk=${ci}:`, e);
                            stageFailCount[si] = (stageFailCount[si] || 0) + 1;
                        }
                    }
                } catch (e) {
                    console.error(`[NI] 批量向量化失败 stage=${si} chunks=${start}-${start + batchItems.length - 1}:`, e);
                    stageFailCount[si] = (stageFailCount[si] || 0) + batchItems.length;
                }
                totalDone += batchItems.length;
                if (titleBar2) titleBar2.style.width = `${Math.round((totalDone / totalChunks) * 95)}%`;
            });
            if (_vecStopRequested) {
                // 中途停下：这个阶段未必处理完，绝不能标成「已向量」
                delete S.stageVecDone[Number(si)];
                S.vecDone = Object.values(S.stageVecDone).some(Boolean);
                persistVecState();
                break;
            }
            if (items.length > 0 && !(stageFailCount[si] > 0)) {
                S.stageVecDone[Number(si)] = true;
            } else {
                delete S.stageVecDone[Number(si)];
            }
            S.vecDone = Object.values(S.stageVecDone).some(Boolean);
            persistVecState();
        }
    
        if (_vecStopRequested) {
            _vecStopRequested = false;
            S._vecRunning = false;
            S.vecDone = Object.values(S.stageVecDone).some(v => v);
            niSetVecStopVisible(false);
            setBtn('#ni-btn-vec', false, '<i class="ti ti-vector"></i>继续向量化');
            if (titleBar2) titleBar2.classList.remove('g');
            if (titleNote2) {
                titleNote2.textContent = '已停止；未完成的块点「补全缺失」接着补';
                titleNote2.classList.remove('g');
            }
            const stopFillBtn = q('#ni-btn-vec-fill');
            S._vecFillVisible = true;
            if (stopFillBtn) stopFillBtn.style.display = 'flex';
            niCaptureVecStageSelection();
            persistVecState();
            saveSettings();
            await niNotifyVectorRowsChanged();
            return;
        }
    
        if (titleBar2) { titleBar2.style.width = '100%'; titleBar2.classList.add('g'); }
        const completion = calculateVectorizationCompletion(stageBuckets, selectedStages, stageFailCount);
        if (completion.hasFailures) {
            if (titleNote2) {
                titleNote2.textContent = `${completion.completedStageCount} 段完成，${completion.failedChunkCount} 个块失败`;
                titleNote2.classList.remove('g');
            }
            setBtn('#ni-btn-vec', false, '<i class="ti ti-alert-triangle"></i>向量化未完成');
            S._vecFillVisible = true;
            const fillBtn = q('#ni-btn-vec-fill');
            if (fillBtn) fillBtn.style.display = 'flex';
        } else {
            if (titleNote2) { titleNote2.textContent = `${selectedStages.size} 个阶段向量化完成`; titleNote2.classList.add('g'); }
            setBtn('#ni-btn-vec', false, '<i class="ti ti-check"></i>向量化完成');
            S._vecFillVisible = false;
            const fillBtn = q('#ni-btn-vec-fill');
            if (fillBtn) fillBtn.style.display = 'none';
        }
    
        // 标记已向量：该阶段必须实际处理了 chunk，且所有 chunk 均成功
        for (const si of selectedStages) {
            const { total, failed, status } = completion.stageResults[Number(si)];
            if (status === 'done') {
                S.stageVecDone[Number(si)] = true;
            } else if (status === 'empty') {
                // 没有可向量化的文本，主动清除可能存在的脏标记
                delete S.stageVecDone[Number(si)];
                console.warn(`[NI] 阶段 ${si} 没有可向量化的文本，已清除向量标记`);
            } else {
                // 任意 chunk 失败都不能标记为完整已向量，交给「补全缺失」处理
                delete S.stageVecDone[Number(si)];
                console.warn(`[NI] 阶段 ${si} 有 ${failed}/${total} 个 chunk 向量化失败，已清除向量完成标记`);
            }
        }
    
        S._vecRunning = false;
        niSetVecStopVisible(false);
        S.vecDone = Object.values(S.stageVecDone).some(v => v);
        buildStages();
        if (completion.hasFailures) {
            restoreSelectedVectorStages(qa('.ni-vec-stage-chk'), selectedStages);
            niCaptureVecStageSelection();
        }
        persistVecState();
        saveSettings();
        await niNotifyVectorRowsChanged();
    }
    
    // 补全缺失向量块：对比 IndexedDB 已有记录与应有的完整列表，只补跑缺失的 chunk
    async function niVecFillMissing() {
        if (!canUseDerivedModules(S)) { alert('请先完成至少一个分段并停止清洗，再补全向量'); return; }
    
        const fillBtn = q('#ni-btn-vec-fill');
        if (fillBtn) fillBtn.style.display = 'none';
    
        const titleProg2 = q('#ni-vp-title-prog');
        const titleBar2  = q('#ni-vp-title-bar');
        const titleNote2 = q('#ni-vp-title-note');
        const vpCard     = q('#ni-vp-card');
        if (titleProg2) titleProg2.style.display = 'flex';
        if (vpCard) vpCard.classList.add('ni-has-prog');
        if (titleBar2) { titleBar2.style.width = '0%'; titleBar2.classList.remove('g'); }
        if (titleNote2) { titleNote2.textContent = '正在对比缺失块…'; titleNote2.classList.remove('g'); }
        setBtn('#ni-btn-vec', true, '<i class="ti ti-loader"></i>向量化中…');
    
        if (!hasLoadedChunks()) {
            const ok = await ensureChunksLoaded();
            if (!ok) {
                alert('无法加载压缩正文，不能补全缺失向量。');
                setBtn('#ni-btn-vec', false);
                return;
            }
        }
    
        // 1. 从 IndexedDB 读出该小说所有已存 chunk，建立 "s{si}_c{ci}" 集合
        let existingKeys = new Set();
        try {
            const existing = await dbLoadByNovel();
            existing.forEach(c => existingKeys.add(`s${c.stageIdx}_c${c.chunkIdx}`));
        } catch(e) {
            console.warn('[NI] 读取 IndexedDB 失败:', e);
        }
    
        // 2. 重建完整的 stageBuckets
        const allStages = new Set();
        for (let si = 1; si <= (S.stageMapN > 0 ? S.stageMapN : 1); si++) allStages.add(si);
    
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
                const subChunks = splitText(vecText, niVectorChunkChars());
                stageBuckets[si].push(...subChunks.map(text => ({ text, sourceChunkIdx: i })));
            }
        }
    
        // 3. 对比：找出 IndexedDB 里没有的 chunk
        const missingChunks = []; // { si, ci, text, sourceChunkIdx }
        for (const [siStr, items] of Object.entries(stageBuckets)) {
            const si = Number(siStr);
            S.stageVecExpected[si] = items.length;
            for (let ci = 0; ci < items.length; ci++) {
                if (!existingKeys.has(`s${si}_c${ci}`)) {
                    const item = typeof items[ci] === 'string' ? { text: items[ci], sourceChunkIdx: ci } : items[ci];
                    missingChunks.push({ si, ci, text: item.text, sourceChunkIdx: item.sourceChunkIdx });
                }
            }
        }
    
        if (missingChunks.length === 0) {
            await niReconcileVecStateFromDb({ persist: false });
            buildStages();
            persistVecState();
            if (titleNote2) { titleNote2.textContent = '无缺失块，向量化已完整'; titleNote2.classList.add('g'); }
            if (titleBar2) { titleBar2.style.width = '100%'; titleBar2.classList.add('g'); }
            setBtn('#ni-btn-vec', false, '<i class="ti ti-check"></i>向量化完成');
            S._vecFillVisible = false;
            return;
        }
    
        if (titleNote2) titleNote2.textContent = `发现 ${missingChunks.length} 个缺失块，补全中…`;
    
        // 4. 只向量化缺失的 chunk
        let done = 0;
        const stillFailed = [];
        const stageFailCount2 = {};
    
        await niRunVectorBatches(missingChunks, async ({ items: batchItems }) => {
            try {
                const vectors = await niRequestEmbeddings(batchItems.map(item => item.text));
                for (let offset = 0; offset < batchItems.length; offset++) {
                    const item = batchItems[offset];
                    try {
                        await dbSaveChunk(item.si, item.ci, vectors[offset], item.text, { sourceChunkIdx: item.sourceChunkIdx ?? item.ci });
                    } catch (e) {
                        console.error(`[NI] 补全保存失败 stage=${item.si} chunk=${item.ci}:`, e);
                        stillFailed.push(item);
                        stageFailCount2[item.si] = (stageFailCount2[item.si] || 0) + 1;
                    }
                }
            } catch (e) {
                console.error('[NI] 批量补全向量失败:', e);
                batchItems.forEach(item => {
                    stillFailed.push(item);
                    stageFailCount2[item.si] = (stageFailCount2[item.si] || 0) + 1;
                });
            }
            done += batchItems.length;
            if (titleBar2) titleBar2.style.width = `${Math.round((done / missingChunks.length) * 95)}%`;
        });
    
        if (titleBar2) { titleBar2.style.width = '100%'; titleBar2.classList.add('g'); }
        if (stillFailed.length > 0) {
            if (titleNote2) { titleNote2.textContent = `补全完成，仍有 ${stillFailed.length} 个块失败`; titleNote2.classList.remove('g'); }
            setBtn('#ni-btn-vec', false, '<i class="ti ti-check"></i>向量化完成');
            S._vecFillVisible = true;
            if (fillBtn) fillBtn.style.display = 'flex';
        } else {
            if (titleNote2) { titleNote2.textContent = `已补全 ${missingChunks.length} 个缺失块`; titleNote2.classList.add('g'); }
            setBtn('#ni-btn-vec', false, '<i class="ti ti-check"></i>向量化完成');
            S._vecFillVisible = false;
            if (fillBtn) fillBtn.style.display = 'none';
        }
    
        // 5. 重新评估各阶段 vecDone
        for (const [siStr, texts] of Object.entries(stageBuckets)) {
            const si = Number(siStr);
            const failed = stageFailCount2[si] || 0;
            if (failed === 0) {
                S.stageVecDone[si] = true;
            } else {
                delete S.stageVecDone[si];
            }
        }
        S.vecDone = Object.values(S.stageVecDone).some(v => v);
        buildStages();
        persistVecState();
        saveSettings();
        await niNotifyVectorRowsChanged();
    }
    
    // 渲染向量化阶段选择器
    function niRenderVecStageSelector({ force = false } = {}) {
        // 同时更新 card 内与 modal 内列表
        const targets = [q('#ni-vec-stage-selector')].filter(Boolean);
        const panelOpen = q('#ni-vec-stage-panel')?.classList.contains('on');
        if (!force && !panelOpen) return;
        niCaptureVecStageSelection();
        const n = S.stageMapN;
        if (!canUseDerivedModules(S) || n <= 0) {
            targets.forEach(w => { w.style.display = 'none'; });
            return;
        }
        const selectionKey = niVectorSelectionKey();
        const session = niGetVectorStageSelection(selectionKey, n);
        const html = Array.from({length: n}, (_, i) => {
            const idx = i + 1;
            const title = S.stageTitles[idx] || `阶段 ${idx}`;
            const done = S.stageVecDone[idx];
            const sourceMismatch = !!S.stageVecSourceMismatch?.[idx];
            const badge = done
                ? (sourceMismatch
                    ? '<span class="ni-vec-done-badge ni-vec-source-warning" title="已向量，但来源与当前向量配置不同；仍可使用">异源向量</span>'
                    : '<span class="ni-vec-done-badge">已向量</span>')
                : '';
            return `<label class="ni-vec-stage-label">
              <input type="checkbox" class="ni-vec-stage-chk" value="${idx}"${session.selected.has(idx) ? ' checked' : ''}>
              <span class="ni-vec-stage-box"><i class="ti ti-check"></i></span>
              <span class="ni-vec-stage-name">第 ${idx} 阶段 · ${escapeHtml(title)}</span>
              ${badge}
            </label>`;
        }).join('');
        targets.forEach(w => { w.style.display = ''; w.innerHTML = html; });
        renderedVectorSelectionKey = selectionKey;
        niBindVecStageSelectionTracking();
    }
    
    function niToggleStagePanel() {
        if (!canUseDerivedModules(S)) { alert('请先完成至少一个分段并停止清洗，再进行向量化'); return; }
        if (S.stageMapN <= 0) { alert('请先完成阶段划分再向量化'); return; }
        niRenderVecStageSelector({ force: true });
        togglePanel('ni-vec-stage-panel', 'ni-vec-stage-btn');
    }
    

    return {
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
        niVectorBatchSize,
        niRunVectorBatches,
        niCaptureVecStageSelection,
        niStartVec,
        niRequestVecStop,
        niVecFillMissing,
        niRenderVecStageSelector,
        niToggleStagePanel,
    };
}
