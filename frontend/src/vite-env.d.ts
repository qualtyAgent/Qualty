/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SITE_MODE?: "app" | "coming-soon";
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
