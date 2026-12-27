import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const coopCoepHeaders = {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'credentialless',
};

// https://vite.dev/config/
export default defineConfig({
    plugins: [
        react({
            babel: {
                plugins: [['babel-plugin-react-compiler']],
            },
        }),
    ],
    server: { host: true, headers: coopCoepHeaders, watch: { ignored: ['**/src-tauri/**'] } },
    // Only scan the app's page, not the HTML files Tauri generates in src-tauri/target
    optimizeDeps: { entries: ['index.html'] },
    preview: { headers: coopCoepHeaders },
})
