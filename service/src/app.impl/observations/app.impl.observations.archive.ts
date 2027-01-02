import path from 'path'
import { PassThrough, Readable } from 'stream'
import { finished } from 'stream/promises'
import archiver from 'archiver'
import pug from 'pug'
import turfCentroid from '@turf/centroid'
import { entityNotFound, infrastructureError } from '../../app.api/app.api.errors'
import { AppResponse } from '../../app.api/app.api.global'
import * as api from '../../app.api/observations/app.api.observations'
import { Logger, NoopLogger } from '../../entities/entities.logging'
import { MageEvent } from '../../entities/events/entities.events'
import { Form, FormField } from '../../entities/events/entities.events.forms'
import { AttachmentId, AttachmentStore, AttachmentStoreError, AttachmentStoreErrorCode, Observation, ObservationRepositoryForEvent, styleForObservation } from '../../entities/observations/entities.observations'
import { ObservationIconContentStore, ObservationIconRepository, ObservationIconStoreError, ObservationIconStoreErrorCode } from '../../entities/observations/entities.observations.icons'
import { UserRepository } from '../../entities/users/entities.users'
import { exoObservationWithUsers } from './app.impl.observations'

const archiveIconName = 'icon.png'
const archivePageTemplatePath = path.resolve(__dirname, '..', '..', 'views', 'observation.pug')
let archivePageTemplate: pug.compileTemplate | null = null

export function ReadObservationArchive(
  permissionService: api.ObservationPermissionService,
  obsRepoFactory: ObservationRepositoryForEvent,
  userRepo: UserRepository,
  iconRepo: ObservationIconRepository,
  iconStore: ObservationIconContentStore,
  attachmentStore: AttachmentStore,
  log: Logger = NoopLogger
): api.ReadObservationArchive {
  return async function readObservationArchive(req: api.ReadObservationArchiveRequest): ReturnType<api.ReadObservationArchive> {
    const denied = await permissionService.ensureReadObservationPermission(req.context)
    if (denied) {
      return AppResponse.error(denied)
    }
    try {
      const mageEvent = req.context.mageEvent
      const repo = await obsRepoFactory(mageEvent.id)
      const observation = await repo.findById(req.observationId)
      if (!observation) {
        return AppResponse.error(entityNotFound(req.observationId, 'Observation'))
      }
      const exoObs = await exoObservationWithUsers(observation, userRepo)
      const mediaNames = archiveMediaNamesForAttachments(exoObs.attachments)
      const page = renderArchivePage(exoObs, mageEvent, mediaNames)
      const media: ArchiveMedia[] = [
        {
          description: 'icon',
          name: archiveIconName,
          readContent: () => readIconContent(observation, mageEvent, iconRepo, iconStore)
        },
        ...observation.attachments.map(attachment => {
          return {
            description: `attachment ${attachment.id}`,
            name: mediaNames.get(attachment.id) || String(attachment.id),
            readContent: () => readAttachmentContent(attachment.id, observation, attachmentStore)
          }
        })
      ]
      return AppResponse.success({
        fileName: `${observation.id}.zip`,
        mediaType: 'application/zip',
        bytes: streamArchive(observation.id, page, media, log)
      })
    }
    catch (err) {
      return AppResponse.error(infrastructureError(err instanceof Error ? err : String(err)))
    }
  }
}

/**
 * Map attachment IDs to unique, safe file names for the attachments' content
 * entries in the media directory of an observation archive.
 */
function archiveMediaNamesForAttachments(attachments: api.ExoAttachment[]): Map<AttachmentId, string> {
  const namesInUse = new Set<string>([ archiveIconName ])
  return attachments.reduce((mediaNames, attachment) => {
    const baseName = path.posix.basename(String(attachment.name || '').replace(/\\/g, '/')).trim()
    let mediaName = baseName && baseName !== '.' && baseName !== '..' ? baseName : String(attachment.id)
    if (namesInUse.has(mediaName)) {
      mediaName = `${attachment.id}_${mediaName}`
    }
    namesInUse.add(mediaName)
    return mediaNames.set(attachment.id, mediaName)
  }, new Map<AttachmentId, string>())
}

/**
 * Render the HTML page that displays the given observation in an observation
 * archive.  The page references the observation's icon and attachment content
 * relative to the page's location in the archive.  This is the only function
 * that depends on the template engine.
 */
function renderArchivePage(observation: api.ExoObservation, mageEvent: MageEvent, mediaNames: Map<AttachmentId, string>): string {
  const formMap = mageEvent.forms.reduce((formMap, form) => {
    const fieldsByName = form.fields.reduce((fieldsByName, field) => {
      return { ...fieldsByName, [field.name]: field }
    }, {} as Record<string, FormField>)
    return { ...formMap, [form.id]: { ...form, fieldsByName } }
  }, {} as Record<number, Form & { fieldsByName: Record<string, FormField> }>)
  const attachments = observation.attachments.map(attachment => {
    return {
      name: attachment.name || '',
      contentType: attachment.contentType || '',
      mediaPath: `media/${encodeURIComponent(mediaNames.get(attachment.id) || String(attachment.id))}`
    }
  })
  archivePageTemplate = archivePageTemplate || pug.compileFile(archivePageTemplatePath)
  return archivePageTemplate({
    event: { id: mageEvent.id, name: mageEvent.name, style: mageEvent.style },
    formMap,
    observation,
    attachments,
    center: turfCentroid(observation).geometry,
    user: observation.user,
    scriptJson: (x: any): string => JSON.stringify(x).replace(/</g, '\\u003c')
  })
}

type ArchiveMedia = {
  name: string
  description: string
  readContent: () => Promise<NodeJS.ReadableStream | null>
}

async function readIconContent(observation: Observation, mageEvent: MageEvent, iconRepo: ObservationIconRepository, iconStore: ObservationIconContentStore): Promise<NodeJS.ReadableStream | null> {
  const { formId, primary, variant } = styleForObservation(observation, mageEvent).icon
  const icon = await iconRepo.findBestMatch(mageEvent.id, formId, primary, variant)
  if (!icon) {
    return null
  }
  const content = await iconStore.readContent(icon)
  if (content instanceof ObservationIconStoreError) {
    if (content.errorCode === ObservationIconStoreErrorCode.ContentNotFound) {
      return null
    }
    throw content
  }
  return content
}

async function readAttachmentContent(attachmentId: AttachmentId, observation: Observation, attachmentStore: AttachmentStore): Promise<NodeJS.ReadableStream | null> {
  const attachment = observation.attachmentFor(attachmentId)
  if (!attachment?.contentLocator) {
    return null
  }
  const content = await attachmentStore.readContent(attachmentId, observation)
  if (content instanceof AttachmentStoreError) {
    if (content.errorCode === AttachmentStoreErrorCode.ContentNotFound) {
      return null
    }
    throw content
  }
  return content
}

/**
 * Return a stream of the zip archive with the given page and media.  Read the
 * media content one stream at a time to avoid holding many open resources at
 * once.  Skip media content that is missing or unreadable.  Destroying the
 * returned stream aborts the archive and destroys the media stream in
 * progress.
 */
function streamArchive(observationId: string, page: string, media: ArchiveMedia[], log: Logger): Readable {
  const bytes = new PassThrough()
  const archive = archiver('zip')
  let aborted = false
  let sourceInProgress: Readable | null = null
  const abort = (): void => {
    aborted = true
    sourceInProgress?.destroy()
  }
  bytes.on('close', () => {
    if (!bytes.readableEnded) {
      abort()
      archive.abort()
    }
  })
  archive.on('warning', err => {
    log.warn(`warning writing archive of observation ${observationId}`, err)
  })
  archive.on('error', err => {
    log.error(`error writing archive of observation ${observationId}`, err)
    abort()
    bytes.destroy(err)
  })
  archive.pipe(bytes)
  archive.append(page, { name: `${observationId}/index.html` })
  const appendMedia = async (item: ArchiveMedia): Promise<void> => {
    if (aborted) {
      return
    }
    let source: Readable | null
    try {
      source = await item.readContent() as Readable | null
    }
    catch (err) {
      log.error(`error reading ${item.description} content for archive of observation ${observationId}`, err)
      return
    }
    if (!source) {
      return
    }
    if (aborted) {
      source.destroy()
      return
    }
    sourceInProgress = source
    archive.append(source, { name: `${observationId}/media/${item.name}` })
    try {
      await finished(source)
    }
    catch (err) {
      log.error(`error reading ${item.description} content for archive of observation ${observationId}`, err)
    }
    finally {
      sourceInProgress = null
    }
  }
  const appendAll = async (): Promise<void> => {
    for (const item of media) {
      await appendMedia(item)
    }
    if (!aborted) {
      await archive.finalize()
    }
  }
  appendAll().catch(err => {
    log.error(`error finalizing archive of observation ${observationId}`, err)
    abort()
    bytes.destroy(err instanceof Error ? err : new Error(String(err)))
  })
  return bytes
}
