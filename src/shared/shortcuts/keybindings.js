// Game-style customizable keybinding system with separate macOS and Windows profiles.

export function detectPlatform() {
    if (typeof navigator !== 'undefined') {
        const ua = `${navigator.userAgentData?.platform || ''} ${navigator.platform || ''} ${navigator.userAgent || ''}`;
        if (/mac/i.test(ua)) return 'mac';
        if (/win/i.test(ua)) return 'win';
    }
    return 'mac';
}

export const SHORTCUT_GROUPS = [
    {
        id: 'verdict',
        title: '选片判定',
        actions: [
            { id: 'keep', label: '保留照片', desc: '标记为保留并前进' },
            { id: 'review', label: '标为待定', desc: '移入待定队列稍后决定' },
            { id: 'reject', label: '淘汰照片', desc: '仅标记，不删原片' },
            { id: 'flag', label: '切换旗标', desc: '重点标记便于筛选' },
        ],
    },
    {
        id: 'view',
        title: '视图与检视',
        actions: [
            { id: 'grid', label: '网格 / 单张切换', desc: '在接触印相与大图间切换' },
            { id: 'lightbox', label: '全屏灯箱', desc: '沉浸查看当前照片' },
            { id: 'zoom', label: '1:1 原始像素放大', desc: '检查合焦与细节' },
            { id: 'faceCycle', label: '轮切合影人脸', desc: '依次放大到每张人脸眼部' },
            { id: 'faceBoxes', label: '开关 AF 人脸框', desc: '在画布叠加全部人脸框' },
            { id: 'deepMatte', label: '切换暗房底色', desc: '中性暗灰 / 纯黑遮幅' },
            { id: 'compare', label: '双图同步对比', desc: '打开同步放大对比' },
        ],
    },
    {
        id: 'assist',
        title: '编辑与辅助',
        actions: [
            { id: 'undo', label: '撤销判定', desc: '撤销最近一次判片或批量操作' },
            { id: 'shortcuts', label: '快捷键速查', desc: '右侧滑出当前键位表' },
        ],
    },
];

export const ALL_SHORTCUT_ACTIONS = SHORTCUT_GROUPS.flatMap((g) => g.actions);
const ACTION_LABEL_MAP = Object.fromEntries(ALL_SHORTCUT_ACTIONS.map((a) => [a.id, a.label]));

export const SHORTCUT_PRESETS = {
    lightroom: {
        id: 'lightroom',
        name: 'Lightroom 标准',
        summary: 'P 保留 · U 待定 · X 淘汰',
        editable: false,
        mac: {
            keep: 'P',
            review: 'U',
            reject: 'X',
            flag: 'B',
            grid: 'G',
            lightbox: 'Space',
            zoom: 'Z',
            faceCycle: 'F',
            faceBoxes: 'O',
            deepMatte: 'M',
            compare: 'C',
            undo: 'Meta+Z',
            shortcuts: '?',
        },
        win: {
            keep: 'P',
            review: 'U',
            reject: 'X',
            flag: 'B',
            grid: 'G',
            lightbox: 'Space',
            zoom: 'Z',
            faceCycle: 'F',
            faceBoxes: 'O',
            deepMatte: 'M',
            compare: 'C',
            undo: 'Ctrl+Z',
            shortcuts: '?',
        },
    },
    kjl: {
        id: 'kjl',
        name: '单手快选',
        summary: 'K 保留 · L 待定 · J 淘汰',
        editable: false,
        mac: {
            keep: 'K',
            review: 'L',
            reject: 'J',
            flag: 'B',
            grid: 'G',
            lightbox: 'Space',
            zoom: 'Z',
            faceCycle: 'F',
            faceBoxes: 'O',
            deepMatte: 'M',
            compare: 'C',
            undo: 'Meta+Z',
            shortcuts: '?',
        },
        win: {
            keep: 'K',
            review: 'L',
            reject: 'J',
            flag: 'B',
            grid: 'G',
            lightbox: 'Space',
            zoom: 'Z',
            faceCycle: 'F',
            faceBoxes: 'O',
            deepMatte: 'M',
            compare: 'C',
            undo: 'Ctrl+Z',
            shortcuts: '?',
        },
    },
    captureone: {
        id: 'captureone',
        name: '左手高频',
        summary: 'A 保留 · S 待定 · D 淘汰',
        editable: false,
        mac: {
            keep: 'A',
            review: 'S',
            reject: 'D',
            flag: 'Q',
            grid: 'G',
            lightbox: 'Space',
            zoom: 'Z',
            faceCycle: 'F',
            faceBoxes: 'E',
            deepMatte: 'M',
            compare: 'C',
            undo: 'Meta+Z',
            shortcuts: '?',
        },
        win: {
            keep: 'A',
            review: 'S',
            reject: 'D',
            flag: 'Q',
            grid: 'G',
            lightbox: 'Space',
            zoom: 'Z',
            faceCycle: 'F',
            faceBoxes: 'E',
            deepMatte: 'M',
            compare: 'C',
            undo: 'Ctrl+Z',
            shortcuts: '?',
        },
    },
    custom: {
        id: 'custom',
        name: '自定义',
        summary: '默认沿用标准 · 自由改键',
        editable: true,
        mac: {
            keep: 'P',
            review: 'U',
            reject: 'X',
            flag: 'B',
            grid: 'G',
            lightbox: 'Space',
            zoom: 'Z',
            faceCycle: 'F',
            faceBoxes: 'O',
            deepMatte: 'M',
            compare: 'C',
            undo: 'Meta+Z',
            shortcuts: '?',
        },
        win: {
            keep: 'P',
            review: 'U',
            reject: 'X',
            flag: 'B',
            grid: 'G',
            lightbox: 'Space',
            zoom: 'Z',
            faceCycle: 'F',
            faceBoxes: 'O',
            deepMatte: 'M',
            compare: 'C',
            undo: 'Ctrl+Z',
            shortcuts: '?',
        },
    },
};

export const PRESET_LIST = [
    SHORTCUT_PRESETS.lightroom,
    SHORTCUT_PRESETS.kjl,
    SHORTCUT_PRESETS.captureone,
    SHORTCUT_PRESETS.custom,
];

export function normalizePlatform(platform) {
    if (platform === 'mac' || platform === 'win') return platform;
    return detectPlatform();
}

export function getPresetBindings(scheme = 'lightroom', platform = 'mac') {
    const plat = normalizePlatform(platform);
    const preset = SHORTCUT_PRESETS[scheme] || SHORTCUT_PRESETS.lightroom;
    return { ...preset[plat] };
}

export function resolveKeybindings(scheme = 'lightroom', platform = 'mac', customKeybindings = {}) {
    const plat = normalizePlatform(platform);
    const validScheme = SHORTCUT_PRESETS[scheme] ? scheme : 'lightroom';
    const editable = Boolean(SHORTCUT_PRESETS[validScheme].editable);
    const base = getPresetBindings(validScheme, plat);
    const overrides = editable && customKeybindings?.[plat] && typeof customKeybindings[plat] === 'object'
        ? customKeybindings[plat]
        : {};
    const resolved = { ...base };
    let customCount = 0;
    if (editable) {
        for (const action of ALL_SHORTCUT_ACTIONS) {
            const custom = overrides[action.id];
            if (typeof custom === 'string' && custom.trim()) {
                resolved[action.id] = custom.trim();
                if (resolved[action.id] !== base[action.id]) customCount++;
            }
        }
    }
    return {
        platform: plat,
        scheme: validScheme,
        editable,
        base,
        bindings: resolved,
        customCount,
        isCustomized: editable && customCount > 0,
    };
}

const MODIFIER_KEYS = new Set(['Meta', 'Control', 'Alt', 'Shift', 'OS', 'CapsLock', 'Dead']);
const RESERVED_KEYS = new Set(['0', '1', '2', '3', '4', '5', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Enter']);

function canonicalBaseKey(event) {
    const raw = event.key;
    if (!raw || MODIFIER_KEYS.has(raw)) return null;
    if (raw === ' ' || event.code === 'Space') return 'Space';
    if (raw === '?' || (raw === '/' && event.shiftKey)) return '?';
    if (raw.length === 1) return raw.toUpperCase();
    // Handle macOS Alt+letter producing dead/special chars by falling back to event.code
    if (event.altKey && /^Key([A-Z])$/.test(event.code || '')) {
        return event.code.slice(3);
    }
    if (/^F([1-9]|1[0-2])$/.test(raw)) return raw;
    if (['Backspace', 'Delete', 'Home', 'End', 'PageUp', 'PageDown'].includes(raw)) return raw;
    return null;
}

/**
 * Convert a KeyboardEvent during key-recording into a canonical binding string.
 * Returns { binding } on success, { cancel: true } on Escape, or { error } if reserved/invalid.
 */
export function recordBindingFromEvent(event, platform = 'mac') {
    if (event.key === 'Escape') return { cancel: true };
    if (MODIFIER_KEYS.has(event.key)) return { ignore: true };

    const plat = normalizePlatform(platform);
    const baseKey = canonicalBaseKey(event);
    if (!baseKey) return { error: '不支持该按键，请使用字母、符号、空格或功能键' };

    const hasMod = event.metaKey || event.ctrlKey || event.altKey || (event.shiftKey && baseKey !== '?');
    if (!hasMod && RESERVED_KEYS.has(event.key)) {
        return { error: '数字 0-5、方向键和回车为固定系统键，请换一个按键或搭配修饰键' };
    }

    const parts = [];
    if (event.metaKey) parts.push(plat === 'win' ? 'Ctrl' : 'Meta');
    if (event.ctrlKey && !parts.includes('Ctrl')) parts.push('Ctrl');
    if (event.altKey) parts.push('Alt');
    if (event.shiftKey && baseKey !== '?') parts.push('Shift');
    parts.push(baseKey);

    return { binding: parts.join('+') };
}

export function parseBinding(binding) {
    if (!binding || typeof binding !== 'string') return null;
    const tokens = binding.split('+').filter(Boolean);
    if (!tokens.length) return null;
    const key = tokens[tokens.length - 1];
    const mods = new Set(tokens.slice(0, -1).map((t) => t.toLowerCase()));
    return {
        meta: mods.has('meta') || mods.has('cmd'),
        ctrl: mods.has('ctrl') || mods.has('control'),
        alt: mods.has('alt') || mods.has('option'),
        shift: mods.has('shift'),
        key,
    };
}

export function matchesBinding(event, binding) {
    const parsed = parseBinding(binding);
    if (!parsed) return false;
    if (parsed.key === '?') {
        return (event.key === '?' || (event.key === '/' && event.shiftKey))
            && !event.metaKey && !event.ctrlKey && !event.altKey;
    }
    if (Boolean(event.metaKey) !== parsed.meta) return false;
    if (Boolean(event.ctrlKey) !== parsed.ctrl) return false;
    if (Boolean(event.altKey) !== parsed.alt) return false;
    if (Boolean(event.shiftKey) !== parsed.shift) return false;

    const eventKey = canonicalBaseKey(event);
    if (!eventKey) return false;
    return eventKey.toUpperCase() === parsed.key.toUpperCase();
}

export function formatBindingTokens(binding, platform = 'mac') {
    const parsed = parseBinding(binding);
    if (!parsed) return ['—'];
    const plat = normalizePlatform(platform);
    const tokens = [];
    if (parsed.ctrl) tokens.push(plat === 'mac' ? '⌃' : 'Ctrl');
    if (parsed.alt) tokens.push(plat === 'mac' ? '⌥' : 'Alt');
    if (parsed.shift) tokens.push(plat === 'mac' ? '⇧' : 'Shift');
    if (parsed.meta) tokens.push(plat === 'mac' ? '⌘' : 'Win');
    if (parsed.key === 'Space') tokens.push(plat === 'mac' ? '空格' : 'Space');
    else if (parsed.key === 'Backspace') tokens.push(plat === 'mac' ? '⌫' : 'Backspace');
    else if (parsed.key === 'Delete') tokens.push(plat === 'mac' ? '⌦' : 'Del');
    else tokens.push(parsed.key);
    return tokens;
}

export function formatBindingText(binding, platform = 'mac') {
    const plat = normalizePlatform(platform);
    const tokens = formatBindingTokens(binding, plat);
    return plat === 'mac' && tokens.length === 2 && ['⌘', '⌥', '⇧', '⌃'].includes(tokens[0])
        ? `${tokens[0]}${tokens[1]}`
        : tokens.join('+');
}

/**
 * Game-style rebinding (only allowed in 'custom' scheme): assigns newBinding to actionId on target platform.
 * If another action already uses newBinding, swaps the two bindings automatically.
 */
export function applyKeyRebind(actionId, newBinding, { scheme = 'custom', platform = 'mac', customKeybindings = {} }) {
    const plat = normalizePlatform(platform);
    if (scheme !== 'custom') {
        return { changed: false, locked: true, nextCustomKeybindings: customKeybindings, swappedWith: null };
    }
    const { base, bindings } = resolveKeybindings('custom', plat, customKeybindings);
    const currentForAction = bindings[actionId];
    if (currentForAction === newBinding) {
        return { changed: false, nextCustomKeybindings: customKeybindings, swappedWith: null };
    }

    const nextPlatformOverrides = { ...(customKeybindings?.[plat] || {}) };
    let swappedWith = null;

    for (const action of ALL_SHORTCUT_ACTIONS) {
        if (action.id !== actionId && bindings[action.id] === newBinding) {
            swappedWith = { id: action.id, label: ACTION_LABEL_MAP[action.id] || action.id };
            if (currentForAction === base[action.id]) delete nextPlatformOverrides[action.id];
            else nextPlatformOverrides[action.id] = currentForAction;
            break;
        }
    }

    if (newBinding === base[actionId]) delete nextPlatformOverrides[actionId];
    else nextPlatformOverrides[actionId] = newBinding;

    return {
        changed: true,
        swappedWith,
        nextCustomKeybindings: {
            ...(customKeybindings || {}),
            [plat]: nextPlatformOverrides,
        },
    };
}

export function resetActionBinding(actionId, { platform = 'mac', customKeybindings = {} }) {
    const plat = normalizePlatform(platform);
    const nextPlatformOverrides = { ...(customKeybindings?.[plat] || {}) };
    delete nextPlatformOverrides[actionId];
    return {
        ...(customKeybindings || {}),
        [plat]: nextPlatformOverrides,
    };
}

export function resetPlatformBindings({ platform = 'mac', customKeybindings = {} }) {
    const plat = normalizePlatform(platform);
    return {
        ...(customKeybindings || {}),
        [plat]: {},
    };
}

export function getActionLabel(actionId) {
    return ACTION_LABEL_MAP[actionId] || actionId;
}
