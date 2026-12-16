const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)
const isString = (value) => typeof value === 'string'

export function validateVideoStreams(streams) {
  const errors = []
  if (!Array.isArray(streams)) return ['streams must be an array']
  streams.forEach((source, i) => {
    if (!isObject(source)) {
      errors.push(`streams[${i}] must be an object`)
      return
    }
    if (!isString(source.sourceName) || !source.sourceName.trim()) {
      errors.push(`streams[${i}].sourceName must be a non-empty string`)
    }
    if (source.type !== undefined && source.type !== 'player' && source.type !== 'iframe') {
      errors.push(`streams[${i}].type must be player|iframe`)
    }
    if (!Array.isArray(source.links) || source.links.length === 0) {
      errors.push(`streams[${i}].links must be a non-empty array`)
    } else {
      source.links.forEach((link, j) => {
        const path = `streams[${i}].links[${j}]`
        if (!isObject(link)) {
          errors.push(`${path} must be an object`)
          return
        }
        if (!isString(link.resolutionStr)) errors.push(`${path}.resolutionStr must be a string`)
        if (!isString(link.link) || !link.link) errors.push(`${path}.link must be a string`)
        if (typeof link.hls !== 'boolean') errors.push(`${path}.hls must be boolean`)
        if (
          link.headers !== undefined &&
          (!isObject(link.headers) || !Object.values(link.headers).every(isString))
        ) {
          errors.push(`${path}.headers must be a string map`)
        }
      })
    }
    if (source.subtitles !== undefined) {
      if (!Array.isArray(source.subtitles)) {
        errors.push(`streams[${i}].subtitles must be an array`)
      } else {
        source.subtitles.forEach((sub, j) => {
          const path = `streams[${i}].subtitles[${j}]`
          if (
            !isObject(sub) ||
            !isString(sub.language) ||
            !isString(sub.label) ||
            !isString(sub.url)
          ) {
            errors.push(`${path} must have string language, label, and url`)
          }
        })
      }
    }
  })
  return errors
}

export function validateTvSources(result) {
  const errors = []
  if (!isObject(result)) return ['result must be an object']
  if (!Array.isArray(result.sources) || result.sources.length === 0) {
    errors.push('sources must be a non-empty array')
  } else {
    result.sources.forEach((source, i) => {
      const path = `sources[${i}]`
      if (!isObject(source)) {
        errors.push(`${path} must be an object`)
        return
      }
      if (!isString(source.url) || !source.url) errors.push(`${path}.url must be a string`)
      if (!isString(source.quality)) errors.push(`${path}.quality must be a string`)
      if (!['hls', 'mp4', 'iframe'].includes(source.type)) {
        errors.push(`${path}.type must be hls|mp4|iframe`)
      }
    })
  }
  for (const [key, fields] of [
    ['audioTracks', ['language', 'label']],
    ['subtitles', ['language', 'label', 'url']],
  ]) {
    if (result[key] === undefined) continue
    if (!Array.isArray(result[key])) {
      errors.push(`${key} must be an array`)
      continue
    }
    result[key].forEach((item, i) => {
      if (!isObject(item) || !fields.every((field) => isString(item[field]))) {
        errors.push(`${key}[${i}] must have string ${fields.join(', ')}`)
      }
    })
  }
  if (result.referer !== undefined && !isString(result.referer)) {
    errors.push('referer must be a string')
  }
  return errors
}

export function validateMangaSearchResult(result) {
  if (!isObject(result)) return ['result must be an object']
  const errors = []
  if (!Array.isArray(result.items)) {
    errors.push('items must be an array')
  } else {
    result.items.forEach((item, i) => {
      if (!isObject(item) || !isString(item.id) || !isString(item.title)) {
        errors.push(`items[${i}] must have string id and title`)
      }
    })
  }
  if (typeof result.hasNext !== 'boolean') errors.push('hasNext must be boolean')
  return errors
}

export function validateMangaDetail(detail) {
  if (!isObject(detail)) return ['detail must be an object']
  const errors = []
  if (!isString(detail.id)) errors.push('detail.id must be a string')
  if (!isString(detail.title)) errors.push('detail.title must be a string')
  if (!Array.isArray(detail.chapters)) {
    errors.push('detail.chapters must be an array')
  } else {
    detail.chapters.forEach((chapter, i) => {
      if (!isObject(chapter) || !isString(chapter.id) || !isString(chapter.number)) {
        errors.push(`detail.chapters[${i}] must have string id and number`)
      }
    })
  }
  return errors
}

export function validateMangaPages(pages) {
  if (!Array.isArray(pages)) return ['pages must be an array']
  return pages.flatMap((page, i) =>
    isString(page) && page ? [] : [`pages[${i}] must be a non-empty string`]
  )
}
