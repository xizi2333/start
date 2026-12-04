import { defineConfig } from "vite";

export default defineConfig({
  server: {
    proxy: { "/api": "http://127.0.0.1:8787", "/images": "http://127.0.0.1:8787", "/icons": "http://127.0.0.1:8787", "/files": "http://127.0.0.1:8787" },
  },
  build: {
    target: "es2022",
    sourcemap: false,
    cssCodeSplit: true,
    rollupOptions: { input: { navigation: "index.html", images: "admin/images/index.html", files: "admin/files/index.html" } },
  },
});
