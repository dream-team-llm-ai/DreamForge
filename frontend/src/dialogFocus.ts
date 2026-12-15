const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function isFocusable(element: HTMLElement | null | undefined): element is HTMLElement {
  if (!element || !element.isConnected) return false
  if (typeof document !== 'undefined' && (element === document.body || element === document.documentElement)) {
    return false
  }
  if ('disabled' in element && (element as HTMLButtonElement).disabled) return false
  if ('hidden' in element && element.hidden) return false
  if (typeof element.hasAttribute === 'function' && (element.hasAttribute('disabled') || element.hasAttribute('hidden'))) return false
  if (typeof element.closest === 'function') {
    if (element.closest('[inert], [hidden], fieldset[disabled]')) return false
    const closedDetails = element.closest('details:not([open])')
    if (closedDetails && element.closest('summary')?.parentElement !== closedDetails) return false
  }
  return true
}

export function captureOpener(): HTMLElement | null {
  return typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
    ? document.activeElement
    : null
}

export function focusInsideDialog(dialog: HTMLDialogElement, preferred?: HTMLElement | null): void {
  if (isFocusable(preferred)) {
    preferred.focus()
    return
  }
  const candidates = dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  for (const candidate of candidates) {
    if (isFocusable(candidate)) {
      candidate.focus()
      return
    }
  }
  // Без tabindex="-1" браузер игнорирует .focus() на самом <dialog>.
  if (dialog.tabIndex < 0 && (typeof dialog.hasAttribute !== 'function' || !dialog.hasAttribute('tabindex'))) {
    dialog.tabIndex = -1
  }
  dialog.focus()
}

export function restoreOpenerFocus(
  opener: HTMLElement | null,
  fallback?: (() => HTMLElement | null) | HTMLElement | null,
): void {
  const apply = () => {
    const target = isFocusable(opener) ? opener : typeof fallback === 'function' ? fallback() : fallback
    if (isFocusable(target)) target.focus()
  }
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(apply)
  else apply()
}
