import { useEffect, useRef } from 'react'
import { starterPrompts, type Dialog } from '../api/mockTrainer'
import { Icon, IconButton } from './Icon'

const promptIcons = ['prompt-idea', 'prompt-route', 'prompt-search', 'prompt-method']
export type PromptId = typeof starterPrompts[number]['id']

type TrainerProps = {
  dialog?: Dialog
  draft: string
  attachment: string
  busy: boolean
  scope?: Dialog['scope']
  onDraft: (value: string) => void
  onAttachment: (name: string) => void
  onSend: (text: string, topic?: PromptId) => void
}

export function Trainer({ dialog, draft, attachment, busy, scope, onDraft, onAttachment, onSend }: TrainerProps) {
  const file = useRef<HTMLInputElement>(null)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [dialog, busy])

  return (
    <div className={scope ? 'trainer trainer--context' : 'trainer'}>
      {dialog?.messages.length ? (
        <div className="trainer-messages" role="log" aria-label="Диалог с ИИ-тренером">
          {dialog.messages.map((message, index) => (
            <div className={`trainer-message trainer-message--${message.role}`} key={index}>
              {message.role === 'trainer' && <span className="trainer-avatar"><Icon name="trainer" /></span>}
              <div>
                <p>{message.text}</p>
                {message.attachment && <small>{message.attachment}</small>}
              </div>
            </div>
          ))}
          {busy && <p className="trainer-thinking">ИИ-тренер готовит ответ…</p>}
          <div ref={end} />
        </div>
      ) : scope === 'ikr' ? (
        <div className="trainer-messages">
          <div className="trainer-message trainer-message--trainer">
            <span className="trainer-avatar"><Icon name="trainer" /></span>
            <div>
              <p>Давайте сформулируем ИКР вашего проекта.<br />Начнём с первого уровня: какую функцию должен самостоятельно выполнять ваш продукт?</p>
              <div className="trainer-context-prompts">
                {['Помоги составить ИКР', 'Покажи пример ИКР'].map(prompt => (
                  <button type="button" key={prompt} disabled={busy} onClick={() => onSend(prompt)}>{prompt}</button>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="trainer-center">
          <div className="trainer-start">
            <h1>Начнём работу над проектом</h1>
            <p>Я помогу пройти путь от идеи до планирования разработки.</p>
            <p className="trainer-question">С чего хотите начать?</p>
            <div className="trainer-prompts">
              {starterPrompts.map((prompt, index) => (
                <button type="button" key={prompt.id} onClick={() => onSend(prompt.title, prompt.id)} disabled={busy}>
                  <span className="trainer-prompt-icon"><Icon name={promptIcons[index]} /></span>
                  <span><strong>{prompt.title}</strong><small>{prompt.description}</small></span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      <form className="trainer-form" onSubmit={event => {
        event.preventDefault()
        onSend(draft)
      }}>
        {attachment && <div className="trainer-attachment">
          <span>{attachment}</span>
          <IconButton icon="close" label="Удалить вложение" onClick={() => onAttachment('')} />
        </div>}
        <div className="trainer-composer">
          <input type="file" ref={file} hidden onChange={event => {
            onAttachment(event.target.files?.[0]?.name ?? '')
            event.target.value = ''
          }} />
          <IconButton icon="attach" label="Прикрепить файл" onClick={() => file.current?.click()} />
          <input className="trainer-input" aria-label="Сообщение" placeholder="Задай вопрос или попроси помочь..."
            value={draft} onChange={event => onDraft(event.target.value)} />
          <IconButton icon="send" label="Отправить сообщение" type="submit"
            disabled={busy || (!draft.trim() && !attachment)} />
        </div>
      </form>
    </div>
  )
}
