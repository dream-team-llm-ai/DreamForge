/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_OPERATOR_NAME?: string
  readonly VITE_OPERATOR_CONTACT?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
