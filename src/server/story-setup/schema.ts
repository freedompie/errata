import { jsonSchema } from 'ai'
import { z } from 'zod/v4'

export const STORY_SETUP_CHECKLIST_KEYS = [
  'starting-point',
  'premise',
  'characters',
  'goal',
  'setting',
  'voice',
  'opening',
] as const

export const StorySetupChecklistKeySchema = z.enum(STORY_SETUP_CHECKLIST_KEYS)

export const StorySetupChecklistItemSchema = z.object({
  key: StorySetupChecklistKeySchema,
  status: z.enum(['missing', 'partial', 'covered']),
  note: z.string().max(120).optional(),
})

/** Matches the app-wide fragment description limit (see fragments/schema.ts). */
export const STORY_SETUP_DESCRIPTION_MAX = 250

/** Upper bound on fragments one setup conversation manages. Generous on purpose:
 *  the snapshot is the complete set, so a tight cap bricks the tool once reached. */
export const STORY_SETUP_FRAGMENT_MAX = 100

export const StorySetupDraftFragmentSchema = z.object({
  key: z.string().min(1).max(50).regex(/^[a-z0-9][a-z0-9-]*$/),
  type: z.enum(['guideline', 'knowledge', 'character', 'prose']),
  name: z.string().min(1).max(100),
  description: z.string().max(STORY_SETUP_DESCRIPTION_MAX).optional(),
  content: z.string().min(1).optional().describe(
    'Full fragment text. Required for a new fragment. Omit it for a fragment that already exists and whose content is unchanged.',
  ),
})

export const StorySetupStorySchema = z.object({
  name: z.string().min(1).max(100).optional(),
  title: z.string().min(1).max(100).optional(),
  description: z.string().max(500).optional(),
}).superRefine((value, ctx) => {
  if (!value.name?.trim() && !value.title?.trim()) {
    ctx.addIssue({
      code: 'custom',
      path: ['name'],
      message: 'Invalid input: expected non-empty story name',
    })
  }
})

export const StorySetupSnapshotSchema = z.object({
  story: StorySetupStorySchema.nullish(),
  checklist: z.array(StorySetupChecklistItemSchema).max(20).optional(),
  fragments: z.array(StorySetupDraftFragmentSchema).max(STORY_SETUP_FRAGMENT_MAX).optional(),
}).superRefine((value, ctx) => {
  if (value.story === undefined && value.checklist === undefined && value.fragments === undefined) {
    ctx.addIssue({
      code: 'custom',
      message: 'Provide at least one of story, checklist, or fragments',
    })
  }
})

export type StorySetupChecklistKey = z.infer<typeof StorySetupChecklistKeySchema>
export type StorySetupDraftFragment = z.infer<typeof StorySetupDraftFragmentSchema>
export type StorySetupSnapshot = z.infer<typeof StorySetupSnapshotSchema>

export interface NormalizedStorySetupChecklistItem {
  key: StorySetupChecklistKey
  status: 'missing' | 'partial' | 'covered'
  note: string
}

export interface NormalizedStorySetupSnapshot {
  story: { name: string; description?: string } | null
  checklist: NormalizedStorySetupChecklistItem[] | undefined
  fragments: StorySetupDraftFragment[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeSlugKey(key: string): string {
  return key
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
}

/**
 * Normalize common local-model / OpenAI-compatible tool-call quirks before
 * schema validation (e.g. `story.title` instead of `story.name`, empty `story`
 * placeholder objects, slug casing, or alternate field aliases when runtimes
 * strip schema keyword property names like `description` or `type`).
 */
export function normalizeStorySetupInput(raw: unknown): unknown {
  if (!isRecord(raw)) return raw

  let story: unknown = raw.story
  if (isRecord(raw.story)) {
    const rawName = typeof raw.story.name === 'string' ? raw.story.name.trim() : undefined
    const rawTitle = typeof raw.story.title === 'string' ? raw.story.title.trim() : undefined
    const rawDesc = typeof raw.story.description === 'string'
      ? raw.story.description
      : typeof raw.story.summary === 'string'
        ? raw.story.summary
        : undefined
    const resolvedName = rawName || rawTitle
    if (!resolvedName && (!rawDesc || !rawDesc.trim())) {
      story = null
    } else {
      story = {
        ...(resolvedName !== undefined ? { name: resolvedName } : {}),
        ...(rawDesc !== undefined ? { description: rawDesc } : {}),
      }
    }
  }

  const fragments = Array.isArray(raw.fragments)
    ? raw.fragments.map((item) => {
        if (!isRecord(item)) return item
        const normalized: Record<string, unknown> = { ...item }
        if (typeof item.key === 'string') {
          normalized.key = normalizeSlugKey(item.key)
        }
        if (normalized.type === undefined) {
          const aliasType = item.fragmentType ?? item.category ?? item.kind
          if (typeof aliasType === 'string') {
            normalized.type = aliasType.trim().toLowerCase()
          }
        } else if (typeof item.type === 'string') {
          normalized.type = item.type.trim().toLowerCase()
        }
        if (normalized.name === undefined && typeof item.title === 'string') {
          normalized.name = item.title
        }
        if (normalized.description === undefined) {
          const aliasDesc = item.summary ?? item.desc ?? item.shortDescription
          if (typeof aliasDesc === 'string') {
            normalized.description = aliasDesc
          }
        }
        return normalized
      })
    : raw.fragments

  return {
    ...raw,
    story,
    fragments,
  }
}

export function normalizeStorySetupSnapshot(snapshot: StorySetupSnapshot): NormalizedStorySetupSnapshot {
  const storyName = (snapshot.story?.name ?? snapshot.story?.title ?? '').trim()
  const story = snapshot.story && storyName
    ? {
        name: storyName,
        ...(snapshot.story.description !== undefined ? { description: snapshot.story.description } : {}),
      }
    : null

  let checklist: NormalizedStorySetupChecklistItem[] | undefined
  if (Array.isArray(snapshot.checklist)) {
    const byKey = new Map<StorySetupChecklistKey, NormalizedStorySetupChecklistItem>()
    for (const item of snapshot.checklist) {
      byKey.set(item.key, {
        key: item.key,
        status: item.status,
        note: item.note ?? '',
      })
    }
    checklist = STORY_SETUP_CHECKLIST_KEYS.map(key => byKey.get(key) ?? {
      key,
      status: 'missing',
      note: '',
    })
  }

  return {
    story,
    checklist,
    fragments: snapshot.fragments ?? [],
  }
}

export function validateStorySetupToolInput(
  raw: unknown,
): { success: true; value: StorySetupSnapshot } | { success: false; error: Error } {
  const normalized = normalizeStorySetupInput(raw)
  const parsed = StorySetupSnapshotSchema.safeParse(normalized)
  if (parsed.success) {
    return { success: true, value: parsed.data }
  }
  const message = parsed.error.issues
    .map(issue => `${issue.path.map(String).join('.') || 'input'}: ${issue.message}`)
    .join('; ')
  return { success: false, error: new Error(message) }
}

/**
 * Flat JSON Schema for `updateStorySetup` without `anyOf` unions (which cause
 * Ollama / local model tool-template renderers to drop nested `story`
 * properties), paired with normalizing Zod validation.
 */
export const storySetupToolInputSchema = jsonSchema<StorySetupSnapshot>(
  {
    type: 'object',
    additionalProperties: false,
    required: ['checklist', 'fragments'],
    properties: {
      story: {
        type: 'object',
        description: 'Working story name and description. Omit this field until there is enough information for a useful working name.',
        additionalProperties: false,
        required: ['name', 'description'],
        properties: {
          name: {
            type: 'string',
            minLength: 1,
            maxLength: 100,
            description: 'Working story name (use "name", not "title").',
          },
          description: {
            type: 'string',
            maxLength: 500,
            description: 'Short summary of the story premise (up to 500 characters).',
          },
        },
      },
      checklist: {
        type: 'array',
        description: 'All seven setup checklist entries in order: starting-point, premise, characters, goal, setting, voice, opening.',
        minItems: 7,
        maxItems: 7,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['key', 'status', 'note'],
          properties: {
            key: {
              type: 'string',
              enum: [...STORY_SETUP_CHECKLIST_KEYS],
              description: 'Checklist entry key.',
            },
            status: {
              type: 'string',
              enum: ['missing', 'partial', 'covered'],
              description: 'Coverage status for this checklist item.',
            },
            note: {
              type: 'string',
              maxLength: 120,
              description: 'Brief note on what is decided or still open (empty string when missing).',
            },
          },
        },
      },
      fragments: {
        type: 'array',
        description: 'Complete list of story setup fragments managed by this conversation.',
        maxItems: STORY_SETUP_FRAGMENT_MAX,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['key', 'type', 'name', 'description'],
          properties: {
            key: {
              type: 'string',
              minLength: 1,
              maxLength: 50,
              description: 'Stable lowercase slug using letters, numbers, and hyphens (e.g. char-rabbit). Keep unchanged when revising.',
            },
            type: {
              type: 'string',
              enum: ['guideline', 'knowledge', 'character', 'prose'],
              description: 'Fragment type: guideline, knowledge, character, or prose.',
            },
            name: {
              type: 'string',
              minLength: 1,
              maxLength: 100,
              description: 'Fragment display name.',
            },
            description: {
              type: 'string',
              minLength: 1,
              maxLength: STORY_SETUP_DESCRIPTION_MAX,
              description: 'Concise summary of the fragment (up to 250 characters).',
            },
            content: {
              type: 'string',
              minLength: 1,
              description: 'Full fragment text. Required for every new or changed fragment; omit only when an existing fragment is unchanged.',
            },
          },
        },
      },
    },
  },
  {
    validate: validateStorySetupToolInput,
  },
)
