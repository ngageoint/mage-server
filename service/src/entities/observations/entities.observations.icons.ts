import { MageEventId } from "../events/entities.events"
import { FormId } from "../events/entities.events.forms"

export type ObservationIconId = string

export type ObservationIcon = {
  eventId: MageEventId,
  formId: FormId,
  primary?: string,
  variant?: string,
  contentLocator: string
}

/**
 * TODO: This seems to belong more in the events context than observations, as the event and
 * its form definitions determine icon selection.
 */
export interface ObservationIconRepository {
  getIcon(
    eventId: MageEventId,
    formId?: FormId | null,
    primary?: string | null,
    secondary?: string | null
  ): Promise<ObservationIcon | null>

  getIcons(eventId: MageEventId): Promise<ObservationIcon[]>

  /**
   * Find the icon that best matches the given icon specification, falling
   * back to less specific icons when no icon exists for the exact
   * specification.  A form ID of `null` or `undefined` matches only the
   * event's default icon.  Likewise, a primary value of `null` or `undefined`
   * matches only the form's default icon, and a variant value of `null` or
   * `undefined` matches only the primary value's default icon.  If the variant
   * is numeric, match the icon with the greatest numeric variant less than or
   * equal to the given variant.  This is the matching logic that clients rely
   * on to resolve icons from an {@link ObservationIconRef}.
   */
  findBestMatch(
    eventId: MageEventId,
    formId?: FormId | null,
    primary?: string | null,
    variant?: string | number | null
  ): Promise<ObservationIcon | null>
}

export interface ObservationIconContentStore {
  readContent(icon: ObservationIcon): Promise<NodeJS.ReadableStream | null | ObservationIconStoreError>
}

export class ObservationIconStoreError extends Error {
  constructor(readonly errorCode: ObservationIconStoreErrorCode, message?: string) {
    super(message)
    this.name = errorCode
  }
}

export enum ObservationIconStoreErrorCode {
  /**
   * The content for the given attachment ID was not found in the attachment
   * store.
   */
  ContentNotFound = 'ObservationIconStoreError.ContentNotFound',
  /**
   * The underlying storage system, e.g. file system, raised an error during
   * some I/O operation.
   */
  StorageError = 'ObservationIconStoreError.StorageError'
}
