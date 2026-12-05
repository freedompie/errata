import { describe, expect, it } from 'vitest'
import {
  StorySetupSnapshotSchema,
  normalizeStorySetupSnapshot,
  storySetupToolInputSchema,
  validateStorySetupToolInput,
} from '@/server/story-setup/schema'

const checklist = [
  'starting-point', 'premise', 'characters', 'goal', 'setting', 'voice', 'opening',
].map(key => ({ key, status: 'partial' as const, note: '' }))

function character(i: number, overrides: Record<string, unknown> = {}) {
  return {
    key: `side-${i}`,
    type: 'character',
    name: `Side character ${i}`,
    description: `Minor figure ${i}`,
    content: `Side character ${i} lingers at the edge of scenes.`,
    ...overrides,
  }
}

describe('StorySetupSnapshotSchema', () => {
  it('accepts a cast larger than a dozen fragments', () => {
    const fragments = Array.from({ length: 15 }, (_, i) => character(i))
    const parsed = StorySetupSnapshotSchema.safeParse({ story: null, checklist, fragments })
    expect(parsed.success).toBe(true)
  })

  it('accepts descriptions up to the app-wide 250 character limit', () => {
    const parsed = StorySetupSnapshotSchema.safeParse({
      story: null,
      checklist,
      fragments: [character(0, { description: 'x'.repeat(250) })],
    })
    expect(parsed.success).toBe(true)
    expect(StorySetupSnapshotSchema.safeParse({
      story: null,
      checklist,
      fragments: [character(0, { description: 'x'.repeat(251) })],
    }).success).toBe(false)
  })

  it('lets content be omitted so unchanged fragments need not be resent', () => {
    const parsed = StorySetupSnapshotSchema.safeParse({
      story: null,
      checklist,
      fragments: [character(0, { content: undefined })],
    })
    expect(parsed.success).toBe(true)
  })

  it('accepts and normalizes Ollama/local-model payloads using story.title and omitting fragment descriptions', () => {
    const rawOllamaPayload = {
      checklist: [
        { key: 'starting-point', note: 'Focusing on character first', status: 'partial' },
        { key: 'premise', note: 'Rabbit and turtle race/story', status: 'partial' },
        { key: 'characters', note: 'Rabbit and turtle mentioned', status: 'partial' },
        { key: 'goal', note: 'What they want', status: 'missing' },
        { key: 'setting', note: 'Where it happens', status: 'missing' },
        { key: 'voice', note: 'Mood and style', status: 'missing' },
        { key: 'opening', note: 'The first scene', status: 'missing' },
      ],
      fragments: [
        {
          content: 'A rabbit who is characterized by speed and happiness.',
          key: 'char-rabbit',
          name: 'The Rabbit',
          type: 'character',
        },
        {
          content: 'A turtle who is characterized by slowness and happiness.',
          key: 'char-turtle',
          name: 'The Turtle',
          type: 'character',
        },
      ],
      story: {
        description: 'An happy story about a rabbit and a turtle.',
        title: 'Happy story',
      },
    }

    const validated = validateStorySetupToolInput(rawOllamaPayload)
    expect(validated.success).toBe(true)
    if (!validated.success) return

    const normalized = normalizeStorySetupSnapshot(validated.value)
    expect(normalized.story).toEqual({
      name: 'Happy story',
      description: 'An happy story about a rabbit and a turtle.',
    })
    expect(normalized.fragments).toHaveLength(2)
    expect(normalized.fragments[0]).toMatchObject({
      key: 'char-rabbit',
      name: 'The Rabbit',
      type: 'character',
    })
  })

  it('treats empty placeholder story objects as null and fills omitted checklist entries', () => {
    const validated = validateStorySetupToolInput({
      story: {},
      checklist: [{ key: 'characters', status: 'covered' }],
      fragments: [],
    })
    expect(validated.success).toBe(true)
    if (!validated.success) return

    const normalized = normalizeStorySetupSnapshot(validated.value)
    expect(normalized.story).toBeNull()
    expect(normalized.checklist).toHaveLength(7)
    expect(normalized.checklist?.find(item => item.key === 'characters')).toEqual({
      key: 'characters',
      status: 'covered',
      note: '',
    })
  })

  it('avoids anyOf unions in the LLM-facing tool JSON Schema for Ollama compatibility', async () => {
    const rawJsonSchema = await Promise.resolve(storySetupToolInputSchema.jsonSchema)
    expect(JSON.stringify(rawJsonSchema)).not.toContain('"anyOf"')
  })
})
