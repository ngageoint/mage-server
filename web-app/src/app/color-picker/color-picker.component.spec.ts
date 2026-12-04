import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';

import { ColorPickerComponent } from './color-picker.component';
import { MatCardModule as MatCardModule } from '@angular/material/card';
import { MatFormFieldModule as MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule as MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { CheckboardModule, SaturationModule, HueModule, AlphaModule } from 'ngx-color';
import { Component, viewChild } from '@angular/core';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { OverlayModule } from '@angular/cdk/overlay';
import { TinyColor } from '@ctrl/tinycolor';

@Component({
    selector: `host-component`,
    template: `<color-picker hexColor="hexColor"></color-picker>`,
    standalone: false
})
class TestHostComponent {
  hexColor = '#000000FF';

  readonly colorPicker = viewChild.required(ColorPickerComponent);
}

describe('ColorPickerComponent', () => {
  let hostComponent: TestHostComponent;
  let component: ColorPickerComponent;
  let fixture: ComponentFixture<TestHostComponent>;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      imports: [ OverlayModule, MatInputModule, MatFormFieldModule, MatCardModule, MatButtonModule, CheckboardModule, SaturationModule, HueModule, AlphaModule, ColorPickerComponent ],
      declarations: [ TestHostComponent ],
      providers: [ provideNoopAnimations() ]
    })
    .compileComponents();
  }));

  beforeEach(() => {
    fixture = TestBed.createComponent(TestHostComponent);
    hostComponent = fixture.componentInstance;
    fixture.detectChanges();
    component = hostComponent.colorPicker();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should open overlay on open', () => {
    expect(() => component.open()).not.toThrow();
  });

  it('should restore original color on cancel', () => {
    component.open();
    const originalBackground = component.background();
    component.cancel();
    expect(component.background()).toEqual(originalBackground);
  });

  it('should emit color on ok', () => {
    spyOn(component.colorChanged, 'emit');
    component.open();
    component.handleValueChange({ data: { r: 1, g: 0, b: 1, a: 1 } });
    component.ok();
    expect(component.background()).toEqual('rgba(1, 0, 1, 1)');
    expect(component.colorChanged.emit).toHaveBeenCalledWith({
      color: new TinyColor(component.state().rgb).toHex8String()
    });
  });
});
