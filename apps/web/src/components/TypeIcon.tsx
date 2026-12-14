import { ChatCenteredText, CheckCircle, Lightbulb, WarningCircle, type IconProps } from '@phosphor-icons/react'
import type { AnnotationType } from '../lib/api'

const ICONS = { positive: CheckCircle, error: WarningCircle, improvement: Lightbulb, neutral: ChatCenteredText }

/** One icon per observation type, used everywhere (waveform, list, form, report). */
export function TypeIcon({ type, ...rest }: { type: AnnotationType } & IconProps) {
  const Icon = ICONS[type]
  return <Icon weight="fill" aria-hidden {...rest} />
}
