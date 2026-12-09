"use client"

import * as React from "react"

interface SharedViewTransitionProps {
  name: string
  children: React.ReactNode
}

type NativeViewTransitionProps = {
  name?: string
  default?: string
  share?: string
  enter?: string
  exit?: string
  children?: React.ReactNode
}

const NativeViewTransition = (
  React as unknown as {
    ViewTransition?: React.ComponentType<NativeViewTransitionProps>
  }
).ViewTransition

/**
 * Безопасная обёртка над React <ViewTransition> (Next.js 16 experimental.viewTransition).
 * В App Router использует нативный React.ViewTransition для морфа общих элементов между
 * /properties и /properties/[id]; вне браузера или при отсутствии поддержки рендерит children напрямую.
 */
export function SharedViewTransition({ name, children }: SharedViewTransitionProps) {
  if (NativeViewTransition) {
    return (
      <NativeViewTransition name={name} share="auto" default="none">
        {children}
      </NativeViewTransition>
    )
  }
  return <>{children}</>
}
