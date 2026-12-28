import type { FrameMetrics } from '@/lib/video'
import type { StyleId } from '@/lib/comic'

export type ShotType = '远景' | '全景' | '中景' | '近景' | '特写' | '大特写'

export type SubjectBox = { x: number, y: number, width: number, height: number }

export type ComicPanel = {
  id: string
  time: number
  image: string
  styledImage: string
  imageKey?: string
  styledImageKey?: string
  caption: string
  dialogue: string
  speaker: string
  ambience: string
  subjectBox: SubjectBox | null
  faceBox?: SubjectBox | null
  sfx: string
  shot: ShotType
  scene: string
  action: string
  expression: string
  composition: string
  evidence: string
  metrics: FrameMetrics
  page?: number
  dialogueSource?: '画面字幕' | '语音旁白' | '语音对白' | '无'
  dialogueTranscriptIndex?: number | null
  dialogueTail?: 'auto' | 'left' | 'right' | 'top' | 'bottom'
  layout?: 'full' | 'half' | 'breakout'
  motionEnabled?: boolean
  motionType?: 'effect' | 'video'
  motionSrc?: string
  clipStart?: number
  clipEnd?: number
  motionEffect?: 'drift' | 'rain' | 'sparkle' | 'speed'
  motionReason?: string
  overlayPositions?: Partial<Record<'caption' | 'dialogue' | 'ambience' | 'sfx', { x: number, y: number }>>
}

export type Project = {
  id: number
  title: string
  style: StyleId
  duration: number
  synopsis: string
  createdAt: string | Date
}
