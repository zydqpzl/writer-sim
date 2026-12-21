import type { AuthorProfile, AuthorSkills, WriterAction, WritingPractice, WritingSpecialtyId } from '../types/career'

export const DEFAULT_WRITING_SPEED = 20
const DAYS_PER_POINT = 12

const EMPTY_PRACTICE: WritingPractice = {
  writingDays: 0,
  rushDays: 0,
  revisionDays: 0,
  specialties: [],
}

export const WRITING_SPECIALTIES = [
  {
    id: 'efficient-drafting',
    name: '高效码字',
    requirement: '手速达到 23，且至少有 6 天练习过赶稿',
    effect: '赶稿时能多写一些',
    eligible: (skills: AuthorSkills, practice: WritingPractice) =>
      (skills.writingSpeed ?? DEFAULT_WRITING_SPEED) >= 23 && practice.rushDays >= 6,
  },
  {
    id: 'plot-revision',
    name: '情节打磨',
    requirement: '结构达到 23，且至少有 6 天练习过打磨',
    effect: '回头打磨时能进一步提高成稿质量',
    eligible: (skills: AuthorSkills, practice: WritingPractice) =>
      skills.structure >= 23 && practice.revisionDays >= 6,
  },
] as const

export function availableWritingPoints(author: AuthorProfile): number {
  const practice = author.writingPractice ?? EMPTY_PRACTICE
  return Math.max(0, Math.floor(practice.writingDays / DAYS_PER_POINT) - practice.specialties.length)
}

export function learnWritingSpecialty(author: AuthorProfile, id: WritingSpecialtyId): AuthorProfile {
  const practice = author.writingPractice ?? EMPTY_PRACTICE
  const choice = WRITING_SPECIALTIES.find((specialty) => specialty.id === id)
  if (!choice || !choice.eligible(author.skills, practice) ||
      availableWritingPoints(author) === 0 || practice.specialties.includes(id)) return author
  return { ...author, writingPractice: { ...practice, specialties: [...practice.specialties, id] } }
}

export function usesWritingPractice(action: WriterAction): boolean {
  return action.id === 'writer_steady' || action.id === 'writer_rush' || action.id === 'writer_refine'
}

export function planWritingAction(action: WriterAction, author: AuthorProfile, energy: number): WriterAction {
  if (!usesWritingPractice(action)) return action

  const { skills, writingPractice } = author
  const speed = skills.writingSpeed ?? DEFAULT_WRITING_SPEED
  const fatigue = Math.max(0.8, Math.min(1, 0.8 + energy / 250))
  const rush = action.id === 'writer_rush'
  const revise = action.id === 'writer_refine'
  const efficientlyDrafting = writingPractice?.specialties.includes('efficient-drafting')
  const practicedRevision = writingPractice?.specialties.includes('plot-revision')
  const speedFactor = rush ? 1 + (speed - 20) / 65 : 1 + (speed - 20) / 120
  const specialtyFactor = rush && efficientlyDrafting ? 1.15 : 1
  const quality = revise
    ? 1 + (skills.prose + skills.structure) / 40 + (practicedRevision ? 1 : 0)
    : rush ? -Math.max(0, (50 - skills.structure) / 40) : 0
  return {
    ...action,
    wordCountAdd: Math.round(action.wordCountAdd * speedFactor * fatigue * specialtyFactor / 100) * 100,
    effects: { ...action.effects, qualityAdd: quality },
  }
}

export function recordWritingPractice(author: AuthorProfile, action: WriterAction, day: number): AuthorProfile {
  if (!usesWritingPractice(action)) return author
  const previous = author.writingPractice ?? EMPTY_PRACTICE
  const pace = (value: number, increment: number) =>
    Math.min(100, value + increment * Math.max(0.12, (100 - value) / 80))
  const rush = action.id === 'writer_rush'
  const revise = action.id === 'writer_refine'
  const { skills } = author
  const firstToday = previous.lastWritingDay !== day
  const firstRush = rush && previous.lastRushDay !== day
  const firstRevision = revise && previous.lastRevisionDay !== day

  return {
    ...author,
    writingPractice: {
      ...previous,
      writingDays: previous.writingDays + Number(firstToday),
      rushDays: previous.rushDays + Number(firstRush),
      revisionDays: previous.revisionDays + Number(firstRevision),
      lastWritingDay: day,
      lastRushDay: firstRush ? day : previous.lastRushDay,
      lastRevisionDay: firstRevision ? day : previous.lastRevisionDay,
    },
    skills: {
      ...skills,
      writingSpeed: pace(skills.writingSpeed ?? DEFAULT_WRITING_SPEED, rush ? 0.7 : 0.25),
      prose: pace(skills.prose, revise ? 0.4 : 0.12),
      structure: pace(skills.structure, revise ? 0.65 : 0.12),
      pacing: pace(skills.pacing, revise ? 0.18 : 0.32),
    },
  }
}
