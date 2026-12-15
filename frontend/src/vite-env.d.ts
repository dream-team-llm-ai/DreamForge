/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_OPERATOR_NAME?: string
  readonly VITE_OPERATOR_CONTACT?: string
  readonly VITE_ALLOWED_EMAIL_DOMAINS?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
