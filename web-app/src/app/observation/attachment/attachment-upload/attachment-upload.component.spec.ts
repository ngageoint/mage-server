import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';

import { AttachUploadComponent, FileUpload } from './attachment-upload.component';
import { MatProgressSpinnerModule as MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';

describe('AttachUploadComponent', () => {
  let component: AttachUploadComponent;
  let fixture: ComponentFixture<AttachUploadComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
    imports: [MatProgressSpinnerModule, AttachUploadComponent],
    providers: [provideHttpClient(withInterceptorsFromDi()), provideHttpClientTesting()]
})
    .compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(AttachUploadComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('preview type', () => {
    function setFile(type: string): void {
      const file = new File(['x'], 'test', { type })
      fixture.componentRef.setInput('attachment', { id: 1, name: 'test', file } as FileUpload)
      fixture.detectChanges()
    }

    it('should preview image types', () => {
      const spy = spyOn(component, 'previewImage').and.returnValue(Promise.resolve())
      setFile('image/png')
      expect(spy).toHaveBeenCalled()
    })

    it('should preview video types', () => {
      const spy = spyOn(component, 'previewVideo').and.returnValue(Promise.resolve())
      setFile('video/mp4')
      expect(spy).toHaveBeenCalled()
    })

    it('should show audio types as audio', () => {
      setFile('audio/mpeg')
      expect(component.preview()).toBe(component.previewType.AUDIO)
    })

    it('should not treat types that only contain a media word as media', () => {
      const imageSpy = spyOn(component, 'previewImage')
      const videoSpy = spyOn(component, 'previewVideo')
      setFile('application/x-apple-diskimage')
      expect(imageSpy).not.toHaveBeenCalled()
      expect(videoSpy).not.toHaveBeenCalled()
      expect(component.preview()).toBe(component.previewType.UNKNOWN)
    })

    it('should show unknown types as unknown', () => {
      setFile('')
      expect(component.preview()).toBe(component.previewType.UNKNOWN)
    })
  })
});
