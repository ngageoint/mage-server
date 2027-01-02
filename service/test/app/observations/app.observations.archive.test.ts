import { Arg, Substitute as Sub, SubstituteOf } from '@fluffy-spoon/substitute'
import { expect } from 'chai'
import JSZip from 'jszip'
import { PassThrough, Readable } from 'stream'
import uniqid from 'uniqid'
import { ErrEntityNotFound, ErrInfrastructure, ErrPermissionDenied, permissionDenied } from '../../../lib/app.api/app.api.errors'
import * as api from '../../../lib/app.api/observations/app.api.observations'
import { ReadObservationArchive } from '../../../lib/app.impl/observations/app.impl.observations.archive'
import { MageEvent } from '../../../lib/entities/events/entities.events'
import { FormFieldType } from '../../../lib/entities/events/entities.events.forms'
import {
  Attachment,
  AttachmentStore,
  AttachmentStoreError,
  AttachmentStoreErrorCode,
  EventScopedObservationRepository,
  Observation,
  ObservationAttrs,
  ObservationRepositoryForEvent
} from '../../../lib/entities/observations/entities.observations'
import {
  ObservationIcon,
  ObservationIconContentStore,
  ObservationIconRepository,
  ObservationIconStoreError,
  ObservationIconStoreErrorCode
} from '../../../lib/entities/observations/entities.observations.icons'
import { User, UserRepository } from '../../../lib/entities/users/entities.users'

async function readAll(bytes: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of bytes) {
    chunks.push(Buffer.from(chunk as Buffer))
  }
  return Buffer.concat(chunks)
}

function contentOf(text: string): Readable {
  return Readable.from([ Buffer.from(text) ])
}

describe('observation archive use case', function() {

  let mageEvent: MageEvent
  let obsRepo: SubstituteOf<EventScopedObservationRepository>
  let obsRepoFactory: ObservationRepositoryForEvent
  let userRepo: SubstituteOf<UserRepository>
  let permissions: SubstituteOf<api.ObservationPermissionService>
  let iconRepo: SubstituteOf<ObservationIconRepository>
  let iconStore: SubstituteOf<ObservationIconContentStore>
  let attachmentStore: SubstituteOf<AttachmentStore>
  let context: api.ObservationRequestContext
  let creator: User
  let observationAttrs: ObservationAttrs
  let readArchive: api.ReadObservationArchive
  let iconMatch: ObservationIcon | null

  function attachment(id: string, name: string | undefined, contentType = 'image/png', contentStored = true): Attachment {
    const contentLocator = contentStored ? `content/${id}` : undefined
    return { id, observationFormId: 'entry1', fieldName: 'photos', name, contentType, oriented: false, thumbnails: [], contentLocator }
  }

  async function archiveFor(attrs: ObservationAttrs): Promise<{ observation: Observation, archive: api.ExoObservationArchive }> {
    const observation = Observation.evaluate(attrs, mageEvent)
    expect(observation.validation.hasErrors, String(observation.validation)).to.be.false
    obsRepo.findById(observation.id).resolves(observation)
    const res = await readArchive({ context, observationId: observation.id })
    expect(res.error).to.be.null
    return { observation, archive: res.success! }
  }

  async function unzip(archive: api.ExoObservationArchive): Promise<JSZip> {
    return await JSZip.loadAsync(await readAll(archive.bytes))
  }

  function fileEntryNames(zip: JSZip): string[] {
    return Object.values(zip.files).filter(x => !x.dir).map(x => x.name)
  }

  beforeEach(function() {
    mageEvent = new MageEvent({
      id: Date.now(),
      name: 'Archive Event </script>',
      acl: {},
      feedIds: [],
      layerIds: [],
      style: { fill: '#abcdef' },
      forms: [
        {
          id: 1,
          name: 'Vehicles',
          archived: false,
          color: '#123456',
          primaryField: 'type',
          variantField: 'color',
          fields: [
            { id: 1, name: 'type', title: 'Vehicle Type', type: FormFieldType.Dropdown, required: false, choices: [ { id: 1, title: 'truck', value: 1 } ] },
            { id: 2, name: 'color', title: 'Vehicle Color', type: FormFieldType.Dropdown, required: false, choices: [ { id: 1, title: 'red', value: 1 } ] },
            { id: 3, name: 'notes', title: 'Notes', type: FormFieldType.TextArea, required: false },
            { id: 4, name: 'photos', title: 'Photos', type: FormFieldType.Attachment, required: false },
          ],
          userFields: []
        }
      ]
    })
    obsRepo = Sub.for<EventScopedObservationRepository>()
    obsRepoFactory = async () => obsRepo
    userRepo = Sub.for<UserRepository>()
    permissions = Sub.for<api.ObservationPermissionService>()
    iconRepo = Sub.for<ObservationIconRepository>()
    iconStore = Sub.for<ObservationIconContentStore>()
    attachmentStore = Sub.for<AttachmentStore>()
    context = {
      mageEvent,
      userId: uniqid(),
      deviceId: uniqid(),
      requestToken: uniqid(),
      requestingPrincipal() { return 'archive.reader' },
      locale() { return null }
    }
    creator = {
      id: uniqid(),
      active: true,
      enabled: true,
      createdAt: new Date(),
      displayName: 'Archive Creator',
      lastUpdated: new Date(),
      phones: [],
      roleId: uniqid(),
      username: 'archive.creator',
    }
    observationAttrs = {
      id: uniqid(),
      eventId: mageEvent.id,
      userId: creator.id,
      createdAt: new Date(),
      lastModified: new Date(),
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [ 12, 34 ] },
      properties: {
        timestamp: new Date('2026-01-02T03:04:05Z'),
        forms: [ { id: 'entry1', formId: 1, type: 'truck', color: 'red', notes: 'parked </script><script>alert(1)</script>' } ]
      },
      states: [],
      favoriteUserIds: [],
      attachments: []
    }
    permissions.ensureReadObservationPermission(Arg.all()).resolves(null)
    userRepo.findAllByIds(Arg.all()).resolves({ [creator.id]: creator })
    iconMatch = null
    iconRepo.findBestMatch(Arg.all()).mimicks(async () => iconMatch)
    readArchive = ReadObservationArchive(permissions, obsRepoFactory, userRepo, iconRepo, iconStore, attachmentStore)
  })

  it('fails without read permission', async function() {

    permissions = Sub.for<api.ObservationPermissionService>()
    permissions.ensureReadObservationPermission(Arg.all()).resolves(permissionDenied('read observation', 'test1'))
    readArchive = ReadObservationArchive(permissions, obsRepoFactory, userRepo, iconRepo, iconStore, attachmentStore)
    const res = await readArchive({ context, observationId: observationAttrs.id })

    expect(res.success).to.be.null
    expect(res.error?.code).to.equal(ErrPermissionDenied)
    obsRepo.didNotReceive().findById(Arg.any())
  })

  it('returns entity not found when the observation does not exist', async function() {

    obsRepo.findById(observationAttrs.id).resolves(null)
    const res = await readArchive({ context, observationId: observationAttrs.id })

    expect(res.success).to.be.null
    expect(res.error?.code).to.equal(ErrEntityNotFound)
  })

  it('returns an infrastructure error if the repository throws', async function() {

    obsRepo.findById(Arg.any()).rejects(new Error('database error'))
    const res = await readArchive({ context, observationId: observationAttrs.id })

    expect(res.success).to.be.null
    expect(res.error?.code).to.equal(ErrInfrastructure)
  })

  it('returns a zip archive named for the observation', async function() {

    const { observation, archive } = await archiveFor(observationAttrs)

    expect(archive.fileName).to.equal(`${observation.id}.zip`)
    expect(archive.mediaType).to.equal('application/zip')
    const zip = await unzip(archive)
    expect(fileEntryNames(zip)).to.deep.equal([ `${observation.id}/index.html` ])
  })

  it('includes the icon that best matches the observation style', async function() {

    const icon: ObservationIcon = { eventId: mageEvent.id, formId: 1, primary: 'truck', variant: 'red', contentLocator: 'icons/truck/red' }
    iconMatch = icon
    iconStore.readContent(icon).resolves(contentOf('icon bytes'))
    const { observation, archive } = await archiveFor(observationAttrs)
    const zip = await unzip(archive)

    expect(await zip.file(`${observation.id}/media/icon.png`)!.async('string')).to.equal('icon bytes')
    iconRepo.received(1).findBestMatch(mageEvent.id, 1, 'truck', 'red')
  })

  it('includes the event default icon when the observation has no form entries', async function() {

    const icon: ObservationIcon = { eventId: mageEvent.id, contentLocator: 'icons/default' } as ObservationIcon
    iconMatch = icon
    iconStore.readContent(icon).resolves(contentOf('default icon'))
    const { observation, archive } = await archiveFor({ ...observationAttrs, properties: { timestamp: new Date(), forms: [] } })
    const zip = await unzip(archive)

    expect(await zip.file(`${observation.id}/media/icon.png`)!.async('string')).to.equal('default icon')
    iconRepo.received(1).findBestMatch(mageEvent.id, undefined, undefined, undefined)
  })

  it('includes stored attachment content', async function() {

    const attrs = { ...observationAttrs, attachments: [ attachment('a1', 'photo.png'), attachment('a2', 'video.mp4', 'video/mp4') ] }
    attachmentStore.readContent('a1', Arg.any()).resolves(contentOf('photo bytes'))
    attachmentStore.readContent('a2', Arg.any()).resolves(contentOf('video bytes'))
    const { observation, archive } = await archiveFor(attrs)
    const zip = await unzip(archive)

    expect(fileEntryNames(zip)).to.have.members([
      `${observation.id}/index.html`,
      `${observation.id}/media/photo.png`,
      `${observation.id}/media/video.mp4`,
    ])
    expect(await zip.file(`${observation.id}/media/photo.png`)!.async('string')).to.equal('photo bytes')
    expect(await zip.file(`${observation.id}/media/video.mp4`)!.async('string')).to.equal('video bytes')
  })

  it('omits missing and unreadable media content', async function() {

    const icon: ObservationIcon = { eventId: mageEvent.id, formId: 1, contentLocator: 'icons/broken' }
    iconMatch = icon
    iconStore.readContent(icon).resolves(new ObservationIconStoreError(ObservationIconStoreErrorCode.StorageError, 'disk error'))
    const attrs = {
      ...observationAttrs,
      attachments: [
        attachment('stored', 'stored.png'),
        attachment('pending', 'pending.png', 'image/png', false),
        attachment('missing', 'missing.png'),
        attachment('broken', 'broken.png'),
        attachment('throws', 'throws.png'),
      ]
    }
    attachmentStore.readContent('stored', Arg.any()).resolves(contentOf('stored bytes'))
    attachmentStore.readContent('missing', Arg.any()).resolves(new AttachmentStoreError(AttachmentStoreErrorCode.ContentNotFound))
    attachmentStore.readContent('broken', Arg.any()).resolves(new AttachmentStoreError(AttachmentStoreErrorCode.StorageError, 'disk error'))
    attachmentStore.readContent('throws', Arg.any()).rejects(new Error('unexpected'))
    const { observation, archive } = await archiveFor(attrs)
    const zip = await unzip(archive)

    expect(fileEntryNames(zip)).to.have.members([
      `${observation.id}/index.html`,
      `${observation.id}/media/stored.png`,
    ])
    attachmentStore.didNotReceive().readContent('pending', Arg.any())
  })

  it('renders the observation page', async function() {

    const attrs = { ...observationAttrs, attachments: [ attachment('a1', 'my photo.png'), attachment('a2', 'clip.mp4', 'video/mp4') ] }
    attachmentStore.readContent(Arg.all()).resolves(null)
    const { observation, archive } = await archiveFor(attrs)
    const zip = await unzip(archive)
    const html = await zip.file(`${observation.id}/index.html`)!.async('string')

    expect(html).to.include('<h2>Archive Event &lt;/script&gt;</h2>')
    expect(html).to.include('Archive Creator')
    expect(html).to.include(String(observation.properties.timestamp))
    expect(html).to.include('12,&nbsp</span><span>34')
    expect(html).to.match(/class="property property-primary"><strong>truck<\/strong>/)
    expect(html).to.match(/class="property property-variant"><strong>red<\/strong>/)
    expect(html).to.include('<div class="form-title">Vehicles</div>')
    expect(html).to.include('Vehicle Type:')
    expect(html).to.include('Notes:')
    expect(html).to.include('parked &lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).to.include('<img class="attachment-image" src="media/my%20photo.png"/>')
    expect(html).to.include('<video src="media/clip.mp4"')
    expect(html).not.to.include('<script>alert(1)')
    const observationJson = html.match(/var observation = (.*);/)![1]
    expect(observationJson).not.to.include('</script>')
    expect(JSON.parse(observationJson)).to.deep.equal(JSON.parse(JSON.stringify(api.exoObservationFor(observation, creator))))
    const eventJson = html.match(/var observationEvent = (.*);/)![1]
    expect(JSON.parse(eventJson)).to.deep.equal(JSON.parse(JSON.stringify({ id: mageEvent.id, name: mageEvent.name, style: mageEvent.style })))
  })

  it('renders observations with entries for unknown forms', async function() {

    const observation = Observation.evaluate(observationAttrs, mageEvent)
    const withUnknownForm = { ...observation, properties: { ...observation.properties, forms: [ { id: 'entry1', formId: 999, type: 'truck' } ] } }
    obsRepo.findById(observation.id).resolves(withUnknownForm as unknown as Observation)
    const res = await readArchive({ context, observationId: observation.id })
    const zip = await unzip(res.success!)
    const html = await zip.file(`${observation.id}/index.html`)!.async('string')

    expect(html).not.to.include('<div class="form-title"')
    expect(html).not.to.include('<div class="property property-primary"')
  })

  it('stops reading media and destroys the media stream in progress when the client destroys the archive', async function() {

    const endless = new PassThrough()
    endless.write(Buffer.alloc(1024))
    const attrs = { ...observationAttrs, attachments: [ attachment('a1', 'endless.png'), attachment('a2', 'never.png') ] }
    attachmentStore.readContent('a1', Arg.any()).resolves(endless)
    const { archive } = await archiveFor(attrs)
    archive.bytes.resume()
    await new Promise(resolve => setTimeout(resolve, 50))
    archive.bytes.destroy()
    await new Promise(resolve => setTimeout(resolve, 50))

    expect(endless.destroyed).to.be.true
    attachmentStore.received(1).readContent('a1', Arg.any())
    attachmentStore.didNotReceive().readContent('a2', Arg.any())
  })

  describe('media entry names', function() {

    /**
     * Archive the given attachments, each of whose content is its own ID, and
     * return the content of each media entry keyed by the entry's file name.
     */
    async function mediaEntriesFor(attachments: Attachment[]): Promise<Record<string, string>> {
      attachmentStore.readContent(Arg.all()).mimicks(async attachmentId => contentOf(String(attachmentId)))
      const { observation, archive } = await archiveFor({ ...observationAttrs, attachments })
      const zip = await unzip(archive)
      const mediaDir = `${observation.id}/media/`
      const entries = fileEntryNames(zip).filter(x => x.startsWith(mediaDir))
      const contents = await Promise.all(entries.map(x => zip.file(x)!.async('string')))
      return entries.reduce((byName, entry, index) => ({ ...byName, [entry.slice(mediaDir.length)]: contents[index] }), {} as Record<string, string>)
    }

    it('uses the attachment names', async function() {

      const entries = await mediaEntriesFor([ attachment('a1', 'one.png'), attachment('a2', 'two.mp4', 'video/mp4') ])
      expect(entries).to.deep.equal({ 'one.png': 'a1', 'two.mp4': 'a2' })
    })

    it('removes directory components from attachment names', async function() {

      const entries = await mediaEntriesFor([
        attachment('a1', '../../etc/passwd'),
        attachment('a2', 'C:\\Users\\me\\photo.jpg'),
        attachment('a3', '/abs/path/video.mp4', 'video/mp4'),
      ])
      expect(entries).to.deep.equal({ 'passwd': 'a1', 'photo.jpg': 'a2', 'video.mp4': 'a3' })
    })

    it('uses the attachment id when the name is missing or unusable', async function() {

      const entries = await mediaEntriesFor([ attachment('a1', undefined), attachment('a2', '..'), attachment('a3', '  ') ])
      expect(entries).to.deep.equal({ a1: 'a1', a2: 'a2', a3: 'a3' })
    })

    it('prefixes duplicate names with the attachment id', async function() {

      const entries = await mediaEntriesFor([ attachment('a1', 'same.png'), attachment('a2', 'same.png'), attachment('a3', 'icon.png') ])
      expect(entries).to.deep.equal({ 'same.png': 'a1', 'a2_same.png': 'a2', 'a3_icon.png': 'a3' })
    })

    it('references the media entries from the observation page', async function() {

      attachmentStore.readContent(Arg.all()).resolves(null)
      const { observation, archive } = await archiveFor({ ...observationAttrs, attachments: [ attachment('a1', '../dir/my photo.png'), attachment('a2', 'my photo.png') ] })
      const zip = await unzip(archive)
      const html = await zip.file(`${observation.id}/index.html`)!.async('string')

      expect(html).to.include('src="media/my%20photo.png"')
      expect(html).to.include('src="media/a2_my%20photo.png"')
    })
  })
})
