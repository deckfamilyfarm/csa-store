import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFile } from "node:fs/promises";
import { farmLegacyRoutes } from "../../../apps/api/lib/farmLegacyRoutes.js";

const farmCopyDirectory = new URL("../../../tmp/wix-archive/site-preview/", import.meta.url);
const farmHomeDirectory = new URL("../../../tmp/wix-archive/farm-home/", import.meta.url);
const isolatedApiTarget = "http://127.0.0.1:5177";
const apiTarget = process.env.VITE_DEV_API_TARGET || isolatedApiTarget;
const stagingBuild = process.env.VITE_FARM_STAGING === "true";

function serveFarmSiteCopy() {
  return {
    name: "local-farm-site-copy",
    configureServer(server) {
      server.middlewares.use(farmLegacyRoutes);
      server.middlewares.use("/images/farm-home", async (req, res, next) => {
        const name = req.url.split("?")[0].slice(1);
        if (!/^[a-z-]+\.webp$/.test(name) || req.method !== "GET") return next();
        try {
          const photo = await readFile(new URL(name, farmHomeDirectory));
          res.setHeader("Content-Type", "image/webp");
          res.end(photo);
        } catch (error) {
          if (error.code !== "ENOENT") return next(error);
          res.statusCode = 404;
          res.end();
        }
      });
      server.middlewares.use("/__farm-copy", async (req, res) => {
        const path = req.url.split("?")[0];
        if (req.method !== "GET" || !/^\/(?:index\.json|pages\/[a-f0-9]{24}\.json|images\/[a-f0-9]{24}\.webp)$/.test(path)) {
          res.statusCode = 404;
          res.end();
          return;
        }
        try {
          const data = await readFile(new URL(path.slice(1), farmCopyDirectory));
          res.setHeader("Content-Type", path.endsWith(".webp") ? "image/webp" : "application/json; charset=utf-8");
          res.setHeader("X-Content-Type-Options", "nosniff");
          res.end(data);
        } catch (error) {
          res.statusCode = error.code === "ENOENT" ? 404 : 500;
          res.end();
        }
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use(farmLegacyRoutes);
    }
  };
}

export default defineConfig(({ command }) => ({
  plugins: [react(), serveFarmSiteCopy(), ...(stagingBuild ? [{
    name: "farm-staging-marker",
    transformIndexHtml: {
      order: "pre",
      handler: html => ({
        html: html.replace('src="/src/main.jsx"', 'src="/src/farmStagingMain.jsx"'),
        tags: [{ tag: "meta", attrs: { name: "farm-release", content: "staging" } }]
      })
    }
  }] : [])],
  build: { outDir: stagingBuild ? "dist-staging" : "dist" },
  define: {
    "import.meta.env.VITE_USE_FARM_EVENTS_ARCHIVE": JSON.stringify(command === "serve" && apiTarget === isolatedApiTarget)
  },
  server: {
    port: 5176,
    strictPort: true,
    host: true,
    allowedHosts: ["store.deckfamilyfarm.com", "subscribe.deckfamilyfarm.com", "dropsites.deckfamilyfarm.com", "turkeys.deckfamilyfarm.com", "merchandise.deckfamilyfarm.com", "newsletter.deckfamilyfarm.com", "admin.deckfamilyfarm.com"],
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: true
      }
    }
  },
  preview: {
    port: 5176,
    host: true,
    allowedHosts: ["store.deckfamilyfarm.com", "subscribe.deckfamilyfarm.com", "dropsites.deckfamilyfarm.com", "turkeys.deckfamilyfarm.com", "merchandise.deckfamilyfarm.com", "newsletter.deckfamilyfarm.com", "admin.deckfamilyfarm.com"],
  },
}));
