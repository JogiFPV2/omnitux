export function PageHeader({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-7 flex items-end justify-between gap-4">
      <div>
        <h1 className="font-mono text-[28px] leading-tight font-normal tracking-[-0.03em]">{title}</h1>
        {description && (
          <p className="mt-2 flex items-center gap-3 font-mono text-[12.5px] text-muted-foreground">
            <span className="h-px w-8 shrink-0 bg-current" />
            {description}
          </p>
        )}
      </div>
      {action}
    </div>
  )
}
