import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// base relativa: o app funciona tanto na raiz quanto numa subpasta (ex.: GitHub Pages)
export default defineConfig({
  base: './',
  // data e hora da publicação, mostradas em Ajustes (para saber se o app já atualizou)
  define: { __BUILD__: JSON.stringify(new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })) },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Kemeth',
        short_name: 'Kemeth',
        description: 'Organização pessoal: dia, tarefas, rotina e finanças.',
        lang: 'pt-BR',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#f2eee6',
        theme_color: '#f2eee6',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png,woff,woff2}'], importScripts: ['sw-focus.js'] },
    }),
  ],
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
