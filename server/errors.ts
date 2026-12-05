// What may be shown and logged of an error. Messages written here for the person never quote page
// or file text; any other message might (JSON.parse quotes the text around a fault), so only its kind is used.

import { SchemaError } from '../src/lib/schema.ts'
import { GoogleError } from './sync/google.ts'

/** An error whose message was written for the person and is safe to show and log as it is. */
export class KnownError extends Error {}

export function safeMessage(e: unknown): string {
  if (e instanceof KnownError || e instanceof SchemaError || e instanceof GoogleError) return e.message
  return `an unexpected error (${e instanceof Error ? e.name : typeof e})`
}
