// Root test config.
//
// Tests live in mywise/src/**/__tests__ but also import the edge functions'
// shared modules directly from supabase/functions — chunk.ts, parse.ts,
// embed.ts, search.ts. Those are pure by design precisely so they can be
// tested here rather than only inside a Deno container, so the config has to
// sit at the repo root where both trees are visible.
//
// `@` resolves the same way it does in mywise/vite.config.js. Packages resolve
// from each importing file upwards, so anything under mywise/src finds
// mywise/node_modules on its own.
import { defineConfig } from 'vite'
import { resolve } from 'path'

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, './mywise/src'),
    },
  },
  test: {
    include: ['mywise/src/**/*.test.{js,jsx}'],
    environment: 'node',
  },
})
