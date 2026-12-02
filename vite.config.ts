import { reactRouter } from "@react-router/dev/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig(({ isPreview }) => ({
  server: {
    watch: {
      // Do not reload the browser for files the app does not serve.
      //
      // A test run writes 5.5MB of HTML into coverage/, and the file watcher
      // and its snapshots write to logs/ every time a watched file changes.
      // Vite treated both as source and force-reloaded every open page: 1,064
      // reloads in one day. A forced reload throws away the editor's buffer,
      // so running the test suite could discard whatever was being typed in
      // another window. Scratch work in _tmp/ is the same story.
      ignored: ["**/coverage/**", "**/logs/**", "**/_tmp/**", "**/.wrangler/**"],
    },
  },
  // `vite preview` (the local gmist, `preview:local`) serves a finished build,
  // and the Cloudflare plugin answers every request from it, so preview gets
  // that plugin alone. React Router's plugin would run in preview too, because
  // preview resolves as command "serve": it starts a hidden child dev server
  // whose watcher takes the whole repo (about 2,300 files, logs/, build/,
  // coverage/ and _tmp/ included, since it drops the ignore list above), plus
  // a config watcher. The local gmist runs all day, so every build, test run
  // and log write in this repo cost it work (measured 2 December 2026).
  plugins: isPreview
    ? [cloudflare({ viteEnvironment: { name: "ssr" } })]
    : [cloudflare({ viteEnvironment: { name: "ssr" } }), tailwindcss(), reactRouter(), tsconfigPaths()],
}));
