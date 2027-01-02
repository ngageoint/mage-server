import EventEmitter from 'events'
import { pipeline } from 'node:stream/promises'
import { entityNotFound, EntityNotFoundError, infrastructureError, InfrastructureError, invalidInput, InvalidInputError, MageError, PermissionDeniedError } from '../../app.api/app.api.errors'
import { AppResponse } from '../../app.api/app.api.global'
import { ExoObservation, ExoObservationMapView } from '../../app.api/observations/app.api.observations'
import * as api from '../../app.api/observations/app.api.observations'
import { Logger, NoopLogger } from '../../entities/entities.logging'
import { MageEvent } from '../../entities/events/entities.events'
import { FormFieldType } from '../../entities/events/entities.events.forms'
import { addAttachment, AttachmentContentPatchAttrs, AttachmentCreateAttrs, AttachmentNotFoundError, AttachmentPatchAttrs, AttachmentsRemovedDomainEvent, AttachmentStore, AttachmentStoreError, AttachmentStoreErrorCode, EventScopedObservationRepository, FindObservationsSpec, FindObservationsWhere, FormEntry, FormEntryId, FormFieldEntry, Observation, ObservationAttrs, ObservationDomainEventType, ObservationEmitted, ObservationFieldFilter, ObservationId, ObservationImportantFlag, ObservationRepositoryErrorCode, ObservationRepositoryForEvent, ObservationSavedDomainEvent, ObservationSearchRepository, removeAttachment, StagedAttachmentContentRef, thumbnailIndexForTargetDimension, UsersExpandedObservationAttrs, validationResultMessage, AttachmentProcessingStatus } from '../../entities/observations/entities.observations'
import { AddRecentFormFieldChoiceEntry, UserId, UserPreferenceRepository, UserRepository } from '../../entities/users/entities.users'
import { TeamRepository } from '../../entities/teams/entities.teams'
import { resolveUserIsAnyOf } from '../teams/app.impl.teams'
import { AttachmentHook } from '../../plugins.api/plugins.api.attachments'

export function ReadObservations(
  permissionService: api.ObservationPermissionService,
  obsRepoFactory: ObservationRepositoryForEvent,
  teamRepo: TeamRepository,
  observationSearchRepo: ObservationSearchRepository,
): api.ReadObservations {
  return async function readObservations<T>(req: api.ReadObservationsRequest<T>) {
    const denied = await permissionService.ensureReadObservationPermission(req.context)
    if (denied) {
      return AppResponse.error(denied)
    }
    try {
      const mapper = req.mapping || ((x: api.ExoObservation | api.ExoObservationMapView): ExoObservation | ExoObservationMapView => x)
      const search = req.search
      const event = req.context.mageEvent
      const userIsAnyOf = await resolveUserIsAnyOf(teamRepo, search.userIsAnyOf, search.teamIsAnyOf)
      const searchIds = await findSearchIds(req.context.mageEvent, search.filter, observationSearchRepo)
      const where: FindObservationsWhere = {
        ids: searchIds,
        lastModifiedAfter: search.lastModifiedAfter,
        lastModifiedBefore: search.lastModifiedBefore,
        timestampAfter: search.timestampAfter,
        timestampBefore: search.timestampBefore,
        geometryIntersects: search.geometryIntersects,
        stateIsAnyOf: search.stateIsAnyOf,
        isFlaggedImportant: search.isFlaggedImportant,
        isFavoriteOfUser: search.isFavoriteOfUser,
        hasAttachments: search.hasAttachments,
        userIsAnyOf
      }
      const findSpec: FindObservationsSpec = {
        where,
        orderBy: search.orderBy,
        paging: search.paging,
        populateUserNames: search.populateUserNames === true,
        view: search.view,
      }
      const repo = await obsRepoFactory(event.id)
      const result = await repo.find(findSpec,
        (obs: ObservationAttrs | UsersExpandedObservationAttrs) => {
          if (search.view === 'map') {
            return mapper(api.exoObservationMapViewFor(obs, event))
          }
          const expanded = obs as UsersExpandedObservationAttrs
          return mapper(api.exoObservationFor(obs, expanded.user, expanded.important?.user))
        }
      )
      switch (result.type) {
        case 'all': return AppResponse.success(result.observations)
        case 'paged': return AppResponse.success(result.page)
      }
    } catch (err) {
      return AppResponse.error(infrastructureError(err instanceof Error ? err : String(err)))
    }
  }
}

function principalIdentifier(req: api.SaveObservationRequest): string {
  const principal = req.context.requestingPrincipal() as { id?: unknown, username?: unknown } | null | undefined
  if (principal && typeof principal === 'object') {
    return String(principal.username ?? principal.id ?? 'unknown')
  }
  return 'unknown'
}

async function findSearchIds(
  event: MageEvent,
  filter: ObservationFieldFilter | undefined,
  repo: ObservationSearchRepository
): Promise<ObservationId[] | undefined> {
  if (filter) {
    return repo.findIdsByFilter(filter, event)
  }
}

export function AllocateObservationId(permissionService: api.ObservationPermissionService, obsRepoFactory: ObservationRepositoryForEvent): api.AllocateObservationId {
  return async function allocateObservationId(req: api.AllocateObservationIdRequest): ReturnType<api.AllocateObservationId> {
    const denied = await permissionService.ensureCreateObservationPermission(req.context)
    if (denied) {
      return AppResponse.error(denied)
    }
    const repo = await obsRepoFactory(req.context.mageEvent.id)
    const id = await repo.allocateObservationId()
    return AppResponse.success(id)
  }
}

export function ReadObservation(permissionService: api.ObservationPermissionService, obsRepoFactory: ObservationRepositoryForEvent, userRepo: UserRepository): api.ReadObservation {
  return async function readObservation<T>(req: api.ReadObservationRequest<T>) {
    const denied = await permissionService.ensureReadObservationPermission(req.context)
    if (denied) {
      return AppResponse.error(denied)
    }
    try {
      const mapper = req.mapping || ((x: api.ExoObservation): T => x as T)
      const repo = await obsRepoFactory(req.context.mageEvent.id)
      const observation = await repo.findById(req.observationId)
      if (!observation) {
        return AppResponse.error(entityNotFound(req.observationId, 'Observation'))
      }
      const exoObs = await exoObservationWithUsers(observation, userRepo)
      return AppResponse.success(mapper(exoObs))
    } catch (err) {
      return AppResponse.error(infrastructureError(err instanceof Error ? err : String(err)))
    }
  }
}

export function SaveObservation(permissionService: api.ObservationPermissionService, obsRepoFactory: ObservationRepositoryForEvent, userRepo: UserRepository, log: Logger = NoopLogger): api.SaveObservation {
  return async function saveObservation(req: api.SaveObservationRequest): ReturnType<api.SaveObservation> {
    const repo = await obsRepoFactory(req.context.mageEvent.id)
    const mod = req.observation
    const existingObservation = await repo.findById(mod.id)
    const denied = existingObservation ?
      await permissionService.ensureUpdateObservationPermission(req.context) :
      await permissionService.ensureCreateObservationPermission(req.context)
    if (denied) {
      return AppResponse.error(denied)
    }
    const obs = await prepareObservationMod(mod, existingObservation, req.context, repo)
    if (obs instanceof MageError) {
      return AppResponse.error(obs)
    }
    const saved = await repo.save(obs)
    if (saved instanceof Observation) {
      if (!existingObservation) {
        log.info(`${principalIdentifier(req)} added observation: ${saved.id}`)
      }
      const exoObs = await exoObservationWithUsers(saved, userRepo)
      return AppResponse.success(exoObs)
    }
    switch (saved.code) {
      case ObservationRepositoryErrorCode.InvalidObservation:
        return AppResponse.error(invalidInput(validationResultMessage(obs.validation)))
      case ObservationRepositoryErrorCode.InvalidObservationId:
        return AppResponse.error(entityNotFound(obs.id, 'ObservationId'))
    }
  }
}

export function AddObservationFavorite(permissionService: api.ObservationPermissionService, obsRepoFactory: ObservationRepositoryForEvent, userRepo: UserRepository): api.AddObservationFavorite {
  return async function addObservationFavorite(req: api.ObservationFavoriteRequest): ReturnType<api.AddObservationFavorite> {
    return await updateObservationFavorite(req, permissionService, obsRepoFactory, userRepo, (repo, observationId, userId) => repo.addFavoriteUser(observationId, userId))
  }
}

export function RemoveObservationFavorite(permissionService: api.ObservationPermissionService, obsRepoFactory: ObservationRepositoryForEvent, userRepo: UserRepository): api.RemoveObservationFavorite {
  return async function removeObservationFavorite(req: api.ObservationFavoriteRequest): ReturnType<api.RemoveObservationFavorite> {
    return await updateObservationFavorite(req, permissionService, obsRepoFactory, userRepo, (repo, observationId, userId) => repo.removeFavoriteUser(observationId, userId))
  }
}

/**
 * Favorites do not modify the content of an observation, so any user who can
 * read the observation can add it to or remove it from their own favorites.
 */
async function updateObservationFavorite(
  req: api.ObservationFavoriteRequest,
  permissionService: api.ObservationPermissionService,
  obsRepoFactory: ObservationRepositoryForEvent,
  userRepo: UserRepository,
  update: (repo: EventScopedObservationRepository, observationId: ObservationId, userId: UserId) => Promise<ObservationAttrs | null>
): Promise<AppResponse<api.ExoObservation, PermissionDeniedError | EntityNotFoundError | InfrastructureError>> {
  const denied = await permissionService.ensureReadObservationPermission(req.context)
  if (denied) {
    return AppResponse.error(denied)
  }
  try {
    const repo = await obsRepoFactory(req.context.mageEvent.id)
    const updated = await update(repo, req.observationId, req.context.userId)
    if (!updated) {
      return AppResponse.error(entityNotFound(req.observationId, 'Observation'))
    }
    return AppResponse.success(await exoObservationWithUsers(updated, userRepo))
  }
  catch (err) {
    return AppResponse.error(infrastructureError(err instanceof Error ? err : String(err)))
  }
}

export function FlagObservationImportant(permissionService: api.ObservationPermissionService, obsRepoFactory: ObservationRepositoryForEvent, userRepo: UserRepository): api.FlagObservationImportant {
  return async function flagObservationImportant(req: api.FlagObservationImportantRequest): ReturnType<api.FlagObservationImportant> {
    return await updateObservationImportantFlag(req, permissionService, obsRepoFactory, userRepo, repo => {
      const importantFlag: ObservationImportantFlag = {
        userId: req.context.userId,
        timestamp: new Date(),
        description: req.description,
      }
      return repo.flagImportant(req.observationId, importantFlag)
    })
  }
}

export function UnflagObservationImportant(permissionService: api.ObservationPermissionService, obsRepoFactory: ObservationRepositoryForEvent, userRepo: UserRepository): api.UnflagObservationImportant {
  return async function unflagObservationImportant(req: api.UnflagObservationImportantRequest): ReturnType<api.UnflagObservationImportant> {
    return await updateObservationImportantFlag(req, permissionService, obsRepoFactory, userRepo, repo => repo.unflagImportant(req.observationId))
  }
}

async function updateObservationImportantFlag(
  req: api.FlagObservationImportantRequest | api.UnflagObservationImportantRequest,
  permissionService: api.ObservationPermissionService,
  obsRepoFactory: ObservationRepositoryForEvent,
  userRepo: UserRepository,
  update: (repo: EventScopedObservationRepository) => Promise<ObservationAttrs | null>
): Promise<AppResponse<api.ExoObservation, PermissionDeniedError | EntityNotFoundError | InfrastructureError>> {
  const denied = await permissionService.ensureFlagImportantPermission(req.context)
  if (denied) {
    return AppResponse.error(denied)
  }
  try {
    const repo = await obsRepoFactory(req.context.mageEvent.id)
    const updated = await update(repo)
    if (!updated) {
      return AppResponse.error(entityNotFound(req.observationId, 'Observation'))
    }
    return AppResponse.success(await exoObservationWithUsers(updated, userRepo))
  }
  catch (err) {
    return AppResponse.error(infrastructureError(err instanceof Error ? err : String(err)))
  }
}

export function AddObservationState(permissionService: api.ObservationPermissionService, obsRepoFactory: ObservationRepositoryForEvent): api.AddObservationState {
  return async function addObservationState(req: api.AddObservationStateRequest): ReturnType<api.AddObservationState> {
    try {
      const repo = await obsRepoFactory(req.context.mageEvent.id)
      const observation = await repo.findById(req.observationId)
      if (!observation) {
        return AppResponse.error(entityNotFound(req.observationId, 'Observation'))
      }
      const denied = await permissionService.ensureUpdateStatePermission(req.context, observation)
      if (denied) {
        return AppResponse.error(denied)
      }
      const added = await repo.addState(req.observationId, { name: req.stateName, userId: req.context.userId })
      if (!added) {
        return AppResponse.error(entityNotFound(req.observationId, 'Observation'))
      }
      return AppResponse.success({ state: added.observation.states[0], stateAdded: added.stateAdded })
    }
    catch (err) {
      return AppResponse.error(infrastructureError(err instanceof Error ? err : String(err)))
    }
  }
}

/**
 * Map the given observation to its external view, populating the creator and
 * important flagger users from the user repository.
 */
export async function exoObservationWithUsers(observation: ObservationAttrs, userRepo: UserRepository): Promise<api.ExoObservation> {
  const userIds = { creator: observation.userId, importantFlagger: observation.important?.userId }
  const userIdsLookup = Object.values(userIds).filter(x => !!x) as UserId[]
  const usersFound = userIdsLookup.length ? await userRepo.findAllByIds(userIdsLookup) : {}
  return api.exoObservationFor(observation, usersFound[userIds.creator || ''] ?? undefined, usersFound[userIds.importantFlagger || ''] ?? undefined)
}

export function StoreAttachmentContent(permissionService: api.ObservationPermissionService, obsRepoFactory: ObservationRepositoryForEvent, attachmentStore: AttachmentStore, attachmentHooks: AttachmentHook[]): api.StoreAttachmentContent {
  return async function storeAttachmentContent(req: api.StoreAttachmentContentRequest): ReturnType<api.StoreAttachmentContent> {
    const obsRepo = await obsRepoFactory(req.context.mageEvent.id)
    const obsBefore = await obsRepo.findById(req.observationId)
    if (!obsBefore) {
      return AppResponse.error(entityNotFound(req.observationId, 'Observation'))
    }
    const attachmentBefore = obsBefore.attachmentFor(req.attachmentId)
    if (!attachmentBefore) {
      return AppResponse.error(entityNotFound(req.attachmentId, 'Attachment'))
    }
    const content = req.content
    if (content.mediaType !== attachmentBefore.contentType) {
      const errorMessage = `attachment upload error - uploaded media type ${content.mediaType} must match attachment ${attachmentBefore.contentType}`
      return AppResponse.error(invalidInput(errorMessage))
    }
    const denied = await permissionService.ensureStoreAttachmentContentPermission(req.context, obsBefore, attachmentBefore.id)
    if (denied) {
      return AppResponse.error(denied)
    }
    let attachmentPatch: AttachmentContentPatchAttrs | AttachmentPatchAttrs | AttachmentStoreError | null
    if (attachmentHooks.length === 0) {
      /*
      No attachment-processing hooks are registered (e.g. no ClamAV or other
      plugin enabled) - keep the original, direct-to-final-storage behavior
      unchanged, so installations that never asked for attachment processing
      see no staging latency at all.
      */
      attachmentPatch = await attachmentStore.saveContent(req.content.bytes, attachmentBefore.id, obsBefore)
    }
    else if (req.content.bytes instanceof StagedAttachmentContentRef) {
      /*
      The incoming content is already a reference to previously-staged
      content (not a fresh stream) - nothing to write here, just record its
      existing id so the background job can find it later.
      */
      attachmentPatch = { processingStatus: AttachmentProcessingStatus.Pending, stagedContentId: req.content.bytes.id }
    }
    else {
      /*
      Hooks are registered and this is a fresh stream - stage the upload
      instead of finalizing it immediately. A later, separate attachment-
      processing job runs the registered hooks against the staged content
      and only then finalizes (saveContent with a StagedAttachmentContentRef)
      or rejects it.
      */
      const staged = await attachmentStore.stagePendingContent()
      try {
        await pipeline(req.content.bytes, staged.tempLocation)
        attachmentPatch = { processingStatus: AttachmentProcessingStatus.Pending, stagedContentId: staged.id }
      }
      catch (err) {
        const message = `error staging attachment content for attachment ${attachmentBefore.id} on observation ${obsBefore.id}`
        console.error(message, err)
        attachmentPatch = new AttachmentStoreError(AttachmentStoreErrorCode.StorageError, `${message}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    if (attachmentPatch instanceof AttachmentStoreError) {
      if (attachmentPatch.errorCode === AttachmentStoreErrorCode.StorageError) {
        return AppResponse.error(infrastructureError(attachmentPatch))
      }
      return AppResponse.error(invalidInput(attachmentPatch.message))
    }
    if (attachmentPatch === null) {
      return AppResponse.success(api.exoObservationFor(obsBefore))
    }
    const obsAfterSave = await obsRepo.patchAttachment(obsBefore, attachmentBefore.id, attachmentPatch)
    if (obsAfterSave instanceof Observation) {
      return AppResponse.success(api.exoObservationFor(obsAfterSave))
    }
    if (obsAfterSave instanceof AttachmentNotFoundError) {
      // should not happen, except if the observation was updated by another client ¯\_(ツ)_/¯
      return AppResponse.error(invalidInput(obsAfterSave.message))
    }
    // the observation was deleted by another client ¯\_(ツ)_/¯
    return AppResponse.error(entityNotFound(obsBefore.id, 'Observation'))
  }
}

export function ReadAttachmentContent(permissionService: api.ObservationPermissionService, obsRepoFactory: ObservationRepositoryForEvent, attachmentStore: AttachmentStore): api.ReadAttachmentContent {
  return async function readAttachmentContent(req: api.ReadAttachmentContentRequest): ReturnType<api.ReadAttachmentContent> {
    const denied = await permissionService.ensureReadObservationPermission(req.context)
    if (denied) {
      return AppResponse.error(denied)
    }
    const repo = await obsRepoFactory(req.context.mageEvent.id)
    const obs = await repo.findById(req.observationId)
    if (!obs) {
      return AppResponse.error(entityNotFound(req.observationId, 'Observation'))
    }
    const attachment = await obs.attachmentFor(req.attachmentId)
    if (!attachment) {
      return AppResponse.error(entityNotFound(req.attachmentId, 'Attachment'))
    }
    const contentRange = typeof req.contentRange?.start === 'number' && typeof req.contentRange.end === 'number' ?
      { start: req.contentRange.start, end: req.contentRange.end } : void (0)
    let contentStream: NodeJS.ReadableStream | null | AttachmentStoreError = null
    let exoAttachment: api.ExoAttachment = api.exoAttachmentFor(attachment)
    if (typeof req.minDimension === 'number') {
      const thumbIndex = thumbnailIndexForTargetDimension(req.minDimension, attachment)
      const thumb = attachment.thumbnails[Number(thumbIndex)]
      if (thumb) {
        contentStream = await attachmentStore.readThumbnailContent(thumb.minDimension, attachment.id, obs)
        exoAttachment = api.exoAttachmentForThumbnail(thumbIndex!, attachment)
      }
      if (!contentStream) {
        contentStream = await attachmentStore.readContent(attachment.id, obs)
        exoAttachment = api.exoAttachmentFor(attachment)
      }
    }
    else {
      contentStream = await attachmentStore.readContent(attachment.id, obs, contentRange)
    }
    if (!contentStream) {
      return AppResponse.error(entityNotFound(req.attachmentId, 'AttachmentContent'))
    }
    if (contentStream instanceof AttachmentStoreError) {
      return AppResponse.error(infrastructureError(contentStream.message))
    }
    return AppResponse.success({
      attachment: exoAttachment,
      bytes: contentStream,
      bytesRange: typeof req.minDimension === 'number' ? void (0) : contentRange
    })
  }
}

export function registerDeleteRemovedAttachmentsHandler(domainEvents: EventEmitter, attachmentStore: AttachmentStore, log: Logger = NoopLogger): void {
  domainEvents.on(ObservationDomainEventType.AttachmentsRemoved, (e: ObservationEmitted<AttachmentsRemovedDomainEvent>) => {
    setTimeout(async () => {
      const attachments = e.removedAttachments
      for (const att of attachments) {
        log.info(`deleting removed attachment content ${att.id} from observation ${e.observation.id}`)
        attachmentStore.deleteContent(att, e.observation).catch(err => {
          log.error(`error deleting content of attachment ${att.id} on observation ${e.observation.id}:`, err)
        })
      }
    })
  })
}

/**
 * This re-scans and re-records every current dropdown/multiselect value on
 * the observation each time `ObservationSaved` fires, rather than only
 * fields that actually changed in this save.  Diffing would mean threading
 * the prior field values through the event; recomputing from the saved
 * observation is simpler and, since writes are idempotent, harmless -- just
 * some wasted work on saves that didn't touch a dropdown.
 */
export function registerRecordRecentFormFieldChoicesHandler(domainEvents: EventEmitter, userPreferenceRepository: UserPreferenceRepository, log: Logger = NoopLogger): void {
  domainEvents.on(ObservationDomainEventType.ObservationSaved, (e: ObservationEmitted<ObservationSavedDomainEvent>) => {
    const userId = e.userId
    if (!userId) {
      return
    }
    setTimeout(async () => {
      const observation = e.observation
      const entries: AddRecentFormFieldChoiceEntry[] = observation.formEntries.flatMap((formEntry) => {
        const formFields = observation.mageEvent.activeFieldsForForm(formEntry.formId) || []
        return formFields
          .filter((field) => field.type === FormFieldType.Dropdown || field.type === FormFieldType.MultiSelectDropdown)
          .filter((field) => field.maxRecent && field.maxRecent > 0)
          .flatMap((field) => {
            const value = formEntry[field.name]
            const choices = Array.isArray(value) ? value : [value]
            return choices
              .filter((choice) => choice != null && choice !== '')
              .map((choice) => ({
                eventId: observation.eventId,
                formId: formEntry.formId,
                fieldName: field.name,
                choice: String(choice),
                recentChoicesLimit: field.maxRecent
              }))
          })
      })

      if (entries.length) {
        try {
          await userPreferenceRepository.addRecentFormFieldChoices(userId, entries)
        } catch (err) {
          log.error(`error recording recent form field choices on observation ${observation.id}:`, err)
        }
      }
    })
  })
}

/**
 * TODO:
 * Much of this logic to resolve added and removed form entries and
 * attachments should move to {@link Observation.assignTo()} so that method can
 * generate appropriate domain events, but that will require some API changes
 * in the entity layer, i.e., some alternative to the pre-generated ID
 * requirements for new form entries and attachments.  That could be soemthing
 * like generating pending identifiers that are easily distinguished from
 * persistence layer identifiers; maybe a `PendingId` class or `Id` class with
 * an `isPending` property.  That should be reasonable to implement, but no
 * time now, as usual.
 */
async function prepareObservationMod(mod: api.ExoObservationMod, observationToUpdate: Observation | null, context: api.ObservationRequestContext, repo: EventScopedObservationRepository): Promise<Observation | InvalidInputError> {
  const event = context.mageEvent
  const modAttrs = baseObservationAttrsForMod(mod, observationToUpdate, context)
  // first get new form entry ids so new attachments have a proper id to reference
  const [removedFormEntries, newFormEntries] = mod.properties.forms.reduce(([removed, added], entryMod) => {
    if (entryMod.id && observationToUpdate?.formEntryForId(entryMod.id)) {
      removed.delete(entryMod.id)
    }
    else {
      added.push(entryMod)
    }
    return [removed, added]
  }, [new Map(observationToUpdate?.formEntries.map(x => [x.id, x]) || []), [] as api.ExoFormEntryMod[]])
  const newFormEntryIds = newFormEntries.length ? await repo.nextFormEntryIds(newFormEntries.length) : []
  newFormEntries.forEach(x => x.id = newFormEntryIds.shift())
  const attachmentExtraction = extractAttachmentModsFromFormEntries(mod, event)
  modAttrs.properties.forms = attachmentExtraction.formEntries
  const attachmentMods = attachmentExtraction.attachmentMods
  const addCount = attachmentMods.reduce((count, x) => x.action === api.AttachmentModAction.Add ? count + 1 : count, 0)
  const attachmentIds = addCount ? await repo.nextAttachmentIds(addCount) : []
  const afterRemovedFormEntryAttachments = observationToUpdate?.attachments.reduce((obs, attachment) => {
    if (removedFormEntries.has(attachment.observationFormId)) {
      return removeAttachment(obs, attachment.id) as Observation
    }
    return obs
  }, observationToUpdate)
  if (afterRemovedFormEntryAttachments) {
    modAttrs.attachments = afterRemovedFormEntryAttachments.attachments
  }
  const beforeFormEntriesRemoved = afterRemovedFormEntryAttachments || Observation.evaluate(modAttrs, event)
  const afterFormEntriesRemoved = Observation.assignTo(beforeFormEntriesRemoved, modAttrs, context.userId) as Observation
  const afterAttachmentMods = attachmentMods.reduce<Observation | InvalidInputError>((obs, attachmentMod) => {
    if (obs instanceof MageError) {
      return obs
    }
    let mod;
    if (attachmentMod.action === api.AttachmentModAction.Add) {
      mod = addAttachment(obs, attachmentIds.shift() as string, attachmentMod.fieldName, attachmentMod.formEntryId, attachmentCreateAttrsForMod(attachmentMod))
    } else if (attachmentMod.action === api.AttachmentModAction.Delete) {
      mod = removeAttachment(obs, attachmentMod.id)
    } else {
      return invalidInput(`invalid attachment action: ${attachmentMod.action}`)
    }
    if (mod instanceof Observation) {
      return mod
    }
    const message = `error adding attachment on observation ${obs.id}`
    return invalidInput(`${message}: ${String(mod)}`)
  }, afterFormEntriesRemoved)
  return afterAttachmentMods
}

/**
 * Return obsevation attributes for the given mod based on the optional
 * existing observation.  The result will not include form entries and
 * attachments, which require separate processing to resolve IDs and actions.
 * @param mod the modifications from an external client
 * @param observationToUpdate the observation to update, or null if none exists
 */
function baseObservationAttrsForMod(mod: api.ExoObservationMod, observationToUpdate: Observation | null, context: api.ObservationRequestContext): ObservationAttrs {
  const attrs: ObservationAttrs = {
    id: mod.id,
    eventId: context.mageEvent.id,
    userId: observationToUpdate ? observationToUpdate.userId : context.userId,
    deviceId: observationToUpdate ? observationToUpdate.deviceId : context.deviceId,
    createdAt: observationToUpdate ? observationToUpdate.createdAt : new Date(),
    lastModified: new Date(),
    geometry: mod.geometry,
    type: 'Feature',
    states: observationToUpdate ? observationToUpdate.states : [],
    bbox: mod.bbox || observationToUpdate?.bbox,
    favoriteUserIds: observationToUpdate?.favoriteUserIds || [],
    important: observationToUpdate?.important,
    properties: {
      // TODO: should timestamp be optional on the mod object?
      timestamp: mod.properties.timestamp,
      forms: []
    },
    attachments: []
  }
  assignFirstDefined('accuracy', attrs.properties, mod.properties, observationToUpdate?.properties)
  assignFirstDefined('delta', attrs.properties, mod.properties, observationToUpdate?.properties)
  assignFirstDefined('provider', attrs.properties, mod.properties, observationToUpdate?.properties)
  return attrs
}

function assignFirstDefined<T>(key: keyof T, target: T, ...sources: (T | undefined)[]): T {
  const source = sources.find(source => source && source[key] !== undefined)
  if (source) {
    target[key] = source[key]
  }
  return target
}

type QualifiedAttachmentMod = api.ExoAttachmentMod & { fieldName: string, formEntryId: FormEntryId }

function extractAttachmentModsFromFormEntries(mod: api.ExoObservationMod, event: MageEvent): { formEntries: FormEntry[], attachmentMods: QualifiedAttachmentMod[] } {
  const allAttachmentMods = [] as QualifiedAttachmentMod[]
  const formEntries = mod.properties.forms.map(formEntryMod => {
    const form = event.formFor(formEntryMod.formId)
    if (!form) {
      /*
      TODO: is this ok? the observation will not be valid and will not save
      because of the invalid form reference anyway, and this should never
      happen, except for rogue api clients.  seems fine for now ¯\_(ツ)_/¯
      */
      return { id: formEntryMod.id || '', formId: formEntryMod.formId }
    }
    const { formEntry, attachmentMods } = extractAttachmentModsFromFormEntry(formEntryMod, event)
    allAttachmentMods.push(...attachmentMods)
    return formEntry
  })
  return { formEntries, attachmentMods: allAttachmentMods }
}

/**
 * Find the attachment modification entries in the given form entry, remove
 * them from the form entry.  Return the resulting form entry and the
 * extracted attachment mods.
 */
function extractAttachmentModsFromFormEntry(formEntryMod: api.ExoFormEntryMod, event: MageEvent): { formEntry: FormEntry, attachmentMods: QualifiedAttachmentMod[] } {
  const attachmentMods = [] as QualifiedAttachmentMod[]
  const { id, formId, ...fieldEntries } = formEntryMod as Required<api.ExoFormEntryMod>
  const formEntry = Object.entries(fieldEntries).reduce((formEntry, [fieldName, fieldEntry]) => {
    const field = event.formFieldFor(fieldName, formId)
    if (field?.type === FormFieldType.Attachment) {
      const attachmentModEntry = (fieldEntry || []) as api.ExoAttachmentMod[]
      attachmentModEntry.forEach(x => void (x.action && attachmentMods.push({ ...x, formEntryId: formEntry.id, fieldName })))
    }
    else {
      // let it be invalid
      formEntry[fieldName] = fieldEntry as FormFieldEntry
    }
    return formEntry
  }, { id, formId } as FormEntry)
  return { formEntry, attachmentMods }
}

function attachmentCreateAttrsForMod(mod: api.ExoAttachmentMod): AttachmentCreateAttrs {
  return {
    contentType: mod.contentType,
    name: mod.name,
    size: mod.size,
    width: mod.width,
    height: mod.height,
    oriented: mod.oriented || false,
    thumbnails: [],
  }
}
