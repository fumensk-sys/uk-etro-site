import type { Actor } from "@/lib/api/with-auth"
import { ApiError } from "@/lib/api/errors"

// Проверка прав на объект (контракт платформы, раздел 4). Объект, который актор не видит, → 404
// (не раскрываем, что он есть); видит, но действие запрещено → 403.
// Виды объектов регистрируют модули в своих файлах lib/access/resources/<модуль>.ts.

export type AccessAction =
  | "view"
  | "update"
  | "delete"
  | "download"
  | "export"
  | "assign"
  | "transition"
  | (string & {})

export type AccessDecision = "allow" | "forbidden" | "not_found"

export type AccessActor = Pick<Actor, "id" | "role" | "departmentId">

export type ResourceCheck = (actor: AccessActor, id: string, action: AccessAction) => Promise<AccessDecision>

const registry = new Map<string, ResourceCheck>()
let loaded: Promise<unknown> | null = null

export function registerResource(kind: string, check: ResourceCheck): void {
  if (registry.has(kind)) throw new Error(`Вид объекта «${kind}» уже зарегистрирован`)
  registry.set(kind, check)
}

// Для тестов: заменить или убрать регистрацию.
export function overrideResourceForTest(kind: string, check: ResourceCheck | null): void {
  if (check) registry.set(kind, check)
  else registry.delete(kind)
}

function ensureResourcesLoaded(): Promise<unknown> {
  loaded ??= import("./resources")
  return loaded
}

export async function decideAccess(
  actor: AccessActor,
  target: { kind: string; id: string; action: AccessAction },
): Promise<AccessDecision> {
  await ensureResourcesLoaded()
  const check = registry.get(target.kind)
  // Незарегистрированный вид: видит только ADMIN (например, файл модуля без проверки download).
  if (!check) return actor.role === "ADMIN" ? "allow" : "not_found"
  return check(actor, target.id, target.action)
}

export async function canAccess(
  actor: AccessActor,
  target: { kind: string; id: string; action: AccessAction },
): Promise<boolean> {
  return (await decideAccess(actor, target)) === "allow"
}

export async function assertCanAccess(
  actor: AccessActor,
  target: { kind: string; id: string; action: AccessAction },
): Promise<void> {
  const decision = await decideAccess(actor, target)
  if (decision === "not_found") throw new ApiError(404, "NOT_FOUND", "Не найдено.")
  if (decision === "forbidden") throw new ApiError(403, "FORBIDDEN", "Недостаточно прав для этого действия.")
}
