import Link from "next/link"
import { Logo } from "@/components/marketing/header"

export function RegisterClient() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div className="mb-8">
        <Logo />
      </div>
      <div className="w-full max-w-md rounded-3xl bg-card p-8 text-center ring-1 ring-border sm:p-10">
        <h1 className="font-display text-3xl">Доступ создаёт администратор</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          Самостоятельная регистрация отключена. Обратитесь к администратору ООО «УК ЭТРО».
        </p>
        <Link href="/login" className="mt-8 inline-flex text-sm font-medium text-primary underline-offset-4 hover:underline">
          Войти
        </Link>
      </div>
    </div>
  )
}
