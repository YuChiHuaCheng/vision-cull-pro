/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        stage: 'rgb(var(--bg-stage) / <alpha-value>)',
        'stage-deep': 'rgb(var(--bg-stage-deep) / <alpha-value>)',
        input: 'rgb(var(--bg-input) / <alpha-value>)',
        page: 'rgb(var(--bg-page) / <alpha-value>)',
        sidebar: 'rgb(var(--bg-sidebar) / <alpha-value>)',
        card: 'rgb(var(--bg-card) / <alpha-value>)',
        'card-soft': 'rgb(var(--bg-card-soft) / <alpha-value>)',
        'app-border': 'rgb(var(--border-default) / <alpha-value>)',
        'app-border-strong': 'rgb(var(--border-strong) / <alpha-value>)',
        'app-text': 'rgb(var(--text-primary) / <alpha-value>)',
        'app-text-secondary': 'rgb(var(--text-secondary) / <alpha-value>)',
        'app-text-tertiary': 'rgb(var(--text-tertiary) / <alpha-value>)',
        accent: 'rgb(var(--accent-primary) / <alpha-value>)',
        'accent-hover': 'rgb(var(--accent-primary-hover) / <alpha-value>)',
        'accent-contrast': 'rgb(var(--accent-contrast) / <alpha-value>)',
        'accent-soft': 'rgb(var(--accent-soft) / <alpha-value>)',
        success: 'rgb(var(--success) / <alpha-value>)',
        warning: 'rgb(var(--warning) / <alpha-value>)',
        danger: 'rgb(var(--danger) / <alpha-value>)',
        info: 'rgb(var(--info) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['"Inter"', '"SF Pro Display"', '"SF Pro Text"', '"PingFang SC"', '"Hiragino Sans GB"', '"Microsoft YaHei"', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"SF Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      transitionDuration: {
        hover: '80ms',
        micro: '100ms',
        verdict: '140ms',
        view: '200ms',
      },
      transitionTimingFunction: {
        enter: 'cubic-bezier(0.22, 1, 0.36, 1)',
        exit: 'cubic-bezier(0.55, 0, 1, 0.45)',
      },
      animation: {
        'fade-in': 'fadeIn 0.14s cubic-bezier(0.22, 1, 0.36, 1) forwards',
        'slide-up': 'slideUp 0.14s cubic-bezier(0.22, 1, 0.36, 1) forwards',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%': { opacity: '0', transform: 'translate3d(0, 4px, 0)' },
          '100%': { opacity: '1', transform: 'translate3d(0, 0, 0)' },
        },
      },
      boxShadow: {
        'app-card': 'var(--shadow-card)',
        'app-soft': 'var(--shadow-soft)',
      },
    },
  },
  plugins: [],
}
