import React, { useState } from 'react';
import {
    Cpu,
    Database,
    FolderOpen,
    HardDrive,
    RotateCcw,
    Save,
    ScanFace,
    Settings2,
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

    return (
        <div className="settings-card">
            <div className="flex items-center justify-between gap-4">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-card-soft text-app-text">
                    <Icon className="h-5 w-5" />
                </div>
                <div className={`text-sm font-semibold ${toneClass}`}>{value}</div>
            </div>
            <div className="mt-4 text-sm text-app-text-secondary">{title}</div>
            {detail ? <div className="mt-2 break-all text-sm leading-6 text-app-text">{detail}</div> : null}
        </div>
    );
}

function PreferenceToggle({ title, description, checked, onChange }) {
    return (
        <div className="settings-row">
            <div>
                <div className="text-sm font-semibold text-app-text">{title}</div>
                {description ? <div className="mt-1 text-sm text-app-text-secondary">{description}</div> : null}
            </div>
            <button
                type="button"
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
    onSavePreferences,
}) {
    const [activeTab, setActiveTab] = useState('engine');
    const [actionMessage, setActionMessage] = useState('');
    const general = preferences.general || {};
    const storage = preferences.storage || {};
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

    return (
        <div className="page-shell">
            <div className="page-header-row">
                <div>
                    <h1 className="page-title">偏好设置</h1>
                    <p className="page-subtitle">本地运行、项目习惯与存储位置</p>
                </div>
            </div>

            <div className="tabs-row">
                <button type="button" className={`tab-pill ${activeTab === 'engine' ? 'tab-pill-active' : ''}`} onClick={() => setActiveTab('engine')}>本地运行</button>
                <button type="button" className={`tab-pill ${activeTab === 'general' ? 'tab-pill-active' : ''}`} onClick={() => setActiveTab('general')}>通用</button>
                <button type="button" className={`tab-pill ${activeTab === 'storage' ? 'tab-pill-active' : ''}`} onClick={() => setActiveTab('storage')}>存储</button>
            </div>

            {activeTab === 'engine' ? (
                <div className="mt-7 grid grid-cols-4 gap-5">
                    <StatusCard
                        icon={Cpu}
                        title="分析器"
                        value={analyzerReady ? '就绪' : '不可用'}
                        detail={runtimeStatus?.analyzer?.mode || runtimeStatus?.analyzer?.reason || '等待检测'}
                        tone={analyzerReady ? 'success' : 'danger'}
                    />
                    <StatusCard
                        icon={ScanFace}
                        title="人脸与闭眼模型"
                        value={analyzerReady ? '可用' : '待检查'}
                        detail="YuNet / OCEC"
                        tone={analyzerReady ? 'success' : 'warning'}
                    />
                    <StatusCard
                        icon={ShieldCheck}
                        title="RAW 预览 / 元数据"
                        value={exiftoolReady ? '完整' : '降级'}
                        detail={runtimeStatus?.exiftool?.executable || runtimeStatus?.exiftool?.error || '未检测到 exiftool'}
                        tone={exiftoolReady ? 'success' : 'warning'}
                    />
                    <StatusCard
                        icon={HardDrive}
                        title="XMP Sidecar"
                        value="可写"
                        detail={rawMode === 'full' ? 'RAW / JPG 均可写入旁路标记' : '可写 XMP，RAW 预览与元数据读取降级'}
                        tone="success"
                    />
                </div>
            ) : null}

            {activeTab === 'general' ? (
                <div className="mt-7 page-card p-6">
                    <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-card-soft text-app-text">
                            <Settings2 className="h-5 w-5" />
                        </div>
                        <div className="text-lg font-semibold text-app-text">工作习惯</div>
                    </div>

                    <div className="mt-6 grid grid-cols-2 gap-5">
                        <label className="col-span-2">
                            <span className="field-label">选片快捷键方案</span>
                            <select className="input-field" value={general.shortcutScheme || 'lightroom'}
                                onChange={(event) => onChangeGeneralPreference({ shortcutScheme: event.target.value })}>
                                <option value="lightroom">Lightroom 标准（P 保留 / X 淘汰 / U 复核 / 1-5 星）</option>
                                <option value="kjl">单手快选（K 保留 / J 淘汰 / L 复核 / 1-5 星）</option>
                            </select>
                        </label>
                        <div>
                            <label className="field-label">项目总览排序</label>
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
                    </div>

                    <div className="mt-6 grid grid-cols-2 gap-5">
                        <PreferenceToggle
                            title="导入后进入筛选"
                            description="新建并导入照片后直接打开筛选页。"
                            checked={Boolean(general.autoOpenOnImport)}
                            onChange={(checked) => onChangeGeneralPreference({ autoOpenOnImport: checked })}
                        />
                        <div>
                            <label className="field-label">主题</label>
                            <select
                                className="input-field"
                                value={general.themeSyncMode || 'manual'}
                                onChange={(event) => onChangeGeneralPreference({ themeSyncMode: event.target.value })}
                            >
                                <option value="manual">手动切换</option>
                                <option value="system">跟随系统</option>
                            </select>
                        </div>
                    </div>
                </div>
            ) : null}

            {activeTab === 'storage' ? (
                <div className="mt-7 space-y-5">
                    <div className="grid grid-cols-3 gap-5">
                        <StatusCard
                            icon={HardDrive}
                            title="项目状态文件"
                            value="状态"
                            detail={storageInfo?.storePath || '加载中'}
                        />
                        <StatusCard
                            icon={Database}
                            title="应用数据目录"
                            value="目录"
                            detail={storageInfo?.userDataPath || '加载中'}
                        />
                        <StatusCard
                            icon={ShieldCheck}
                            title="最近项目"
                            value={`${storageInfo?.projectCount ?? 0} 个`}
                            detail={storageInfo?.recentProjectPath || '尚无最近项目'}
                        />
                    </div>

                    <div className="page-card p-6">
                        <div className="grid grid-cols-2 gap-5">
                            <div>
                                <label className="field-label">默认导出位置</label>
                                <select
                                    className="input-field"
                                    value={storage.defaultExportStrategy || 'project-output'}
                                    onChange={(event) => onChangeStoragePreference({ defaultExportStrategy: event.target.value })}
                                >
                                    <option value="project-output">项目 output 文件夹</option>
                                    <option value="source-nearby">源照片同级目录</option>
                                    <option value="manual">每次手动选择</option>
                                </select>
                            </div>
                            <PreferenceToggle
                                title="退出时清理临时缓存"
                                description="清理预览缓存和处理临时文件。"
                                checked={Boolean(storage.autoCleanupTempCache)}
                                onChange={(checked) => onChangeStoragePreference({ autoCleanupTempCache: checked })}
                            />
                        </div>

                        <div className="mt-6 flex flex-wrap gap-3">
                            <button type="button" className="btn-secondary px-4" onClick={() => handleOpenPath('userData', '应用数据目录')}>
                                <FolderOpen className="h-4 w-4" />
                                应用数据
                            </button>
                            <button type="button" className="btn-secondary px-4" onClick={() => handleOpenPath('temp', '临时目录')}>
                                <FolderOpen className="h-4 w-4" />
                                临时目录
                            </button>
                            <button type="button" className="btn-secondary px-4" onClick={handleCleanupCache}>
                                <Trash2 className="h-4 w-4" />
                                清理缓存
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}

            {actionMessage ? (
                <div className="mt-5 notice-pill inline-flex">{actionMessage}</div>
            ) : null}

            <div className="mt-7 flex justify-end gap-3">
                <button type="button" className="btn-secondary px-6" onClick={onRestoreDefaults}>
                    <RotateCcw className="h-4 w-4" />
                    恢复默认
                </button>
                <button type="button" className="btn-primary px-6" onClick={onSavePreferences}>
                    <Save className="h-4 w-4" />
                    保存设置
                </button>
            </div>
        </div>
    );
}
