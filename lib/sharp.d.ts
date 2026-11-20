// sharp 0.35 публикует типы в lib/index.d.ts, но поле "exports" пакета не указывает их для
// moduleResolution "bundler" (TS7016). Минимальная декларация того, что использует lib/files/thumbnails.ts.
declare module "sharp" {
  type ResizeOptions = { width?: number; height?: number; fit?: "cover" | "contain" | "fill" | "inside" | "outside"; withoutEnlargement?: boolean }
  interface Sharp {
    rotate(): Sharp
    resize(options: ResizeOptions): Sharp
    webp(options?: { quality?: number; effort?: number }): Sharp
    metadata(): Promise<{ width?: number; height?: number; format?: string; orientation?: number }>
    toBuffer(): Promise<Buffer>
  }
  function sharp(input?: Buffer, options?: { failOn?: "none" | "truncated" | "error" | "warning"; limitInputPixels?: number | boolean }): Sharp
  export default sharp
}
