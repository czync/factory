import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react({ compiler: true }), tailwindcss()],
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4310',
        changeOrigin: true,
      },
      '/gateway': {
        target: 'http://127.0.0.1:4310',
        changeOrigin: true,
      },
      '/health': {
        target: 'http://127.0.0.1:4310',
        changeOrigin: true,
      },
    },
    fs: {
      strict: true,
      deny: [
        '.env',
        '.env*',
        '*.{crt,pem,key,p12,pfx,cer,der}',
        '.npmrc',
        '.yarnrc.yml',
        '**/.git/**',
        '.factory-server-state.json',
        '**/.factory-server-state.json',
        '**/.factory/**',
        '**/*.recorded.json',
        '**/*.har-payload.json',
      ],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
  },
  build: {
    target: 'esnext',
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /node_modules[/\\](react|react-dom|scheduler)/,
              priority: 30,
            },
            {
              name: 'vendor-tanstack',
              test: /node_modules[/\\]@tanstack[/\\]/,
              priority: 25,
            },
            {
              name: 'vendor-motion',
              test: /node_modules[/\\](motion|framer-motion)/,
              priority: 20,
            },
            {
              name: 'vendor-icons',
              test: /node_modules[/\\]@phosphor-icons[/\\]/,
              priority: 15,
            },
            {
              name: 'vendor-ui',
              test: /node_modules[/\\](@base-ui|cn|class-variance-authority)/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
});
