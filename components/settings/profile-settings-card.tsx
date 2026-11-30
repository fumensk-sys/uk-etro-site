"use client"

import { PhoneInput } from "@/components/forms/phone-input"
import { useEffect, useState } from "react"
import { Save, CheckCircle2 } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

type ProfileState = {
  name: string
  email: string
  phone: string
}

type ProfileSettingsCardProps = {
  title: string
  description: string
  onLoaded?: (profile: ProfileState) => void
}

const emptyProfile: ProfileState = {
  name: "",
  email: "",
  phone: "",
}

export function ProfileSettingsCard({
  title,
  description,
  onLoaded,
}: ProfileSettingsCardProps) {
  const [profile, setProfile] = useState<ProfileState>(emptyProfile)
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [success, setSuccess] = useState("")
  const [error, setError] = useState("")

  useEffect(() => {
    let active = true

    async function loadProfile() {
      try {
        setIsLoading(true)
        const response = await fetch("/api/users/me", {
          credentials: "include",
          cache: "no-store",
        })

        const data = (await response.json().catch(() => ({}))) as {
          user?: ProfileState
          error?: string
        }

        if (!response.ok) {
          throw new Error(data.error || "Не удалось загрузить профиль.")
        }

        const nextProfile = data.user ?? emptyProfile

        if (!active) return

        setProfile(nextProfile)
        onLoaded?.(nextProfile)
      } catch (loadError) {
        if (!active) return
        setError(loadError instanceof Error ? loadError.message : "Не удалось загрузить профиль.")
      } finally {
        if (active) setIsLoading(false)
      }
    }

    void loadProfile()

    return () => {
      active = false
    }
  }, [onLoaded])

  async function handleSave() {
    try {
      setIsSaving(true)
      setError("")
      setSuccess("")

      const response = await fetch("/api/users/me", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify(profile),
      })

      const data = (await response.json().catch(() => ({}))) as {
        user?: ProfileState
        error?: string
      }

      if (!response.ok) {
        throw new Error(data.error || "Не удалось сохранить профиль.")
      }

      const savedProfile = data.user ?? profile
      setProfile(savedProfile)
      onLoaded?.(savedProfile)
      setSuccess("Изменения сохранены")
      window.setTimeout(() => setSuccess(""), 3000)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Не удалось сохранить профиль.")
    } finally {
      setIsSaving(false)
    }
  }

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">Загрузка...</CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-2">
          <Label htmlFor="profile-name">Имя</Label>
          <Input
            id="profile-name"
            value={profile.name}
            onChange={(event) => setProfile((current) => ({ ...current, name: event.target.value }))}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="profile-email">Электронная почта</Label>
          <Input
            id="profile-email"
            type="email"
            value={profile.email}
            onChange={(event) => setProfile((current) => ({ ...current, email: event.target.value }))}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="profile-phone">Телефон</Label>
          <PhoneInput
            id="profile-phone"
            value={profile.phone}
            onChange={(phone) => setProfile((current) => ({ ...current, phone }))}
          />
        </div>
        <Button onClick={() => void handleSave()} disabled={isSaving}>
          {isSaving ? (
            "Сохранение..."
          ) : (
            <>
              <Save className="mr-2 h-4 w-4" />
              Сохранить изменения
            </>
          )}
        </Button>
        {success ? (
          <p className="flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="h-4 w-4" />
            {success}
          </p>
        ) : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
      </CardContent>
    </Card>
  )
}
