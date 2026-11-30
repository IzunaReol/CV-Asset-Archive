import type { ObjectDirective } from 'vue'

export function memberThumbnailDirective(): ObjectDirective<HTMLImageElement, string> {
  const pending = new Map<HTMLImageElement, string>()
  const visible = new Set<HTMLImageElement>()
  const loading = new Map<HTMLImageElement, () => void>()
  let observer: IntersectionObserver | undefined

  function drain() {
    // IntersectionObserver also clips against overflow ancestors.
    const next = [...visible].sort((a, b) =>
      Math.max(0, a.getBoundingClientRect().top) - Math.max(0, b.getBoundingClientRect().top),
    )
    for (const image of next) {
      if (loading.size >= 4) return
      const url = pending.get(image)
      if (!url) continue
      pending.delete(image)
      visible.delete(image)
      observer?.unobserve(image)
      const detach = () => {
        image.removeEventListener('load', finish)
        image.removeEventListener('error', finish)
        loading.delete(image)
      }
      const finish = (event: Event) => {
        detach()
        if (event.type === 'load') image.dataset.thumbnailReady = 'true'
        drain()
      }
      loading.set(image, detach)
      image.addEventListener('load', finish)
      image.addEventListener('error', finish)
      image.src = url
    }
  }

  return {
    mounted(image, { value }) {
      pending.set(image, value)
      if (typeof IntersectionObserver === 'undefined') {
        visible.add(image)
        drain()
        return
      }
      observer ??= new IntersectionObserver(entries => {
        for (const entry of entries) {
          const target = entry.target as HTMLImageElement
          if (entry.isIntersecting && pending.has(target)) visible.add(target)
          else visible.delete(target)
        }
        drain()
      }, { rootMargin: '100px 0px' })
      observer.observe(image)
    },
    beforeUnmount(image) {
      pending.delete(image)
      visible.delete(image)
      observer?.unobserve(image)
      const detach = loading.get(image)
      if (detach) {
        detach()
        image.removeAttribute('src')
      }
      // During a page change Vue may remove a whole grid in this render pass.
      queueMicrotask(drain)
      if (!pending.size) {
        observer?.disconnect()
        observer = undefined
      }
    },
  }
}
