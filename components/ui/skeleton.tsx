import { cn } from '@/lib/utils'

function Skeleton({
  className,
  variant = 'pulse',
  ...props
}: React.ComponentProps<'div'> & { variant?: 'pulse' | 'shimmer' }) {
  return (
    <div
      data-slot="skeleton"
      className={cn('bg-accent rounded-md', variant === 'shimmer' ? 'animate-shimmer' : 'animate-pulse', className)}
      {...props}
    />
  )
}

export { Skeleton }
