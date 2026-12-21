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
        sans: ['"Inter"', '"SF Pro Display"', '"SF Pro Text"', '"PingFang SC"', '"Microsoft YaHei"', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"SF Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      animation: {
        'fade-in': 'fadeIn 0.16s ease-out forwards',
        'slide-up': 'slideUp 0.22s cubic-bezier(0.16, 1, 0.3, 1) forwards',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%': { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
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
