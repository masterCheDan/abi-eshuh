import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { useStudentStore } from '../../stores/useStudentStore'
import { useSquadStore } from '../../stores/useSquadStore'
import { useTimelineStore } from '../../stores/useTimelineStore'
import { useBossStore } from '../../stores/useBossStore'
import { useNsSchedulingStore } from '../../stores/useNsSchedulingStore'
import { simulationTransaction } from '../../stores/simulationTransaction'
import { useI18n, type SupportedLocale } from '../../i18n'
import { decodeShareCode } from '../../utils/planExport'
import { durationFrames } from '../../utils/planTransfer'
import { importPlanIntoStores } from '../../stores/planTransfer'
import {
  formatFrameTime,
  looksLikeNaturalLanguagePlan,
  parseNaturalLanguageImport,
  type NaturalLanguageImportIssue,
} from '../../utils/naturalLanguageImport'

interface ImportDialogProps {
  onClose: () => void
}

type ImportMode = 'share' | 'natural'

interface LocalCopy {
  tabShare: string
  tabNatural: string
  close: string
  done: string
  loadingData: string
  shareDecodeFailed: string
  shareImportedPrefix: string
  switchToNaturalHint: string
  switchToNaturalBtn: string
  naturalPlaceholder: string
  naturalFormatHint: string
  previewTitle: string
  formationLabel: string
  eventsLabel: string
  errorsLabel: string
  warningsLabel: string
  rangeLabel: string
  modeNormal: string
  modeTotalAssault: string
  inferredFormation: string
  noEventsPreview: string
  applyAtomicBtn: string
  blockedByErrorsHint: string
  issueLinePrefix: (line: number) => string
  issueDocLabel: string
  severityError: string
  severityWarning: string
  candidatesPrefix: string
  targetSelf: string
  formatIssue: (issue: NaturalLanguageImportIssue) => string
}

const COPY: Record<SupportedLocale, LocalCopy> = {
  zh: {
    tabShare: '分享码',
    tabNatural: '自然语言',
    close: '关闭',
    done: '完成',
    loadingData: '基础数据加载中，请稍后重试',
    shareDecodeFailed: '分享码解析失败：格式无效或内容不完整',
    shareImportedPrefix: '方案已导入。',
    switchToNaturalHint: '检测到多行或排轴文本，是否切换到自然语言导入？',
    switchToNaturalBtn: '切换到自然语言',
    naturalPlaceholder:
      '支持粘贴「导出自然语言」文本或常见手写轴，例如：\n[编队]\nstriker:未花,星野（泳装）\nspecial:亚子,日鞠\n\n[轴]\n700帧 亚子 EX 未花\n0:25.500 未花 EX -> Boss',
    naturalFormatHint: '支持 [编队]/[轴]、700帧 / 700f / m:ss / m:ss.ms / 23.5s，支持 EX/NS/SS 或技能名。仅保留当前 Boss 与时长设置，预览无误后原子应用。',
    previewTitle: '导入预览',
    formationLabel: '编队',
    eventsLabel: '事件',
    errorsLabel: '错误',
    warningsLabel: '提示',
    rangeLabel: '帧范围',
    modeNormal: '常规 4+2',
    modeTotalAssault: '制约解除 6+4',
    inferredFormation: '自动推导编队',
    noEventsPreview: '暂无可预览的技能事件',
    applyAtomicBtn: '应用到时间轴',
    blockedByErrorsHint: '请先修正以上错误行；存在错误时不会修改当前方案。',
    issueLinePrefix: (line) => `第 ${line} 行`,
    issueDocLabel: '全局',
    severityError: '错误',
    severityWarning: '提示',
    candidatesPrefix: '候选：',
    targetSelf: '自身',
    formatIssue: (issue) => {
      switch (issue.code) {
        case 'empty_input':
          return '未检测到可导入的编队或时间轴内容'
        case 'invalid_line':
          return '无法识别的行格式，请检查时间、学生名与技能写法'
        case 'cost_only_unsupported':
          return '基于 Cost 的导出不含帧/时间信息，暂不支持直接导入'
        case 'invalid_time':
          return `时间或帧格式无效「${issue.token ?? ''}」`
        case 'frame_out_of_range':
          return `帧数 ${issue.frame ?? ''} 超出当前时间轴范围（0..${issue.maxFrame ?? 5400}）`
        case 'unknown_student':
          return `未识别的学生「${issue.token ?? ''}」`
        case 'ambiguous_student':
          return `学生「${issue.token ?? ''}」存在歧义`
        case 'squad_type_mismatch':
          return `学生「${issue.token ?? ''}」的站位类型（STRIKER/SPECIAL）与所在行不匹配`
        case 'duplicate_student':
          return `编队中重复出现学生「${issue.token ?? ''}」，已自动去重`
        case 'slot_overflow':
          return '编队人数超出上限（最多 6 名 STRIKER 与 4 名 SPECIAL）'
        case 'caster_not_in_formation':
          return `施放学生「${issue.token ?? ''}」不在 [编队] 中`
        case 'missing_skill':
          return `学生「${issue.token ?? ''}」缺少技能标识（如 EX / NS / 技能名）`
        case 'unknown_skill':
          return `未匹配到技能「${issue.token ?? ''}」`
        case 'ambiguous_skill':
          return `技能「${issue.token ?? ''}」存在歧义`
        case 'missing_target':
          return `技能「${issue.token ?? ''}」需要明确指定目标`
        case 'unknown_target':
          return `未识别的目标「${issue.token ?? ''}」`
        case 'ambiguous_target':
          return `目标「${issue.token ?? ''}」存在歧义`
        case 'target_not_in_formation':
          return `目标学生「${issue.token ?? ''}」不在 [编队] 中`
        case 'no_events':
          return '未包含技能事件，确认后将仅导入编队配置'
      }
    },
  },
  en: {
    tabShare: 'Share Code',
    tabNatural: 'Natural Language',
    close: 'Close',
    done: 'Done',
    loadingData: 'Student data is still loading. Please try again shortly.',
    shareDecodeFailed: 'Failed to decode share code: invalid format or incomplete data.',
    shareImportedPrefix: 'Plan imported. ',
    switchToNaturalHint: 'This looks like a timeline script. Switch to Natural Language import?',
    switchToNaturalBtn: 'Switch Tab',
    naturalPlaceholder:
      'Paste exported natural-language text or common shorthand, e.g.:\n[编队]\nstriker:Mika,Hoshino (Swimsuit)\nspecial:Ako,Himari\n\n[轴]\n700f Ako EX Mika\n0:25.500 Mika EX -> Boss',
    naturalFormatHint: 'Supports [编队]/[轴], 700帧 / 700f / m:ss / m:ss.ms / 23.5s, and EX/NS/SS or skill names. Applied atomically once error-free.',
    previewTitle: 'Import Preview',
    formationLabel: 'Squad',
    eventsLabel: 'Events',
    errorsLabel: 'Errors',
    warningsLabel: 'Warnings',
    rangeLabel: 'Frames',
    modeNormal: 'Normal 4+2',
    modeTotalAssault: 'Final Restriction 6+4',
    inferredFormation: 'Inferred Squad',
    noEventsPreview: 'No skill events to preview yet.',
    applyAtomicBtn: 'Apply to Timeline',
    blockedByErrorsHint: 'Resolve all errors above before applying. Current plan remains untouched.',
    issueLinePrefix: (line) => `Line ${line}`,
    issueDocLabel: 'Plan',
    severityError: 'ERROR',
    severityWarning: 'WARN',
    candidatesPrefix: 'Candidates: ',
    targetSelf: 'Self',
    formatIssue: (issue) => {
      switch (issue.code) {
        case 'empty_input':
          return 'No formation or timeline content detected.'
        case 'invalid_line':
          return 'Unrecognized line syntax. Check time, student name, and skill.'
        case 'cost_only_unsupported':
          return 'Cost-based export has no frame/time info and cannot be imported directly.'
        case 'invalid_time':
          return `Invalid time or frame token "${issue.token ?? ''}".`
        case 'frame_out_of_range':
          return `Frame ${issue.frame ?? ''} is out of bounds (valid: 0..${issue.maxFrame ?? 5400}).`
        case 'unknown_student':
          return `Unknown student "${issue.token ?? ''}".`
        case 'ambiguous_student':
          return `Ambiguous student "${issue.token ?? ''}".`
        case 'squad_type_mismatch':
          return `Student "${issue.token ?? ''}" does not match the STRIKER/SPECIAL row.`
        case 'duplicate_student':
          return `Duplicate student "${issue.token ?? ''}" in formation (deduplicated).`
        case 'slot_overflow':
          return 'Formation exceeds maximum slots (up to 6 STRIKER and 4 SPECIAL).'
        case 'caster_not_in_formation':
          return `Caster "${issue.token ?? ''}" is not in the declared formation.`
        case 'missing_skill':
          return `Missing skill for "${issue.token ?? ''}" (use EX / NS / skill name).`
        case 'unknown_skill':
          return `Unknown skill "${issue.token ?? ''}".`
        case 'ambiguous_skill':
          return `Ambiguous skill "${issue.token ?? ''}".`
        case 'missing_target':
          return `Skill "${issue.token ?? ''}" requires an explicit target.`
        case 'unknown_target':
          return `Unknown target "${issue.token ?? ''}".`
        case 'ambiguous_target':
          return `Ambiguous target "${issue.token ?? ''}".`
        case 'target_not_in_formation':
          return `Target student "${issue.token ?? ''}" is not in the declared formation.`
        case 'no_events':
          return 'No skill events found; only the squad formation will be imported.'
      }
    },
  },
  ja: {
    tabShare: '共有コード',
    tabNatural: '自然言語',
    close: '閉じる',
    done: '完了',
    loadingData: '生徒データを読み込み中です。しばらくしてから再試行してください。',
    shareDecodeFailed: '共有コードの解析に失敗しました：形式が無効または不完全です。',
    shareImportedPrefix: 'プランをインポートしました。',
    switchToNaturalHint: 'タイムライン記述のように見えます。自然言語インポートに切り替えますか？',
    switchToNaturalBtn: '切り替える',
    naturalPlaceholder:
      'エクスポートした自然言語テキストや手書きTLを貼り付け：\n[編成]\nstriker:ミカ,ホシノ（水着）\nspecial:アコ,ヒマリ\n\n[タイムライン]\n700f アコ EX ミカ\n0:25.500 ミカ EX -> Boss',
    naturalFormatHint: '[編队]/[軸]、700帧 / 700f / m:ss / m:ss.ms / 23.5s、EX/NS/SS やスキル名に対応。エラーがない場合のみ一括適用されます。',
    previewTitle: 'インポートプレビュー',
    formationLabel: '編成',
    eventsLabel: 'イベント',
    errorsLabel: 'エラー',
    warningsLabel: '警告',
    rangeLabel: 'フレーム範囲',
    modeNormal: '通常 4+2',
    modeTotalAssault: '制約解除決戦 6+4',
    inferredFormation: '編成を自動推定',
    noEventsPreview: 'プレビュー可能なスキルイベントがありません',
    applyAtomicBtn: 'タイムラインに適用',
    blockedByErrorsHint: '上記のエラーを修正するまで適用できません。現在のプランは変更されません。',
    issueLinePrefix: (line) => `${line}行目`,
    issueDocLabel: '全体',
    severityError: 'エラー',
    severityWarning: '警告',
    candidatesPrefix: '候補：',
    targetSelf: '自分',
    formatIssue: (issue) => {
      switch (issue.code) {
        case 'empty_input':
          return 'インポート可能な編成またはタイムラインが見つかりません。'
        case 'invalid_line':
          return '行の形式を認識できません。時間・生徒名・スキルを確認してください。'
        case 'cost_only_unsupported':
          return 'コスト基準のエクスポートにはフレーム/時間情報がないため直接インポートできません。'
        case 'invalid_time':
          return `時間またはフレーム形式が無効です「${issue.token ?? ''}」`
        case 'frame_out_of_range':
          return `フレーム ${issue.frame ?? ''} が範囲外です（有効範囲: 0..${issue.maxFrame ?? 5400}）`
        case 'unknown_student':
          return `生徒が見つかりません「${issue.token ?? ''}」`
        case 'ambiguous_student':
          return `生徒名「${issue.token ?? ''}」が曖昧です`
        case 'squad_type_mismatch':
          return `生徒「${issue.token ?? ''}」の配置タイプ（STRIKER/SPECIAL）が一致しません`
        case 'duplicate_student':
          return `編成に生徒「${issue.token ?? ''}」が重複しています（重複除外済み）`
        case 'slot_overflow':
          return '編成人数が上限を超えています（STRIKER 最大6名 / SPECIAL 最大4名）'
        case 'caster_not_in_formation':
          return `発動生徒「${issue.token ?? ''}」が編成に含まれていません`
        case 'missing_skill':
          return `生徒「${issue.token ?? ''}」のスキル指定がありません（EX / NS / スキル名）`
        case 'unknown_skill':
          return `スキルが見つかりません「${issue.token ?? ''}」`
        case 'ambiguous_skill':
          return `スキル「${issue.token ?? ''}」が曖昧です`
        case 'missing_target':
          return `スキル「${issue.token ?? ''}」には対象指定が必要です`
        case 'unknown_target':
          return `対象が見つかりません「${issue.token ?? ''}」`
        case 'ambiguous_target':
          return `対象「${issue.token ?? ''}」が曖昧です`
        case 'target_not_in_formation':
          return `対象生徒「${issue.token ?? ''}」が編成に含まれていません`
        case 'no_events':
          return 'スキルイベントがないため、編成のみインポートされます'
      }
    },
  },
}

export function ImportDialog({ onClose }: ImportDialogProps) {
  const { t, locale } = useI18n()
  const copy = COPY[locale]
  const overlayRef = useRef<HTMLDivElement>(null)

  const [mode, setMode] = useState<ImportMode>('share')
  const [codeText, setCodeText] = useState('')
  const [naturalText, setNaturalText] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const students = useStudentStore((s) => s.students)
  const frameLimit = useTimelineStore((s) => s.frameLimit)
  const bosses = useBossStore((s) => s.bosses)
  const selectedBossId = useBossStore((s) => s.selectedBossId)
  const selectedDifficulty = useBossStore((s) => s.selectedDifficulty)

  const studentMap = useMemo(
    () => (students ? new Map(Object.values(students).map((student) => [student.Id, student])) : null),
    [students],
  )

  const maxFrame = useMemo(
    () => frameLimit ?? durationFrames(bosses, selectedBossId, selectedDifficulty),
    [frameLimit, bosses, selectedBossId, selectedDifficulty],
  )

  const naturalResult = useMemo(() => {
    if (mode !== 'natural' || !studentMap || !naturalText.trim()) return null
    return parseNaturalLanguageImport(naturalText, studentMap, { maxFrame })
  }, [mode, studentMap, naturalText, maxFrame])

  const showNaturalHint = mode === 'share' && looksLikeNaturalLanguagePlan(codeText)

  const handleOverlayClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target === overlayRef.current) onClose()
  }

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  const handleShareImport = () => {
    setError('')

    if (!studentMap) {
      setError(copy.loadingData)
      return
    }

    const result = decodeShareCode(codeText.trim())
    if (!result) {
      setError(copy.shareDecodeFailed)
      return
    }

    const prepared = importPlanIntoStores(result, studentMap)
    if ('error' in prepared) {
      setError(prepared.error)
      return
    }
    if (prepared.plan.warnings.length) {
      setNotice(copy.shareImportedPrefix + prepared.plan.warnings.join(' '))
    } else {
      onClose()
    }
  }

  const handleNaturalApply = () => {
    if (!studentMap) {
      setError(copy.loadingData)
      return
    }
    if (!naturalResult?.canApply || !naturalResult.plan) return
    const { plan } = naturalResult
    simulationTransaction(() => {
      const squad = useSquadStore.getState()
      squad.replaceAllSlots(plan.slots)
      squad.setDeckOrder(null)
      const timeline = useTimelineStore.getState()
      timeline.replaceAllLanes(plan.lanes)
      timeline.replaceSuggestions([])
      useNsSchedulingStore.getState().replaceConfig(
        plan.nsScheduling,
        plan.lanes.map((lane) => lane.student?.Id ?? null),
      )
    })
    onClose()
  }

  const switchToNaturalWithText = () => {
    setNaturalText(codeText)
    setMode('natural')
    setError('')
    setNotice('')
  }

  const formatTargetLabel = (label: string) => (label === '自身' ? copy.targetSelf : label)

  return (
    <div
      ref={overlayRef}
      onClick={handleOverlayClick}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
    >
      <div
        className="rounded-xl border shadow-2xl w-[min(640px,94vw)] max-h-[86vh] flex flex-col"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
      >
        <div
          className="flex items-center justify-between px-4 py-3 border-b"
          style={{ borderColor: 'var(--border)' }}
        >
          <div className="flex items-center gap-3">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              {t.timeline.import_title}
            </h3>
            <div
              className="inline-flex rounded-lg p-0.5 border text-xs"
              style={{ background: 'var(--bg-control)', borderColor: 'var(--border)' }}
            >
              <button
                type="button"
                onClick={() => { setMode('share'); setError(''); setNotice('') }}
                className="px-2.5 py-1 rounded-md font-medium transition-colors"
                style={{
                  background: mode === 'share' ? 'var(--accent)' : 'transparent',
                  color: mode === 'share' ? '#fff' : 'var(--text-secondary)',
                }}
              >
                {copy.tabShare}
              </button>
              <button
                type="button"
                onClick={() => { setMode('natural'); setError(''); setNotice('') }}
                className="px-2.5 py-1 rounded-md font-medium transition-colors"
                style={{
                  background: mode === 'natural' ? 'var(--accent)' : 'transparent',
                  color: mode === 'natural' ? '#fff' : 'var(--text-secondary)',
                }}
              >
                {copy.tabNatural}
              </button>
            </div>
          </div>

          <button
            type="button"
            aria-label={copy.close}
            onClick={onClose}
            className="w-6 h-6 rounded-md border flex items-center justify-center text-xs transition-colors"
            style={{
              background: 'var(--bg-control)',
              color: 'var(--text-secondary)',
              borderColor: 'var(--border)',
            }}
          >
            ✕
          </button>
        </div>

        {mode === 'share' ? (
          <div className="flex flex-col flex-1 min-h-0 p-4">
            <textarea
              value={codeText}
              onChange={(e) => { setCodeText(e.target.value); setError(''); setNotice('') }}
              placeholder={t.timeline.import_placeholder}
              className="flex-1 min-h-[140px] rounded-lg p-3 text-xs font-mono leading-relaxed resize-none border"
              style={{
                background: 'var(--bg-app)',
                color: 'var(--text-primary)',
                borderColor: 'var(--border)',
              }}
            />

            {showNaturalHint && (
              <div
                className="mt-2.5 px-3 py-2 rounded-lg border flex items-center justify-between gap-2 text-xs"
                style={{
                  background: 'var(--accent-soft)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-primary)',
                }}
              >
                <span>{copy.switchToNaturalHint}</span>
                <button
                  type="button"
                  onClick={switchToNaturalWithText}
                  className="shrink-0 px-2.5 py-1 rounded-md font-medium"
                  style={{ background: 'var(--accent)', color: '#fff' }}
                >
                  {copy.switchToNaturalBtn}
                </button>
              </div>
            )}

            {notice && (
              <div
                role="status"
                className="mt-2.5 px-3 py-2 rounded-lg text-xs"
                style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
              >
                {notice}
                <button type="button" className="ml-2 underline font-medium" onClick={onClose}>
                  {copy.done}
                </button>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="mt-2.5 px-3 py-2 rounded-lg text-xs"
                style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
              >
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={handleShareImport}
              disabled={!codeText.trim()}
              className="ba-cut-btn mt-3 px-4 py-1.5 text-xs font-medium"
              style={{
                background: codeText.trim() ? 'var(--accent)' : 'var(--bg-surface-alt)',
                color: codeText.trim() ? '#fff' : 'var(--text-muted)',
              }}
            >
              {t.timeline.import_btn}
            </button>
          </div>
        ) : (
          <div className="flex flex-col flex-1 min-h-0 p-4 gap-3 overflow-y-auto">
            <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              {copy.naturalFormatHint}
            </p>

            <textarea
              value={naturalText}
              onChange={(e) => { setNaturalText(e.target.value); setError('') }}
              placeholder={copy.naturalPlaceholder}
              className="min-h-[140px] max-h-[220px] rounded-lg p-3 text-xs font-mono leading-relaxed resize-y border"
              style={{
                background: 'var(--bg-app)',
                color: 'var(--text-primary)',
                borderColor: 'var(--border)',
              }}
            />

            {!studentMap && (
              <div
                role="status"
                className="px-3 py-2 rounded-lg text-xs"
                style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
              >
                {copy.loadingData}
              </div>
            )}

            {naturalResult && (
              <div
                className="rounded-lg border p-3 flex flex-col gap-2.5"
                style={{ background: 'var(--bg-app)', borderColor: 'var(--border-light)' }}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {copy.previewTitle}
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                    <span
                      className="px-2 py-0.5 rounded-md border"
                      style={{
                        background: 'var(--bg-control)',
                        borderColor: 'var(--border)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {naturalResult.preview.mode === 'total_assault' ? copy.modeTotalAssault : copy.modeNormal}
                    </span>
                    <span
                      className="px-2 py-0.5 rounded-md border"
                      style={{
                        background: 'var(--bg-control)',
                        borderColor: 'var(--border)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {copy.formationLabel}: {naturalResult.preview.strikers.length}+{naturalResult.preview.specials.length}
                    </span>
                    <span
                      className="px-2 py-0.5 rounded-md border"
                      style={{
                        background: 'var(--bg-control)',
                        borderColor: 'var(--border)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {copy.eventsLabel}: {naturalResult.preview.events.length}
                    </span>
                    <span
                      className="px-2 py-0.5 rounded-md border"
                      style={{
                        background: 'var(--bg-control)',
                        borderColor: 'var(--border)',
                        color: 'var(--text-muted)',
                      }}
                    >
                      {copy.rangeLabel}: 0..{naturalResult.preview.maxFrame}
                    </span>
                    {naturalResult.errorCount > 0 && (
                      <span
                        className="px-2 py-0.5 rounded-md font-medium"
                        style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
                      >
                        {copy.errorsLabel}: {naturalResult.errorCount}
                      </span>
                    )}
                    {naturalResult.warningCount > 0 && (
                      <span
                        className="px-2 py-0.5 rounded-md font-medium"
                        style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
                      >
                        {copy.warningsLabel}: {naturalResult.warningCount}
                      </span>
                    )}
                  </div>
                </div>

                {naturalResult.issues.length > 0 && (
                  <div className="flex flex-col gap-1.5 max-h-[150px] overflow-y-auto pr-1">
                    {naturalResult.issues.map((issue, idx) => {
                      const isError = issue.severity === 'error'
                      return (
                        <div
                          key={`${issue.lineNumber}-${issue.code}-${idx}`}
                          role={isError ? 'alert' : 'status'}
                          className="rounded-md px-2.5 py-1.5 text-[11px] leading-relaxed"
                          style={{
                            background: isError ? 'var(--danger-soft)' : 'var(--warn-soft)',
                            color: isError ? 'var(--danger)' : 'var(--warn)',
                          }}
                        >
                          <div className="flex items-start gap-1.5 flex-wrap">
                            <span className="font-mono font-semibold shrink-0">
                              [{isError ? copy.severityError : copy.severityWarning}]
                            </span>
                            <span className="font-semibold shrink-0">
                              {issue.lineNumber > 0 ? copy.issueLinePrefix(issue.lineNumber) : copy.issueDocLabel}:
                            </span>
                            <span>{copy.formatIssue(issue)}</span>
                          </div>
                          {issue.candidates && issue.candidates.length > 0 && (
                            <div className="mt-0.5 opacity-90">
                              {copy.candidatesPrefix}
                              {issue.candidates.join(' / ')}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}

                {(naturalResult.preview.strikers.length > 0 || naturalResult.preview.specials.length > 0) && (
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      <span>{copy.formationLabel}</span>
                      {!naturalResult.preview.formationExplicit && (
                        <span
                          className="px-1.5 py-0.5 rounded text-[10px]"
                          style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                        >
                          {copy.inferredFormation}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {naturalResult.preview.strikers.map((student) => (
                        <span
                          key={student.Id}
                          className="px-2 py-0.5 rounded-md border text-[11px]"
                          style={{
                            background: 'var(--bg-surface)',
                            borderColor: 'var(--border)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          <span className="font-mono mr-1 text-[10px]" style={{ color: 'var(--type-red)' }}>S</span>
                          {student.Name}
                        </span>
                      ))}
                      {naturalResult.preview.specials.map((student) => (
                        <span
                          key={student.Id}
                          className="px-2 py-0.5 rounded-md border text-[11px]"
                          style={{
                            background: 'var(--bg-surface)',
                            borderColor: 'var(--border)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          <span className="font-mono mr-1 text-[10px]" style={{ color: 'var(--type-blue)' }}>P</span>
                          {student.Name}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {naturalResult.preview.events.length > 0 ? (
                  <div className="flex flex-col gap-1 max-h-[160px] overflow-y-auto pr-1">
                    {naturalResult.preview.events.map((ev, idx) => (
                      <div
                        key={`${ev.lineNumber}-${ev.frame}-${idx}`}
                        className="flex items-center gap-2 px-2 py-1 rounded border text-[11px] font-mono"
                        style={{
                          background: 'var(--bg-surface)',
                          borderColor: 'var(--border-light)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <span className="shrink-0" style={{ color: 'var(--text-secondary)' }}>
                          {formatFrameTime(ev.frame)} ({ev.frame}f)
                        </span>
                        <span className="font-sans font-medium truncate">{ev.caster.Name}</span>
                        <span
                          className="px-1.5 py-0.2 rounded text-[10px] uppercase shrink-0"
                          style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                        >
                          {ev.skillType}
                        </span>
                        <span className="font-sans truncate" style={{ color: 'var(--text-secondary)' }}>
                          {ev.skillName}
                        </span>
                        <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>→</span>
                        <span className="font-sans truncate" style={{ color: 'var(--text-primary)' }}>
                          {ev.targetLabels.map(formatTargetLabel).join(', ')}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {copy.noEventsPreview}
                  </div>
                )}
              </div>
            )}

            {naturalResult && !naturalResult.canApply && (
              <div className="text-[11px]" style={{ color: 'var(--danger)' }}>
                {copy.blockedByErrorsHint}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="px-3 py-2 rounded-lg text-xs"
                style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
              >
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={handleNaturalApply}
              disabled={!naturalResult?.canApply}
              className="ba-cut-btn px-4 py-1.5 text-xs font-medium"
              style={{
                background: naturalResult?.canApply ? 'var(--accent)' : 'var(--bg-surface-alt)',
                color: naturalResult?.canApply ? '#fff' : 'var(--text-muted)',
              }}
            >
              {copy.applyAtomicBtn}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
