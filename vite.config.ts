import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  base: '/abi-eshuh/',
  server: {
    // Setting deny replaces Vite 8's list. Keep the defaults and exclude local mail.
    fs: { deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', '**/.agent-mail/**'] },
    watch: { ignored: ['**/.agent-mail/**'] },
  },
  plugins: [react(), tailwindcss()],
})
