import type { MasterInfo } from '@dsh-ppt-studio/contracts'
import { BUILTIN_THEMES } from './themes'
import type { PptxMasterBinding } from '@/types/deck'

export function masterPresentation(info: MasterInfo): PptxMasterBinding {
  const inferred = info.blueprint.theme
  const base = BUILTIN_THEMES[inferred.recommended_style]
  return {
    id: info.id, filename: info.filename, size: `${(info.sizeBytes / 1024).toFixed(1)} KiB`,
    masterName: info.blueprint.source_pptx,
    scripts: ['analyze_reference_pptx.py', 'inspect_pptx_layouts.py'],
    tokens: { ...base, name: info.filename, accent: inferred.recommended_accent_safe },
    layouts: Object.entries(info.slotMapping.by_layout).flatMap(([target, layout]) => {
      const source = info.layouts.layouts.find(item => item.layout_index === layout.layout_index)
      if (!source) return []
      return [{
        pptxName: source.name, target: target as PptxMasterBinding['layouts'][number]['target'],
        slots: source.placeholders.length, status: '兼容映射',
      }]
    }),
  }
}
