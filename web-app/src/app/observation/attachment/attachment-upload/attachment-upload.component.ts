import { HttpEvent, HttpEventType, HttpResponse, HttpResponseBase } from '@angular/common/http';
import { Component, effect, inject, input, output, signal } from '@angular/core';
import { UntypedFormControl } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { FilenamePipe } from '../../../filename/filename.pipe';
import { AttachmentAction } from '../../observation-edit/observation-edit-attachment/observation-edit-attachment-action';
import { AttachmentService } from '../attachment.service';

export interface FileUpload {
  id: number | string,
  name: string,
  formControl: UntypedFormControl,
  attachmentId: string,
  action: AttachmentAction,
  file: File,
  preview?: string
}

enum PreviewType {
  LOADING, IMAGE, VIDEO, AUDIO, UNKNOWN
}

@Component({
    selector: 'attachment-upload',
    templateUrl: './attachment-upload.component.html',
    styleUrls: ['./attachment-upload.component.scss'],
    imports: [MatButtonModule, MatIconModule, MatProgressBarModule, MatProgressSpinnerModule, FilenamePipe]
})
export class AttachUploadComponent {
  private readonly attachmentService: AttachmentService = inject(AttachmentService)

  readonly attachment = input<FileUpload>()
  readonly url = input<string>()

  readonly remove = output<{ id: number | string }>()
  readonly upload = output<{ id: number | string, response: HttpResponseBase }>()
  readonly uploadError = output<{ id: number | string }>()

  readonly preview = signal<PreviewType>(PreviewType.LOADING)
  readonly previewType = PreviewType
  readonly uploading = signal(false)
  readonly uploadProgress = signal<number | null>(null)
  readonly actions: typeof AttachmentAction = AttachmentAction

  constructor() {
    effect(() => {
      const attachment = this.attachment()
      if (!attachment) return

      if (attachment.file.type.startsWith('image/')) {
        this.preview.set(PreviewType.LOADING)
        this.previewImage(attachment)
          .then(() => { this.preview.set(PreviewType.IMAGE) })
          .catch(() => this.preview.set(PreviewType.UNKNOWN))
      } else if (attachment.file.type.startsWith('video/')) {
        this.preview.set(PreviewType.LOADING)
        this.previewVideo(attachment)
          .then(() => { this.preview.set(PreviewType.VIDEO) })
          .catch(() => this.preview.set(PreviewType.UNKNOWN))
      } else if (attachment.file.type.startsWith('audio/')) {
        this.preview.set(PreviewType.AUDIO)
      } else {
        this.preview.set(PreviewType.UNKNOWN)
      }
    })

    effect(() => {
      if (this.url()) {
        this.startUpload()
      }
    })
  }

  removeAttachment(id: number): void {
    this.remove.emit({ id: id })
  }

  previewImage(info: FileUpload): Promise<void> {
    return new Promise(resolve => {
      const reader = new FileReader()

      reader.onload = (e: Event): void => {
        const target = e.target as FileReader;
        info.preview = target.result as string
        resolve()
      }

      reader.readAsDataURL(info.file)
    })
  }

  previewVideo(info: FileUpload): Promise<void> {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(info.file)
      const video: HTMLVideoElement = document.createElement('video')

      video.addEventListener('loadeddata', () => {
        const canvas = document.createElement('canvas')
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
        canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
        info.preview = canvas.toDataURL()
        video.pause()
        URL.revokeObjectURL(url)
        resolve()
      })

      video.addEventListener('error', () => {
        URL.revokeObjectURL(url)
        reject(new Error('Failed to load video preview'))
      })

      video.preload = 'metadata'
      video.src = url
      video.muted = true
      video.play().catch(() => reject(new Error('Failed to load video preview')))
    })
  }

  startUpload(): void {
    const attachment = this.attachment()
    if (!attachment || !this.url()) return

    this.attachmentService.upload(attachment, this.url()).subscribe((response: HttpEvent<HttpResponse<Object>>) => {
      if (response.type === HttpEventType.Response) {
        this.uploading.set(false)
        if (response.status === 200) {
          this.upload.emit({ id: attachment.id, response: response.body })
        } else {
          this.uploadError.emit({ id: attachment.id })
        }
      } else if (response.type === HttpEventType.UploadProgress) {
        this.uploading.set(true)
        this.uploadProgress.set(Math.round(100 * response.loaded / response.total))
      }
    })
  }
}
