import React, { useState } from 'react';
import {
    Cpu,
    Database,
    FolderOpen,
    HardDrive,
    Keyboard,
    RotateCcw,
    ScanFace,
    ShieldCheck,
    Trash2,
} from 'lucide-react';
import { Bridge } from '../../shared/bridge/electron-bridge';

function StatusCard({ icon: Icon, title, value, detail, tone = 'default' }) {
    const toneClass = {
        default: 'text-app-text',
        success: 'text-success',
        warning: 'text-warning',
        danger: 'text-danger',
    }[tone];

    const dotClass = {
        default: 'bg-app-text-tertiary',
        success: 'bg-success shadow-[0_0_6px_rgba(52,211,153,0.75)]',
        warning: 'bg-warning',
        danger: 'bg-danger',
    }[tone];

    return (
        <div className="settings-card">
            <div className="flex items-center justify-between gap-3">
                <div className="flex h-8 w-8 items-center justify-center rounded border border-app-border bg-card-soft text-accent">
                    <Icon className="h-4 w-4" />
                </div>
                <div className={`flex items-center gap-1.5 font-mono text-xs font-semibold ${toneClass}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />
                    {value}
                </div>
            </div>
            <div className="mt-3 text-xs font-medium text-app-text">{title}</div>
            {detail ? <div className="mt-1 break-all font-mono text-[11px] leading-5 text-app-text-secondary">{detail}</div> : null}
        </div>
    );
}

function PreferenceToggle({ title, description, checked, onChange }) {
    return (
        <div className="settings-row">
            <div>
                <div className="text-xs font-semibold text-app-text">{title}</div>
                {description ? <div className="mt-0.5 text-[11px] text-app-text-secondary">{description}</div> : null}
            </div>
            <button
                type="button"
                aria-label={title} aria-pressed={checked}
                className={`switch ${checked ? 'switch-on' : ''}`}
                onClick={() => onChange(!checked)}
            >
                <span />
            </button>
        </div>
    );
}

export default function PreferencesPage({
    preferences,
    runtimeStatus,
    storageInfo,
    onChangeGeneralPreference,
    onChangeStoragePreference,
    onRestoreDefaults,
    preferenceStatus,
}) {
    const [activeTab, setActiveTab] = useState('engine');
    const [actionMessage, setActionMessage] = useState('');
    const general = preferences.general || {};
    const storage = preferences.storage || {};
    const scheme = general.shortcutScheme || 'lightroom';
    const analyzerReady = Boolean(runtimeStatus?.analyzer?.available);
    const exiftoolReady = Boolean(runtimeStatus?.exiftool?.available && runtimeStatus?.exiftool?.ready);
    const rawMode = runtimeStatus?.raw?.mode || (exiftoolReady ? 'full' : 'degraded');

    const handleCleanupCache = async () => {
        const result = await Bridge.cleanupCache();
        setActionMessage(result?.success ? `已清理 ${result.cleaned || 0} 个临时缓存` : '缓存清理失败');
    };

    const handleOpenPath = async (target, label) => {
        const result = await Bridge.openRuntimePath(target);
        setActionMessage(result?.success ? `已打开${label}` : `${label}打开失败`);
    };

    const activeKeyMap = scheme === 'kjl'
        ? [
            ['K', '保留'],
            ['L', '复核'],
            ['J', '淘汰'],
            ['1-5', '星级'],
            ['0', '清星'],
            ['B', '旗标'],
            ['G', '网格'],
            ['F', '眼部雷达'],
            ['C', '双图对比'],
            ['Z', '1:1 放大'],
            ['⌘Z', '撤销'],
        ]
        : [
            ['P', '保留'],
            ['U', '复核'],
            ['X', '淘汰'],
            ['1-5', '星级'],
            ['0', '清星'],
            ['B', '旗标'],
            ['G', '网格'],
            ['F', '眼部雷达'],
            ['C', '双图对比'],
            ['Z', '1:1 放大'],
            ['⌘Z', '撤销'],
        ];

    return (
        <div className="page-shell">
            <div className="flex items-center justify-between gap-4">
                <div>
                    <h1 className="page-title">偏好设置</h1>
                    <p className="page-subtitle">管理本地分析、选片快捷键和导出位置</p>
                </div>
                <div className="flex items-center gap-2">
                    <button type="button" className="btn-secondary" onClick={onRestoreDefaults}>
                        <RotateCcw className="h-3.5 w-3.5" />
                        恢复默认
                    </button>
                    <span className="text-xs text-app-text-secondary" role="status">{preferenceStatus || '修改后自动保存'}</span>
                </div>
            </div>

            <div className="tabs-row">
                <button type="button" className={`tab-pill ${activeTab === 'engine' ? 'tab-pill-active' : ''}`} onClick={() => setActiveTab('engine')}>本地运行</button>
                <button type="button" className={`tab-pill ${activeTab === 'general' ? 'tab-pill-active' : ''}`} onClick={() => setActiveTab('general')}>工作习惯与快捷键</button>
                <button type="button" className={`tab-pill ${activeTab === 'storage' ? 'tab-pill-active' : ''}`} onClick={() => setActiveTab('storage')}>存储与缓存</button>
            </div>

            {activeTab === 'engine' && (
                <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <StatusCard
                        icon={Cpu}
                        title="本地视觉分析器"
                        value={analyzerReady ? 'ONLINE' : 'OFFLINE'}
                        detail={runtimeStatus?.analyzer?.reason || runtimeStatus?.analyzer?.mode || '本地分析进程'}
                        tone={analyzerReady ? 'success' : 'danger'}
                    />
                    <StatusCard
                        icon={ScanFace}
                        title="人脸与闭眼模型"
                        value={analyzerReady ? '按需加载' : '不可用'}
                        detail="YuNet ONNX + OCEC + FaceMesh"
                        tone={analyzerReady ? 'success' : 'warning'}
                    />
                    <StatusCard
                        icon={ShieldCheck}
                        title="RAW 预览 / 元数据"
                        value={exiftoolReady ? 'FULL' : 'DEGRADED'}
                        detail={runtimeStatus?.exiftool?.executable || runtimeStatus?.exiftool?.error || (exiftoolReady ? 'ExifTool' : '未检测到 ExifTool')}
                        tone={exiftoolReady ? 'success' : 'warning'}
                    />
                    <StatusCard
                        icon={HardDrive}
                        title="XMP 无损伴随文件"
                        value="MERGE READY"
                        detail={rawMode === 'full' ? 'RAW/JPG 支持无损增量合并既有修图字段' : '可写 XMP，RAW 预览降级'}
                        tone="success"
                    />
                </div>
            )}

            {activeTab === 'general' && (
                <div className="mt-5 space-y-4">
                    <div className="page-card p-4">
                        <div className="flex items-center gap-2 border-b border-app-border pb-3">
                            <Keyboard className="h-4 w-4 text-accent" />
                            <span className="text-xs font-semibold text-app-text">选片快捷键体系</span>
                        </div>

                        <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
                            <div>
                                <label className="field-label">选片快捷键方案</label>
                                <select
                                    aria-label="选片快捷键方案"
                                    className="input-field"
                                    value={scheme}
                                    onChange={(event) => onChangeGeneralPreference({ shortcutScheme: event.target.value })}
                                >
                                    <option value="lightroom">Lightroom 标准（P 保留 / X 淘汰 / U 复核 / 1-5 星）</option>
                                    <option value="kjl">单手快选（K 保留 / J 淘汰 / L 复核 / 1-5 星）</option>
                                </select>
                            </div>
                            <PreferenceToggle
                                title="导入后立即进入选片"
                                description="导入或拖入照片目录后直接打开暗房工作台"
                                checked={Boolean(general.autoOpenOnImport)}
                                onChange={(checked) => onChangeGeneralPreference({ autoOpenOnImport: checked })}
                            />
                        </div>

                        {/* Live keycaps reference bar */}
                        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-md border border-app-border bg-input px-3 py-2.5">
                            {activeKeyMap.map(([cap, desc]) => (
                                <span key={cap} className="inline-flex items-center gap-1.5 text-[11px] text-app-text-secondary">
                                    <kbd className="kbd-cap text-app-text">{cap}</kbd>
                                    <span>{desc}</span>
                                </span>
                            ))}
                        </div>
                    </div>

                    <div className="page-card p-4">
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                            <div>
                                <label className="field-label">项目库默认排序</label>
                                <select
                                    className="input-field"
                                    value={general.overviewSort || 'updated_desc'}
                                    onChange={(event) => onChangeGeneralPreference({ overviewSort: event.target.value })}
                                >
                                    <option value="updated_desc">最近更新优先</option>
                                    <option value="imported_desc">最近导入优先</option>
                                    <option value="photo_desc">照片数量优先</option>
                                    <option value="status">按筛选状态</option>
                                    <option value="name_asc">按名称排序</option>
                                </select>
                            </div>

                            <div>
                                <label className="field-label">默认评分预设</label>
                                <select
                                    className="input-field"
                                    value={general.defaultScorePreset || 'balanced'}
                                    onChange={(event) => onChangeGeneralPreference({ defaultScorePreset: event.target.value })}
                                >
                                    <option value="strict">严格保留</option>
                                    <option value="balanced">平衡模式</option>
                                    <option value="loose">宽松保留</option>
                                </select>
                            </div>

                            <div>
                                <label className="field-label">外观主题同步</label>
                                <select
                                    className="input-field"
                                    value={general.themeSyncMode || 'manual'}
                                    onChange={(event) => onChangeGeneralPreference({ themeSyncMode: event.target.value })}
                                >
                                    <option value="manual">深色暗房</option>
                                    <option value="light">浅色工作区</option>
                                    <option value="system">跟随系统</option>
                                </select>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {activeTab === 'storage' && (
                <div className="mt-5 space-y-4">
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                        <StatusCard
                            icon={HardDrive}
                            title="项目状态文件"
                            value="ATOMIC"
                            detail={storageInfo?.storePath || '加载中'}
                            tone="success"
                        />
                        <StatusCard
                            icon={Database}
                            title="应用数据目录"
                            value="LOCAL"
                            detail={storageInfo?.userDataPath || '加载中'}
                        />
                        <StatusCard
                            icon={ShieldCheck}
                            title="已保存项目"
                            value={`${storageInfo?.projectCount ?? 0} 个`}
                            detail={storageInfo?.recentProjectPath || '尚无最近项目'}
                        />
                    </div>

                    <div className="page-card p-4">
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                            <div>
                                <label className="field-label">保留照片默认导出位置</label>
                                <select
                                    className="input-field"
                                    value={storage.defaultExportStrategy || 'project-output'}
                                    onChange={(event) => onChangeStoragePreference({ defaultExportStrategy: event.target.value })}
                                >
                                    <option value="project-output">项目目录内 VisionCull_Selected</option>
                                    <option value="source-nearby">源照片同级目录</option>
                                    <option value="manual">每次导出手动选择</option>
                                </select>
                            </div>
                            <div className="settings-row text-xs text-app-text-secondary">
                                退出时自动清理本次 RAW 预览。下次查看时按需重新提取。
                            </div>
                        </div>

                        <div className="mt-4 flex flex-wrap gap-2 border-t border-app-border pt-3">
                            <button type="button" className="btn-secondary" onClick={() => handleOpenPath('userData', '应用数据目录')}>
                                <FolderOpen className="h-3.5 w-3.5" />
                                打开应用数据
                            </button>
                            <button type="button" className="btn-secondary" onClick={() => handleOpenPath('temp', '临时缓存目录')}>
                                <FolderOpen className="h-3.5 w-3.5" />
                                打开临时缓存
                            </button>
                            <button type="button" className="btn-secondary" onClick={handleCleanupCache}>
                                <Trash2 className="h-3.5 w-3.5" />
                                清理旧会话缓存
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {actionMessage && (
                <div className="notice-pill mt-4 inline-flex">{actionMessage}</div>
            )}
        </div>
    );
}
