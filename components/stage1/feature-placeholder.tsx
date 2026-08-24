export function FeaturePlaceholder({
  title,
  description,
}: {
  title: string
  description: string
}) {
  return (
    <section>
      <meta name="robots" content="noindex, nofollow" />
      <h1>{title}</h1>
      <p>{description}</p>
    </section>
  )
}
