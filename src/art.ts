// Eager local URLs let the single-file build embed every texture, including locked ones.
const assets = import.meta.glob<string>('./art/*.{webp,png}', {
  eager: true,
  query: '?url',
  import: 'default',
})
const urls: Record<string, string> = {}
const sprites: Record<string, HTMLImageElement> = {}
for (const [file, url] of Object.entries(assets)) urls[file.split('/').at(-1)!.split('.')[0]] = url
export const img = (key: string) => urls[key]
export const art = (key: string) => sprites[key]
export async function preload() {
  await Promise.all(
    Object.entries(urls).map(async ([key, url]) => {
      const image = new Image()
      sprites[key] = image
      image.src = url
      if (!key.startsWith('bg') || key === 'bg0') await image.decode()
    }),
  )
  for (const key of ['purple', 'green', 'gold', 'orange'])
    document.documentElement.style.setProperty('--' + key, 'url("' + img(key) + '")')
}
