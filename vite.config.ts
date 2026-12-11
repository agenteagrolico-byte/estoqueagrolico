import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({mode})=>({
  plugins: [
    react(),
    {
      name: 'agrolico-release',
      apply: 'build',
      generateBundle() {
        const { COMMIT_REF: commit, DEPLOY_ID: deploy } = loadEnv(mode, '.', ['COMMIT_REF', 'DEPLOY_ID'])
        if (commit && deploy) {
          this.emitFile({ type: 'asset', fileName: 'versao.json', source: JSON.stringify({ commit, deploy }) })
        }
      },
    },
  ],
  server: { host: '127.0.0.1', port: 4173 },
}))
