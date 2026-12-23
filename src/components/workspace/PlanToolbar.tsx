import { useEffect, useMemo, useRef, useState } from 'react'
import { useI18n, type SupportedLocale } from '../../i18n'
import { useStudentStore } from '../../stores/useStudentStore'
import {
  resolveHistoryShortcut,
  usePlanHistoryStore,
} from '../../stores/usePlanHistoryStore'
import {
  defaultPlanNameForLocale,
  usePlansStore,
  type PlanStorageError,
} from '../../stores/usePlansStore'
import { IconCheck, IconTrash } from '../common/Icons'

interface ToolbarStrings {
  planLabel: string
  newPlan: string
  renamePlan: string
  deletePlan: string
  deleteConfirm: (name: string) => string
  confirm: string
  cancel: string
  save: string
  undo: string
  redo: string
  dismiss: string
  errors: Record<PlanStorageError['kind'], string>
}

const TOOLBAR_TEXT: Record<SupportedLocale, ToolbarStrings> = {
  zh: {
    planLabel: '方案',
    newPlan: '新建方案',
    renamePlan: '重命名方案',
    deletePlan: '删除方案',
    deleteConfirm: (name) => `删除「${name}」？`,
    confirm: '确认',
    cancel: '取消',
    save: '保存',
    undo: '撤销 (Ctrl+Z)',
    redo: '重做 (Ctrl+Y / Ctrl+Shift+Z)',
    dismiss: '关闭提示',
    errors: {
      corrupted: '检测到损坏的本地方案数据，已保留可用排轴。',
      corrupted_plan: '部分方案数据已损坏，无法加载。',
      save_blocked: '当前排轴存在无效引用，暂未覆盖保存，请修正或撤销。',
      quota: '本地存储空间已满，当前改动仅保存在内存中，请删除旧方案或导出分享码。',
      write_failed: '本地保存失败，当前改动仅保留在内存中。',
      read_failed: '无法读取本地存储，已使用临时内存方案。',
    },
  },
  en: {
    planLabel: 'Plan',
    newPlan: 'New plan',
    renamePlan: 'Rename plan',
    deletePlan: 'Delete plan',
    deleteConfirm: (name) => `Delete "${name}"?`,
    confirm: 'Delete',
    cancel: 'Cancel',
    save: 'Save',
    undo: 'Undo (Ctrl+Z)',
    redo: 'Redo (Ctrl+Y / Ctrl+Shift+Z)',
    dismiss: 'Dismiss',
    errors: {
      corrupted: 'Corrupted local plan data detected; usable timeline preserved.',
      corrupted_plan: 'A saved plan is corrupted and could not be loaded.',
      save_blocked: 'Current timeline has invalid references and was not saved. Fix or undo to continue.',
      quota: 'Storage quota exceeded. Changes are kept in memory only; delete old plans or export a share code.',
      write_failed: 'Failed to save locally; changes are kept in memory only.',
      read_failed: 'Unable to read local storage; using an in-memory plan.',
    },
  },
  ja: {
    planLabel: '編成',
    newPlan: '新規編成',
    renamePlan: '名前を変更',
    deletePlan: '編成を削除',
    deleteConfirm: (name) => `「${name}」を削除？`,
    confirm: '削除',
    cancel: 'キャンセル',
    save: '保存',
    undo: '元に戻す (Ctrl+Z)',
    redo: 'やり直し (Ctrl+Y / Ctrl+Shift+Z)',
    dismiss: '閉じる',
    errors: {
      corrupted: '破損したローカル編成データを検出しました。利用可能なタイムラインを保持しています。',
      corrupted_plan: '保存済みの編成データが破損しているため読み込めませんでした。',
      save_blocked: '現在のタイムラインに無効な参照があるため保存を保留しました。修正するか元に戻してください。',
      quota: 'ストレージ容量が不足しています。変更はメモリ内のみに保持されます。不要な編成を削除するか共有コードを書き出してください。',
      write_failed: 'ローカル保存に失敗しました。変更はメモリ内のみに保持されます。',
      read_failed: 'ローカルストレージを読み込めないため、一時的なメモリ編成を使用しています。',
    },
  },
}

function IconPlus() {
  return (
    <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function IconEdit() {
  return (
    <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  )
}

function IconUndo() {
  return (
    <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </svg>
  )
}

function IconRedo() {
  return (
    <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m15 14 5-5-5-5" />
      <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
    </svg>
  )
}

function IconClose() {
  return (
    <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}

export function PlanToolbar() {
  const { locale } = useI18n()
  const text = TOOLBAR_TEXT[locale]

  const students = useStudentStore((s) => s.students)
  const plans = usePlansStore((s) => s.plans)
  const activePlanId = usePlansStore((s) => s.activePlanId)
  const storageError = usePlansStore((s) => s.storageError)
  const createPlan = usePlansStore((s) => s.createPlan)
  const switchPlan = usePlansStore((s) => s.switchPlan)
  const renamePlan = usePlansStore((s) => s.renamePlan)
  const deletePlan = usePlansStore((s) => s.deletePlan)
  const clearStorageError = usePlansStore((s) => s.clearStorageError)

  const canUndo = usePlanHistoryStore((s) => s.canUndo)
  const canRedo = usePlanHistoryStore((s) => s.canRedo)
  const undo = usePlanHistoryStore((s) => s.undo)
  const redo = usePlanHistoryStore((s) => s.redo)

  const [renaming, setRenaming] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const renameInputRef = useRef<HTMLInputElement>(null)

  const studentMap = useMemo(
    () => (students ? new Map(Object.values(students).map((s) => [s.Id, s])) : null),
    [students],
  )

  const activePlan = useMemo(
    () => plans.find((p) => p.id === activePlanId) ?? null,
    [plans, activePlanId],
  )

  useEffect(() => {
    if (renaming) {
      renameInputRef.current?.focus()
      renameInputRef.current?.select()
    }
  }, [renaming])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = resolveHistoryShortcut(event)
      if (!action) return
      const studentDb = useStudentStore.getState().students
      if (!studentDb) return
      const map = new Map(Object.values(studentDb).map((s) => [s.Id, s]))
      const history = usePlanHistoryStore.getState()
      if (action === 'undo') {
        if (!history.canUndo) return
        event.preventDefault()
        history.undo(map)
      } else {
        if (!history.canRedo) return
        event.preventDefault()
        history.redo(map)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const ready = Boolean(studentMap)

  const handleSelectPlan = (id: string) => {
    if (!studentMap) return
    setRenaming(false)
    setConfirmingDelete(false)
    switchPlan(id, studentMap)
  }

  const handleCreatePlan = () => {
    if (!studentMap) return
    setRenaming(false)
    setConfirmingDelete(false)
    const existingNames = new Set(plans.map((p) => p.name))
    let index = plans.length + 1
    while (existingNames.has(defaultPlanNameForLocale(locale, index))) index++
    createPlan(studentMap, defaultPlanNameForLocale(locale, index))
  }

  const handleStartRename = () => {
    if (!activePlan) return
    setConfirmingDelete(false)
    setDraftName(activePlan.name)
    setRenaming(true)
  }

  const handleCommitRename = () => {
    if (!activePlan) {
      setRenaming(false)
      return
    }
    if (draftName.trim()) {
      renamePlan(activePlan.id, draftName)
    }
    setRenaming(false)
  }

  const handleConfirmDelete = () => {
    if (!studentMap || !activePlan) return
    deletePlan(activePlan.id, studentMap)
    setConfirmingDelete(false)
  }

  const handleUndo = () => {
    if (!studentMap || !canUndo) return
    undo(studentMap)
  }

  const handleRedo = () => {
    if (!studentMap || !canRedo) return
    redo(studentMap)
  }

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {renaming && activePlan ? (
        <form
          className="inline-flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault()
            handleCommitRename()
          }}
        >
          <input
            ref={renameInputRef}
            type="text"
            value={draftName}
            maxLength={60}
            aria-label={text.renamePlan}
            onChange={(e) => setDraftName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                setRenaming(false)
              }
            }}
            className="h-7 w-36 sm:w-44 rounded-md border px-2 text-xs"
            style={{
              background: 'var(--bg-control)',
              color: 'var(--text-primary)',
              borderColor: 'var(--accent)',
            }}
          />
          <button
            type="submit"
            disabled={!draftName.trim()}
            title={text.save}
            aria-label={text.save}
            className="ba-icon-btn px-2"
            data-active="true"
          >
            <IconCheck size={13} />
          </button>
          <button
            type="button"
            onClick={() => setRenaming(false)}
            title={text.cancel}
            aria-label={text.cancel}
            className="ba-icon-btn px-2"
          >
            <IconClose />
          </button>
        </form>
      ) : confirmingDelete && activePlan ? (
        <div
          className="inline-flex items-center gap-1.5 h-7 px-2 rounded-md border text-[11px]"
          style={{
            background: 'var(--danger-soft)',
            borderColor: 'var(--danger)',
            color: 'var(--danger)',
          }}
        >
          <span className="max-w-36 truncate font-medium">
            {text.deleteConfirm(activePlan.name)}
          </span>
          <button
            type="button"
            onClick={handleConfirmDelete}
            className="px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer"
            style={{ background: 'var(--danger)', color: '#fff' }}
          >
            {text.confirm}
          </button>
          <button
            type="button"
            onClick={() => setConfirmingDelete(false)}
            className="px-1.5 py-0.5 rounded text-[10px] border cursor-pointer"
            style={{
              background: 'var(--bg-surface)',
              borderColor: 'var(--border)',
              color: 'var(--text-secondary)',
            }}
          >
            {text.cancel}
          </button>
        </div>
      ) : (
        <div className="inline-flex items-center gap-1">
          <select
            value={activePlanId ?? ''}
            disabled={!ready || plans.length === 0}
            aria-label={text.planLabel}
            onChange={(e) => handleSelectPlan(e.target.value)}
            className="h-7 max-w-36 sm:max-w-44 rounded-md border px-2 text-xs font-medium truncate"
            style={{
              background: 'var(--bg-control)',
              color: 'var(--text-primary)',
              borderColor: 'var(--border)',
            }}
          >
            {plans.map((plan) => (
              <option key={plan.id} value={plan.id}>
                {plan.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleCreatePlan}
            disabled={!ready}
            title={text.newPlan}
            aria-label={text.newPlan}
            className="ba-icon-btn px-2"
          >
            <IconPlus />
          </button>

          <button
            type="button"
            onClick={handleStartRename}
            disabled={!activePlan}
            title={text.renamePlan}
            aria-label={text.renamePlan}
            className="ba-icon-btn px-2"
          >
            <IconEdit />
          </button>

          <button
            type="button"
            onClick={() => setConfirmingDelete(true)}
            disabled={!ready || plans.length <= 1 || !activePlan}
            title={text.deletePlan}
            aria-label={text.deletePlan}
            className="ba-icon-btn px-2"
          >
            <IconTrash size={13} />
          </button>
        </div>
      )}

      <span
        className="h-4 w-px mx-0.5 hidden sm:inline-block"
        style={{ background: 'var(--border)' }}
      />

      <div className="inline-flex items-center gap-1">
        <button
          type="button"
          onClick={handleUndo}
          disabled={!ready || !canUndo}
          title={text.undo}
          aria-label={text.undo}
          className="ba-icon-btn px-2"
        >
          <IconUndo />
        </button>
        <button
          type="button"
          onClick={handleRedo}
          disabled={!ready || !canRedo}
          title={text.redo}
          aria-label={text.redo}
          className="ba-icon-btn px-2"
        >
          <IconRedo />
        </button>
      </div>

      {storageError && (
        <div
          role="alert"
          className="inline-flex items-center gap-1.5 h-7 px-2 rounded-md border text-[11px] max-w-xs"
          style={{
            background:
              storageError.kind === 'quota' || storageError.kind === 'save_blocked'
                ? 'var(--danger-soft)'
                : 'var(--warn-soft)',
            borderColor:
              storageError.kind === 'quota' || storageError.kind === 'save_blocked'
                ? 'var(--danger)'
                : 'var(--warn)',
            color:
              storageError.kind === 'quota' || storageError.kind === 'save_blocked'
                ? 'var(--danger)'
                : 'var(--warn)',
          }}
        >
          <span
            className="truncate"
            title={
              'detail' in storageError && storageError.detail
                ? `${text.errors[storageError.kind]} (${storageError.detail})`
                : text.errors[storageError.kind]
            }
          >
            {text.errors[storageError.kind]}
          </span>
          <button
            type="button"
            onClick={clearStorageError}
            title={text.dismiss}
            aria-label={text.dismiss}
            className="shrink-0 opacity-80 hover:opacity-100 cursor-pointer"
          >
            <IconClose />
          </button>
        </div>
      )}
    </div>
  )
}
