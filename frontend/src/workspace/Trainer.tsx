import { useEffect, useRef, useState } from 'react'
import { stagePrompt, starterPrompts, type Dialog } from '../api/mockTrainer'
import { smarterCriteria, type SmarterDraft, type SmarterProposal } from '../api/mockSmarter'
import type { Hypothesis } from '../api/mockResearch'
import { PrimaryButton } from '../ui'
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
  onApplySmarter: (proposal: SmarterProposal) => void
  smarterValues: SmarterDraft['criteria']
  onApplyResearch: (proposal: Hypothesis) => void
  hypotheses: Hypothesis[]
}

function ProposalCard({ title, text, method, criterion, applied, onApply }: {
  title: string
  text: string
  method?: string
  criterion?: string
  applied: boolean
  onApply: () => void
}) {
  const [copyStatus, setCopyStatus] = useState('')

  async function copy() {
    try {
      const details = method && criterion ? `\n\nСпособ проверки: ${method}\nКритерий проверки: ${criterion}` : ''
      await navigator.clipboard.writeText(text + details)
      setCopyStatus('Скопировано')
    } catch {
      setCopyStatus('Не удалось скопировать')
    }
  }

  return (
    <div className="trainer-proposal">
      <p className="trainer-proposal-label">{title}</p>
      <p>{text}</p>
      {method && criterion && <dl className="trainer-proposal-details">
        <div><dt>Способ проверки</dt><dd>{method}</dd></div>
        <div><dt>Критерий проверки</dt><dd>{criterion}</dd></div>
      </dl>}
      <div className="trainer-proposal-actions">
        <PrimaryButton type="button" onClick={onApply} disabled={applied}>
          <Icon name="proposal-apply" />{applied ? 'Применено' : 'Применить'}
        </PrimaryButton>
        <button type="button" className="trainer-copy" onClick={copy}>
          <Icon name="proposal-copy" />Копировать
        </button>
      </div>
      {copyStatus && <p className="trainer-copy-status" role="status">{copyStatus}</p>}
    </div>
  )
}

export function Trainer({ dialog, draft, attachment, busy, scope, onDraft, onAttachment,
  onSend, onApplySmarter, smarterValues, onApplyResearch, hypotheses }: TrainerProps) {
  const stage = stagePrompt(scope)
  const file = useRef<HTMLInputElement>(null)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [dialog, busy])

  return (
    <div className={scope ? 'trainer trainer--context' : 'trainer'}>
      {dialog?.messages.length ? (
        <div className="trainer-messages" role="log" aria-label="Диалог с ИИ-тренером">
          {dialog.messages.map((message, index) => {
            const smarterProposal = message.proposal
            const criterion = smarterProposal && smarterCriteria.find(item => item.id === smarterProposal.criterion)
            const researchProposal = message.researchProposal
            const target = hypotheses.findIndex(row => row.id === researchProposal?.id)
            const hypothesis = hypotheses[target]
            return (
            <div className={`trainer-message trainer-message--${message.role}`} key={`${dialog.id}-${index}`}>
              {message.role === 'trainer' && <span className="trainer-avatar"><Icon name="trainer" /></span>}
              <div>
                <p>{message.text}</p>
                {message.attachment && <small>{message.attachment}</small>}
                {smarterProposal && criterion && (
                  <ProposalCard title={`${criterion.letter} — ${criterion.label}`} text={smarterProposal.text}
                    applied={smarterValues[smarterProposal.criterion] === smarterProposal.text}
                    onApply={() => onApplySmarter(smarterProposal)} />
                )}
                {researchProposal && <ProposalCard title={`Гипотеза ${target < 0 ? hypotheses.length + 1 : target + 1}`}
                  text={researchProposal.text} method={researchProposal.method} criterion={researchProposal.criterion}
                  applied={hypothesis?.text === researchProposal.text && hypothesis.method === researchProposal.method &&
                    hypothesis.criterion === researchProposal.criterion} onApply={() => onApplyResearch(researchProposal)} />}
                {message.reflection && <div className="research-reflection">
                  <strong>Вопрос для размышления</strong><p>{message.reflection}</p>
                  <div className="trainer-context-prompts">
                    <button type="button" disabled={busy} onClick={() => onSend('Помоги выбрать участников')}>Помоги выбрать участников</button>
                  </div>
                </div>}
              </div>
            </div>
            )
          })}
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
      ) : scope === 'smarter' ? (
        <div className="trainer-messages">
          <div className="trainer-message trainer-message--trainer">
            <span className="trainer-avatar"><Icon name="trainer" /></span>
            <p>Какой критерий SMARTER сформулируем? Откройте его в редакторе и задайте вопрос.</p>
          </div>
        </div>
      ) : scope === 'research' ? (
        <div className="trainer-messages">
          <div className="trainer-message trainer-message--trainer">
            <span className="trainer-avatar"><Icon name="trainer" /></span>
            <p>Опишите, что хотите проверить в исследовании. Я помогу уточнить гипотезу, способ проверки и критерий.</p>
          </div>
        </div>
      ) : stage ? (
        <div className="trainer-messages">
          <div className="trainer-message trainer-message--trainer">
            <span className="trainer-avatar"><Icon name="trainer" /></span>
            <div>
              <p>{stage.greeting}</p>
              <div className="trainer-context-prompts">
                {('prompts' in stage ? stage.prompts : [stage.prompt]).map(prompt => (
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
