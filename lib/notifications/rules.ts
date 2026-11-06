/**
 * Правило события = значения по умолчанию из `events.ts`, поверх которых
 * лежит строка `NotificationRule`, сохранённая администратором (ТЗ 3.3.2).
 * Лента включена всегда (ТЗ 3.3.5: событие доступно во внутренней ленте).
 */
import {
  EVENT_DEFINITIONS,
  NOTIFICATION_AUDIENCES,
  NOTIFICATION_CHANNELS,
  type NotificationAudience,
  type NotificationChannelKey,
  type NotificationEventType,
} from "./events"

export type StoredRule = {
  enabled: boolean
  audiences: string[]
  channels: string[]
  titleTemplate: string | null
  bodyTemplate: string | null
}

export type EffectiveRule = {
  eventType: NotificationEventType
  enabled: boolean
  audiences: NotificationAudience[]
  channels: NotificationChannelKey[]
  title: string
  body: string
  fallbackToAdmins: boolean
  customized: boolean
}

function onlyKnown<T extends string>(values: readonly string[], known: readonly T[]): T[] {
  const set = new Set<string>(known)
  return [...new Set(values.filter((value): value is T => set.has(value)))]
}

export function effectiveRule(eventType: NotificationEventType, stored: StoredRule | null): EffectiveRule {
  const defaults = EVENT_DEFINITIONS[eventType].defaults
  if (!stored) {
    return {
      eventType,
      enabled: defaults.enabled,
      audiences: [...defaults.audiences],
      channels: withFeed(defaults.channels),
      title: defaults.title,
      body: defaults.body,
      fallbackToAdmins: defaults.fallbackToAdmins,
      customized: false,
    }
  }
  return {
    eventType,
    enabled: stored.enabled,
    audiences: onlyKnown(stored.audiences, NOTIFICATION_AUDIENCES),
    channels: withFeed(onlyKnown(stored.channels, NOTIFICATION_CHANNELS)),
    title: stored.titleTemplate?.trim() || defaults.title,
    body: stored.bodyTemplate?.trim() || defaults.body,
    fallbackToAdmins: defaults.fallbackToAdmins,
    customized: true,
  }
}

function withFeed(channels: readonly NotificationChannelKey[]): NotificationChannelKey[] {
  return ["IN_APP", ...channels.filter((channel) => channel !== "IN_APP")]
}
