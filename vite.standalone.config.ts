import { defineConfig } from 'vite';
export default defineConfig({ base:'./', build:{ outDir:'dist-standalone', assetsInlineLimit:100000000, chunkSizeWarningLimit:4096, rollupOptions:{output:{inlineDynamicImports:true}} } });
