import { EntityNotFoundError, InfrastructureError, InvalidInputError, PermissionDeniedError } from '../app.api.errors'
import { AppRequest, AppResponse } from '../app.api.global'
import { EventRequestContext } from '../events/app.api.events'
import { Attachment, AttachmentId, Condition, copyObservationAttrs, FindObservationsSort, FindObservationsView, FormEntry, FormFieldEntry, Observation, ObservationAttrs, ObservationFeatureProperties, ObservationFieldFilter, ObservationId, ObservationImportantFlag, ObservationState, ObservationStateName, ObservationStyle, ObservationUserExpanded, styleForObservation, StagedAttachmentContentRef, Thumbnail, thumbnailIndexForTargetDimension } from '../../entities/observations/entities.observations'
import { Readable } from 'node:stream'
import { User, UserId } from '../../entities/users/entities.users'
import { TeamId } from '../../entities/teams/entities.teams'
import { PageOf, PagingParameters } from '../../entities/entities.global'
import { MageEvent } from '../../entities/events/entities.events'



export interface ObservationRequestContext<Principal = unknown> extends EventRequestContext<Principal> {
  /**
   * TODO: This is obviously redundant with respect to `requestingPrincipal()`,
   * but that is in a transitional phase because that returns a Mongoose
   * `UserDocument` instead of a `User` entity.  `requestPrincipal()` should
   * probably be a user-device pair, eventually.
   */
  userId: UserId
  deviceId: string
}
export interface ObservationRequest<Principal = unknown> extends AppRequest<Principal, ObservationRequestContext<Principal>> { }

export interface ObservationSearch {
  lastModifiedAfter?: Date
  lastModifiedBefore?: Date
  timestampAfter?: Date
  timestampBefore?: Date
  geometryIntersects?: [number, number, number, number]
  stateIsAnyOf?: ObservationState['name'][]
  isFlaggedImportant?: boolean
  isFavoriteOfUser?: UserId
  hasAttachments?: boolean
  userIsAnyOf?: UserId[]
  teamIsAnyOf?: TeamId[]
  filter?: ObservationFieldFilter
  orderBy?: FindObservationsSort
  paging?: PagingParameters
  populateUserNames?: boolean
  view?: FindObservationsView
}

export interface ReadObservationsRequest<T = ExoObservation | ExoObservationMapView> extends ObservationRequest {
  search: ObservationSearch
  mapping?: (x: ExoObservation | ExoObservationMapView) => T
}

export interface ReadObservations {
  <T>(req: ReadObservationsRequest<T>): Promise<AppResponse<T[] | PageOf<T>, PermissionDeniedError | InvalidInputError | InfrastructureError>>
}

export interface ReadObservationRequest<T = ExoObservation> extends ObservationRequest {
  observationId: ObservationId
  mapping?: (x: ExoObservation) => T
}

export interface ReadObservation {
  <T>(req: ReadObservationRequest<T>): Promise<AppResponse<T, PermissionDeniedError | EntityNotFoundError | InfrastructureError>>
}

export interface AllocateObservationId {
  (req: AllocateObservationIdRequest): Promise<AppResponse<ObservationId, PermissionDeniedError>>
}
export interface AllocateObservationIdRequest extends ObservationRequest { }

export interface SaveObservation {
  (req: SaveObservationRequest): Promise<AppResponse<ExoObservation, PermissionDeniedError | EntityNotFoundError | InvalidInputError>>
}
export interface SaveObservationRequest extends ObservationRequest {
  observation: ExoObservationMod
}

export interface ObservationFavoriteRequest extends ObservationRequest {
  observationId: ObservationId
}

/**
 * Mark the observation as a favorite of the requesting user.
 */
export interface AddObservationFavorite {
  (req: ObservationFavoriteRequest): Promise<AppResponse<ExoObservation, PermissionDeniedError | EntityNotFoundError | InfrastructureError>>
}

/**
 * Remove the observation from the requesting user's favorites.
 */
export interface RemoveObservationFavorite {
  (req: ObservationFavoriteRequest): Promise<AppResponse<ExoObservation, PermissionDeniedError | EntityNotFoundError | InfrastructureError>>
}

export interface FlagObservationImportantRequest extends ObservationRequest {
  observationId: ObservationId
  description?: string | undefined
}

/**
 * Flag the observation as important on behalf of the requesting user, with an
 * optional description, replacing any existing important flag.
 */
export interface FlagObservationImportant {
  (req: FlagObservationImportantRequest): Promise<AppResponse<ExoObservation, PermissionDeniedError | EntityNotFoundError | InfrastructureError>>
}

export interface UnflagObservationImportantRequest extends ObservationRequest {
  observationId: ObservationId
}

/**
 * Remove the observation's important flag.
 */
export interface UnflagObservationImportant {
  (req: UnflagObservationImportantRequest): Promise<AppResponse<ExoObservation, PermissionDeniedError | EntityNotFoundError | InfrastructureError>>
}

export interface AddObservationStateRequest extends ObservationRequest {
  observationId: ObservationId
  stateName: ObservationStateName
}

export interface AddObservationStateResult {
  /**
   * The observation's current state after the operation
   */
  state: ObservationState
  /**
   * False if the observation's current state already had the requested name,
   * so the observation remains unchanged
   */
  stateAdded: boolean
}

/**
 * Make the state with the given name the observation's current state on behalf
 * of the requesting user.  Archiving an observation is how clients delete an
 * observation.  If the observation's current state already has the given name,
 * leave the observation unchanged and return the current state.
 */
export interface AddObservationState {
  (req: AddObservationStateRequest): Promise<AppResponse<AddObservationStateResult, PermissionDeniedError | EntityNotFoundError | InfrastructureError>>
}

export interface ReadObservationArchiveRequest extends ObservationRequest {
  observationId: ObservationId
}

/**
 * An observation archive is a self-contained, offline package of an observation.
 * The archive is a zip file with an HTML page, `<observation_id>/index.html`,
 * that displays the observation, alongside the observation's icon and attachment
 * content in `<observation_id>/media/`.
 */
export interface ExoObservationArchive {
  /**
   * The suggested file name of the archive
   */
  fileName: string
  mediaType: 'application/zip'
  /**
   * Provide the archive's bytes as a lazy stream.
   * The client is responsible to consume or destroy the stream.  Destroying
   * the stream aborts building the archive and releases its resources.
   */
  bytes: Readable
}

/**
 * Export the observation as a self-contained {@link ExoObservationArchive | archive}.
 * Reading the archive requires the same permission as
 * {@link ReadObservation | reading} the observation.  The archive omits media
 * content that is missing or unreadable, so one broken attachment does not
 * prevent exporting the rest of the observation.
 */
export interface ReadObservationArchive {
  (req: ReadObservationArchiveRequest): Promise<AppResponse<ExoObservationArchive, PermissionDeniedError | EntityNotFoundError | InfrastructureError>>
}

export interface StoreAttachmentContent {
  (req: StoreAttachmentContentRequest): Promise<AppResponse<ExoObservation, PermissionDeniedError | EntityNotFoundError | InvalidInputError | InfrastructureError>>
}
export interface StoreAttachmentContentRequest extends ObservationRequest {
  observationId: ObservationId
  attachmentId: AttachmentId
  content: ExoIncomingAttachmentContent
}

export interface ReadAttachmentContent {
  (req: ReadAttachmentContentRequest): Promise<AppResponse<ExoAttachmentContent, PermissionDeniedError | EntityNotFoundError | InfrastructureError>>
}
export interface ReadAttachmentContentRequest extends ObservationRequest {
  observationId: ObservationId
  attachmentId: AttachmentId
  minDimension?: number
  contentRange?: { start: number, end: number }
}

/**
 * ExoObservation refers to the view of observations that app clients receive
 * and send, the exo- prefix indicating the outermost, client-facing layer of
 * the application.
 */
export type ExoObservation = Omit<ObservationAttrs, 'attachments' | 'important' | 'states'> & {
  user?: ExoObservationUserLite
  important?: ExoObservationImportantFlag
  state?: ObservationState
  attachments: ExoAttachment[]
}

export type ExoObservationMapView = Pick<ObservationAttrs, 'id' | 'type' | 'geometry'> & {
  properties: Pick<ObservationAttrs, 'eventId' | 'lastModified'> & Pick<ObservationFeatureProperties, 'accuracy'> & {
    state?: ObservationStateName
    style: ObservationStyle
  }
}

export type ExoAttachment = Omit<Attachment, 'thumbnails' | 'contentLocator' | 'processingHook' | 'stagedContentId' | 'processingRetryCount'> & {
  contentStored: boolean
}

export interface ExoObservationImportantFlag extends ObservationImportantFlag {
  user?: ExoObservationUserLite
}

export type ExoObservationUserLite = Pick<User, 'id' | 'displayName'>

/**
 * `ExoObservationMod` defines the structure of an observation update object
 * that the application layer receives from the adapter layer, most commonly
 * the web layer.
 */
export type ExoObservationMod = Omit<ExoObservation, 'attachments' | 'createdAt' | 'deviceId' | 'eventId' | 'favoriteUserIds' | 'important' | 'lastModified' | 'properties' | 'state' | 'user' | 'userId'> & {
  properties: ExoObservationPropertiesMod
}

export type ExoObservationPropertiesMod = Omit<ObservationFeatureProperties, 'forms'> & {
  forms: ExoFormEntryMod[]
}

export type ExoFormEntryMod =
  & Partial<Pick<FormEntry, 'id'>>
  & Pick<FormEntry, 'formId'>
  & { [formFieldName: string]: FormFieldEntry | ExoAttachmentMod[] | undefined }

export type ExoAttachmentMod = Partial<ExoAttachment> & {
  /**
   * TODO: Ignore attachment mods without an action?
   */
  action?: AttachmentModAction
  id?: any
}

export enum AttachmentModAction {
  Add = 'add',
  Delete = 'delete',
}

export interface ExoIncomingAttachmentContent {
  bytes: StagedAttachmentContentRef | NodeJS.ReadableStream
  name: string
  mediaType: string
}

export interface ExoAttachmentContent {
  attachment: ExoAttachment
  bytes: NodeJS.ReadableStream
  bytesRange?: { start: number, end: number }
}

export function exoObservationFor(
  from: ObservationAttrs,
  user?: ObservationUserExpanded | undefined,
  importantFlagger?: ObservationUserExpanded | undefined
): ExoObservation {
  const { states, ...attrs } = copyObservationAttrs(from)
  const attachments = attrs.attachments.map(x => exoAttachmentFor(x))
  return {
    ...attrs,
    attachments,
    state: states ? states[0] : void (0),
    user: from.userId === user?.id ? exoObservationUserLiteFor(user) : void (0),
    important: from.important ? {
      ...from.important,
      user: from.important.userId === importantFlagger?.id ? exoObservationUserLiteFor(importantFlagger) : void (0)
    } : void (0)
  }
}

export function exoObservationMapViewFor(from: ObservationAttrs, event: MageEvent): ExoObservationMapView {
  return {
    id: from.id,
    type: from.type,
    geometry: from.geometry,
    properties: {
      eventId: from.eventId,
      lastModified: from.lastModified,
      state: from.states[0]?.name,
      accuracy: from.properties.accuracy,
      style: styleForObservation(from, event)
    }
  }
}

export function exoAttachmentFor(from: Attachment): ExoAttachment {
  const { thumbnails, contentLocator, processingHook, stagedContentId, processingRetryCount, ...exo } = from
  return { ...exo, contentStored: !!contentLocator }
}

export function exoAttachmentForThumbnail(replacementThumbnailIndex: number, base: Attachment): ExoAttachment {
  const exoBase = exoAttachmentFor(base)
  const thumbnails = base.thumbnails
  const replacementThumb = thumbnails[replacementThumbnailIndex] || ({} as Partial<Thumbnail>)
  return {
    ...exoBase,
    contentType: replacementThumb.contentType,
    size: replacementThumb.size,
    width: replacementThumb.width,
    height: replacementThumb.height,
  }
}

export function exoAttachmentForThumbnailDimension(targetDimension: number, attachment: Attachment): ExoAttachment {
  const thumbPos = thumbnailIndexForTargetDimension(targetDimension, attachment)
  if (typeof thumbPos === 'number') {
    return exoAttachmentForThumbnail(thumbPos, attachment)
  }
  return exoAttachmentFor(attachment)
}

export function exoObservationUserLiteFor(from: ObservationUserExpanded | null | undefined): ExoObservationUserLite | undefined {
  return from ? { id: from.id, displayName: from.displayName } : void (0)
}

export function domainObservationFor(from: ExoObservation): ObservationAttrs {
  return {
    ...from,
    states: [],
    attachments: from.attachments.map(domainAttachmentFor)
  }
}

export function domainAttachmentFor(from: ExoAttachment): Attachment {
  return {
    ...from,
    thumbnails: []
  }
}

export interface ObservationPermissionService {
  /**
   * Create permission applies when {@link AllocateObservationId | allocating}
   * new observation IDs, as well as saving a new observation.
   */
  ensureCreateObservationPermission(context: ObservationRequestContext): Promise<null | PermissionDeniedError>
  /**
   * Update permission applies when updating an existing observation.
   */
  ensureUpdateObservationPermission(context: ObservationRequestContext): Promise<null | PermissionDeniedError>
  ensureStoreAttachmentContentPermission(context: ObservationRequestContext, observation: Observation, attachmentId: AttachmentId): Promise<null | PermissionDeniedError>
  /**
   * Read permission applies when reading observations, as well as when
   * adding or removing an observation from the requesting user's favorites,
   * because favorites do not modify the observation's content.
   */
  ensureReadObservationPermission(context: ObservationRequestContext): Promise<null | PermissionDeniedError>
  /**
   * Flag important permission applies when setting or removing the important
   * flag on an observation.
   */
  ensureFlagImportantPermission(context: ObservationRequestContext): Promise<null | PermissionDeniedError>
  /**
   * Update state permission applies when changing the state of the given
   * observation, e.g., archiving the observation.
   */
  ensureUpdateStatePermission(context: ObservationRequestContext, observation: ObservationAttrs): Promise<null | PermissionDeniedError>
}

export function parseConditionFilter(condition: any): Condition | undefined {
  const binaryOperators = new Set(['=', '!=', '>', '>=', '<', '<=', 'LIKE'])
  const arrayOperators = new Set(['IN', 'NOT IN'])
  const nullOperators = new Set(['IS NULL', 'IS NOT NULL'])

  if (typeof condition !== 'object' || condition === null) {
    return undefined
  }

  if (Array.isArray(condition.and)) {
    const conditions = condition.and.map(parseConditionFilter)
    if (conditions.some((c: Condition | undefined) => c === undefined)) return undefined
    return { and: conditions }
  }

  if (Array.isArray(condition.or)) {
    const conditions = condition.or.map(parseConditionFilter)
    if (conditions.some((c: Condition | undefined) => c === undefined)) return undefined
    return { or: conditions }
  }

  if (typeof condition.formId !== 'number' || typeof condition.field !== 'string' || typeof condition.operator !== 'string') {
    return undefined
  }

  const { formId, field } = condition

  if (nullOperators.has(condition.operator)) {
    return { formId, field, operator: condition.operator }
  }

  if (condition.operator === 'BETWEEN') {
    if (!Array.isArray(condition.value) || condition.value.length !== 2) return undefined
    const [a, b] = condition.value
    if (!['string', 'number'].includes(typeof a) || !['string', 'number'].includes(typeof b)) return undefined
    return { formId, field, operator: 'BETWEEN', value: [a, b] }
  }

  if (arrayOperators.has(condition.operator)) {
    if (!Array.isArray(condition.value) || condition.value.some((v: any) => !['string', 'number', 'boolean'].includes(typeof v))) return undefined
    return { formId, field, operator: condition.operator, value: condition.value }
  }

  if (binaryOperators.has(condition.operator)) {
    if (!['string', 'number', 'boolean'].includes(typeof condition.value)) return undefined
    return { formId, field, operator: condition.operator, value: condition.value }
  }

  return undefined
}
