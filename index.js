import { getRequestHeaders } from '../../../../script.js';

const PLUGIN_ID = 'auto-retry';
const API_BASE = `/api/plugins/${PLUGIN_ID}`;
// Resolve settings.html relative to this module so the extension works even
// when its folder name differs from the repository name.
const EXTENSION_PATH = new URL('.', import.meta.url).pathname.replace(/\/+$/, '');
const LOG_PREFIX = `[${PLUGIN_ID}]`;

let serverConfig = null;
let serverEditable = true;
let pluginAvailable = true;
let statusTimer = null;
let pollTimer = null;

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function setStatus(text, kind = '') {
    const el = $('#auto_retry_status');
    if (!el.length) return;
    el.text(` ${text || ''}`.trimStart());
    el.removeClass('auto-retry-status--ok auto-retry-status--error');
    if (kind === 'ok') el.addClass('auto-retry-status--ok');
    if (kind === 'error') el.addClass('auto-retry-status--error');
    if (statusTimer) {
        clearTimeout(statusTimer);
        statusTimer = null;
    }
    if (text && kind !== 'error') {
        statusTimer = setTimeout(() => {
            el.text('');
            el.removeClass('auto-retry-status--ok auto-retry-status--error');
        }, 4000);
    }
}

async function apiFetch(pathname, options = {}) {
    const response = await fetch(`${API_BASE}${pathname}`, {
        cache: 'no-cache',
        ...options,
        headers: {
            ...getRequestHeaders(),
            ...(options.headers || {}),
        },
    });
    const contentType = response.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await response.json().catch(() => null) : null;
    if (!response.ok) {
        const error = new Error(data?.error || `HTTP ${response.status}`);
        error.status = response.status;
        throw error;
    }
    if (!data) {
        throw new Error('服务端返回了非 JSON 响应');
    }
    return data;
}

function setUnavailable(unavailable, detail = '') {
    pluginAvailable = !unavailable;
    const banner = $('#auto_retry_unavailable');
    if (!banner.length) return;
    if (unavailable) {
        banner.text(detail || '未检测到服务端插件 auto-retry。请确认 config.yaml 中 enableServerPlugins: true 并重启 Luker。');
        banner.show();
        $('#auto_retry_form').css('opacity', '0.55');
    } else {
        banner.hide();
        $('#auto_retry_form').css('opacity', '');
    }
    applyEditableState();
}

function applyEditableState() {
    const editable = Boolean(pluginAvailable && serverEditable);
    $('#auto_retry_readonly_banner').toggle(Boolean(pluginAvailable && !serverEditable));
    $('#auto_retry_form input, #auto_retry_form select')
        .prop('disabled', !editable);
    $('#auto_retry_save, #auto_retry_reset_stats').prop('disabled', !editable);
    $('#auto_retry_refresh').prop('disabled', !pluginAvailable);
}

function applyConfigToForm() {
    const cfg = serverConfig || {};
    $('#auto_retry_enabled').prop('checked', cfg.enabled !== false);
    $('#auto_retry_max_retries').val(String(cfg.maxRetries ?? 2));
    $('#auto_retry_base_delay').val(String(cfg.baseDelayMs ?? 1000));
    $('#auto_retry_max_delay').val(String(cfg.maxDelayMs ?? 15000));
    $('#auto_retry_status_whitelist').val(cfg.statusWhitelist || '429, 500-599');
    $('#auto_retry_soft_failure').prop('checked', cfg.retryOnSoftFailure !== false);
    $('#auto_retry_min_chars').val(String(cfg.minResponseChars ?? 200));
    $('#auto_retry_network_errors').prop('checked', cfg.retryOnNetworkError !== false);
    $('#auto_retry_respect_retry_after').prop('checked', cfg.respectRetryAfter !== false);
    $('#auto_retry_skip_localhost').prop('checked', cfg.skipLocalhost !== false);
}

function collectPatch() {
    return {
        enabled: $('#auto_retry_enabled').prop('checked'),
        maxRetries: Number($('#auto_retry_max_retries').val() || 0),
        baseDelayMs: Number($('#auto_retry_base_delay').val() || 0),
        maxDelayMs: Number($('#auto_retry_max_delay').val() || 0),
        statusWhitelist: String($('#auto_retry_status_whitelist').val() || '').trim(),
        retryOnSoftFailure: $('#auto_retry_soft_failure').prop('checked'),
        minResponseChars: Number($('#auto_retry_min_chars').val() || 0),
        retryOnNetworkError: $('#auto_retry_network_errors').prop('checked'),
        respectRetryAfter: $('#auto_retry_respect_retry_after').prop('checked'),
        skipLocalhost: $('#auto_retry_skip_localhost').prop('checked'),
    };
}

function renderStatus(data) {
    const el = $('#auto_retry_diagnostics');
    if (!el.length) return;
    if (!data) {
        el.empty();
        return;
    }
    const cfg = data.config || {};
    const stats = data.stats || {};
    const generations = data.generations || {};
    const counters = generations.counters || {};
    const patch = data.patch || {};
    const whitelist = Array.isArray(data.statusWhitelistRanges)
        ? data.statusWhitelistRanges
            .map(range => (range.start === range.end ? String(range.start) : `${range.start}-${range.end}`))
            .join(', ')
        : '';

    const rows = [
        ['运行状态', cfg.enabled ? '已启用' : '已停用'],
        ['传输层补丁', `http ${patch.httpPatched ? '✓' : '✗'} / https ${patch.httpsPatched ? '✓' : '✗'}`],
        ['生效重试状态码', whitelist || '—'],
        ['2xx 软失败重试', cfg.retryOnSoftFailure ? '开启' : '关闭'],
        ['最小响应字数', Number(cfg.minResponseChars) > 0 ? `${cfg.minResponseChars} 字` : '已关闭'],
        ['检测到软失败', String(stats.softFailuresDetected ?? 0)],
        ['观察到的请求', String(stats.requestsObserved ?? 0)],
        ['已安排重试', String(stats.retriesScheduled ?? 0)],
        ['重试后恢复', String(stats.retriesRecovered ?? 0)],
        ['重试耗尽', String(stats.retriesExhausted ?? 0)],
        ['主动中止（未重试）', String(stats.requestsAborted ?? 0)],
        ['当前活跃生成', String(generations.activeCount ?? 0)],
        ['生成事件计数', `开始 ${counters.started ?? 0} / 成功 ${counters.succeeded ?? 0} / 失败 ${counters.failed ?? 0}`],
    ];
    if (stats.lastRetryAt) {
        rows.push(['最近重试时间', new Date(stats.lastRetryAt).toLocaleString()]);
    }
    if (generations.lastEvent) {
        const ev = generations.lastEvent;
        rows.push(['最近生成事件', `${ev.event}${ev.endpoint ? ` · ${ev.endpoint}` : ''}${ev.error ? ` · ${ev.error}` : ''}`]);
    }

    let html = '<div class="auto-retry-diag-title">运行状态</div>';
    html += '<div class="auto-retry-diag-grid">';
    for (const [label, value] of rows) {
        html += `<div>${escapeHtml(label)}</div><div>${escapeHtml(value)}</div>`;
    }
    html += '</div>';

    const entries = Array.isArray(data.recentRetries) ? data.recentRetries : [];
    if (entries.length > 0) {
        html += '<div class="auto-retry-log-title">最近重试记录</div><div class="auto-retry-log">';
        for (const entry of entries.slice(0, 12)) {
            const time = entry.time ? new Date(entry.time).toLocaleTimeString() : '';
            const host = entry.host || '';
            const path = entry.path || '';
            const method = entry.method || '';
            const attempt = entry.attempt ?? '';
            const maxRetries = entry.maxRetries ?? '';
            const reason = entry.reason || '';
            const delayMs = entry.delayMs ?? 0;
            const prefix = entry.stage === 'exhausted' ? '耗尽' : '重试';
            const detail = entry.stage === 'exhausted'
                ? `${prefix} ${attempt}/${maxRetries} · ${reason}`
                : `${prefix} ${attempt}/${maxRetries} · ${reason} · ${delayMs}ms 后重发`;
            const cls = entry.stage === 'exhausted' ? 'auto-retry-log-entry auto-retry-log-entry--exhausted' : 'auto-retry-log-entry';
            html += `<div class="${cls}">${escapeHtml(time)} ${escapeHtml(method)} ${escapeHtml(host)}${escapeHtml(path)} — ${escapeHtml(detail)}</div>`;
        }
        html += '</div>';
    } else {
        html += '<div class="auto-retry-hint">暂无重试记录。</div>';
    }

    el.html(html);
}

async function loadConfig() {
    try {
        const data = await apiFetch('/config');
        serverConfig = data.config;
        serverEditable = data.editable !== false;
        setUnavailable(false);
        applyEditableState();
        applyConfigToForm();
    } catch (error) {
        console.warn(`${LOG_PREFIX} Failed to load config:`, error);
        serverConfig = null;
        setUnavailable(true, error?.status === 404
            ? '未检测到服务端插件 auto-retry。请确认 config.yaml 中 enableServerPlugins: true 并重启 Luker。'
            : `加载服务端插件配置失败：${error.message || error}`);
    }
}

async function saveConfig({ showSavedStatus = true } = {}) {
    if (!pluginAvailable || !serverEditable) return false;
    try {
        const patch = collectPatch();
        const data = await apiFetch('/config', {
            method: 'POST',
            body: JSON.stringify(patch),
        });
        serverConfig = data.config;
        applyConfigToForm();
        if (showSavedStatus) setStatus('已保存', 'ok');
        return true;
    } catch (error) {
        if (error?.status === 403) {
            serverEditable = false;
            applyEditableState();
            setStatus('保存失败：需要管理员权限', 'error');
        } else {
            setStatus(`保存失败：${error.message || error}`, 'error');
        }
        return false;
    }
}

async function loadStatus({ showError = false } = {}) {
    if (!pluginAvailable) return;
    if (document.hidden) return;
    try {
        const data = await apiFetch('/status');
        if (serverConfig && data.config) {
            serverConfig = data.config;
        }
        renderStatus(data);
        if (showError) setStatus('状态已刷新', 'ok');
    } catch (error) {
        if (showError) setStatus(`刷新失败：${error.message || error}`, 'error');
        console.warn(`${LOG_PREFIX} Failed to load status:`, error);
    }
}

async function resetStats() {
    if (!pluginAvailable || !serverEditable) return;
    try {
        await apiFetch('/stats/reset', { method: 'POST', body: JSON.stringify({}) });
        setStatus('统计已清空', 'ok');
        await loadStatus();
    } catch (error) {
        setStatus(`清空失败：${error.message || error}`, 'error');
    }
}

function bindSettingsUi() {
    const autoSave = () => {
        void saveConfig({ showSavedStatus: true });
    };
    $('#auto_retry_enabled, #auto_retry_soft_failure, #auto_retry_network_errors, #auto_retry_respect_retry_after, #auto_retry_skip_localhost')
        .on('change', autoSave);
    $('#auto_retry_max_retries, #auto_retry_min_chars, #auto_retry_base_delay, #auto_retry_max_delay, #auto_retry_status_whitelist')
        .on('change', autoSave);
    $('#auto_retry_save').on('click', () => {
        void saveConfig({ showSavedStatus: true });
    });
    $('#auto_retry_refresh').on('click', () => {
        void loadStatus({ showError: true });
    });
    $('#auto_retry_reset_stats').on('click', () => {
        void resetStats();
    });
}

jQuery(async () => {
    try {
        const html = await $.get(`${EXTENSION_PATH}/settings.html`);
        $('#extensions_settings').append(html);
    } catch (error) {
        console.error(`${LOG_PREFIX} Failed to mount settings UI:`, error);
        return;
    }
    bindSettingsUi();
    await loadConfig();
    await loadStatus();
    pollTimer = setInterval(() => {
        void loadStatus();
    }, 5000);
});
