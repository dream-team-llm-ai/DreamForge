"""Pydantic-схемы серверного рабочего пространства 320:3 и глобальных предпочтений."""

from datetime import datetime
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.dialog import TrainerMode, TrainerStyle

WorkspaceTabKind = Literal["overview", "tool", "theory", "trainer", "materials"]

_MAX_WORKSPACE_TABS_TOTAL = 10
MAX_SEEN_TOOLS = 32


class WorkspaceTab(BaseModel):
    """Вкладка внутри левой или правой панели рабочего пространства."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=100)
    kind: WorkspaceTabKind
    module_key: str | None = Field(default=None, max_length=64)
    title: str | None = Field(default=None, max_length=200)


class WorkspacePanel(BaseModel):
    """Панель разделённого экрана (максимум 2 панели в workspace)."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    width_ratio: float = Field(default=0.5, ge=0.1, le=1.0)
    active_tab_id: str | None = Field(default=None, max_length=100)
    tabs: list[WorkspaceTab] = Field(default_factory=list, max_length=_MAX_WORKSPACE_TABS_TOTAL)


class TheoryPosition(BaseModel):
    """Сохранённая позиция чтения статьи теории по инструменту."""

    model_config = ConfigDict(extra="forbid")

    section_id: str | None = Field(default=None, max_length=128)
    scroll_y: int = Field(default=0, ge=0, le=1_000_000)


class MaterialDraftState(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str | None = Field(default=None, max_length=64)
    title: str = Field(max_length=255)
    kind: Literal["note", "interview", "survey"]
    status: Literal["conducted", "planned"]
    conducted_at: str = Field(max_length=10)
    plan_action_ref: str = Field(max_length=255)
    content: str = Field(max_length=100_000)
    updated_at: datetime | None = None


class PersonalMaterialDraft(BaseModel):
    model_config = ConfigDict(extra="forbid")
    draft: MaterialDraftState
    initial: MaterialDraftState | None = None


class WorkspaceState(BaseModel):
    """Состояние раскладки 320:3 для пары (проект, пользователь)."""

    model_config = ConfigDict(extra="forbid")

    panels: list[WorkspacePanel] = Field(default_factory=list, max_length=2)
    active_panel_id: str | None = Field(default=None, max_length=64)
    maximized_panel_id: str | None = Field(default=None, max_length=64)
    sidebar_collapsed: bool = False
    active_dialog_id: str | None = Field(default=None, max_length=64)
    trainer_draft: str | None = Field(default=None, max_length=4000)
    trainer_draft_mode: TrainerMode | None = None
    trainer_style: TrainerStyle = "coach"
    material_draft: PersonalMaterialDraft | None = None
    theory_positions: dict[str, TheoryPosition] = Field(default_factory=dict)
    trainer_seen_tools: list[Annotated[str, Field(min_length=1, max_length=64)]] = Field(
        default_factory=list, max_length=MAX_SEEN_TOOLS
    )

    @field_validator("theory_positions")
    @classmethod
    def validate_theory_positions(
        cls,
        value: dict[str, TheoryPosition],
    ) -> dict[str, TheoryPosition]:
        """Ограничивает число ключей и их длину в словаре позиций теории."""
        if len(value) > 20:
            raise ValueError("Слишком много записей theory_positions (максимум 20)")
        for key in value:
            if not key or len(key) > 64:
                raise ValueError("Ключ theory_positions должен содержать от 1 до 64 символов")
        return value

    @model_validator(mode="after")
    def validate_layout_invariants(self) -> Self:
        """Проверяет правила 320:3: <= 10 вкладок, уникальные ID и валидные активные ссылки."""
        panel_ids: set[str] = set()
        all_tab_ids: set[str] = set()
        non_trainer_keys: set[tuple[str, str | None]] = set()
        total_tabs = 0

        for panel in self.panels:
            if panel.id in panel_ids:
                raise ValueError(f"Дублирующийся id панели: {panel.id}")
            panel_ids.add(panel.id)

            panel_tab_ids: set[str] = set()
            for tab in panel.tabs:
                total_tabs += 1
                if total_tabs > _MAX_WORKSPACE_TABS_TOTAL:
                    raise ValueError("Суммарно может быть открыто не более 10 вкладок")
                if tab.id in all_tab_ids:
                    raise ValueError(f"Дублирующийся id вкладки: {tab.id}")
                all_tab_ids.add(tab.id)
                panel_tab_ids.add(tab.id)

                if tab.kind != "trainer":
                    dedup_key = (tab.kind, tab.module_key)
                    if dedup_key in non_trainer_keys:
                        raise ValueError(
                            f"Дублирующаяся вкладка модуля/раздела: {tab.kind}:{tab.module_key}"
                        )
                    non_trainer_keys.add(dedup_key)

            if panel.active_tab_id is not None and panel.active_tab_id not in panel_tab_ids:
                raise ValueError(f"Вкладка active_tab_id={panel.active_tab_id} не найдена в панели")

        if self.active_panel_id is not None and self.active_panel_id not in panel_ids:
            raise ValueError(f"Панель active_panel_id={self.active_panel_id} не найдена")
        if self.maximized_panel_id is not None and self.maximized_panel_id not in panel_ids:
            raise ValueError(f"Панель maximized_panel_id={self.maximized_panel_id} не найдена")
        return self


class WorkspacePutRequest(BaseModel):
    """Запрос на сохранение рабочего пространства с оптимистичной блокировкой по revision."""

    model_config = ConfigDict(extra="forbid")

    expected_revision: int = Field(ge=0)
    schema_version: int = Field(default=1, ge=1, le=10)
    state: WorkspaceState


class WorkspaceOut(BaseModel):
    """Ответ API с текущим состоянием рабочего пространства пользователя в проекте."""

    project_id: str
    schema_version: int = 1
    revision: int = 0
    state: WorkspaceState
    updated_at: datetime | None = None


class UserPreferencesPutRequest(BaseModel):
    """Запрос на обновление глобальных пользовательских предпочтений."""

    model_config = ConfigDict(extra="forbid")

    theory_seen_tools: list[Annotated[str, Field(min_length=1, max_length=64)]] = Field(
        default_factory=list, max_length=MAX_SEEN_TOOLS
    )


class UserPreferencesOut(BaseModel):
    """Ответ API с глобальными предпочтениями пользователя."""

    theory_seen_tools: list[str] = Field(default_factory=list)
    updated_at: datetime | None = None
