import { defineConfig } from 'vite'
import preact from '@preact/preset-vite'

// Relative base: the site works under any GitHub Pages path.
export default defineConfig({ base: './', plugins: [preact()] })
