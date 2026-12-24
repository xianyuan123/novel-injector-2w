/**
 * 「完全原著还原」核心纯函数引擎。
 *
 * 零外部依赖（仅依赖同目录的 char-canon.js 与 story-data.js），
 * 不碰 DOM、不发网络请求，所有函数均可独立单测。
 */

import {
    niCollectCharNames,
    niFilterRelationsByStage,
    niFormatCharExitLabel,
    niIsCharExited,
    niNormalizeRelationRows,
} from './char-canon.js';
import {
    getAssignedStagesForChunk,
    niPlotChunkIdx,
} from './story-data.js';

/* ------------------------------------------------------------------ */
/* 1. 预算预设档位                                                      */
/* ------------------------------------------------------------------ */

export const NI_BUDGET_PRESETS = Object.freeze({
    eco: Object.freeze({
        id: 'eco',
        label: '省钱 4K',
        vecInjMaxTokens: 2000,
        recallTopK: 6,
        vecHistoryTopK: 1,
        plotInjMaxTokens: 2000,
        futurePlotNodes: 2,
    }),
    balanced: Object.freeze({
        id: 'balanced',
        label: '均衡 6K',
        vecInjMaxTokens: 4000,
        recallTopK: 10,
        vecHistoryTopK: 2,
        plotInjMaxTokens: 4000,
        futurePlotNodes: 3,
    }),
    deluxe: Object.freeze({
        id: 'deluxe',
        label: '豪华 12K',
        vecInjMaxTokens: 10000,
        recallTopK: 20,
        vecHistoryTopK: 3,
        plotInjMaxTokens: 12000,
        futurePlotNodes: 4,
    }),
});

/**
 * 返回预算档位对应的字段补丁对象；presetId 为 'custom' 或未知值时不覆盖已有数值字段。
 * @param {object} cfg
 * @param {string} presetId
 * @returns {object}
 */
export function niApplyBudgetPreset(cfg, presetId) {
    const key = String(presetId ?? '').trim().toLowerCase();
    const preset = NI_BUDGET_PRESETS[key];
    if (!preset) {
        return { budgetPreset: 'custom' };
    }
    return {
        budgetPreset: preset.id,
        vecInjMaxTokens: preset.vecInjMaxTokens,
        recallTopK: preset.recallTopK,
        vecHistoryTopK: preset.vecHistoryTopK,
        plotInjMaxTokens: preset.plotInjMaxTokens,
        futurePlotNodes: preset.futurePlotNodes,
    };
}

/* ------------------------------------------------------------------ */
/* 内部辅助：节点阶段与文本收集                                          */
/* ------------------------------------------------------------------ */

function niSafeStageInt(value) {
    const n = parseInt(value, 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

function niCollectPlotsWithStage(state) {
    const main = Array.isArray(state?.plots?.main) ? state.plots.main : [];
    const sub = Array.isArray(state?.plots?.sub) ? state.plots.sub : [];
    const pivot = Array.isArray(state?.plots?.pivot) ? state.plots.pivot : [];
    const stageMap = state?.stageMap && typeof state.stageMap === 'object' ? state.stageMap : {};

    const resolveStage = (plot, combinedIdx = -1) => {
        const direct = niSafeStageInt(plot?.stageIdx ?? plot?.stage_idx ?? plot?.stageIndex);
        if (direct > 0) return direct;
        if (combinedIdx >= 0) {
            const mapped = niSafeStageInt(stageMap[combinedIdx] ?? stageMap[String(combinedIdx)]);
            if (mapped > 0) return mapped;
        }
        const chunkIdx = niPlotChunkIdx(plot, -1);
        if (chunkIdx >= 0) {
            const stages = getAssignedStagesForChunk(state, chunkIdx);
            if (stages.length === 1 && stages[0] > 0) return stages[0];
        }
        return 0;
    };

    const entries = [];
    main.forEach((plot, idx) => {
        if (plot && typeof plot === 'object') {
            entries.push({ type: 'main', plot, stageIdx: resolveStage(plot, idx) });
        }
    });
    sub.forEach((plot) => {
        if (plot && typeof plot === 'object') {
            entries.push({ type: 'sub', plot, stageIdx: resolveStage(plot, -1) });
        }
    });
    pivot.forEach((plot, idx) => {
        if (plot && typeof plot === 'object') {
            entries.push({ type: 'pivot', plot, stageIdx: resolveStage(plot, main.length + idx) });
        }
    });
    return entries;
}

function niNormalizeBranchLinks(raw) {
    if (Array.isArray(raw)) {
        return raw.map((item) => String(item ?? '').trim()).filter(Boolean);
    }
    if (typeof raw === 'string') {
        return raw
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);
    }
    return [];
}

function niBuildForeshadowKeywords(name) {
    const clean = String(name || '').trim();
    if (!clean) return [];
    const out = [clean];
    // 去掉括号补充后提取核心短语
    const noParen = clean.replace(/[（(][^）)]*[）)]/g, '').trim();
    if (noParen && noParen.length >= 2 && !out.includes(noParen)) out.push(noParen);
    // 按常见分隔符切出主干词
    const parts = noParen
        .split(/[：:——\-—，,、。；;！？!?\s]+/)
        .map((p) => p.trim())
        .filter((p) => p.length >= 2 && p.length <= 16);
    for (const part of parts) {
        if (!out.includes(part)) out.push(part);
    }
    return out;
}

const NI_FORESHADOW_RESOLVE_RE = /(?:揭晓|真相|回收|破解|解决|查明|水落石出|兑现|应验|揭开|曝光|证实|真相大白)/;

function niPlotFullText(plot) {
    const subNotes = Array.isArray(plot?.sub_notes) ? plot.sub_notes.join(' ') : '';
    const links = niNormalizeBranchLinks(plot?.branch_links).join(' ');
    return [
        plot?.title || '',
        plot?.body || plot?.content || '',
        subNotes,
        links,
    ].filter(Boolean).join('\n');
}

/* ------------------------------------------------------------------ */
/* 2. 伏笔账本抽取                                                      */
/* ------------------------------------------------------------------ */

/**
 * 扫描 state.plots（main/sub/pivot）里的 branch_links，提取所有以「【伏笔】」开头的条目。
 * @param {object} state
 * @param {number} currentStageIdx
 * @returns {Array<{name: string, plantedStage: number, plantedTitle: string, mentionStages: number[], status: string}>}
 */
export function niExtractForeshadows(state, currentStageIdx = 0) {
    const entries = niCollectPlotsWithStage(state);
    if (!entries.length) return [];

    const cur = niSafeStageInt(currentStageIdx);
    const byName = new Map();

    // 1. 收集所有【伏笔】埋设记录
    for (const { plot, stageIdx } of entries) {
        const links = niNormalizeBranchLinks(plot?.branch_links);
        const title = String(plot?.title || '').trim() || '未命名节点';
        for (const link of links) {
            if (!link.startsWith('【伏笔】')) continue;
            const name = link.slice('【伏笔】'.length).trim();
            if (!name) continue;
            const existing = byName.get(name);
            if (!existing) {
                byName.set(name, {
                    name,
                    plantedStage: stageIdx,
                    plantedTitle: title,
                    mentionSet: new Set(),
                });
            } else if (stageIdx > 0 && (existing.plantedStage === 0 || stageIdx < existing.plantedStage)) {
                if (existing.plantedStage > 0) existing.mentionSet.add(existing.plantedStage);
                existing.plantedStage = stageIdx;
                existing.plantedTitle = title;
            } else if (stageIdx > existing.plantedStage) {
                existing.mentionSet.add(stageIdx);
            }
        }
    }

    if (!byName.size) return [];

    // 2. 构建每个阶段的汇总文本（plots + chunkResults）用于检索后续提及与解决信号
    const stageTexts = new Map();
    const appendStageText = (stageIdx, text) => {
        if (!stageIdx || !text) return;
        const prev = stageTexts.get(stageIdx);
        stageTexts.set(stageIdx, prev ? `${prev}\n${text}` : text);
    };

    for (const { plot, stageIdx } of entries) {
        if (stageIdx > 0) appendStageText(stageIdx, niPlotFullText(plot));
    }

    const chunkResults = Array.isArray(state?.chunkResults) ? state.chunkResults : [];
    for (let i = 0; i < chunkResults.length; i++) {
        const txt = String(chunkResults[i] || '').trim();
        if (!txt) continue;
        const stages = getAssignedStagesForChunk(state, i);
        for (const s of stages) {
            if (s > 0) appendStageText(s, txt);
        }
    }

    // 3. 计算每条伏笔的 mentionStages 与 status
    const result = [];
    for (const item of byName.values()) {
        const keywords = niBuildForeshadowKeywords(item.name);
        let resolvedAtStage = 0;

        for (const [stageIdx, text] of stageTexts.entries()) {
            if (stageIdx <= item.plantedStage) continue;
            const matchedKw = keywords.find((kw) => text.includes(kw));
            if (!matchedKw) continue;
            item.mentionSet.add(stageIdx);

            // 检查该阶段文本中关键词附近是否出现明确回收/解决表述
            if (cur > 0 && stageIdx <= cur && !resolvedAtStage) {
                const idx = text.indexOf(matchedKw);
                const windowText = text.slice(Math.max(0, idx - 24), Math.min(text.length, idx + matchedKw.length + 24));
                if (NI_FORESHADOW_RESOLVE_RE.test(windowText)) {
                    resolvedAtStage = stageIdx;
                }
            }
        }

        const mentionStages = [...item.mentionSet]
            .filter((s) => s > item.plantedStage)
            .sort((a, b) => a - b);

        let status = 'active';
        if (cur > 0 && item.plantedStage > cur) {
            status = 'future';
        } else if (resolvedAtStage > 0) {
            status = 'resolved';
        } else if (cur > 0) {
            const nextMention = mentionStages.find((s) => s > cur);
            if (nextMention != null && nextMention - cur <= 2) {
                status = 'approaching';
            }
        }

        result.push({
            name: item.name,
            plantedStage: item.plantedStage,
            plantedTitle: item.plantedTitle,
            mentionStages,
            status,
        });
    }

    result.sort((a, b) => a.plantedStage - b.plantedStage);
    return result;
}

/* ------------------------------------------------------------------ */
/* 3. 伏笔账本注入文本                                                  */
/* ------------------------------------------------------------------ */

export function niBuildForeshadowInjectionText(
    state,
    currentStageIdx = 0,
    { maxItems = 4, prequelPack = null } = {},
) {
    const limit = Math.max(1, parseInt(maxItems, 10) || 4);
    const cur = niSafeStageInt(currentStageIdx);
    const extracted = niExtractForeshadows(state, cur);

    const active = extracted
        .filter((item) => {
            if (item.status === 'future' || item.status === 'resolved') return false;
            if (cur > 0 && item.plantedStage > cur) return false;
            return true;
        })
        .sort((a, b) => {
            const rankA = a.status === 'approaching' ? 0 : 1;
            const rankB = b.status === 'approaching' ? 0 : 1;
            return rankA - rankB || a.plantedStage - b.plantedStage;
        });

    const lines = [];
    const seen = new Set();

    for (const item of active) {
        if (lines.length >= limit) break;
        const key = item.name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const metaParts = [];
        if (item.plantedStage > 0) metaParts.push(`第 ${item.plantedStage} 阶段`);
        if (item.plantedTitle) metaParts.push(item.plantedTitle);
        if (item.status === 'approaching') metaParts.push('临近回收');
        const meta = metaParts.length ? `（${metaParts.join(' · ')}）` : '';
        lines.push(`· ${item.name}${meta}`);
    }

    const prequelForeshadows = Array.isArray(prequelPack?.openForeshadows)
        ? prequelPack.openForeshadows
        : [];
    for (const raw of prequelForeshadows) {
        if (lines.length >= limit) break;
        const text = typeof raw === 'string'
            ? raw.trim()
            : String(raw?.name || raw?.text || '').trim();
        if (!text) continue;
        const key = text.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        lines.push(`· [前作] ${text}`);
    }

    if (!lines.length) return '';
    return [
        '[未回收伏笔账本（仅作草蛇灰线铺垫，未到时机勿提前揭晓）]',
        ...lines,
        '[/未回收伏笔账本]',
    ].join('\n');
}

/* ------------------------------------------------------------------ */
/* 4. 当前时空坐标                                                      */
/* ------------------------------------------------------------------ */

export function niBuildSpacetimeAnchorText(state, currentStageIdx = 0, curNode = null) {
    let time = String(curNode?.time || '').trim();
    let location = String(curNode?.location || '').trim();

    if (!time || !location) {
        const cur = niSafeStageInt(currentStageIdx) || niSafeStageInt(curNode?.stageIdx);
        const entries = niCollectPlotsWithStage(state);
        const stagePlots = cur > 0
            ? entries.filter((e) => e.stageIdx === cur).map((e) => e.plot)
            : entries.map((e) => e.plot);

        if (stagePlots.length) {
            let curIdx = -1;
            if (curNode) {
                curIdx = stagePlots.findIndex((p) =>
                    p === curNode
                    || (curNode._nodeId && p._nodeId === curNode._nodeId)
                    || (curNode.title && p.title === curNode.title),
                );
            }

            // 优先从当前节点向前找最近节点，再向后补全
            const searchOrder = [];
            if (curIdx >= 0) {
                for (let i = curIdx - 1; i >= 0; i--) searchOrder.push(stagePlots[i]);
                for (let i = curIdx + 1; i < stagePlots.length; i++) searchOrder.push(stagePlots[i]);
            } else {
                searchOrder.push(...stagePlots);
            }

            for (const plot of searchOrder) {
                if (!time && plot?.time) time = String(plot.time).trim();
                if (!location && plot?.location) location = String(plot.location).trim();
                if (time && location) break;
            }
        }
    }

    if (!time && !location) return '';
    const parts = [];
    if (time) parts.push(`时间：${time}`);
    if (location) parts.push(`地点：${location}`);
    return `[当前时空坐标] ${parts.join(' ｜ ')}`;
}

/* ------------------------------------------------------------------ */
/* 5. 角色原著台词样本抽取（零 API 费纯正则）                             */
/* ------------------------------------------------------------------ */

const _voiceCache = new WeakMap();

const NI_QUOTE_RE = /(?:“([^”\r\n]{6,48})”|「([^」\r\n]{6,48})」|"([^"\r\n]{6,48})")/g;
const NI_SPEECH_VERB_RE = /(?:说道|笑道|问道|答道|回道|应道|冷笑|轻笑|低声|沉声|淡淡|冷声|厉声|叹道|喝道|怒道|叫道|喊道|喃喃|开口|哼道|嗤道|嘱道|唤道|[说笑问答叹喝怒吼叫喊语道哼嗤])/;
const NI_VOICE_FLAVOR_RE = /[？！?!，,…—]|(?:我|你|您|咱|本座|老夫|在下|师父|师兄|师姐|少爷|小姐|殿下|大人|罢了|呵|哼|嗯|啊|呀|吗|呢|吧)/;

function niScoreVoiceLine(line) {
    let score = 0;
    const len = line.length;
    if (len >= 10 && len <= 34) score += 3;
    else if (len >= 6 && len <= 44) score += 1;
    if (NI_VOICE_FLAVOR_RE.test(line)) score += 3;
    if (/[？！?!]/.test(line)) score += 2;
    if (/[，,…]/.test(line)) score += 1;
    return score;
}

export function niExtractCharacterVoiceLines(
    state,
    char,
    { maxLines = 3, maxTotalChars = 130 } = {},
) {
    if (!state || !char) return [];
    const names = niCollectCharNames(char)
        .map((n) => String(n || '').trim())
        .filter(Boolean)
        .sort((a, b) => b.length - a.length);
    if (!names.length) return [];

    const limitLines = Math.max(1, parseInt(maxLines, 10) || 3);
    const limitChars = Math.max(20, parseInt(maxTotalChars, 10) || 130);

    const chunkResults = Array.isArray(state.chunkResults) ? state.chunkResults : [];
    const chunks = Array.isArray(state.chunks) ? state.chunks : [];
    const sig = `${chunkResults.length}:${chunks.length}`;
    const cacheKey = `${names.join('|')}#${limitLines}#${limitChars}`;

    let bucket = _voiceCache.get(state);
    if (!bucket || bucket.sig !== sig) {
        bucket = { sig, map: new Map() };
        _voiceCache.set(state, bucket);
    }
    if (bucket.map.has(cacheKey)) {
        return bucket.map.get(cacheKey).slice();
    }

    const totalChunks = Math.max(chunkResults.length, chunks.length);
    const candidates = [];
    const seen = new Set();

    // 过滤单字别名（除非就是本名），避免误匹配
    const primaryName = String(char?.name || '').trim();
    const matchNames = names.filter((n) => n.length >= 2 || n === primaryName);
    if (!matchNames.length) {
        bucket.map.set(cacheKey, []);
        return [];
    }

    for (let i = 0; i < totalChunks; i++) {
        const text = (chunkResults[i] && String(chunkResults[i]).trim())
            ? String(chunkResults[i])
            : String(chunks[i] || '');
        if (!text) continue;
        // 快速预检：整段不含任何角色名直接跳过
        if (!matchNames.some((n) => text.includes(n))) continue;

        NI_QUOTE_RE.lastIndex = 0;
        let m;
        while ((m = NI_QUOTE_RE.exec(text)) !== null) {
            const quote = String(m[1] || m[2] || m[3] || '').trim();
            if (quote.length < 6 || quote.length > 48) continue;
            // 过滤像纯叙述/无标点长名词串
            if (/^[\u4e00-\u9fa5A-Za-z0-9]{18,}$/.test(quote)) continue;

            const start = m.index;
            const end = start + m[0].length;
            // 仅在同段内检查前后文（不跨换行）
            const lineStart = Math.max(0, text.lastIndexOf('\n', start - 1) + 1);
            const nextNl = text.indexOf('\n', end);
            const lineEnd = nextNl < 0 ? text.length : nextNl;
            const before = text.slice(Math.max(lineStart, start - 42), start);
            const after = text.slice(end, Math.min(lineEnd, end + 28));

            const beforeHit = matchNames.some((n) => before.includes(n));
            const afterHit = matchNames.some((n) => after.includes(n));
            if (!beforeHit && !afterHit) continue;

            const hasVerbBefore = beforeHit && (NI_SPEECH_VERB_RE.test(before) || /[：:]\s*$/.test(before));
            const hasVerbAfter = afterHit && NI_SPEECH_VERB_RE.test(after);
            if (!hasVerbBefore && !hasVerbAfter) continue;

            const norm = quote.replace(/\s+/g, '');
            if (seen.has(norm)) continue;
            seen.add(norm);

            candidates.push({
                quote,
                score: niScoreVoiceLine(quote) + (hasVerbBefore ? 1 : 0),
                order: candidates.length,
            });
        }
    }

    candidates.sort((a, b) => b.score - a.score || a.order - b.order);

    const picked = [];
    let usedChars = 0;
    for (const item of candidates) {
        if (picked.length >= limitLines) break;
        if (usedChars + item.quote.length > limitChars) continue;
        picked.push(item.quote);
        usedChars += item.quote.length;
    }

    bucket.map.set(cacheKey, picked);
    return picked.slice();
}

/* ------------------------------------------------------------------ */
/* 6. 全局静态人物关系网（不击穿 KV Cache）                              */
/* ------------------------------------------------------------------ */

function niParseFreeRelations(ownerName, text) {
    const out = [];
    const chunks = String(text || '')
        .split(/[；;\r\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    for (const chunk of chunks) {
        const m = chunk.match(/^([^：:↔\-—]{1,16})[：:\-—]\s*(.+)$/);
        if (m) {
            out.push({ a: ownerName, b: m[1].trim(), desc: m[2].trim() });
        } else {
            out.push({ a: ownerName, b: '', desc: chunk });
        }
    }
    return out;
}

function niParsePrequelRelationItem(item) {
    if (!item) return null;
    if (typeof item === 'string') {
        const s = item.trim();
        if (!s) return null;
        const m = s.match(/^([^↔：:]+?)\s*↔\s*([^：:]+?)[：:]\s*(.+)$/);
        if (m) return { a: m[1].trim(), b: m[2].trim(), desc: m[3].trim() };
        return { raw: s };
    }
    if (typeof item === 'object') {
        const a = String(item.a || item.from || item.source || '').trim();
        const b = String(item.b || item.to || item.target || '').trim();
        const desc = String(item.desc || item.type || item.relation || '').trim();
        if (a && b && desc) return { a, b, desc };
        if (desc) return { raw: desc };
    }
    return null;
}

export function niBuildGlobalRelationGraphText(
    state,
    canonStageIdx = 0,
    { maxEdges = 18, prequelPack = null, customText = '' } = {},
) {
    const limit = Math.max(1, parseInt(maxEdges, 10) || 18);
    const stage = niSafeStageInt(canonStageIdx);
    const edgeMap = new Map();
    const rawLines = [];
    const rawSeen = new Set();

    const addEdge = (a, b, desc) => {
        const nameA = String(a || '').trim();
        const nameB = String(b || '').trim();
        const text = String(desc || '').trim();
        if (!nameA || !text) return;
        if (!nameB) {
            const line = `· ${nameA}：${text}`;
            const key = line.toLowerCase();
            if (!rawSeen.has(key)) {
                rawSeen.add(key);
                rawLines.push(line);
            }
            return;
        }
        const pairKey = [nameA, nameB].sort((x, y) => x.localeCompare(y)).join('↔');
        const existing = edgeMap.get(pairKey);
        if (!existing) {
            edgeMap.set(pairKey, { a: nameA, b: nameB, desc: text });
        } else if (!existing.desc.includes(text) && existing.desc.length + text.length <= 40) {
            existing.desc = `${existing.desc}／${text}`;
        }
    };

    const chars = Array.isArray(state?.characters) ? state.characters : [];
    for (const c of chars) {
        if (!c || c.enabled === false) continue;
        if (stage > 0 && niIsCharExited(c, stage)) continue;
        const name = String(c.name || '').trim();
        if (!name) continue;

        const structured = niNormalizeRelationRows(c.relations2);
        if (structured.length > 0) {
            const activeRows = niFilterRelationsByStage(structured, stage);
            for (const row of activeRows) {
                addEdge(name, row.target, row.type);
            }
        } else if (c.relations) {
            for (const parsed of niParseFreeRelations(name, c.relations)) {
                addEdge(parsed.a, parsed.b, parsed.desc);
            }
        }
    }

    const prequelRels = Array.isArray(prequelPack?.relations) ? prequelPack.relations : [];
    for (const item of prequelRels) {
        const parsed = niParsePrequelRelationItem(item);
        if (!parsed) continue;
        if (parsed.raw) {
            const line = parsed.raw.startsWith('·') ? parsed.raw : `· ${parsed.raw}`;
            const key = line.toLowerCase();
            if (!rawSeen.has(key)) {
                rawSeen.add(key);
                rawLines.push(line);
            }
        } else {
            addEdge(parsed.a, parsed.b, parsed.desc);
        }
    }

    const customLines = String(customText || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    for (const line of customLines) {
        const parsed = niParsePrequelRelationItem(line.replace(/^[·•\-]\s*/, ''));
        if (parsed && !parsed.raw) {
            addEdge(parsed.a, parsed.b, parsed.desc);
        } else {
            const formatted = line.startsWith('·') ? line : `· ${line}`;
            const key = formatted.toLowerCase();
            if (!rawSeen.has(key)) {
                rawSeen.add(key);
                rawLines.push(formatted);
            }
        }
    }

    const lines = [];
    for (const edge of edgeMap.values()) {
        if (lines.length >= limit) break;
        lines.push(`· ${edge.a} ↔ ${edge.b}：${edge.desc}`);
    }
    for (const line of rawLines) {
        if (lines.length >= limit) break;
        lines.push(line);
    }

    if (!lines.length) return '';
    return [
        '[核心人物关系网（硬约束：以下人物彼此早已相识，严禁演成初见）]',
        ...lines,
        '[/核心人物关系网]',
    ].join('\n');
}

/* ------------------------------------------------------------------ */
/* 7. 前作遗产账本（多部曲继承）                                        */
/* ------------------------------------------------------------------ */

function niNormalizeStringList(value) {
    if (Array.isArray(value)) {
        return value
            .map((item) => {
                if (typeof item === 'string') return item.trim();
                if (item && typeof item === 'object') {
                    if (item.a && item.b && (item.desc || item.type)) {
                        return `${String(item.a).trim()} ↔ ${String(item.b).trim()}：${String(item.desc || item.type).trim()}`;
                    }
                    return String(item.name || item.text || item.label || '').trim();
                }
                return '';
            })
            .filter(Boolean)
            .filter((v, i, arr) => arr.indexOf(v) === i);
    }
    if (typeof value === 'string') {
        return value
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean)
            .filter((v, i, arr) => arr.indexOf(v) === i);
    }
    return [];
}

export function niNormalizePrequelPack(raw) {
    const empty = {
        version: 1,
        title: '',
        summary: '',
        deadOrExited: [],
        relations: [],
        openForeshadows: [],
        text: '',
    };
    if (!raw) return empty;

    let obj = raw;
    if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (!trimmed) return empty;
        if (trimmed.startsWith('{')) {
            try {
                obj = JSON.parse(trimmed);
            } catch {
                return { ...empty, text: trimmed };
            }
        } else {
            return { ...empty, text: trimmed };
        }
    }

    if (!obj || typeof obj !== 'object') return empty;
    return {
        version: 1,
        title: String(obj.title || obj.bookTitle || '').trim(),
        summary: String(obj.summary || obj.outline || '').trim(),
        deadOrExited: niNormalizeStringList(obj.deadOrExited || obj.exitedChars || obj.deceased),
        relations: niNormalizeStringList(obj.relations || obj.relationGraph),
        openForeshadows: niNormalizeStringList(obj.openForeshadows || obj.foreshadows),
        text: String(obj.text || '').trim(),
    };
}

function niTruncateText(text, maxLen) {
    const s = String(text || '').trim();
    if (!s || maxLen <= 0) return '';
    if (s.length <= maxLen) return s;
    return `${s.slice(0, Math.max(1, maxLen - 1))}…`;
}

export function niDistillPrequelPackFromState(state, title = '') {
    const TOTAL_CHAR_LIMIT = 800;
    const bookTitle = String(title || state?.bookTitle || state?.title || '').trim();

    // 1. 阶段概括汇总
    const stageSummaries = state?.stageSummaries && typeof state.stageSummaries === 'object'
        ? state.stageSummaries
        : {};
    const stageNums = Object.keys(stageSummaries)
        .map((k) => parseInt(k, 10))
        .filter((n) => Number.isFinite(n) && n > 0)
        .sort((a, b) => a - b);
    const maxStage = Math.max(
        niSafeStageInt(state?.stageMapN),
        stageNums.length ? stageNums[stageNums.length - 1] : 0,
    );

    const rawSummary = stageNums
        .map((n) => String(stageSummaries[n] || '').trim())
        .filter(Boolean)
        .join(' ');

    // 2. 已退场角色
    const chars = Array.isArray(state?.characters) ? state.characters : [];
    const deadOrExited = [];
    for (const c of chars) {
        if (!c || !c.name) continue;
        const exitLabel = niFormatCharExitLabel(c);
        if (exitLabel) {
            deadOrExited.push(`${String(c.name).trim()}（${exitLabel}）`);
        }
    }

    // 3. 核心角色终局关系
    const relationPairs = new Map();
    const sortedChars = chars
        .filter((c) => c && c.enabled !== false && c.name)
        .sort((a, b) => {
            const aMain = String(a.role || '').includes('主角') ? 0 : 1;
            const bMain = String(b.role || '').includes('主角') ? 0 : 1;
            return aMain - bMain;
        });

    for (const c of sortedChars) {
        const owner = String(c.name).trim();
        const structured = niNormalizeRelationRows(c.relations2);
        if (structured.length > 0) {
            const rows = niFilterRelationsByStage(structured, maxStage);
            for (const row of rows) {
                if (!row.target || !row.type) continue;
                const key = [owner, row.target].sort().join('↔');
                if (!relationPairs.has(key)) {
                    relationPairs.set(key, `${owner} ↔ ${row.target}：${row.type}`);
                }
            }
        } else if (c.relations) {
            for (const parsed of niParseFreeRelations(owner, c.relations)) {
                if (!parsed.b || !parsed.desc) continue;
                const key = [parsed.a, parsed.b].sort().join('↔');
                if (!relationPairs.has(key)) {
                    relationPairs.set(key, `${parsed.a} ↔ ${parsed.b}：${parsed.desc}`);
                }
            }
        }
        if (relationPairs.size >= 8) break;
    }
    const relations = [...relationPairs.values()];

    // 4. 活跃伏笔
    const openForeshadows = niExtractForeshadows(state, maxStage)
        .filter((item) => item.status !== 'resolved')
        .map((item) => item.name);

    // 5. 按总字数 ≤ 800 预算装配
    let budget = TOTAL_CHAR_LIMIT - bookTitle.length;
    const summaryBudget = Math.min(340, Math.max(80, Math.floor(budget * 0.45)));
    const summary = niTruncateText(rawSummary, summaryBudget);
    budget -= summary.length;

    const takeWithin = (items, capBudget) => {
        const picked = [];
        let used = 0;
        for (const item of items) {
            const s = String(item || '').trim();
            if (!s) continue;
            if (used + s.length + 2 > capBudget) break;
            picked.push(s);
            used += s.length + 2;
        }
        return { picked, used };
    };

    const deadRes = takeWithin(deadOrExited, Math.min(160, Math.max(0, budget)));
    budget -= deadRes.used;
    const relRes = takeWithin(relations, Math.min(200, Math.max(0, budget)));
    budget -= relRes.used;
    const foreRes = takeWithin(openForeshadows, Math.max(0, budget));

    return niNormalizePrequelPack({
        version: 1,
        title: bookTitle,
        summary,
        deadOrExited: deadRes.picked,
        relations: relRes.picked,
        openForeshadows: foreRes.picked,
        text: '',
    });
}

export function niBuildPrequelInjectionText(pack) {
    const p = niNormalizePrequelPack(pack);
    const lines = [];
    if (p.title) lines.push(`前作书名：《${p.title}》`);
    if (p.summary) lines.push(`前史主线：${p.summary}`);
    if (p.deadOrExited.length) lines.push(`已退场/牺牲角色：${p.deadOrExited.join('、')}`);
    if (p.relations.length) lines.push(`既定关系：${p.relations.join('；')}`);
    if (p.openForeshadows.length) lines.push(`未解悬念：${p.openForeshadows.join('；')}`);
    if (p.text) lines.push(p.text);

    if (!lines.length) return '';
    return [
        '[前作遗产账本（已发生的不可逆前史，角色必须铭记，严禁遗忘）]',
        ...lines,
        '[/前作遗产账本]',
    ].join('\n');
}

export function niBuildPrequelDraftPrompt(bookTitle, rawOutline = '') {
    const title = String(bookTitle || '').trim() || '前作小说';
    const outline = String(rawOutline || '').trim();
    const parts = [
        `请将《${title}》的前作剧情提炼为一份精简的「前作遗产账本」JSON，供续作角色扮演继承前史。`,
        '硬性要求：',
        '1. 仅输出合法 JSON，不要附带任何 Markdown 代码块以外的解释文字；',
        '2. 全部字段文本总计不超过 800 字，措辞高度凝练、只保留不可逆事实；',
        '3. 字段格式严格如下：',
        '{',
        `  "title": "${title}",`,
        '  "summary": "200~300字概括前作核心结局与不可逆大事",',
        '  "deadOrExited": ["角色名（死亡/失踪/离场原因）"],',
        '  "relations": ["角色A ↔ 角色B：终局既定关系"],',
        '  "openForeshadows": ["尚未揭晓的核心伏笔或悬念"]',
        '}',
    ];
    if (outline) {
        parts.push('', '参考前作大纲/梗概：', outline);
    }
    return parts.join('\n');
}

/* ------------------------------------------------------------------ */
/* 8. 关键转折幕原著原生节选                                            */
/* ------------------------------------------------------------------ */

function niExtractSliceKeywords(state, curNode) {
    const kwSet = new Set();
    const title = String(curNode?.title || '').trim();
    if (title) {
        title
            .split(/[：:——\-—，,、。；;！？!?\s·《》【】（）()]+/)
            .map((s) => s.trim())
            .filter((s) => s.length >= 2)
            .forEach((s) => kwSet.add(s));
    }

    const nodeText = `${title}\n${String(curNode?.body || curNode?.content || '')}`;
    const chars = Array.isArray(state?.characters) ? state.characters : [];
    for (const c of chars) {
        if (!c) continue;
        for (const name of niCollectCharNames(c)) {
            if (name.length >= 2 && nodeText.includes(name)) {
                kwSet.add(name);
            }
        }
    }
    return [...kwSet];
}

function niTrimToBoundary(text, maxChars) {
    const s = String(text || '').trim();
    if (s.length <= maxChars) return s;
    const head = s.slice(0, maxChars);
    const lastBreak = Math.max(
        head.lastIndexOf('\n'),
        head.lastIndexOf('。'),
        head.lastIndexOf('！'),
        head.lastIndexOf('？'),
        head.lastIndexOf('”'),
        head.lastIndexOf('」'),
    );
    if (lastBreak >= Math.floor(maxChars * 0.55)) {
        return head.slice(0, lastBreak + 1).trim();
    }
    return `${head.trim()}…`;
}

export function niExtractPivotProseSlice(state, curNode, { maxChars = 750 } = {}) {
    if (!state || !curNode || typeof curNode !== 'object') return '';
    const isPivot = curNode.type === 'pivot' || curNode._type === 'pivot';
    const isStarred = curNode.starred === true;
    if (!isPivot && !isStarred) return '';

    const chunks = Array.isArray(state.chunks) ? state.chunks : [];
    const chunkIdx = niPlotChunkIdx(curNode, -1);
    if (chunkIdx < 0 || chunkIdx >= chunks.length) return '';

    const rawChunk = String(chunks[chunkIdx] || '').trim();
    if (!rawChunk) return '';

    const limit = Math.max(100, parseInt(maxChars, 10) || 750);
    let excerpt = '';

    if (rawChunk.length <= limit) {
        excerpt = rawChunk;
    } else {
        const paragraphs = rawChunk
            .split(/\r?\n+/)
            .map((p) => p.trim())
            .filter(Boolean);

        if (paragraphs.length <= 1) {
            excerpt = niTrimToBoundary(rawChunk, limit);
        } else {
            const keywords = niExtractSliceKeywords(state, curNode);
            let bestIdx = 0;
            let bestScore = -1;
            for (let i = 0; i < paragraphs.length; i++) {
                const p = paragraphs[i];
                let score = 0;
                for (const kw of keywords) {
                    if (p.includes(kw)) score += kw.length >= 3 ? 3 : 2;
                }
                if (score > bestScore) {
                    bestScore = score;
                    bestIdx = i;
                }
            }

            if (bestScore <= 0) {
                excerpt = niTrimToBoundary(rawChunk, limit);
            } else {
                // 以最佳段落为中心向后优先、向前补充扩展
                let left = bestIdx;
                let right = bestIdx;
                let picked = [paragraphs[bestIdx]];
                let used = paragraphs[bestIdx].length;

                if (used > limit) {
                    excerpt = niTrimToBoundary(paragraphs[bestIdx], limit);
                } else {
                    while (true) {
                        let grew = false;
                        if (right + 1 < paragraphs.length && used + 1 + paragraphs[right + 1].length <= limit) {
                            right += 1;
                            picked.push(paragraphs[right]);
                            used += 1 + paragraphs[right].length;
                            grew = true;
                        }
                        if (left - 1 >= 0 && used + 1 + paragraphs[left - 1].length <= limit) {
                            left -= 1;
                            picked.unshift(paragraphs[left]);
                            used += 1 + paragraphs[left].length;
                            grew = true;
                        }
                        if (!grew) break;
                    }
                    excerpt = picked.join('\n');
                }
            }
        }
    }

    if (!excerpt) return '';
    return [
        '[原著此幕原文节选（仅参考笔触、意象与经典台词神韵，仍以当前对话事实为准）]',
        excerpt,
        '[/原著此幕原文节选]',
    ].join('\n');
}
