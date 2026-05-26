import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
    plugins: [react()],
    base: './', // Important for Electron loading from file:// protocol
    server: {
        watch: {
            ignored: ['**/.venv/**', '**/venv/**', '**/venv311/**']
        }
    },
    optimizeDeps: {
        include: ['react-window']
    }
})
