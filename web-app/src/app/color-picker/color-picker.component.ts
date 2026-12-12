import {
  Component,
  input,
  linkedSignal,
  computed,
  output,
  viewChild,
  ElementRef,
  TemplateRef,
  ViewContainerRef,
  inject
}
from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Overlay, OverlayRef } from '@angular/cdk/overlay';
import { TemplatePortal } from '@angular/cdk/portal';
import { simpleCheckForValidColor, toState, SaturationModule, HueModule, AlphaModule, CheckboardModule, RGBA } from 'ngx-color';
import { TinyColor } from '@ctrl/tinycolor';

export interface ColorEvent {
  color: string;
}

@Component({
    selector: 'color-picker',
    templateUrl: './color-picker.component.html',
    styleUrls: ['./color-picker.component.scss'],
    imports: [MatButtonModule, MatCardModule, MatFormFieldModule, MatInputModule, SaturationModule, HueModule, AlphaModule, CheckboardModule]
})
export class ColorPickerComponent {
  private static openInstance: ColorPickerComponent | null = null;

  readonly label = input<string>();
  readonly hexColor = input<string>();
  readonly colorChanged = output<ColorEvent>();

  readonly swatchEl = viewChild.required<ElementRef>('swatchEl');
  readonly pickerTemplate = viewChild.required<TemplateRef<any>>('pickerTemplate');

  private readonly committed = computed(() => toState(this.hexColor() || '#000000ff', 0));
  readonly state = linkedSignal(() => this.committed());
  readonly background = linkedSignal(() => this.getRGBAStyle(this.state().rgb));
  readonly activeBackground = computed(() => this.getRGBAStyle(this.state().rgb));

  private overlayRef: OverlayRef | null = null;

  private readonly overlay: Overlay = inject(Overlay);
  private readonly viewContainerRef: ViewContainerRef = inject(ViewContainerRef);

  handleValueChange({ data }): void {
    if (simpleCheckForValidColor(data)) {
      this.state.set(toState(data, data.h || this.state().oldHue));
    }
  }

  ok(): void {
    this.background.set(this.activeBackground());
    this.colorChanged.emit({ color: new TinyColor(this.state().rgb).toHex8String() });
    this.closeOverlay();
  }

  cancel(): void {
    this.state.set(toState(this.committed()));
    this.closeOverlay();
  }

  open(): void {
    if (ColorPickerComponent.openInstance && ColorPickerComponent.openInstance !== this) {
      ColorPickerComponent.openInstance.forceClose();
    }

    if (this.overlayRef) return;

    const positionStrategy = this.overlay
      .position()
      .flexibleConnectedTo(this.swatchEl())
      .withPositions([
        { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -4 },
        { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
      ]);

    this.overlayRef = this.overlay.create({
      positionStrategy,
      hasBackdrop: true,
      backdropClass: 'cdk-overlay-transparent-backdrop',
      scrollStrategy: this.overlay.scrollStrategies.reposition(),
    });

    this.overlayRef.backdropClick().subscribe(() => this.cancel());
    this.overlayRef.attach(new TemplatePortal(this.pickerTemplate(), this.viewContainerRef));
    ColorPickerComponent.openInstance = this;
  }

  forceClose(): void {
    this.cancel()
  }

  private closeOverlay(): void {
    if (this.overlayRef) {
      this.overlayRef.dispose();
      this.overlayRef = null;
    }
    if (ColorPickerComponent.openInstance === this) {
      ColorPickerComponent.openInstance = null;
    }
  }

  getRGBAStyle(rgb: RGBA): string {
    return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${rgb.a})`;
  }
}