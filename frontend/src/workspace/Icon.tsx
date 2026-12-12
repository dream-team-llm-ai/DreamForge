import type { ComponentPropsWithRef } from 'react'

const icons = import.meta.glob<string>('./icons/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
})

export function Icon({ name }: { name: string }) {
  return <img className="workspace-icon" src={icons[`./icons/${name}.svg`]} alt="" aria-hidden="true" draggable={false} />
}

export function IconButton({ icon, label, ...props }: ComponentPropsWithRef<'button'> & {
  icon: string
  label: string
}) {
  return <button type="button" className="workspace-icon-button" title={label} aria-label={label} {...props}>
    <Icon name={icon} />
  </button>
}
