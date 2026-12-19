import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const vite = await createServer({
  root,
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false },
})
after(() => vite.close())

const [{ Trainer, PATCH_FIELD_LABELS, detectTrainerFieldConflict, detectTrainerModeConflict, detectTrainerMultiTargets }, { initialLayout, trainerScope, updateLayout }] = await Promise.all([
  vite.ssrLoadModule('/src/workspace/Trainer.tsx'),
  vite.ssrLoadModule('/src/workspace/panels.ts'),
])

const smarterRequest = 'Сформируй применимый SMARTER по сохранённому ИКР'
const multiTargetRequest = 'Сделай анализ исследований и сформулируй SMARTER'
const retroRequest = 'Подготовь ретроспективу спринта'
const generalRequest = 'Составь план исследования и создай бэклог'

test('trainer: определяет целевой раздел по явному действию', () => {
  const cases = [
    [`${smarterRequest}; медиана ≤5 минут, шесть испытаний`, 'smarter'],
    [`${smarterRequest}; медиана ≤5 минут`, 'smarter'],
    ['Сформируй на основе сохранённого ИКР SMARTER', 'smarter'],
    ['Сформируй по ИКР с учётом плана исследования SMARTER', 'smarter'],
    ['Составь для интервью план исследования', 'research_plan'],
    ['Сформулируй SMARTER', 'smarter'],
    ['Составьте идеальный конечный результат', 'ikr'],
    ['Создай идеальный конечный результат', 'ikr'],
    ['Собрать 9 блоков Lean Canvas', 'canvas'],
    ['Собери канвас', 'canvas'],
    ['Заполни карту историй', 'story_map'],
    ['Заполняй карты историй', 'story_map'],
    ['Подготовьте черновик плана исследования', 'research_plan'],
    ['Создай бэклог', 'backlog'],
    ['Формировать бэклог', 'backlog'],
    ['Делай спринт', 'sprint'],
    ['Пересобери спринт из бэклога', 'sprint'],
    ['Собери результаты встречи с респондентом', null],
    ['Собери результаты встречи с пользователями', null],
    ['Собери встречу команды', 'team_review'],
    ['Собери командную встречу', 'team_review'],
    ['Собери ретро', 'team_review'],
    ['Предложи ретроспективу', 'team_review'],
  ]
  for (const [request, expected] of cases) {
    assert.equal(detectTrainerModeConflict(request, 'research_analysis'), expected, request)
  }
  assert.equal(detectTrainerModeConflict('Обнови результаты анализа исследований', 'research_plan'), 'research_analysis')
  assert.equal(detectTrainerModeConflict('Предложи правки к анализу исследований', 'research_plan'), 'research_analysis')
})

test('trainer: игнорирует названия разделов в ссылках на источники', () => {
  const cases = [
    ['Собери все 9 блоков Lean Canvas по сохранённому ИКР и SMARTER', 'canvas'],
    ['Собери все 9 блоков Canvas по сохраненному ИКР и SMARTER', 'canvas'],
    ['Составь вопросы об ИКР для интервью', 'research_analysis'],
    ['Составь вопросы об ИКР и SMARTER для интервью', 'research_analysis'],
    ['Подготовь несколько идей по ИКР, SMARTER и Canvas', 'backlog'],
    ['Собери тезисы по материалам Canvas и по данным из SMARTER', 'backlog'],
    ['Напиши вывод по ИКР', 'research_analysis'],
    ['Напиши вывод на основе анализа исследований', 'research_analysis'],
    ['Напиши вывод на основе ИКР', 'research_analysis'],
    ['Составь план исследования из SMARTER', 'research_plan'],
    ['Составь на основе «ИКР» план исследования', 'research_plan'],
    ["Составь на основе 'SMARTER' план исследования", 'research_plan'],
    ['Составь из "Lean Canvas" план исследования', 'research_plan'],
    ["Составь на основе : «ИКР» и 'SMARTER' план исследования", 'research_plan'],
    ['Сделай спринт из бэклога', 'sprint'],
    ['Сделай спринт по материалам бэклога', 'sprint'],
    ['Сделай вывод с учётом ИКР', 'research_analysis'],
    ['Сделай вывод с учетом ИКР', 'research_analysis'],
    ['Сделай вывод по итогам демо', 'research_analysis'],
    ['Сделай вывод ради уточнения ИКР', 'research_analysis'],
    ['Сделай вывод, чтобы уточнить ИКР', 'research_analysis'],
  ]
  for (const [request, mode] of cases) {
    assert.equal(detectTrainerModeConflict(request, mode), null, request)
  }
  assert.equal(detectTrainerModeConflict('По сохранённому ИКР и SMARTER, собери Lean Canvas', 'research_analysis'), 'canvas')
  assert.deepEqual(detectTrainerMultiTargets('Составь на основе «ИКР» план исследования', 'research_plan'), ['research_plan'])
})

test('trainer: не показывает конфликт в своём или общем режиме и без действия', () => {
  assert.equal(detectTrainerModeConflict(smarterRequest, 'smarter'), null)
  assert.equal(detectTrainerModeConflict(`${smarterRequest}; медиана ≤5 минут`, 'smarter'), null)
  assert.equal(detectTrainerModeConflict(smarterRequest, 'general'), null)
  assert.equal(detectTrainerModeConflict('   ', 'research_analysis'), null)
  assert.equal(detectTrainerModeConflict('Чем SMARTER отличается от ИКР?', 'research_analysis'), null)
  assert.equal(detectTrainerModeConflict('Не составляй SMARTER', 'research_analysis'), null)
})

test('trainer: определяет SMARTER как единственную цель и принимает метрику интерфейса', () => {
  for (const request of ['Сформируй SMARTER, используя ИКР', 'Сформулируй готовый вариант SMARTER?']) {
    assert.deepEqual(detectTrainerMultiTargets(request, 'smarter'), ['smarter'])
    assert.equal(detectTrainerModeConflict(request, 'smarter'), null)
    assert.equal(detectTrainerModeConflict(request, 'research_analysis'), 'smarter')
  }
  const metric = 'Показатель: 9 из 10 пользователей находят кнопку за 5 секунд'
  assert.deepEqual(detectTrainerMultiTargets(metric, 'smarter'), [])
  assert.equal(detectTrainerModeConflict(metric, 'smarter'), null)
})

test('trainer: переключает контекст только для единственной цели действия', () => {
  const request = 'Составь план исследования для проверки ИКР'
  assert.equal(detectTrainerModeConflict(request, 'research_plan'), null)
  assert.equal(detectTrainerModeConflict(request, 'research_analysis'), 'research_plan')
  assert.equal(detectTrainerModeConflict('Составь план исследования, проверь ИКР', 'research_plan'), null)
  const twoActions = 'Составь план исследования, затем создай бэклог'
  assert.equal(detectTrainerModeConflict(twoActions, 'research_plan'), null)
  assert.deepEqual(detectTrainerMultiTargets(twoActions, 'research_plan'), ['research_plan', 'backlog'])
})

test('trainer: собирает уникальные цели из всех действий без отрицания', () => {
  for (const mode of ['research_analysis', 'smarter']) {
    assert.equal(detectTrainerModeConflict(multiTargetRequest, mode), null)
  }
  assert.deepEqual(detectTrainerMultiTargets(multiTargetRequest, 'research_analysis'), ['research_analysis', 'smarter'])
  assert.deepEqual(
    detectTrainerMultiTargets('Сформулируй SMARTER и обнови SMARTER. Не создавай бэклог. Сделай анализ исследований.', 'smarter'),
    ['smarter', 'research_analysis'],
  )
})

test('trainer: выбирает первую цель в каждой части объекта', () => {
  assert.deepEqual(detectTrainerMultiTargets(retroRequest, 'team_review'), ['team_review'])
  assert.deepEqual(detectTrainerMultiTargets(retroRequest, 'research_analysis'), ['team_review'])
  assert.equal(detectTrainerModeConflict(retroRequest, 'team_review'), null)
  assert.equal(detectTrainerModeConflict(retroRequest, 'research_analysis'), 'team_review')
  assert.deepEqual(detectTrainerMultiTargets('Обнови бэклог и задачи бэклога спринта', 'research_analysis'), ['backlog'])
  assert.deepEqual(detectTrainerMultiTargets('Заполни ИКР и SMARTER', 'ikr'), ['ikr', 'smarter'])
  assert.deepEqual(detectTrainerMultiTargets('Заполни ИКР, SMARTER или Canvas', 'ikr'), ['ikr', 'smarter', 'canvas'])
  assert.deepEqual(detectTrainerMultiTargets(generalRequest, 'general'), [])
})

test('trainer: игнорирует цели после отрицания в перечислении', () => {
  for (const request of [
    'Сформулируй SMARTER, а не ИКР',
    'Сформулируй SMARTER, но не ИКР',
    'Сформулируй SMARTER и не ИКР',
  ]) {
    assert.deepEqual(detectTrainerMultiTargets(request, 'smarter'), ['smarter'])
    assert.equal(detectTrainerModeConflict(request, 'smarter'), null)
  }
})

test('trainer: игнорирует действия и цели внутри названия задачи', () => {
  for (const request of [
    'Создай задачу «Подготовить демо»',
    'Создай задачу "Подготовь демо. Обнови SMARTER"',
    'Добавь две новые задачи: “Подготовить демо” (1 час)',
  ]) {
    assert.deepEqual(detectTrainerMultiTargets(request, 'backlog'), [])
    assert.equal(detectTrainerModeConflict(request, 'backlog'), null)
  }
})

test('trainer: задачи для записи демо остаются в бэклоге, а протокол встречи Demo предлагает встречи', () => {
  const exactRepro =
    'Нужен бэклог для записи демо. Сохрани текущие пять задач без изменений. ' +
    'Добавь две новые задачи: “Подготовить сценарий записи демо” (1 час) и ' +
    '“Проверить пустую очередь без регистрации” (2 часа). Для каждой задай по одному ' +
    'проверяемому критерию приёмки. Не отмечай задачи готовыми'
  for (const request of [exactRepro, 'Подготовь задачи для записи демо']) {
    assert.deepEqual(detectTrainerMultiTargets(request, 'backlog'), [])
    assert.equal(detectTrainerModeConflict(request, 'backlog'), null)
  }
  assert.deepEqual(detectTrainerMultiTargets('Создай протокол встречи Demo', 'backlog'), ['team_review'])
  assert.equal(detectTrainerModeConflict('Создай протокол встречи Demo', 'backlog'), 'team_review')
})

test('trainer: пропускает действия с отрицанием и проверяет следующие цели', () => {
  assert.equal(detectTrainerModeConflict('Не надо создавать SMARTER, сделай анализ исследований', 'research_analysis'), null)
  assert.equal(detectTrainerModeConflict('Не нужно формировать SMARTER, собирай канвас', 'research_analysis'), 'canvas')
  assert.equal(detectTrainerModeConflict('Не создавай SMARTER, сделай бэклог', 'research_analysis'), 'backlog')
})

test('trainer: предлагает переключить контекст и скрывает повтор анализа для запроса о другом разделе', () => {
  const request = { id: 'm1', role: 'user', mode: 'research_analysis', text: smarterRequest }
  const answer = { id: 'm2', role: 'trainer', mode: 'research_analysis', text: 'Уточните запрос.' }
  const render = (text, onSwitchMode, draft = smarterRequest, mode = 'research_analysis') => renderToStaticMarkup(createElement(Trainer, {
    dialog: { id: 'd1', title: 'Анализ', messages: [{ ...request, text }, answer] },
    draft,
    draftMode: mode,
    materials: [],
    materialIds: [],
    draftErrors: {},
    draftOperations: new Map(),
    busy: false,
    mode,
    onSwitchMode,
    onDraft: () => {},
    onMaterialIds: () => {},
    onSend: () => {},
  }))

  const html = render(smarterRequest, () => {})
  assert.match(html, /class="trainer-context-conflict" role="status"/)
  assert.match(html, /Запрос про «SMARTER», а сейчас открыт контекст «Анализ исследований»\./)
  assert.match(html, /<button type="button" class="text-button trainer-context-conflict-btn">Переключить на SMARTER<\/button>/)
  assert.doesNotMatch(html, /class="trainer-recovery"|Черновик вывода не сформирован/)

  const analysisHtml = render('Сделай анализ исследований', undefined)
  assert.match(analysisHtml, /class="trainer-recovery"/)
  assert.match(analysisHtml, /class="trainer-context-conflict" role="status"/)
  assert.doesNotMatch(analysisHtml, /trainer-context-conflict-btn/)

  for (const mode of ['research_analysis', 'smarter']) {
    const multiTargetHtml = render(multiTargetRequest, () => {}, multiTargetRequest, mode)
    assert.match(multiTargetHtml, /class="trainer-context-conflict" role="status"/)
    assert.match(multiTargetHtml, /В запросе указаны несколько разделов: «Анализ исследований», «SMARTER»\. Отправьте правку для каждого раздела отдельным сообщением\./)
    assert.doesNotMatch(multiTargetHtml, /trainer-context-conflict-btn|class="trainer-recovery"/)
  }
  assert.doesNotMatch(render(multiTargetRequest, () => {}, ''), /trainer-context-conflict|class="trainer-recovery"/)
  assert.doesNotMatch(render(multiTargetRequest, () => {}, multiTargetRequest, 'general'), /trainer-context-conflict/)
  assert.doesNotMatch(render(generalRequest, () => {}, generalRequest, 'general'), /trainer-context-conflict/)
  assert.doesNotMatch(render(retroRequest, () => {}, retroRequest, 'team_review'), /trainer-context-conflict/)
  const retroConflictHtml = render(retroRequest, () => {}, retroRequest, 'research_analysis')
  assert.match(retroConflictHtml, /class="text-button trainer-context-conflict-btn">Переключить на Встречи команды<\/button>/)
  assert.doesNotMatch(retroConflictHtml, /В запросе указаны несколько разделов/)
})

test('TrainerPanel: при лимите вкладок передаёт открытие нового раздела в openTool до смены вкладки', async () => {
  const source = await readFile(new URL('../src/workspace/TrainerPanel.tsx', import.meta.url), 'utf8')
  const switchMode = source.match(/function switchMode\(targetMode: TrainerMode\) \{([\s\S]*?)\r?\n {2}\}/)?.[1]
  assert.ok(switchMode)
  assert.match(switchMode, /const stage = TRAINER_MODE_STAGES\[targetMode\]/)
  assert.match(switchMode, /state\.layout\.panels\.some\(panel => panel\.tabs\.includes\(stage\)\)/)
  assert.match(switchMode, /if \(state\.tabsAtLimit && !stageOpen\) \{\s+actions\.openTool\(stage\)\s+return\s+\}/)
  const guard = switchMode.indexOf('if (state.tabsAtLimit')
  for (const action of ['setResearchTab', 'setSprintsTab', 'dispatchLayout']) {
    assert.ok(switchMode.indexOf(`actions.${action}`) > guard, action)
  }
  assert.match(switchMode, /actions\.dispatchLayout\(\{ type: 'open-trainer-beside', stage \}\)/)
})

test('panels.ts: open-trainer-beside переключает контекст с исследования на SMARTER', () => {
  const layout = {
    ...initialLayout,
    panels: [
      { id: 'left', tabs: ['research'], active: 'research' },
      { id: 'right', tabs: ['smarter', 'trainer'], active: 'trainer' },
    ],
    focused: 'right',
  }

  assert.equal(trainerScope(layout), 'research')
  const next = updateLayout(layout, { type: 'open-trainer-beside', stage: 'smarter' })
  assert.equal(trainerScope(next), 'smarter')
})

test('trainer: detectTrainerFieldConflict определяет явную правку другого критерия SMARTER', () => {
  const cases = [
    ['поменяй только срок', 'evaluate', 'time_bound'],
    ['поменяй только срок на 20.12.2026', 'evaluate', 'time_bound'],
    ['уточни конкретность', 'evaluate', 'specific'],
    ['обнови измеримость', 'specific', 'measurable'],
    ['измени достижимость', 'specific', 'achievable'],
    ['поправь значимость', 'specific', 'relevant'],
    ['перепиши оценку', 'time_bound', 'evaluate'],
    ['обнови пересмотр', 'evaluate', 'reevaluate'],
    ['поменяй specific', 'evaluate', 'specific'],
    ['Поменяй не срок, а достижимость', 'evaluate', 'achievable'],
    ['перенеси срок на 20.12.2026', 'evaluate', 'time_bound'],
    ['сдвинь дедлайн', 'evaluate', 'time_bound'],
    ['поменяй дату', 'evaluate', 'time_bound'],
    ['поменяй дату пересмотра', 'evaluate', 'reevaluate'],
    ['обнови дату следующего пересмотра', 'evaluate', 'reevaluate'],
    ['уточни порог', 'evaluate', 'measurable'],
    ['обнови целевой показатель', 'evaluate', 'measurable'],
    ['поменяй блок m', 'evaluate', 'measurable'],
    ['обнови реалистичность', 'evaluate', 'achievable'],
    ['уточни ресурсы', 'evaluate', 'achievable'],
    ['поменяй поле a', 'evaluate', 'achievable'],
    ['поправь конкретику', 'evaluate', 'specific'],
    ['уточни специфичность', 'evaluate', 'specific'],
    ['поменяй критерий s', 'evaluate', 'specific'],
    ['поменяй пункт t', 'evaluate', 'time_bound'],
    ['поменяй блок e', 'time_bound', 'evaluate'],
    ['поменяй переоценку', 'evaluate', 'reevaluate'],
    ['уточни ценность цели', 'evaluate', 'relevant'],
  ]
  for (const [text, activeField, expected] of cases) {
    assert.equal(detectTrainerFieldConflict(text, 'smarter', activeField), expected, text)
  }
})

test('trainer: detectTrainerFieldConflict игнорирует предлоги, кавычки, отрицания и текущий/не-SMARTER контекст', () => {
  const ignored = [
    ['как оценить выполнение в срок?', 'smarter', 'evaluate'],
    ['поменяй только срок', 'smarter', 'time_bound'],
    ['поменяй только срок', 'smarter', null],
    ['поменяй только срок', 'ikr', 'evaluate'],
    ['обнови оценку к сроку', 'smarter', 'evaluate'],
    ['уточни формулировку до срока', 'smarter', 'evaluate'],
    ['поправь формулировку по сроку', 'smarter', 'evaluate'],
    ['сделай вариант из срока', 'smarter', 'evaluate'],
    ['обнови формулировку на основе срока', 'smarter', 'evaluate'],
    ['обнови формулировку с учётом срока', 'smarter', 'evaluate'],
    ['обнови формулировку с учетом пересмотра', 'smarter', 'evaluate'],
    ['уточни формулировку без пересмотра', 'smarter', 'evaluate'],
    ['обнови критерий кроме срока', 'smarter', 'evaluate'],
    ['Создай задачу «Обновить срок»', 'smarter', 'evaluate'],
    ['Уточни формулировку «сократить срок проверки»', 'smarter', 'evaluate'],
    ['Не меняй срок', 'smarter', 'evaluate'],
    ['Не надо обновлять срок', 'smarter', 'evaluate'],
    ['Обнови оценку, а не срок', 'smarter', 'evaluate'],
    ['Обнови формулировку, но не пересмотр', 'smarter', 'evaluate'],
    ['Поменяй срок и достижимость', 'smarter', 'evaluate'],
    ['поменяй оценку при пересмотре', 'smarter', 'evaluate'],
    ['уточни оценку ради пересмотра', 'smarter', 'evaluate'],
  ]
  for (const [text, mode, activeField] of ignored) {
    assert.equal(detectTrainerFieldConflict(text, mode, activeField), null, `${mode}:${activeField}:${text}`)
  }
})

test('trainer: рендерит баннер конфликта поля SMARTER и кнопку переключения в 1 клик', () => {
  const renderField = (draft, activeField = 'evaluate', onSwitchField = undefined) => renderToStaticMarkup(createElement(Trainer, {
    draft,
    draftMode: 'smarter',
    materials: [],
    materialIds: [],
    draftErrors: {},
    draftOperations: new Map(),
    busy: false,
    mode: 'smarter',
    activeField,
    onSwitchField,
    onDraft: () => {},
    onMaterialIds: () => {},
    onSend: () => {},
    onApplyDraft: async () => {},
    onDismissDraft: async () => {},
    onManualFinding: () => {},
  }))

  const html = renderField('поменяй только срок на 20.12.2026', 'evaluate', () => {})
  assert.match(html, /class="trainer-context-conflict" role="status"/)
  assert.ok(html.includes(PATCH_FIELD_LABELS.time_bound))
  assert.ok(html.includes(PATCH_FIELD_LABELS.evaluate))
  assert.match(html, /<button type="button" class="text-button trainer-context-conflict-btn">Переключить на T — Сроки<\/button>/)

  const withoutHandler = renderField('поменяй только срок', 'evaluate', undefined)
  assert.match(withoutHandler, /class="trainer-context-conflict" role="status"/)
  assert.doesNotMatch(withoutHandler, /trainer-context-conflict-btn/)

  assert.doesNotMatch(renderField('как оценить выполнение в срок?', 'evaluate', () => {}), /trainer-context-conflict/)
  assert.doesNotMatch(renderField('поменяй только срок', null, () => {}), /trainer-context-conflict/)

  const modeConflictHtml = renderField('Составь план исследования и поменяй только срок', 'evaluate', () => {})
  assert.match(modeConflictHtml, /План исследования/)
  assert.doesNotMatch(modeConflictHtml, /Переключить на T — Сроки/)
})

test('TrainerPanel: передаёт onSwitchField в Trainer через actions.setActiveField', async () => {
  const source = await readFile(new URL('../src/workspace/TrainerPanel.tsx', import.meta.url), 'utf8')
  assert.match(source, /onSwitchField=\{field => actions\.setActiveField\(trainerMode, field\)\}/)
})

test('D-P2-1: распознаёт "только для срока SMARTER" и "черновик для срока" как time_bound, а "оценку выполнения в срок" оставляет в evaluate', () => {
  assert.equal(
    detectTrainerFieldConflict(
      'Предложи альтернативный черновик только для срока SMARTER: провести шесть испытаний до 20.12.2026. Остальные поля не меняй',
      'smarter',
      'evaluate',
    ),
    'time_bound',
  )
  assert.equal(detectTrainerFieldConflict('Сделай черновик для срока', 'smarter', 'evaluate'), 'time_bound')
  assert.equal(detectTrainerFieldConflict('Напиши только для срока SMARTER', 'smarter', 'evaluate'), 'time_bound')
  assert.equal(detectTrainerFieldConflict('поменяй только срок', 'smarter', 'evaluate'), 'time_bound')
  assert.equal(detectTrainerFieldConflict('Уточни оценку выполнения в срок', 'smarter', 'evaluate'), null)
})
