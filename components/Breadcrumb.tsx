import { Fragment } from "react"
import Link from "next/link"
import {
  Breadcrumb as BreadcrumbRoot,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"

export type BreadcrumbItemValue = {
  label: string
  href?: string
}

interface AppBreadcrumbProps {
  items: BreadcrumbItemValue[]
  className?: string
}

export function Breadcrumb({ items, className }: AppBreadcrumbProps) {
  return (
    <BreadcrumbRoot className={className}>
      <BreadcrumbList>
        {items.map((item, index) => {
          const isLast = index === items.length - 1

          // Разделитель должен быть СОСЕДОМ элемента в <ol>, а не вложенным в <li>
          // (иначе <li> внутри <li> → ошибка гидратации React #418).
          return (
            <Fragment key={`${item.label}-${index}`}>
              <BreadcrumbItem>
                {item.href && !isLast ? (
                  <BreadcrumbLink asChild>
                    <Link href={item.href}>{item.label}</Link>
                  </BreadcrumbLink>
                ) : (
                  <BreadcrumbPage>{item.label}</BreadcrumbPage>
                )}
              </BreadcrumbItem>
              {!isLast && <BreadcrumbSeparator />}
            </Fragment>
          )
        })}
      </BreadcrumbList>
    </BreadcrumbRoot>
  )
}
