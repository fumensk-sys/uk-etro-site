"use client"

import { Send } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Separator } from "@/components/ui/separator"

export type FeedComment = {
  id: string
  comment: string
  createdAt: string
  userId: string
  userName: string
  userRole?: string | null
  user?: { role?: string | null } | null
}

const ROLE_LABEL: Record<string, string> = {
  ADMIN: "Администратор",
  EMPLOYEE: "Сотрудник",
  TENANT: "Арендатор",
}

function roleLabel(item: FeedComment) {
  const role = item.userRole || item.user?.role || ""
  return ROLE_LABEL[role] || role || "Участник"
}

export function RequestCommentFeed(props: {
  comments: FeedComment[]
  value: string
  sending: boolean
  onChange: (value: string) => void
  onSubmit: () => void
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Комментарии</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-4">
          {props.comments.map((item) => (
            <div key={item.id} className="flex gap-3">
              <Avatar className="h-9 w-9">
                <AvatarFallback>
                  {item.userName
                    .split(" ")
                    .map((part) => part[0])
                    .join("")
                    .slice(0, 2)}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{item.userName}</span>
                  <span className="text-xs text-muted-foreground">{roleLabel(item)}</span>
                  <span className="text-xs text-muted-foreground">
                    {new Date(item.createdAt).toLocaleString("ru-RU", {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                <p className="mt-1 break-words text-sm text-muted-foreground">{item.comment}</p>
              </div>
            </div>
          ))}
          {props.comments.length === 0 && (
            <p className="py-4 text-center text-sm text-muted-foreground">Комментариев пока нет</p>
          )}
        </div>
        <Separator />
        <div className="space-y-3">
          <Textarea
            placeholder="Напишите комментарий..."
            value={props.value}
            onChange={(event) => props.onChange(event.target.value)}
            rows={3}
          />
          <div className="flex justify-end">
            <Button size="lg" onClick={props.onSubmit} disabled={!props.value.trim() || props.sending} className="w-full sm:w-auto">
              <Send className="mr-2 h-4 w-4" />
              {props.sending ? "Отправка..." : "Отправить"}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
