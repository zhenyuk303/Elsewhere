import northEast from './editorial-north-east.json'
import southEast from './editorial-south-east.json'
import southWest from './editorial-south-west.json'
import world from './editorial-world.json'
import photosById from './editorial-photos.json'
import type { CommunityPost } from './communityData'

type EditorialPhoto = { file: string; alt: string }
const photoManifest: Partial<Record<string, EditorialPhoto[]>> = photosById

const batches = [northEast, world, southWest, southEast]
const batchLength = Math.max(...batches.map(batch => batch.length))
const entries = Array.from({ length: batchLength }, (_, index) => (
  batches.flatMap(batch => batch[index] ? [batch[index]] : [])
)).flat()

export const editorialPosts: CommunityPost[] = entries.map(entry => {
  const photos = (photoManifest[entry.id] ?? []).map(photo => ({
    src: `${import.meta.env.BASE_URL}images/community/${photo.file}`,
    alt: photo.alt,
  }))
  return {
    id: entry.id,
    ownerId: null,
    author: entry.author,
    title: entry.title,
    body: entry.body,
    city: entry.city,
    province: entry.province,
    publishedAt: '',
    likeCount: 0,
    photos,
    editorial: { subject: entry.wiki },
  }
})
