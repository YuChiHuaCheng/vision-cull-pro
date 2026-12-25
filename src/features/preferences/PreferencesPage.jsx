import React, { useEffect, useState } from 'react';
import {
    AlertTriangle,
    ArrowUpCircle,
    CheckCircle2,
    ChevronDown,
    ChevronUp,
    Download,
    ExternalLink,
    FolderOpen,
    Keyboard,
    Laptop,
    LockKeyhole,
    Monitor,
    RefreshCw,
    RotateCcw,
    Trash2,
    X,
} from 'lucide-react';
import { Bridge } from '../../shared/bridge/electron-bridge';
import PageToast from '../../shared/motion/PageToast';
import {
    PRESET_LIST,
    SHORTCUT_GROUPS,
    applyKeyRebind,
    detectPlatform,
    formatBindingText,
    formatBindingTokens,
    getActionLabel,
    normalizePlatform,
    recordBindingFromEvent,
    resetActionBinding,
    resetPlatformBindings,
    resolveKeybindings,
} from '../../shared/shortcuts/keybindings';

function PreferenceToggle({ title, description, checked, onChange }) {
    return (
        <div className="settings-row">
            <div>
                <div className="text-xs font-medium text-app-text">{title}</div>
                {description ? <div className="mt-0.5 text-[11px] text-app-text-secondary">{description}</div> : null}
            </div>
            <button
                type="button"
                aria-label={title}
                aria-pressed={checked}
                className={`switch ${checked ? 'switch-on' : ''}`}
                onClick={() => onChange(!checked)}
            >
                <span />
            </button>
        </div>
    );
}

function KeycapTokens({ binding, platform, active = false }) {
    const tokens = formatBindingTokens(binding, platform);
    return (
        <span className="inline-flex items-center gap-1">
            {tokens.map((tok, idx) => (
                <kbd
                    key={`${tok}-${idx}`}
                    className={`kbd-cap min-w-[24px] px-1.5 py-[3px] text-[11px] ${
                        active ? 'border-accent/60 bg-accent/15 text-accent' : 'text-app-text'
                    }`}
                >
                    {tok}
                </kbd>
            ))}
        </span>
    );
}

function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${bytes} B`;
}

function formatCheckTime(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

function formatReleaseDate(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

export default function PreferencesPage({
    preferences,
    runtimeStatus,
    updateState = null,
    storageInfo,
    onChangeGeneralPreference,
    onChangeStoragePreference,
    onRestoreDefaults,
    pageToast = null,
    onDismissToast,
}) {
    const [localToast, setLocalToast] = useState(null);
    const [recordingActionId, setRecordingActionId] = useState(null);
    const general = preferences.general || {};
    const storage = preferences.storage || {};
    const scheme = general.shortcutScheme || 'lightroom';
    const [keybindingsExpanded, setKeybindingsExpanded] = useState(() => scheme === 'custom');

    const detectedOS = detectPlatform();
    const activePlatform = normalizePlatform(general.shortcutPlatform || detectedOS);
    const customKeybindings = general.customKeybindings || { mac: {}, win: {} };

    const { base, bindings, editable, customCount, isCustomized } = resolveKeybindings(
        scheme,
        activePlatform,
        customKeybindings
    );

    const exportStrategy = storage.defaultExportStrategy === 'default' ? 'default' : 'manual';
    const defaultExportDir = storage.defaultExportDir || '';

    const pushToast = (text, tone = 'info') => {
        if (!text) { setLocalToast(null); return; }
        setLocalToast({ id: `${Date.now()}-${Math.random()}`, text, tone });
    };

    const analyzerReady = runtimeStatus ? Boolean(runtimeStatus?.analyzer?.available) : true;
    const exiftoolReady = runtimeStatus ? Boolean(runtimeStatus?.exiftool?.available && runtimeStatus?.exiftool?.ready) : true;
    const hasRuntimeIssue = !analyzerReady || !exiftoolReady;

    // Global capture listener while recording a keybinding (only in 'custom' scheme)
    useEffect(() => {
        if (!recordingActionId || !editable) return;
        const onKeyDown = (event) => {
            event.preventDefault();
            event.stopPropagation();
            const recorded = recordBindingFromEvent(event, activePlatform);
            if (recorded.ignore) return;
            if (recorded.cancel) {
                setRecordingActionId(null);
                pushToast('已取消按键录入');
                return;
            }
            if (recorded.error) {
                pushToast(recorded.error, 'warning');
                return;
            }

            const result = applyKeyRebind(recordingActionId, recorded.binding, {
                scheme,
                platform: activePlatform,
                customKeybindings,
            });
            setRecordingActionId(null);

            if (!result.changed) {
                pushToast(`「${getActionLabel(recordingActionId)}」当前已绑定为 ${formatBindingText(recorded.binding, activePlatform)}`);
                return;
            }

            onChangeGeneralPreference({ customKeybindings: result.nextCustomKeybindings });
            const labelText = formatBindingText(recorded.binding, activePlatform);
            pushToast(
                result.swappedWith
                    ? `已将「${getActionLabel(recordingActionId)}」改为 ${labelText}（已与「${result.swappedWith.label}」互换）`
                    : `已将「${getActionLabel(recordingActionId)}」改为 ${labelText}`
            );
        };

        const onPointerDown = (event) => {
            if (!event.target?.closest?.('[data-keybind-trigger="true"]')) {
                setRecordingActionId(null);
            }
        };

        window.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('pointerdown', onPointerDown, true);
        return () => {
            window.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('pointerdown', onPointerDown, true);
        };
    }, [recordingActionId, editable, activePlatform, scheme, customKeybindings, onChangeGeneralPreference]);

    const handleSelectPlatform = (plat) => {
        setRecordingActionId(null);
        onChangeGeneralPreference({ shortcutPlatform: plat });
        pushToast(`已切至 ${plat === 'mac' ? 'macOS (⌘)' : 'Windows (Ctrl)'} 键位`);
    };

    const handleSelectPreset = (presetId) => {
        setRecordingActionId(null);
        onChangeGeneralPreference({ shortcutScheme: presetId });
        if (presetId === 'custom') setKeybindingsExpanded(true);
        const presetName = PRESET_LIST.find((p) => p.id === presetId)?.name || presetId;
        pushToast(
            presetId === 'custom'
                ? '已切至「自定义」，点击下方键帽即可改键'
                : `已切换为「${presetName}」`
        );
    };

    const handleResetAction = (actionId) => {
        setRecordingActionId(null);
        const nextCustom = resetActionBinding(actionId, { platform: activePlatform, customKeybindings });
        onChangeGeneralPreference({ customKeybindings: nextCustom });
        pushToast(`已将「${getActionLabel(actionId)}」恢复为 ${formatBindingText(base[actionId], activePlatform)}`);
    };

    const handleResetCurrentPlatform = () => {
        setRecordingActionId(null);
        const nextCustom = resetPlatformBindings({ platform: activePlatform, customKeybindings });
        onChangeGeneralPreference({ customKeybindings: nextCustom });
        pushToast(`已恢复 ${activePlatform === 'mac' ? 'macOS' : 'Windows'} 标准默认键位`);
    };

    const handlePickDefaultExportDir = async () => {
        const res = await Bridge.selectExportDirectory();
        if (res?.success && res.path) {
            onChangeStoragePreference({ defaultExportStrategy: 'default', defaultExportDir: res.path });
            pushToast('已更新默认导出位置');
        }
    };

    const handleClearDefaultExportDir = () => {
        onChangeStoragePreference({ defaultExportDir: '' });
        pushToast('已清除默认导出位置，下次导出时将弹窗重新选择');
    };

    const handleCleanupCache = async () => {
        const result = await Bridge.cleanupCache();
        if (!result?.success) {
            pushToast('缓存清理失败', 'danger');
            return;
        }
        const thumbMsg = result.thumbDeletedFiles > 0
            ? `，释放缩略图缓存 ${formatBytes(result.thumbFreedBytes || 0)}`
            : '';
        pushToast(`已清理 ${result.cleaned || 0} 个临时缓存${thumbMsg}`, 'info');
    };

    const handleExportDiagnostics = async () => {
        try {
            const res = await Bridge.exportDiagnostics();
            if (res?.canceled) return;
            if (res?.success) {
                pushToast('已导出脱敏诊断报告并在文件夹中定位（不含照片与文件名）', 'info');
            } else {
                pushToast(`导出诊断报告失败：${res?.error || '请稍后重试'}`, 'danger');
            }
        } catch (error) {
            pushToast(`导出诊断报告失败：${error.message}`, 'danger');
        }
    };

    const handleOpenPath = async (target, label) => {
        const result = await Bridge.openRuntimePath(target);
        pushToast(
            result?.success ? `已打开${label}` : `${label}打开失败`,
            result?.success ? 'info' : 'danger'
        );
    };

    const effectiveUpdate = updateState || {
        status: 'idle',
        currentVersion: '1.7.0',
        latestVersion: null,
        platform: detectedOS === 'win' ? 'win32' : 'darwin',
        arch: '',
    };
    const updateStatus = effectiveUpdate.status || 'idle';
    const isCheckingUpdate = updateStatus === 'checking';
    const isDownloadingUpdate = updateStatus === 'downloading';
    const isMacPlatform = effectiveUpdate.platform !== 'win32';
    const isSparkleEngine = effectiveUpdate.engine === 'sparkle';

    const handleCheckUpdates = async () => {
        if (isCheckingUpdate || isDownloadingUpdate) return;
        const result = await Bridge.checkForUpdates({ manual: true });
        if (!result) return;
        if (result.engine === 'sparkle' && result.status === 'checking') {
            pushToast('已打开 Sparkle 原生更新窗口检查版本');
        } else if (result.status === 'available') {
            pushToast(`发现新版本 v${result.latestVersion}`);
        } else if (result.status === 'downloaded') {
            pushToast(`v${result.latestVersion} 安装包已下载，可直接安装`);
        } else if (result.status === 'up-to-date') {
            pushToast(`当前已是最新版本 v${result.currentVersion}`);
        } else if (result.status === 'error') {
            pushToast(result.error || '检查更新失败', 'warning');
        }
    };

    const handleDownloadUpdate = async () => {
        if (isDownloadingUpdate) return;
        const result = await Bridge.downloadUpdate();
        if (result?.status === 'downloaded') {
            pushToast(`v${result.latestVersion} 下载完成，可立即打开安装`);
        } else if (result?.status === 'error') {
            pushToast(result.error || '下载安装包失败', 'danger');
        }
    };

    const handleCancelDownload = async () => {
        await Bridge.cancelUpdateDownload();
        pushToast('已取消下载');
    };

    const handleOpenInstaller = async () => {
        const result = await Bridge.openUpdateInstaller();
        if (result?.success) {
            pushToast(isMacPlatform ? '已打开 DMG 安装镜像，拖入 Applications 覆盖即可' : '已启动新版安装程序');
        } else {
            pushToast(result?.error || '无法打开安装包', 'danger');
        }
    };

    const handleRevealInstaller = async () => {
        const result = await Bridge.revealUpdateInstaller();
        if (!result?.success) {
            pushToast(result?.error || '无法定位安装包', 'warning');
        }
    };

    const handleOpenReleasePage = async () => {
        await Bridge.openUpdateReleasePage();
    };

    const updateGeneral = (patch) => {
        onChangeGeneralPreference(patch);
        pushToast('设置已保存');
    };

    const updateStorage = (patch) => {
        onChangeStoragePreference(patch);
        pushToast('设置已保存');
    };

    const activeToast = localToast || pageToast;
    const dismissToast = () => {
        setLocalToast(null);
        onDismissToast?.();
    };

    const modSymbol = activePlatform === 'mac' ? '⌘' : 'Ctrl';

    return (
        <div className="relative h-full overflow-hidden">
            <div className="page-shell">
                <div className="max-w-4xl">
                    <div className="flex items-end justify-between gap-4 border-b border-app-border pb-5">
                        <div>
                            <h1 className="page-title">偏好设置</h1>
                            <p className="page-subtitle">配置选片快捷键、导出模式、默认质检尺度与外观主题</p>
                        </div>
                        <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => {
                                setRecordingActionId(null);
                                onRestoreDefaults();
                                pushToast('已恢复全部默认设置');
                            }}
                        >
                            <RotateCcw className="h-3.5 w-3.5" />
                            恢复全部默认
                        </button>
                    </div>

                    {hasRuntimeIssue && (
                        <div
                            role="alert"
                            className="mt-4 flex items-start gap-2.5 rounded-[5px] border border-warning/45 bg-warning/[0.08] px-3.5 py-2.5 text-xs text-app-text"
                        >
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                            <div className="space-y-0.5">
                                {!analyzerReady && (
                                    <div>本地质检组件未就绪：{runtimeStatus?.analyzer?.reason || '请重新安装应用或检查运行环境'}</div>
                                )}
                                {!exiftoolReady && (
                                    <div>RAW 预览组件降级运行：{runtimeStatus?.exiftool?.error || 'JPG/PNG 可正常选片，RAW 预览可能受限'}</div>
                                )}
                            </div>
                        </div>
                    )}

                    <div className="mt-5 space-y-4">
                        {/* Game-style Collapsible Keybinding Configurator */}
                        <div className="page-card p-5">
                            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-app-border pb-3.5">
                                <div className="flex items-center gap-2">
                                    <Keyboard className="h-4 w-4 text-accent" strokeWidth={1.6} />
                                    <span className="text-xs font-semibold text-app-text">按键绑定</span>
                                    {editable ? (
                                        <span className="status-pill status-pill-info font-mono text-[10px]">
                                            {isCustomized ? `自定义 · 已改 ${customCount} 项` : '自定义 · 可自由改键'}
                                        </span>
                                    ) : (
                                        <span className="inline-flex items-center gap-1 rounded-[4px] border border-app-border-strong bg-card-soft px-2 py-0.5 font-mono text-[10px] font-medium text-app-text-secondary">
                                            <LockKeyhole className="h-2.5 w-2.5" />
                                            固定预设
                                        </span>
                                    )}
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                    {/* macOS / Windows platform switch */}
                                    <div
                                        role="group"
                                        aria-label="快捷键平台方案"
                                        className="inline-flex rounded-[5px] border border-app-border bg-input p-0.5"
                                    >
                                        <button
                                            type="button"
                                            aria-pressed={activePlatform === 'mac'}
                                            onClick={() => handleSelectPlatform('mac')}
                                            className={`inline-flex h-6 items-center gap-1.5 rounded-[4px] px-2.5 text-[11px] font-medium transition-colors duration-[80ms] ${
                                                activePlatform === 'mac'
                                                    ? 'bg-card-soft text-app-text'
                                                    : 'text-app-text-secondary hover:text-app-text'
                                            }`}
                                        >
                                            <Laptop className="h-3 w-3" />
                                            macOS (⌘)
                                            {detectedOS === 'mac' && (
                                                <span className="font-mono text-[9.5px] text-accent">本机</span>
                                            )}
                                        </button>
                                        <button
                                            type="button"
                                            aria-pressed={activePlatform === 'win'}
                                            onClick={() => handleSelectPlatform('win')}
                                            className={`inline-flex h-6 items-center gap-1.5 rounded-[4px] px-2.5 text-[11px] font-medium transition-colors duration-[80ms] ${
                                                activePlatform === 'win'
                                                    ? 'bg-card-soft text-app-text'
                                                    : 'text-app-text-secondary hover:text-app-text'
                                            }`}
                                        >
                                            <Monitor className="h-3 w-3" />
                                            Windows (Ctrl)
                                            {detectedOS === 'win' && (
                                                <span className="font-mono text-[9.5px] text-accent">本机</span>
                                            )}
                                        </button>
                                    </div>

                                    {editable && isCustomized && (
                                        <button
                                            type="button"
                                            onClick={handleResetCurrentPlatform}
                                            className="toolbar-chip toolbar-chip-bordered h-7 text-[11px]"
                                        >
                                            <RotateCcw className="h-3 w-3" />
                                            恢复标准默认
                                        </button>
                                    )}

                                    <button
                                        type="button"
                                        aria-expanded={keybindingsExpanded}
                                        onClick={() => {
                                            setRecordingActionId(null);
                                            setKeybindingsExpanded((v) => !v);
                                        }}
                                        className="toolbar-chip toolbar-chip-bordered h-7 text-[11px] text-app-text"
                                    >
                                        {keybindingsExpanded ? (
                                            <>
                                                <ChevronUp className="h-3.5 w-3.5" />
                                                收起键位
                                            </>
                                        ) : (
                                            <>
                                                <ChevronDown className="h-3.5 w-3.5" />
                                                展开全部键位
                                            </>
                                        )}
                                    </button>
                                </div>
                            </div>

                            {/* Standard Presets + Custom (4 cards) */}
                            <div className="mt-4">
                                <div className="field-label">按键方案（前 3 项为固定预设，切至「自定义」可自由改键）</div>
                                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                                    {PRESET_LIST.map((preset) => {
                                        const selected = scheme === preset.id;
                                        return (
                                            <button
                                                key={preset.id}
                                                type="button"
                                                aria-pressed={selected}
                                                onClick={() => handleSelectPreset(preset.id)}
                                                className={`flex flex-col items-start rounded-[5px] border px-3 py-2.5 text-left transition-colors duration-[80ms] ${
                                                    selected
                                                        ? 'border-accent/65 bg-accent/[0.09]'
                                                        : 'border-app-border bg-input hover:border-app-border-strong hover:bg-card-soft/60'
                                                }`}
                                            >
                                                <div className="flex w-full items-center justify-between gap-2">
                                                    <span className={`text-xs font-semibold ${selected ? 'text-accent' : 'text-app-text'}`}>
                                                        {preset.name}
                                                    </span>
                                                    {selected ? (
                                                        <span className="rounded-[3px] border border-accent/45 bg-accent/15 px-1.5 py-[1px] font-mono text-[10px] font-medium text-accent">
                                                            {preset.editable && isCustomized ? `已改 ${customCount}` : '使用中'}
                                                        </span>
                                                    ) : !preset.editable ? (
                                                        <span className="rounded-[3px] border border-app-border-strong bg-card-soft px-1.5 py-[1px] font-mono text-[10px] font-medium text-app-text-secondary">
                                                            固定
                                                        </span>
                                                    ) : null}
                                                </div>
                                                <span className="mt-1 font-mono text-[10.5px] text-app-text-secondary">
                                                    {preset.summary}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Compact summary when collapsed vs full 13-action matrix when expanded */}
                            {!keybindingsExpanded ? (
                                <button
                                    type="button"
                                    onClick={() => setKeybindingsExpanded(true)}
                                    className="mt-3 flex w-full flex-wrap items-center justify-between gap-2 rounded-[5px] border border-app-border bg-input px-3 py-2 text-left text-[11px] text-app-text-secondary transition-colors duration-[80ms] hover:border-app-border-strong hover:text-app-text"
                                >
                                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                        <span><kbd className="kbd-cap mr-1 text-app-text">{formatBindingText(bindings.keep, activePlatform)}</kbd>保留</span>
                                        <span><kbd className="kbd-cap mr-1 text-app-text">{formatBindingText(bindings.review, activePlatform)}</kbd>待定</span>
                                        <span><kbd className="kbd-cap mr-1 text-app-text">{formatBindingText(bindings.reject, activePlatform)}</kbd>淘汰</span>
                                        <span><kbd className="kbd-cap mr-1 text-app-text">{formatBindingText(bindings.grid, activePlatform)}</kbd>网格</span>
                                        <span><kbd className="kbd-cap mr-1 text-app-text">{formatBindingText(bindings.faceCycle, activePlatform)}</kbd>眼部</span>
                                        <span><kbd className="kbd-cap mr-1 text-app-text">{formatBindingText(bindings.undo, activePlatform)}</kbd>撤销</span>
                                    </span>
                                    <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px] text-accent">
                                        {editable ? '展开编辑全部 13 项' : '展开查看全部 13 项'}
                                        <ChevronDown className="h-3.5 w-3.5" />
                                    </span>
                                </button>
                            ) : (
                                <>
                                    <div className="mt-4 space-y-4">
                                        {SHORTCUT_GROUPS.map((group) => (
                                            <div key={group.id}>
                                                <div className="mb-2 flex items-center justify-between">
                                                    <span className="font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-app-text-tertiary">
                                                        {group.title}
                                                    </span>
                                                    {group.id === 'verdict' && (
                                                        <span className="text-[10.5px] text-app-text-secondary">
                                                            {editable
                                                                ? '点击右侧键帽即可改键 · 冲突时自动互换 · Esc 取消'
                                                                : '固定预设不可修改 · 切至上方「自定义」可自由配置'}
                                                        </span>
                                                    )}
                                                </div>

                                                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                                                    {group.actions.map((action) => {
                                                        const isRecording = recordingActionId === action.id;
                                                        const currentBinding = bindings[action.id];
                                                        const isModified = currentBinding !== base[action.id];
                                                        return (
                                                            <div
                                                                key={action.id}
                                                                className={`flex items-center justify-between gap-3 rounded-[5px] border px-3 py-2 transition-colors duration-[80ms] ${
                                                                    isRecording
                                                                        ? 'border-accent bg-accent/[0.08]'
                                                                        : 'border-app-border bg-input'
                                                                }`}
                                                            >
                                                                <div className="min-w-0">
                                                                    <div className="flex items-center gap-1.5 text-xs font-medium text-app-text">
                                                                        <span>{action.label}</span>
                                                                        {isModified && !isRecording && (
                                                                            <span className="h-1.5 w-1.5 rounded-full bg-accent" title="已自定义" />
                                                                        )}
                                                                    </div>
                                                                    <div className="truncate text-[10.5px] text-app-text-tertiary">
                                                                        {action.desc}
                                                                    </div>
                                                                </div>

                                                                <div className="flex shrink-0 items-center gap-1.5">
                                                                    {editable && isModified && !isRecording && (
                                                                        <button
                                                                            type="button"
                                                                            aria-label={`重置${action.label}快捷键`}
                                                                            title={`恢复标准默认 (${formatBindingText(base[action.id], activePlatform)})`}
                                                                            onClick={() => handleResetAction(action.id)}
                                                                            className="icon-button h-6 w-6 border-transparent text-app-text-tertiary hover:text-app-text"
                                                                        >
                                                                            <RotateCcw className="h-3 w-3" />
                                                                        </button>
                                                                    )}
                                                                    {editable ? (
                                                                        <button
                                                                            type="button"
                                                                            data-keybind-trigger="true"
                                                                            aria-label={`修改${action.label}快捷键`}
                                                                            onClick={() => {
                                                                                setRecordingActionId(isRecording ? null : action.id);
                                                                            }}
                                                                            className={`inline-flex h-7 min-w-[78px] items-center justify-center rounded-[4px] border px-2 text-xs transition-colors duration-[80ms] ${
                                                                                isRecording
                                                                                    ? 'border-accent bg-accent/15 font-medium text-accent'
                                                                                    : 'border-app-border-strong bg-card hover:border-accent/60 hover:bg-card-soft'
                                                                            }`}
                                                                        >
                                                                            {isRecording ? (
                                                                                <span className="font-mono text-[10.5px]">按新按键…</span>
                                                                            ) : (
                                                                                <KeycapTokens
                                                                                    binding={currentBinding}
                                                                                    platform={activePlatform}
                                                                                    active={isModified}
                                                                                />
                                                                            )}
                                                                        </button>
                                                                    ) : (
                                                                        <div
                                                                            aria-label={`${action.label}快捷键（固定预设）`}
                                                                            title="固定预设不支持更改，切至「自定义」可修改"
                                                                            className="inline-flex h-7 min-w-[78px] items-center justify-center rounded-[4px] border border-app-border-strong bg-card-soft/80 px-2 text-xs"
                                                                        >
                                                                            <KeycapTokens
                                                                                binding={currentBinding}
                                                                                platform={activePlatform}
                                                                                active={false}
                                                                            />
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        ))}
                                    </div>

                                    {/* Fixed system keys legend */}
                                    <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-app-border pt-3 text-[11px] text-app-text-secondary">
                                        <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-app-text-tertiary">固定系统键</span>
                                        <span><kbd className="kbd-cap mr-1 text-app-text">1-5</kbd>打星</span>
                                        <span><kbd className="kbd-cap mr-1 text-app-text">0</kbd>清星</span>
                                        <span><kbd className="kbd-cap mr-1 text-app-text">← →</kbd>上一张 / 下一张（对比切换活动侧）</span>
                                        <span><kbd className="kbd-cap mr-1 text-app-text">↑ ↓</kbd>对比切换候选帧</span>
                                        <span><kbd className="kbd-cap mr-1 text-app-text">{modSymbol}\</kbd>收起 / 展开侧边栏</span>
                                        <span><kbd className="kbd-cap mr-1 text-app-text">Shift / {modSymbol}</kbd>+ 单击 多选</span>
                                        <span><kbd className="kbd-cap mr-1 text-app-text">Esc</kbd>逐层返回</span>
                                    </div>
                                </>
                            )}
                        </div>

                        {/* General Workflow, Export Mode & Appearance */}
                        <div className="page-card p-5 space-y-4">
                            <PreferenceToggle
                                title="导入后立即进入选片"
                                description="导入或拖入照片目录后直接打开暗房工作台"
                                checked={Boolean(general.autoOpenOnImport)}
                                onChange={(checked) => updateGeneral({ autoOpenOnImport: checked })}
                            />

                            <PreferenceToggle
                                title="侧边栏透亮玻璃"
                                description="在 macOS 上启用毛玻璃半透明侧边栏（关闭时使用纯色中性石墨灰）"
                                checked={Boolean(general.clearGlass)}
                                onChange={(checked) => updateGeneral({ clearGlass: checked })}
                            />

                            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                                <div>
                                    <label className="field-label">导出模式</label>
                                    <select
                                        aria-label="导出模式"
                                        className="input-field"
                                        value={exportStrategy}
                                        onChange={(event) => updateStorage({ defaultExportStrategy: event.target.value })}
                                    >
                                        <option value="manual">每次手动选择位置</option>
                                        <option value="default">默认位置导出</option>
                                    </select>
                                </div>

                                <div>
                                    <label className="field-label">默认质检尺度</label>
                                    <select
                                        className="input-field"
                                        value={general.defaultScorePreset || 'balanced'}
                                        onChange={(event) => updateGeneral({ defaultScorePreset: event.target.value })}
                                    >
                                        <option value="strict">严格保留</option>
                                        <option value="balanced">平衡模式</option>
                                        <option value="loose">宽松保留</option>
                                    </select>
                                </div>

                                <div>
                                    <label className="field-label">外观主题</label>
                                    <select
                                        className="input-field"
                                        value={general.themeSyncMode || 'manual'}
                                        onChange={(event) => updateGeneral({ themeSyncMode: event.target.value })}
                                    >
                                        <option value="manual">深色暗房</option>
                                        <option value="light">浅色画廊</option>
                                        <option value="system">跟随系统</option>
                                    </select>
                                </div>
                            </div>

                            {exportStrategy === 'default' && (
                                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[5px] border border-app-border bg-input px-3.5 py-2.5">
                                    <div className="min-w-0 flex-1">
                                        <div className="text-xs font-medium text-app-text">默认导出位置</div>
                                        <div
                                            className="mt-0.5 truncate font-mono text-[11px] text-app-text-secondary"
                                            title={defaultExportDir || '尚未设置，首次导出时将弹窗选择并自动记住'}
                                        >
                                            {defaultExportDir || '未配置（首次导出时弹窗选择并自动记为默认位置）'}
                                        </div>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1.5">
                                        <button
                                            type="button"
                                            className="btn-secondary h-7 px-2.5 text-[11px]"
                                            onClick={handlePickDefaultExportDir}
                                        >
                                            <FolderOpen className="h-3 w-3" />
                                            {defaultExportDir ? '更改位置' : '选择文件夹'}
                                        </button>
                                        {defaultExportDir && (
                                            <button
                                                type="button"
                                                aria-label="清除默认导出位置"
                                                title="清除默认位置"
                                                className="icon-button h-7 w-7"
                                                onClick={handleClearDefaultExportDir}
                                            >
                                                <X className="h-3 w-3" />
                                            </button>
                                        )}
                                    </div>
                                </div>
                            )}

                            {/* Quiet maintenance & beta diagnostics row */}
                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-app-border pt-3.5 text-[11px] text-app-text-tertiary">
                                <span>
                                    已保存 {storageInfo?.projectCount ?? 0} 个本地项目（独立分库）
                                    {runtimeStatus?.thumbCache?.enabled && (
                                        <> · 缩略图缓存 {formatBytes(runtimeStatus.thumbCache.bytes || 0)} ({runtimeStatus.thumbCache.files || 0} 张)</>
                                    )}
                                </span>
                                <div className="flex flex-wrap items-center gap-2">
                                    <button
                                        type="button"
                                        className="toolbar-chip toolbar-chip-bordered h-7"
                                        title="导出不含照片、文件名和个人路径的脱敏环境与日志报告，方便公测反馈排障"
                                        onClick={handleExportDiagnostics}
                                    >
                                        <Download className="h-3 w-3" />
                                        导出诊断报告
                                    </button>
                                    <button type="button" className="toolbar-chip toolbar-chip-bordered h-7" onClick={() => handleOpenPath('userData', '应用数据目录')}>
                                        <FolderOpen className="h-3 w-3" />
                                        数据目录
                                    </button>
                                    <button type="button" className="toolbar-chip toolbar-chip-bordered h-7" onClick={handleCleanupCache}>
                                        <Trash2 className="h-3 w-3" />
                                        清理缓存
                                    </button>
                                </div>
                            </div>
                        </div>

                        {/* Application Updates (GitHub Releases, zero-cert friendly) */}
                        <div className="page-card p-5 space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-app-border pb-3.5">
                                <div className="flex flex-wrap items-center gap-2">
                                    <ArrowUpCircle className="h-4 w-4 text-accent" strokeWidth={1.6} />
                                    <span className="text-xs font-semibold text-app-text">应用更新</span>
                                    <span className="rounded-[4px] border border-app-border-strong bg-card-soft px-1.5 py-0.5 font-mono text-[10.5px] text-app-text-secondary">
                                        v{effectiveUpdate.currentVersion || '1.7.0'}
                                    </span>
                                    {updateStatus === 'available' && effectiveUpdate.latestVersion && (
                                        <span className="status-pill status-pill-info font-mono text-[10px]">
                                            发现新版本 v{effectiveUpdate.latestVersion}
                                        </span>
                                    )}
                                    {updateStatus === 'downloading' && (
                                        <span className="status-pill status-pill-info font-mono text-[10px]">
                                            下载中 {effectiveUpdate.progress?.percent ?? 0}%
                                        </span>
                                    )}
                                    {updateStatus === 'downloaded' && effectiveUpdate.latestVersion && (
                                        <span className="status-pill status-pill-success font-mono text-[10px]">
                                            v{effectiveUpdate.latestVersion} 已就绪
                                        </span>
                                    )}
                                    {updateStatus === 'up-to-date' && (
                                        <span className="inline-flex items-center gap-1 rounded-[4px] border border-app-border bg-input px-1.5 py-0.5 text-[10.5px] text-app-text-secondary">
                                            <CheckCircle2 className="h-3 w-3 text-success" />
                                            已是最新
                                        </span>
                                    )}
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                    <button
                                        type="button"
                                        disabled={isCheckingUpdate || isDownloadingUpdate}
                                        onClick={handleCheckUpdates}
                                        className="btn-secondary h-7 px-2.5 text-[11px]"
                                    >
                                        <RefreshCw className={`h-3 w-3 ${isCheckingUpdate ? 'animate-spin' : ''}`} />
                                        {isCheckingUpdate ? '正在检查…' : '立即检查更新'}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleOpenReleasePage}
                                        className="toolbar-chip toolbar-chip-bordered h-7 text-[11px]"
                                    >
                                        <ExternalLink className="h-3 w-3" />
                                        发行说明
                                    </button>
                                </div>
                            </div>

                            <PreferenceToggle
                                title="启动时自动检查更新"
                                description="仅从 GitHub Releases 读取版本清单，不上传照片或任何本地数据"
                                checked={general.autoCheckUpdates !== false}
                                onChange={(checked) => updateGeneral({ autoCheckUpdates: checked })}
                            />

                            {updateStatus === 'available' && (
                                <div className="rounded-[5px] border border-accent/35 bg-accent/[0.05] p-3.5 space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div>
                                            <div className="text-xs font-semibold text-app-text">
                                                {effectiveUpdate.releaseName || `LumiCull 择光 v${effectiveUpdate.latestVersion}`}
                                            </div>
                                            <div className="mt-0.5 font-mono text-[10.5px] text-app-text-secondary">
                                                {effectiveUpdate.publishedAt ? `发布于 ${formatReleaseDate(effectiveUpdate.publishedAt)}` : 'GitHub Releases'}
                                                {effectiveUpdate.asset?.name ? ` · ${effectiveUpdate.asset.name}` : ''}
                                                {effectiveUpdate.asset?.size ? ` (${formatBytes(effectiveUpdate.asset.size)})` : ''}
                                            </div>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2">
                                            {isSparkleEngine ? (
                                                <button
                                                    type="button"
                                                    onClick={handleDownloadUpdate}
                                                    className="btn-primary h-7 px-3 text-[11px]"
                                                >
                                                    <Download className="h-3 w-3" />
                                                    打开 Sparkle 一键更新并重启
                                                </button>
                                            ) : effectiveUpdate.asset?.downloadUrl ? (
                                                <button
                                                    type="button"
                                                    onClick={handleDownloadUpdate}
                                                    className="btn-primary h-7 px-3 text-[11px]"
                                                >
                                                    <Download className="h-3 w-3" />
                                                    {isMacPlatform ? '下载 DMG 安装包' : '下载安装程序'}
                                                </button>
                                            ) : null}
                                            <button
                                                type="button"
                                                onClick={handleOpenReleasePage}
                                                className="btn-secondary h-7 px-2.5 text-[11px]"
                                            >
                                                <ExternalLink className="h-3 w-3" />
                                                前往 GitHub 下载
                                            </button>
                                        </div>
                                    </div>
                                    {effectiveUpdate.releaseNotes && (
                                        <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-[4px] border border-app-border bg-input px-3 py-2 font-sans text-[11px] leading-relaxed text-app-text-secondary">
                                            {effectiveUpdate.releaseNotes}
                                        </pre>
                                    )}
                                </div>
                            )}

                            {updateStatus === 'downloading' && (
                                <div className="rounded-[5px] border border-app-border bg-input p-3.5 space-y-2.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                        <span className="font-medium text-app-text">
                                            正在下载 {effectiveUpdate.asset?.name || `v${effectiveUpdate.latestVersion}`}
                                        </span>
                                        <div className="flex items-center gap-2.5 font-mono text-[11px] text-app-text-secondary">
                                            <span>
                                                {formatBytes(effectiveUpdate.progress?.transferred || 0)}
                                                {effectiveUpdate.progress?.total ? ` / ${formatBytes(effectiveUpdate.progress.total)}` : ''}
                                            </span>
                                            {effectiveUpdate.progress?.speedBps > 0 && (
                                                <span>{formatBytes(effectiveUpdate.progress.speedBps)}/s</span>
                                            )}
                                            <button
                                                type="button"
                                                onClick={handleCancelDownload}
                                                className="toolbar-chip toolbar-chip-bordered h-6 px-2 text-[10.5px]"
                                            >
                                                取消
                                            </button>
                                        </div>
                                    </div>
                                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-card-soft">
                                        <div
                                            className="h-full w-full origin-left bg-accent transition-transform duration-150"
                                            style={{ transform: `scaleX(${Math.max(0.02, (effectiveUpdate.progress?.percent || 0) / 100)})` }}
                                        />
                                    </div>
                                </div>
                            )}

                            {updateStatus === 'downloaded' && (
                                <div className="rounded-[5px] border border-success/35 bg-success/[0.06] p-3.5 space-y-2.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="min-w-0">
                                            <div className="text-xs font-semibold text-app-text">
                                                v{effectiveUpdate.latestVersion} 安装包已下载完成
                                            </div>
                                            <div className="mt-0.5 truncate font-mono text-[10.5px] text-app-text-secondary" title={effectiveUpdate.downloadedPath || ''}>
                                                {effectiveUpdate.asset?.name || effectiveUpdate.downloadedPath}
                                            </div>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <button
                                                type="button"
                                                onClick={handleOpenInstaller}
                                                className="btn-primary h-7 px-3 text-[11px]"
                                            >
                                                <FolderOpen className="h-3 w-3" />
                                                {isMacPlatform ? '打开 DMG 安装' : '运行安装程序'}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={handleRevealInstaller}
                                                className="btn-secondary h-7 px-2.5 text-[11px]"
                                            >
                                                {isMacPlatform ? '在访达中显示' : '打开所在目录'}
                                            </button>
                                        </div>
                                    </div>
                                    {isMacPlatform && (
                                        <div className="text-[11px] text-app-text-secondary">
                                            打开镜像后将 LumiCull 择光 拖入 Applications 覆盖即可；如 macOS 提示未验证开发者，右键应用选择「打开」。
                                        </div>
                                    )}
                                </div>
                            )}

                            {updateStatus === 'error' && (
                                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-warning/40 bg-warning/[0.07] px-3.5 py-2.5 text-xs">
                                    <span className="text-app-text">{effectiveUpdate.error || '检查更新失败，请稍后重试'}</span>
                                    <div className="flex items-center gap-2">
                                        <button type="button" onClick={handleCheckUpdates} className="toolbar-chip toolbar-chip-bordered h-6 px-2 text-[11px]">
                                            重试
                                        </button>
                                        <button type="button" onClick={handleOpenReleasePage} className="toolbar-chip toolbar-chip-bordered h-6 px-2 text-[11px]">
                                            手动下载
                                        </button>
                                    </div>
                                </div>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-app-border pt-3 text-[11px] text-app-text-tertiary">
                                <span>
                                    {isSparkleEngine
                                        ? `更新引擎：Sparkle 2（macOS 原地自更新 · EdDSA 签名校验）`
                                        : `更新源：GitHub Releases (${effectiveUpdate.repo || 'YuChiHuaCheng/vision-cull-pro'})`}
                                </span>
                                <span className="font-mono">
                                    {effectiveUpdate.checkedAt ? `上次检查 ${formatCheckTime(effectiveUpdate.checkedAt)}` : '尚未检查'}
                                </span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
            <PageToast toast={activeToast} onDismiss={dismissToast} />
        </div>
    );
}
